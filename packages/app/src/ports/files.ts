// SPDX-License-Identifier: GPL-3.0-or-later
// Files chosen by the person and files given to them: the browser's own
// dialog to pick, a download to save.

/** Opens the file dialog. Resolves with nothing if it is closed without choosing. */
export function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

export const ARCHIVE_ACCEPT = '.simulacrum,application/zip';

/** The browser had no space left for it. */
export const outOfSpace = (e: unknown): boolean => e instanceof Error && e.name === 'QuotaExceededError';

/** Hands a file to the browser to save. */
export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
