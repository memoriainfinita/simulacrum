// SPDX-License-Identifier: GPL-3.0-or-later
import type { MigrationChain } from './migrate.ts';
import { SYSTEM_FORMAT_VERSION } from '../model/system.ts';
import { v1to2 } from './v2.ts';
import { v2to3 } from './v3.ts';
import { v3to4 } from './v4.ts';
import { v4to5 } from './v5.ts';
import { v5to6 } from './v6.ts';
import { system1to2 } from './system2.ts';

/** Version of project.json and of the input logs saved with it. */
export const FORMAT_VERSION = 6;

/**
 * Version of the engine's behaviour. Recorded in each input log; a change in
 * how inputs are evaluated raises it together with FORMAT_VERSION.
 */
export const ENGINE_VERSION = 2;

export const projectChain: MigrationChain = { current: FORMAT_VERSION, migrations: [v1to2, v2to3, v3to4, v4to5, v5to6] };
export const systemChain: MigrationChain = { current: SYSTEM_FORMAT_VERSION, migrations: [system1to2] };
