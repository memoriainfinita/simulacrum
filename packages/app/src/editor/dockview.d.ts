// SPDX-License-Identifier: GPL-3.0-or-later
// dockview-core's ESM entry ships without its CSS; its UMD build injects it.
// Same API, so the types come from the package itself.
declare module 'dockview-core/dist/dockview-core.js' {
  export * from 'dockview-core';
}
