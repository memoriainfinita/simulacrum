// SPDX-License-Identifier: GPL-3.0-or-later
// The host playing on this device right now, if any: the calibration saved in
// the middle of a simulation shows its correction at once (board AK).
import { signal } from '@preact/signals';
import type { ActorHost } from './host.ts';

export const currentHost = signal<ActorHost | null>(null);
