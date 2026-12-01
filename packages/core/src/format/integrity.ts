// SPDX-License-Identifier: GPL-3.0-or-later
// Reference check over a schema-valid project. Broken references do not stop
// loading: they are reported, and the engine skips the affected action.
import type { Action, Condition, Device, Element, Media, Participant, Project, RuleEvent, Scene, TextSegment } from '../model/schema.ts';
import { actionsOf, conditionsOf, rulesOf, segmentsOfElement, type RuleLevel } from '../model/walk.ts';
import { validValue } from '../vars/store.ts';
import { fictionStart } from '../clock/fiction.ts';
import { isSystemVariable, systemVariableDefs } from '../vars/system.ts';
import { notice, type Notice } from '../notice.ts';

type Ctx = Record<string, string | undefined>;
type MediaKind = Media['kind'];
type EventType = RuleEvent['type'];

const TOUCH: readonly EventType[] = ['tap', 'doubleTap', 'longPress', 'swipe'];
const MOUSE_AND_KEYBOARD: readonly EventType[] = ['click', 'doubleClick', 'rightClick', 'wheel', 'hoverEnter', 'hoverLeave', 'key'];
/** Time, network and state: every type of device has them. */
const ANY_DEVICE: readonly EventType[] = ['sceneTime', 'screenTime', 'remoteCommand', 'variableChanged', 'messageReceived', 'screenShown', 'mediaEnded', 'conversationEnded'];

/** Events the editor offers for each type: phone and tablet touch and Volver; PC mouse and keyboard, touch with a touchscreen; monitor none of them. */
export function eventOnDevice(type: EventType, device: Pick<Device, 'type' | 'touchscreen'>): boolean {
  if (ANY_DEVICE.includes(type)) return true;
  switch (device.type) {
    case 'phone':
    case 'tablet':
      return TOUCH.includes(type) || type === 'back' || type === 'textSent';
    case 'pc':
      return MOUSE_AND_KEYBOARD.includes(type) || type === 'textSent' || (device.touchscreen && TOUCH.includes(type));
    case 'monitor':
      return false;
  }
}

/** Whether the engine ever delivers this event to a rule at this level. */
export function eventFiresAt(type: EventType, level: RuleLevel, element: Element | undefined): boolean {
  // Scene time lives on the device; time on screen lives on the screen.
  if (type === 'sceneTime') return level === 'device';
  if (type === 'screenTime') return level === 'screen';
  // Only the conversation itself ends.
  if (type === 'conversationEnded') return level === 'element' && element?.type === 'conversation';
  if (level !== 'element') return true;
  // Screen shown, Volver and keys go to the screen and the device, never to an element.
  if (type === 'screenShown' || type === 'back' || type === 'key') return false;
  // Only a field or a conversation sends text.
  if (type === 'textSent') return element?.type === 'field' || element?.type === 'conversation';
  return true;
}

export interface IntegrityOptions {
  /** The project is an actor's slice: the other end of its messages is not in it. */
  actorSlice?: boolean;
}

