// SPDX-License-Identifier: GPL-3.0-or-later
// Scripted typing: any key advances the script one step (a letter, or a word
// with its trailing spaces). Steps follow grapheme and word segmentation, so
// emoji, combining marks and scripts without spaces behave.

export function scriptSteps(script: string, mode: 'letter' | 'word', locale: string): string[] {
  if (script === '') return [];
  if (mode === 'letter') {
    return [...new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(script)].map((s) => s.segment);
  }
  const steps: string[] = [];
  for (const s of new Intl.Segmenter(locale, { granularity: 'word' }).segment(script)) {
    const last = steps.length - 1;
    // Spaces and punctuation join the word before them.
    if (!s.isWordLike && last >= 0) steps[last] += s.segment;
    else steps.push(s.segment);
  }
  return steps;
}

export function typedText(script: string, mode: 'letter' | 'word', locale: string, steps: number): string {
  return scriptSteps(script, mode, locale).slice(0, steps).join('');
}

/** Keys that advance the script: printable characters without Ctrl or Meta. */
export function isTypingKey(key: string, ctrl: boolean, meta: boolean): boolean {
  if (ctrl || meta) return false;
  return [...key].length === 1;
}
