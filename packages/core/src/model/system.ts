// SPDX-License-Identifier: GPL-3.0-or-later
// System pack: data only (tokens, declarative components, fonts, images).
// It has its own formatVersion and migration chain, separate from projects.
import * as v from 'valibot';
import { DeviceTypeSchema, IdSchema, TransitionSchema } from './schema.ts';

export const SYSTEM_FORMAT_VERSION = 1;

export const ScriptSchema = v.picklist(['latin', 'cyrillic', 'greek', 'arabic', 'hebrew', 'han', 'kana', 'hangul', 'other']);

export const SystemPackSchema = v.strictObject({
  formatVersion: v.pipe(v.number(), v.integer(), v.minValue(1)),
  id: IdSchema,
  name: v.string(),
  author: v.string(),
  license: v.string(),
  deviceTypes: v.array(DeviceTypeSchema),
  scripts: v.array(ScriptSchema),
  fonts: v.array(
    v.strictObject({
      family: v.string(),
      file: v.string(),
      scripts: v.array(ScriptSchema),
      /** A font without a declared licence raises a warning on import. */
      license: v.exactOptional(v.string()),
    }),
  ),
  tokens: v.strictObject({
    color: v.strictObject({
      background: v.string(),
      surface: v.string(),
      text: v.string(),
      accent: v.string(),
      danger: v.string(),
      success: v.string(),
    }),
    typography: v.record(v.string(), v.string()),
    shape: v.record(v.string(), v.string()),
    motion: v.strictObject({ transition: TransitionSchema }),
  }),
  components: v.array(
    v.strictObject({
      role: v.picklist([
        'statusBar', 'navigation', 'appIcon', 'notification', 'dialog', 'keyboard', 'call', 'lockScreen',
        'window', 'taskbar', 'menu', 'desktop', 'cursor',
      ]),
      deviceTypes: v.array(DeviceTypeSchema),
      /** Declarative parts and states; defined with the system pack editor. */
      definition: v.unknown(),
    }),
  ),
});
export type SystemPack = v.InferOutput<typeof SystemPackSchema>;
