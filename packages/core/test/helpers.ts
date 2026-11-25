// SPDX-License-Identifier: GPL-3.0-or-later
import fixture from '../fixtures/v1/llamada-de-marta.json' with { type: 'json' };
import { loadProject } from '../src/format/load.ts';
import { createContext, type EngineOptions } from '../src/engine/context.ts';
import { createDeviceState, step } from '../src/engine/step.ts';
import type { DeviceState, Effect, EngineInput, InputBody } from '../src/engine/types.ts';
import type { EngineContext } from '../src/engine/context.ts';
import type { Project } from '../src/model/schema.ts';

export const S = 1_000_000;

export function marta(): Project {
  const r = loadProject(structuredCloneJson(fixture));
  if (r.status !== 'ok') throw new Error(`fixture does not load: ${JSON.stringify(r)}`);
  return r.value;
}

export function structuredCloneJson<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

export function phone(project = marta(), options: EngineOptions = {}): EngineContext {
  return createContext(project, 'scene-1', 'dev-phone', options);
}

export function laptop(project = marta()): EngineContext {
  return createContext(project, 'scene-1', 'dev-laptop');
}

/** Drives the engine like a host: keeps state and collects effects with their instant. */
export class Driver {
  state: DeviceState;
  effects: { at: number; effect: Effect }[] = [];
  inputs: EngineInput[] = [];

  constructor(
    readonly ctx: EngineContext,
    options: { takeId?: string | null; autoStart?: boolean; mode?: 'simulation' | 'preview'; startScreenId?: string } = {},
  ) {
    this.state = createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true, ...options });
  }

  send(centralUs: number, body: InputBody): Effect[] {
    const input = { ...body, centralUs } as EngineInput;
    this.inputs.push(input);
    const r = step(this.ctx, this.state, input);
    this.state = r.state;
    for (const effect of r.effects) this.effects.push({ at: centralUs, effect });
    return r.effects;
  }

  at(centralUs: number): Effect[] {
    return this.send(centralUs, { type: 'advance' });
  }

  tap(centralUs: number, elementId: string): Effect[] {
    return this.send(centralUs, { type: 'pointer', gesture: 'tap', target: { kind: 'element', elementId }, x: 0, y: 0 });
  }

  key(centralUs: number, key: string): Effect[] {
    return this.send(centralUs, { type: 'key', key, ctrl: false, alt: false, shift: false, meta: false });
  }

  of<T extends Effect['type']>(type: T): Extract<Effect, { type: T }>[] {
    return this.effects.map((e) => e.effect).filter((e): e is Extract<Effect, { type: T }> => e.type === type);
  }
}
