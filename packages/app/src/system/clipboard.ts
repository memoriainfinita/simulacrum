// SPDX-License-Identifier: GPL-3.0-or-later
/** Copies text; false when the browser refuses (no permission, insecure address). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
