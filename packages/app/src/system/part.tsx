// SPDX-License-Identifier: GPL-3.0-or-later
// Draws a component of a system pack: a tree of parts filled with slots.
import type { ComponentChild, CSSProperties } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Component, CursorIcon, Part, SystemPack } from '@simulacrum/core';
import { mergeStates, partCss } from './tokens.ts';
import { Icon } from './icons.tsx';

/** What the runtime puts into a component. Levels: battery 0-100, signal 0-4, wifi 0-3. */
export interface Slots {
  time?: string;
  date?: string;
  battery?: number;
  signal?: number;
  wifi?: number;
  /** Network operator of the fiction; empty shows none. */
  carrier?: string;
  app?: string;
  title?: string;
  text?: string;
  /** URL of the notification's icon, already resolved. */
  icon?: string | null;
  key?: string;
  /** The cursor's shape for the pointer's state (PC). */
  cursor?: CursorIcon;
}

export interface PartContext {
  pack: SystemPack;
  slots: Slots;
  /** Active states of the whole component (pressed, hover, dismissed). */
  states: ReadonlySet<string>;
  /** URL of a file inside the pack, or null if it has none. */
  packFile: (path: string) => Promise<string | null>;
  /** Parts drawn by the caller instead of the pack's (the keyboard's key rows). */
  replace?: Partial<Record<string, (part: Part, ctx: PartContext) => ComponentChild>>;
}

function PackImage({ path, part, ctx, style }: { path: string; part: string; ctx: PartContext; style: CSSProperties }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void ctx.packFile(path).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [path, ctx.packFile]);
  return url ? <img data-part={part} src={url} alt="" style={{ ...style, objectFit: 'cover' }} /> : null;
}

export function PartView({ part, ctx }: { part: Part; ctx: PartContext }): ComponentChild {
  const custom = ctx.replace?.[part.id];
  if (custom) return custom(part, ctx);
  const style = partCss(ctx.pack, part.kind, mergeStates(part.style, part.states, ctx.states));
  switch (part.kind) {
    case 'box':
      return (
        <div data-part={part.id} style={style}>
          {part.children?.map((c) => <PartView key={c.id} part={c} ctx={ctx} />)}
        </div>
      );
    case 'text': {
      const t = part.text;
      const value = typeof t === 'string' ? t : t ? slotText(ctx.slots, t.slot) : '';
      return (
        <span data-part={part.id} style={style}>
          {value}
        </span>
      );
    }
    case 'icon': {
      const name = typeof part.icon === 'object' ? (ctx.slots.cursor ?? 'arrow') : part.icon;
      return name ? (
        <span data-part={part.id} style={style} aria-hidden="true">
          <Icon name={name} level={name in ctx.slots ? (ctx.slots[name as 'battery'] as number) : undefined} />
        </span>
      ) : null;
    }
    case 'image': {
      const img = part.image;
      if (img === undefined) return null;
      if (typeof img === 'string') return <PackImage path={img} part={part.id} ctx={ctx} style={style} />;
      const url = ctx.slots.icon;
      return url ? <img data-part={part.id} src={url} alt="" style={{ ...style, objectFit: 'cover' }} /> : null;
    }
  }
}

function slotText(slots: Slots, slot: keyof Slots): string {
  const v = slots[slot];
  return v === undefined || v === null ? '' : String(v);
}

/** The pack's component for a role on this type of device, or null. */
export function componentFor(pack: SystemPack, role: Component['role'], deviceType: string): Component | null {
  return pack.components.find((c) => c.role === role && c.deviceTypes.includes(deviceType as never)) ?? null;
}

/** Finds a part by id inside a tree. */
export function findPart(root: Part, id: string): Part | null {
  if (root.id === id) return root;
  for (const c of root.children ?? []) {
    const found = findPart(c, id);
    if (found) return found;
  }
  return null;
}
