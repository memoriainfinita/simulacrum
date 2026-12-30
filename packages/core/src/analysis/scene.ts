// SPDX-License-Identifier: GPL-3.0-or-later
// The whole scene without input: every device runs on the same virtual
// timebase and the messages and variable writes that their time signals send
// reach the others at the instant they are sent. Gives the timeline of each
// device, the variables track, and the jump to an instant (seek) for the scene.
import { pauseClock } from '../clock/sceneClock.ts';
import { createContext, type EngineContext } from '../engine/context.ts';
import { nextWake, step } from '../engine/step.ts';
import type { DeviceState, Effect, EngineInput } from '../engine/types.ts';
import { presentation } from '../engine/view.ts';
import type { Project } from '../model/schema.ts';
import type { Value } from '../vars/store.ts';
import { isSystemVariable } from '../vars/system.ts';
import { MAX_INSTANTS, TimelineBuilder, virtualStart, type Timeline } from './timeline.ts';

export interface VariableChange {
  variableId: string;
  value: Value;
  atUs: number;
  /** Device where the change was first seen. */
  deviceId: string;
}

export interface SceneTimeline {
  devices: Record<string, Timeline>;
  /** Shared variables over time: the "pista de variables". */
  variables: VariableChange[];
  truncated: boolean;
}

export interface SceneDevice {
  id: string;
  ctx: EngineContext;
  state: DeviceState;
}

export type SceneObserver = (device: SceneDevice, before: DeviceState, effects: readonly Effect[], atUs: number) => void;

/** Runs every device of the scene until nothing more happens by `untilUs`. */
export function runScene(project: Project, sceneId: string, takeId: string | null, untilUs: number, observe: SceneObserver): { devices: SceneDevice[]; truncated: boolean } {
  const scene = project.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error(`scene ${sceneId} not found`);
  const devices: SceneDevice[] = scene.participants.map((p) => {
    const ctx = createContext(project, sceneId, p.deviceId);
    return { id: p.deviceId, ctx, state: virtualStart(ctx, takeId) };
  });
  const byId = new Map(devices.map((d) => [d.id, d]));
  let inbox: { to: string; input: EngineInput }[] = [];

  const apply = (d: SceneDevice, input: EngineInput, at: number) => {
    const before = d.state;
    const r = step(d.ctx, d.state, input);
    d.state = r.state;
    for (const e of r.effects) {
      if (e.type === 'sendMessage' && byId.has(e.envelope.to)) {
        inbox.push({ to: e.envelope.to, input: { type: 'message', envelope: e.envelope, centralUs: e.envelope.sentAtUs } });
      } else if (e.type === 'broadcastVariable') {
        for (const other of devices) {
          if (other !== d) inbox.push({ to: other.id, input: { type: 'variableOp', op: e.op, centralUs: e.op.atUs } });
        }
      }
    }
    observe(d, before, r.effects, at);
  };

  let truncated = false;
  for (let visited = 0; ; visited++) {
    const wakes = devices.map((d) => nextWake(d.ctx, d.state));
    let at: number | null = null;
    for (const w of wakes) if (w !== null && (at === null || w < at)) at = w;
    for (const m of inbox) if (at === null || m.input.centralUs < at) at = m.input.centralUs;
    if (at === null) break;
    if (at > untilUs || visited >= MAX_INSTANTS) {
      truncated = true;
      break;
    }
    const due = inbox.filter((m) => m.input.centralUs <= at);
    inbox = inbox.filter((m) => m.input.centralUs > at);
    devices.forEach((d, i) => {
      const mine = due.filter((m) => m.to === d.id);
      for (const m of mine) apply(d, { ...m.input, centralUs: at }, at);
      if (mine.length === 0 && wakes[i] === at) apply(d, { type: 'advance', centralUs: at }, at);
    });
  }
  return { devices, truncated };
}

export function deriveSceneTimeline(project: Project, sceneId: string, takeId: string | null, horizonUs: number): SceneTimeline {
  const builders = new Map<string, TimelineBuilder>();
  const variables: VariableChange[] = [];
  const last = new Map<string, Value>();
  const { devices, truncated } = runScene(project, sceneId, takeId, horizonUs, (d, before, effects, at) => {
    let builder = builders.get(d.id);
    if (!builder) builders.set(d.id, (builder = new TimelineBuilder()));
    builder.observe(before, d.state, effects, at);
    for (const [id, value] of Object.entries(d.state.vars.values)) {
      if (isSystemVariable(id) || before.vars.values[id] === value) continue;
      // The same write reaches every device: recorded once, where it was first seen.
      if (last.get(id) === value) continue;
      last.set(id, value);
      variables.push({ variableId: id, value, atUs: at, deviceId: d.id });
    }
  });
  const out: Record<string, Timeline> = {};
  for (const d of devices) out[d.id] = (builders.get(d.id) ?? new TimelineBuilder()).finish(d.state, truncated);
  return { devices: out, variables, truncated };
}

/** Jump to an instant for every device of the scene: paused states and the effects that put each output there. */
export function seekScene(project: Project, sceneId: string, takeId: string | null, targetSceneUs: number): Record<string, { state: DeviceState; effects: Effect[] }> {
  const target = Math.max(0, targetSceneUs);
  const { devices } = runScene(project, sceneId, takeId, target, () => {});
  const out: Record<string, { state: DeviceState; effects: Effect[] }> = {};
  for (const d of devices) {
    const reached = step(d.ctx, d.state, { type: 'advance', centralUs: target }).state;
    const state = { ...reached, clock: pauseClock(reached.clock, target) };
    out[d.id] = { state, effects: presentation(state, target) };
  }
  return out;
}
