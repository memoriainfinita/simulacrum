// SPDX-License-Identifier: GPL-3.0-or-later
// HTML-in-Canvas (Chrome): an element of the page drawn into a canvas, for the
// clean video and the sheet's thumbnails. Apart, so the editor asks without
// loading the exporters.
export const canDrawElements = (): boolean => typeof CanvasRenderingContext2D !== 'undefined' && 'drawElementImage' in CanvasRenderingContext2D.prototype;
