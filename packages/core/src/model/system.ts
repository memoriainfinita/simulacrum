// SPDX-License-Identifier: GPL-3.0-or-later
// System pack: data only (tokens, declarative components, fonts, images).
// It has its own formatVersion and migration chain, separate from projects.
import * as v from 'valibot';
import { DeviceTypeSchema, IdSchema, TransitionSchema } from './primitives.ts';

export const SYSTEM_FORMAT_VERSION = 2;

/**
 * A file of the pack (font, image), relative to its folder: segments that start
 * with a letter, digit or `_`, so `.` and `..` can never step out of it.
 * `app:` before the path names a file the app carries (the fonts of the
 * built-in packs), which a copy of a built-in pack keeps using instead of
 * carrying its own: those are tens of megabytes.
 */
export const PackFileSchema = v.pipe(v.string(), v.regex(/^(app:)?[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/));

export const APP_FILE = 'app:';
/** A file the app carries, not the project. */
export const isAppFile = (file: string): boolean => file.startsWith(APP_FILE);

const UNSAFE_CSS = /url\s*\(|image\s*\(|image-set|expression|@import|javascript:|[\\;{}<>]/i;

/**
 * Whether a value from a pack can go into a CSS value as it is: no url(), no
 * image(), no expression(), no @import, no escapes and nothing that closes a
 * declaration. A pack is data from outside the app.
 */
export const isSafeCss = (value: string): boolean => !UNSAFE_CSS.test(value);

/** `emoji`: the pack's emoji font, which covers no script of its own. */
export const ScriptSchema = v.picklist(['latin', 'cyrillic', 'greek', 'arabic', 'hebrew', 'han', 'kana', 'hangul', 'emoji', 'other']);

// ---------------------------------------------------------------- components
// A component is a tree of parts: data only, no code (board V). Each style
// value is a literal or a reference to a role of the pack's tokens; states
// override styles; slots are filled by the runtime (time, battery, title...).

export const ComponentRoleSchema = v.picklist([
  'statusBar', 'navigation', 'appIcon', 'notification', 'dialog', 'keyboard', 'call', 'lockScreen',
  'window', 'taskbar', 'menu', 'desktop', 'cursor',
]);
export type ComponentRole = v.InferOutput<typeof ComponentRoleSchema>;

/** `color.surface`, `shape.radius`, `typography.title`... */
export const TokenRefSchema = v.strictObject({ token: v.pipe(v.string(), v.regex(/^(color|shape|typography)\.[A-Za-z0-9_-]+$/)) });
const Len = v.union([v.number(), TokenRefSchema]);
const Paint = v.union([v.string(), TokenRefSchema]);
const Size = v.union([v.number(), v.picklist(['fill', 'hug']), TokenRefSchema]);
/** One value for the four sides, or four in CSS order: top, right, bottom, left. */
const Sides = v.union([Len, v.tuple([Len, Len, Len, Len])]);

export const PartStyleSchema = v.strictObject({
  direction: v.exactOptional(v.picklist(['row', 'column'])),
  gap: v.exactOptional(Len),
  padding: v.exactOptional(Sides),
  align: v.exactOptional(v.picklist(['start', 'center', 'end', 'stretch'])),
  justify: v.exactOptional(v.picklist(['start', 'center', 'end', 'between'])),
  width: v.exactOptional(Size),
  height: v.exactOptional(Size),
  grow: v.exactOptional(v.number()),
  /** `absolute`: placed by top, right, bottom and left inside its parent. */
  position: v.exactOptional(v.picklist(['flow', 'absolute'])),
  top: v.exactOptional(Len),
  right: v.exactOptional(Len),
  bottom: v.exactOptional(Len),
  left: v.exactOptional(Len),
  background: v.exactOptional(Paint),
  color: v.exactOptional(Paint),
  radius: v.exactOptional(Len),
  /** A border on the sides whose width is not 0. */
  borderWidth: v.exactOptional(Sides),
  borderColor: v.exactOptional(Paint),
  /** A typography role, CSS font shorthand ("600 15px Inter"). */
  font: v.exactOptional(TokenRefSchema),
  fontSize: v.exactOptional(Len),
  fontWeight: v.exactOptional(v.number()),
  letterSpacing: v.exactOptional(Len),
  /** `tabular`: every digit as wide as the others, for clocks and counters. */
  numerals: v.exactOptional(v.picklist(['proportional', 'tabular'])),
  textAlign: v.exactOptional(v.picklist(['start', 'center', 'end'])),
  opacity: v.exactOptional(v.number()),
});
export type PartStyle = v.InferOutput<typeof PartStyleSchema>;

export const PartStateSchema = v.picklist(['pressed', 'dismissed', 'hover']);
/** Data the runtime puts into a component. */
export const SlotSchema = v.picklist(['time', 'date', 'battery', 'signal', 'wifi', 'carrier', 'app', 'title', 'text', 'icon', 'key']);
/** Icons drawn by the runtime; the levelled ones take their level from the slot of the same name. */
export const IconSchema = v.picklist(['battery', 'signal', 'wifi', 'bell', 'back', 'home', 'close', 'arrow', 'hand', 'textCursor', 'wait']);
/** The cursor's shapes: the runtime puts the one of the pointer's state into an icon part with the slot `cursor`. */
export const CURSOR_ICONS = ['arrow', 'hand', 'textCursor', 'wait'] as const;
export type CursorIcon = (typeof CURSOR_ICONS)[number];

export interface Part {
  id: string;
  kind: 'box' | 'text' | 'icon' | 'image';
  style?: PartStyle;
  states?: Partial<Record<v.InferOutput<typeof PartStateSchema>, PartStyle>>;
  /** text: literal or a slot. */
  text?: string | { slot: v.InferOutput<typeof SlotSchema> };
  /** icon: one of the runtime's, or the slot `cursor` (the cursor's shape for the pointer's state). */
  icon?: v.InferOutput<typeof IconSchema> | { slot: 'cursor' };
  /** image: file in the pack, or the slot `icon` (a notification's icon). */
  image?: string | { slot: 'icon' };
  children?: Part[];
}

export const PartSchema: v.GenericSchema<Part> = v.strictObject({
  id: IdSchema,
  kind: v.picklist(['box', 'text', 'icon', 'image']),
  style: v.exactOptional(PartStyleSchema),
  states: v.exactOptional(v.partial(v.strictObject({ pressed: PartStyleSchema, dismissed: PartStyleSchema, hover: PartStyleSchema }))),
  text: v.exactOptional(v.union([v.string(), v.strictObject({ slot: SlotSchema })])),
  icon: v.exactOptional(v.union([IconSchema, v.strictObject({ slot: v.literal('cursor') })])),
  image: v.exactOptional(v.union([PackFileSchema, v.strictObject({ slot: v.literal('icon') })])),
  children: v.exactOptional(v.array(v.lazy(() => PartSchema))),
}) as v.GenericSchema<Part>;

export const ComponentSchema = v.strictObject({
  /** Names the component in edits and in the selection; a pack may have two of one role, for different device types. */
  id: IdSchema,
  role: ComponentRoleSchema,
  deviceTypes: v.array(DeviceTypeSchema),
  root: PartSchema,
  /** How it appears ("entra desde arriba · 200 ms"). */
  enter: v.exactOptional(v.strictObject({ from: v.picklist(['top', 'bottom', 'left', 'right', 'fade']), durationUs: v.pipe(v.number(), v.integer(), v.minValue(0)) })),
});
export type Component = v.InferOutput<typeof ComponentSchema>;

/** The first clash among components: an id used twice, or two of one role for the same device type. */
export function componentClash(components: readonly { id: string; role: string; deviceTypes: readonly string[] }[]): string | null {
  const ids = new Set<string>();
  const drawn = new Set<string>();
  for (const c of components) {
    if (ids.has(c.id)) return `component id ${c.id} used twice`;
    ids.add(c.id);
    for (const type of c.deviceTypes) {
      const key = `${c.role}/${type}`;
      if (drawn.has(key)) return `two ${c.role} components for ${type}`;
      drawn.add(key);
    }
  }
  return null;
}

/**
 * A pack's name for an interface in `locale`: the exact tag, then its
 * language alone, then any tag of that language, then `name`.
 */
export function packName(pack: Pick<SystemPack, 'name' | 'localizedNames'>, locale: string): string {
  const names = pack.localizedNames;
  if (!names) return pack.name;
  const tag = locale.toLowerCase();
  const lang = tag.split('-')[0]!;
  const keys = Object.keys(names);
  const key = keys.find((k) => k.toLowerCase() === tag) ?? keys.find((k) => k.toLowerCase() === lang) ?? keys.find((k) => k.toLowerCase().split('-')[0] === lang);
  return key ? names[key]! : pack.name;
}

export const SystemPackSchema = v.pipe(v.strictObject({
  formatVersion: v.pipe(v.number(), v.integer(), v.minValue(1)),
  id: IdSchema,
  name: v.string(),
  /**
   * The name in other languages, by BCP 47 tag ("en", "es", "pt-BR"): what an
   * interface in that language shows instead of `name` (2026-12-24).
   */
  localizedNames: v.exactOptional(v.record(v.pipe(v.string(), v.regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)), v.string())),
  author: v.string(),
  license: v.string(),
  deviceTypes: v.array(DeviceTypeSchema),
  /**
   * Modo libre (board I): whether the elements of the screens may set colours
   * and typography of their own besides the pack's roles. On when absent.
   */
  free: v.exactOptional(v.boolean()),
  scripts: v.array(ScriptSchema),
  fonts: v.array(
    v.strictObject({
      family: v.string(),
      file: PackFileSchema,
      scripts: v.array(ScriptSchema),
      /** A font without a declared licence raises a warning on import. */
      license: v.exactOptional(v.string()),
    }),
  ),
  tokens: v.strictObject({
    /** Six roles every pack has; a pack may add its own (muted, pressed...). */
    color: v.objectWithRest(
      {
        background: v.string(),
        surface: v.string(),
        text: v.string(),
        accent: v.string(),
        danger: v.string(),
        success: v.string(),
      },
      v.string(),
    ),
    /** Theme of `color` (dark when absent). */
    theme: v.exactOptional(v.picklist(['light', 'dark'])),
    /** Colours of the other theme, for the flow's "set theme"; without them the pack has one theme only. */
    otherColor: v.exactOptional(
      v.objectWithRest(
        { background: v.string(), surface: v.string(), text: v.string(), accent: v.string(), danger: v.string(), success: v.string() },
        v.string(),
      ),
    ),
    typography: v.record(v.string(), v.string()),
    shape: v.record(v.string(), v.string()),
    motion: v.strictObject({ transition: TransitionSchema }),
  }),
  components: v.array(ComponentSchema),
}), v.rawCheck(({ dataset, addIssue }) => {
  if (!dataset.typed) return;
  const clash = componentClash(dataset.value.components);
  if (clash) addIssue({ message: clash, path: [{ type: 'object', origin: 'value', input: dataset.value, key: 'components', value: dataset.value.components }] });
}));
export type SystemPack = v.InferOutput<typeof SystemPackSchema>;

/**
 * A pack written before components had an id (during block 13, formats 5 and
 * 2 unreleased) gets one from its role, in order: `notification`,
 * `notification-2`. Anything that is not such a pack is returned as it is.
 */
export function withComponentIds(doc: unknown): unknown {
  if (typeof doc !== 'object' || doc === null || !Array.isArray((doc as { components?: unknown }).components)) return doc;
  const components = (doc as { components: unknown[] }).components;
  if (components.every((c) => typeof c !== 'object' || c === null || 'id' in c)) return doc;
  const taken = new Set(components.flatMap((c) => (typeof c === 'object' && c !== null && 'id' in c ? [String((c as { id: unknown }).id)] : [])));
  return {
    ...doc,
    components: components.map((c) => {
      if (typeof c !== 'object' || c === null || 'id' in c) return c;
      const role = String((c as { role?: unknown }).role ?? 'component');
      let id = role;
      for (let n = 2; taken.has(id); n++) id = `${role}-${n}`;
      taken.add(id);
      return { id, ...c };
    }),
  };
}

/** Files the pack carries (its fonts and the images of its components), relative to its folder; not the app's. */
export function packFiles(pack: SystemPack): string[] {
  const out = new Set(pack.fonts.map((f) => f.file));
  const walk = (p: Part) => {
    if (typeof p.image === 'string') out.add(p.image);
    p.children?.forEach(walk);
  };
  for (const c of pack.components) walk(c.root);
  return [...out].filter((f) => !isAppFile(f));
}
