// SPDX-License-Identifier: GPL-3.0-or-later
import type { MigrationChain } from './migrate.ts';
import { SYSTEM_FORMAT_VERSION } from '../model/system.ts';

/** Version of project.json and of the input logs saved with it. */
export const FORMAT_VERSION = 1;

/**
 * Version of the engine's behaviour. Recorded in each input log; a change in
 * how inputs are evaluated raises it together with FORMAT_VERSION.
 */
export const ENGINE_VERSION = 1;

export const projectChain: MigrationChain = { current: FORMAT_VERSION, migrations: [] };
export const systemChain: MigrationChain = { current: SYSTEM_FORMAT_VERSION, migrations: [] };
