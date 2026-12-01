// SPDX-License-Identifier: GPL-3.0-or-later
// A new version of the app waiting to be accepted: the actor offers it with the
// scene clock stopped; Inicio and Settings offer it at once.
import { signal } from '@preact/signals';
import type { ApplyUpdate } from './register.ts';

export const pendingUpdate = signal<ApplyUpdate | null>(null);
