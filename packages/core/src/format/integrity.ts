// SPDX-License-Identifier: GPL-3.0-or-later
// Reference check over a schema-valid project. Broken references do not stop
// loading: they are reported, and the engine skips the affected action.
import type { Action, Condition, Participant, Project, RuleEvent, Scene, TextSegment } from '../model/schema.ts';
import { actionsOf, conditionsOf, rulesOf, segmentsOfElement } from '../model/walk.ts';
import { isSystemVariable } from '../vars/system.ts';
import { notice, type Notice } from '../notice.ts';

type Ctx = Record<string, string | undefined>;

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

  const mediaIds = new Set(project.media.map((m) => m.id));
  const systemIds = new Set(project.systems.map((s) => s.id));
  const deviceIds = new Set(project.devices.map((d) => d.id));
  dupes('media', project.media.map((m) => m.id));
  dupes('device', project.devices.map((d) => d.id));
  dupes('scene', project.scenes.map((s) => s.id));
  dupes('system', project.systems.map((s) => s.id));

  for (const d of project.devices) {
    if (!systemIds.has(d.profile.systemId)) broken('system', d.profile.systemId, { deviceId: d.id });
    const img = d.tracking?.imageMediaId;
    if (img !== undefined && !mediaIds.has(img)) broken('media', img, { deviceId: d.id });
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
      for (const id of Object.keys(take.initial.variables)) if (!hasVar(id)) broken('variable', id, { sceneId, takeId: take.id });
      for (const [deviceId, screenId] of Object.entries(take.initial.startScreens)) {
        const p = participants.get(deviceId);
        if (!p) broken('device', deviceId, { sceneId, takeId: take.id });
        else if (!p.screens.some((s) => s.id === screenId)) broken('screen', screenId, { sceneId, takeId: take.id, deviceId });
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
      if (!screens.has(p.startScreenId)) broken('screen', p.startScreenId, { sceneId, deviceId });

      const segs = (list: readonly TextSegment[], ctx: Ctx) => {
        for (const s of list) if ('variable' in s && !hasVar(s.variable)) broken('variable', s.variable, ctx);
      };
      const cond = (c: Condition | undefined, ctx: Ctx) => {
        for (const x of conditionsOf(c)) {
          if (x.type === 'compare' && !hasVar(x.variableId)) broken('variable', x.variableId, ctx);
          if (x.type === 'onScreen' && !screens.has(x.screenId)) broken('screen', x.screenId, ctx);
        }
      };
      const event = (e: RuleEvent, ctx: Ctx) => {
        if (e.type === 'remoteCommand' && !commands.has(e.commandId)) broken('command', e.commandId, ctx);
        if (e.type === 'variableChanged' && !hasVar(e.variableId)) broken('variable', e.variableId, ctx);
        if (e.type === 'mediaEnded' && !mediaIds.has(e.mediaId)) broken('media', e.mediaId, ctx);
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
          case 'incrementVariable':
            if (!hasVar(a.variableId)) broken('variable', a.variableId, ctx);
            break;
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
            if (a.iconMediaId !== undefined && !mediaIds.has(a.iconMediaId)) broken('media', a.iconMediaId, ctx);
            break;
          case 'playSound':
            if (!mediaIds.has(a.mediaId)) broken('media', a.mediaId, ctx);
            break;
          case 'stopSound':
            if (a.mediaId !== undefined && !mediaIds.has(a.mediaId)) broken('media', a.mediaId, ctx);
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
        // Scene time lives on the device; time on screen lives on the screen.
        const type = site.rule.event.type;
        if ((type === 'sceneTime' && site.level !== 'device') || (type === 'screenTime' && site.level !== 'screen')) {
          out.push(notice('ruleNeverFires', { event: type, level: site.level, ...ctx }));
        }
        event(site.rule.event, ctx);
        cond(site.rule.condition, ctx);
        for (const { action: a } of actionsOf(site.rule.actions)) action(a, ctx);
      }
      for (const screen of p.screens) {
        if (screen.backgroundMediaId !== undefined && !mediaIds.has(screen.backgroundMediaId)) {
          broken('media', screen.backgroundMediaId, { sceneId, deviceId, screenId: screen.id });
        }
        for (const el of screen.elements) {
          const ctx: Ctx = { sceneId, deviceId, screenId: screen.id, elementId: el.id };
          cond(el.visibleWhen, ctx);
          segs([...segmentsOfElement(el)], ctx);
          if ((el.type === 'image' || el.type === 'video') && !mediaIds.has(el.mediaId)) broken('media', el.mediaId, ctx);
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
