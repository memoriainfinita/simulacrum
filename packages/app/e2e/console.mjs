// SPDX-License-Identifier: GPL-3.0-or-later
// Which console messages of a page the tests count as errors. Firefox logs a
// web font whose download a navigation cut short (a reload, a goto) as an
// error, status 2152398850 (NS_BINDING_ABORTED): the page went away, nothing
// failed. Any other failed font download still counts.
const NAVIGATION_ABORT = /^\[JavaScript Error: "downloadable font: download failed .* status=2152398850 source: /;

/** Whether a console message is an error the test should fail on. */
export const isError = (m) => m.type() === 'error' && !NAVIGATION_ABORT.test(m.text());