export function checkIntegrity(project: Project, options: IntegrityOptions = {}): Notice[] {
  const out: Notice[] = [];
  const broken = (kind: string, id: string, ctx: Ctx) => out.push(notice('brokenReference', { kind, id, ...ctx }));

  const dupes = (kind: string, ids: string[], ctx: Ctx = {}) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) out.push(notice('duplicateId', { kind, id, ...ctx }));
      seen.add(id);
    }
  };

  const media = new Map(project.media.map((m) => [m.id, m]));
  const systemIds = new Set(project.systems.map((s) => s.id));
  const deviceIds = new Set(project.devices.map((d) => d.id));
  const devices = new Map(project.devices.map((d) => [d.id, d]));

  /** The medium exists and is of a kind the place accepts. */
  const expectMedia = (id: string, kinds: readonly MediaKind[], ctx: Ctx) => {
    const m = media.get(id);
    if (!m) return broken('media', id, ctx);
    if (!kinds.includes(m.kind)) out.push(notice('mediaKindMismatch', { mediaId: id, kind: m.kind, expected: kinds.join('|'), ...ctx }));
  };
  dupes('media', project.media.map((m) => m.id));
  dupes('device', project.devices.map((d) => d.id));
  dupes('scene', project.scenes.map((s) => s.id));
  dupes('system', project.systems.map((s) => s.id));

  for (const d of project.devices) {
    if (!systemIds.has(d.profile.systemId)) broken('system', d.profile.systemId, { deviceId: d.id });
    const img = d.tracking?.imageMediaId;
    if (img !== undefined) expectMedia(img, ['image'], { deviceId: d.id });
  }

  for (const scene of project.scenes) checkScene(scene);
  return out;

  function checkScene(scene: Scene) {
    const sceneId = scene.id;
    const vars = new Set(scene.variables.map((x) => x.id));
    const messages = new Map(scene.messages.map((m) => [m.id, m]));
    const commands = new Set(scene.commands.map((c) => c.id));
    const participants = new Map(scene.participants.map((p) => [p.deviceId, p]));
    dupes('variable', scene.variables.map((x) => x.id), { sceneId });
    dupes('message', scene.messages.map((x) => x.id), { sceneId });
    dupes('command', scene.commands.map((x) => x.id), { sceneId });
    dupes('take', scene.takes.map((x) => x.id), { sceneId });
    dupes('participant', scene.participants.map((p) => p.deviceId), { sceneId });

    const hasVar = (id: string) => vars.has(id) || isSystemVariable(id);
    const defs = new Map([...scene.variables, ...systemVariableDefs(scene.fiction)].map((d) => [d.id, d]));
    const badValue = (variableId: string, where: string, ctx: Ctx) => out.push(notice('invalidValue', { variableId, where, ...ctx }));

    if (fictionStart(scene.fiction.start) === null) out.push(notice('invalidFictionDate', { sceneId, start: scene.fiction.start }));
    if (scene.slate.enabled && scene.slate.deviceIds.length === 0) out.push(notice('slateWithoutDevices', { sceneId }));

    for (const def of scene.variables) {
      if (def.id.startsWith('system:')) out.push(notice('reservedId', { kind: 'variable', id: def.id, sceneId }));
      const noOptions = def.type === 'option' && (def.options ?? []).length === 0;
      if (noOptions || !validValue(def, def.initial)) badValue(def.id, 'initial', { sceneId });
    }

    for (const m of scene.messages) {
      if (options.actorSlice) {
        if (!participants.has(m.from) && !participants.has(m.to)) broken('device', m.to, { sceneId, messageId: m.id });
        continue;
      }
      if (!participants.has(m.from)) broken('device', m.from, { sceneId, messageId: m.id });
      if (!participants.has(m.to)) broken('device', m.to, { sceneId, messageId: m.id });
    }
    for (const id of scene.slate.deviceIds) if (!participants.has(id)) broken('device', id, { sceneId });
    for (const take of scene.takes) {
      for (const [id, value] of Object.entries(take.initial.variables)) {
        const def = defs.get(id);
        if (!def) broken('variable', id, { sceneId, takeId: take.id });
        else if (!validValue(def, value)) badValue(id, 'take', { sceneId, takeId: take.id });
      }
      for (const [deviceId, screenId] of Object.entries(take.initial.startScreens)) {
        const p = participants.get(deviceId);
        const screen = p?.screens.find((s) => s.id === screenId);
        if (!p) broken('device', deviceId, { sceneId, takeId: take.id });
        else if (!screen) broken('screen', screenId, { sceneId, takeId: take.id, deviceId });
        else if (screen.kind === 'overlay') out.push(notice('overlayStartScreen', { screenId, sceneId, takeId: take.id, deviceId }));
      }
      for (const r of take.recordings) if (!participants.has(r.deviceId)) broken('device', r.deviceId, { sceneId, takeId: take.id });
    }

    for (const p of scene.participants) checkParticipant(p);

    function checkParticipant(p: Participant) {
      const deviceId = p.deviceId;
      if (!deviceIds.has(deviceId)) broken('device', deviceId, { sceneId });
      const screens = new Set(p.screens.map((s) => s.id));
      const videoElements = new Set(p.screens.flatMap((s) => s.elements.filter((e) => e.type === 'video').map((e) => e.id)));
      dupes('screen', p.screens.map((s) => s.id), { sceneId, deviceId });
      dupes('element', p.screens.flatMap((s) => s.elements.map((e) => e.id)), { sceneId, deviceId });
      dupes('rule', [...rulesOf(p)].map((r) => r.rule.id), { sceneId, deviceId });
      const start = p.screens.find((s) => s.id === p.startScreenId);
      if (!start) broken('screen', p.startScreenId, { sceneId, deviceId });
      else if (start.kind === 'overlay') out.push(notice('overlayStartScreen', { screenId: start.id, sceneId, deviceId }));
      const device = devices.get(deviceId);

      const segs = (list: readonly TextSegment[], ctx: Ctx) => {
        for (const s of list) if ('variable' in s && !hasVar(s.variable)) broken('variable', s.variable, ctx);
      };
      const cond = (c: Condition | undefined, ctx: Ctx) => {
        for (const x of conditionsOf(c)) {
          if (x.type === 'compare') {
            const def = defs.get(x.variableId);
            if (!def) broken('variable', x.variableId, ctx);
            else if (x.op === 'eq' || x.op === 'ne' ? !validValue(def, x.value) : def.type !== 'number' || typeof x.value !== 'number') {
              badValue(x.variableId, 'condition', ctx);
            }
          }
          if (x.type === 'onScreen' && !screens.has(x.screenId)) broken('screen', x.screenId, ctx);
        }
      };
      const event = (e: RuleEvent, ctx: Ctx) => {
        if (device && !eventOnDevice(e.type, device)) out.push(notice('eventNotForDevice', { event: e.type, deviceType: device.type, ...ctx }));
        if (e.type === 'remoteCommand' && !commands.has(e.commandId)) broken('command', e.commandId, ctx);
        if (e.type === 'variableChanged' && !hasVar(e.variableId)) broken('variable', e.variableId, ctx);
        if (e.type === 'mediaEnded') expectMedia(e.mediaId, ['sound', 'video'], ctx);
        if (e.type === 'messageReceived') {
          const m = messages.get(e.messageId);
          if (!m) broken('message', e.messageId, ctx);
        }
      };
      const action = (a: Action, ctx: Ctx) => {
        switch (a.type) {
          case 'goTo':
            if (!screens.has(a.screenId)) broken('screen', a.screenId, ctx);
            break;
          case 'setVariable':
          case 'incrementVariable': {
            const def = defs.get(a.variableId);
            if (!def) broken('variable', a.variableId, ctx);
            else if (a.type === 'setVariable' ? !validValue(def, a.value) : def.type !== 'number') badValue(a.variableId, 'action', ctx);
            break;
          }
          case 'if':
            cond(a.condition, ctx);
            break;
          case 'sendMessage': {
            const m = messages.get(a.messageId);
            if (!m) broken('message', a.messageId, ctx);
            else if (m.from !== deviceId) out.push(notice('messageWrongSender', { messageId: a.messageId, ...ctx }));
            break;
          }
          case 'notify':
            segs(a.title, ctx);
            segs(a.text, ctx);
            if (a.iconMediaId !== undefined) expectMedia(a.iconMediaId, ['image'], ctx);
            break;
          case 'playSound':
            expectMedia(a.mediaId, ['sound'], ctx);
            break;
          case 'stopSound':
            if (a.mediaId !== undefined) expectMedia(a.mediaId, ['sound'], ctx);
            break;
          case 'playVideo':
            if (!videoElements.has(a.elementId)) broken('element', a.elementId, ctx);
            break;
          default:
            break;
        }
      };

      for (const site of rulesOf(p)) {
        const ctx: Ctx = { sceneId, deviceId, screenId: site.screen?.id, elementId: site.element?.id, ruleId: site.rule.id };
        if (!eventFiresAt(site.rule.event.type, site.level, site.element)) {
          out.push(notice('ruleNeverFires', { event: site.rule.event.type, level: site.level, ...ctx }));
        }
        event(site.rule.event, ctx);
        cond(site.rule.condition, ctx);
        for (const { action: a } of actionsOf(site.rule.actions)) action(a, ctx);
      }
      for (const screen of p.screens) {
        if (screen.backgroundMediaId !== undefined) expectMedia(screen.backgroundMediaId, ['image'], { sceneId, deviceId, screenId: screen.id });
        for (const el of screen.elements) {
          const ctx: Ctx = { sceneId, deviceId, screenId: screen.id, elementId: el.id };
          cond(el.visibleWhen, ctx);
          segs([...segmentsOfElement(el)], ctx);
          if (el.type === 'image') expectMedia(el.mediaId, ['image'], ctx);
          if (el.type === 'video') expectMedia(el.mediaId, ['video'], ctx);
          if (el.type === 'system' && el.iconMediaId !== undefined) expectMedia(el.iconMediaId, ['image'], ctx);
          if (el.type === 'conversation') {
            for (const item of el.items) {
              if (item.arrival.after === 'message' && !messages.has(item.arrival.messageId)) {
                broken('message', item.arrival.messageId, ctx);
              }
            }
          }
        }
      }
    }
  }
}
