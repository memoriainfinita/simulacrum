// SPDX-License-Identifier: GPL-3.0-or-later
// Development only: the engine's test project, "Llamada de Marta" (format v1,
// core/fixtures), as the example, for the browser tests (?example=marta).
// main.tsx imports this behind import.meta.env.DEV, so the build carries
// neither the project nor its media.
import type { Json } from '@simulacrum/core';
import doc from '../../../core/fixtures/v1/llamada-de-marta.json';

const urls = import.meta.glob('../../../core/fixtures/v1/assets/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

export function marta(): { doc: Json; base: string } {
  const one = Object.values(urls)[0]!;
  // The folder that holds assets/: the media paths of the project count from there.
  return { doc: doc as Json, base: new URL(one.replace(/assets\/[^/]+$/, ''), location.href).href };
}
