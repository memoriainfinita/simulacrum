// SPDX-License-Identifier: GPL-3.0-or-later
// The scene sheet as a tagged PDF (board AR): real text with the app's fonts
// embedded and cut to what is used, headings, tables marked as tables, the
// document's language and title, so a screen reader reads it. One scene per
// page run: "Todas" starts each scene on a new page.
import PDFDocument from 'pdfkit';
import type { Texts } from '../i18n.ts';
import { SCRIPT_RANGES } from '../system/fonts.ts';
import type { SheetPage, SheetTable } from './sheetModel.ts';

export type Paper = 'A4' | 'LETTER';

/** Fonts the PDF can use, by what they write. Inter carries Latin, Greek and Cyrillic. */
const FONT_FILES = {
  inter: 'fonts/inter/Inter.ttf',
  arabic: 'fonts/noto-sans-arabic/NotoSansArabic.ttf',
  hebrew: 'fonts/noto-sans-hebrew/NotoSansHebrew.ttf',
  jp: 'fonts/noto-sans-jp/NotoSansJP.ttf',
  kr: 'fonts/noto-sans-kr/NotoSansKR.ttf',
  sc: 'fonts/noto-sans-sc/NotoSansSC.ttf',
} as const;
type FontKey = keyof typeof FONT_FILES;

const ranges = (css: string | null): [number, number][] =>
  (css ?? '').split(',').filter((r) => r.trim() !== '').map((r) => {
    const [a, b] = r.trim().replace(/^U\+/i, '').split('-');
    const lo = parseInt(a!, 16);
    return [lo, b === undefined ? lo : parseInt(b, 16)];
  });
const inRanges = (cp: number, rs: [number, number][]) => rs.some(([a, b]) => cp >= a && cp <= b);
const ARABIC = ranges(SCRIPT_RANGES.arabic);
const HEBREW = ranges(SCRIPT_RANGES.hebrew);
const KANA = ranges(SCRIPT_RANGES.kana);
const HANGUL = ranges(SCRIPT_RANGES.hangul);
const HAN = ranges(SCRIPT_RANGES.han);
const NEUTRAL = /^[\p{White_Space}\p{N}\p{P}\p{S}]$/u;
const LATIN = ranges(`${SCRIPT_RANGES.latin}, ${SCRIPT_RANGES.greek}, ${SCRIPT_RANGES.cyrillic}`);

/** The font for one character; han goes with the language of the scene. */
function fontFor(cp: number, han: FontKey): FontKey | null {
  // Spaces, digits and punctuation go with the run they are in.
  if (NEUTRAL.test(String.fromCodePoint(cp))) return null;
  if (inRanges(cp, LATIN)) return 'inter';
  if (inRanges(cp, ARABIC)) return 'arabic';
  if (inRanges(cp, HEBREW)) return 'hebrew';
  if (inRanges(cp, HANGUL) && !inRanges(cp, HAN)) return 'kr';
  if (inRanges(cp, KANA) && !inRanges(cp, HAN)) return 'jp';
  if (inRanges(cp, HAN)) return han;
  return null;
}

/** Runs of one font each; characters any font writes (spaces, digits) stay with the run they are in. */
export function fontRuns(text: string, han: FontKey): { font: FontKey; text: string }[] {
  const out: { font: FontKey; text: string }[] = [];
  for (const ch of text) {
    const f = fontFor(ch.codePointAt(0)!, han);
    const last = out[out.length - 1];
    if (f === null && last) last.text += ch;
    else if (last && last.font === (f ?? 'inter')) last.text += ch;
    else out.push({ font: f ?? 'inter', text: ch });
  }
  return out;
}

const hanFor = (locale: string): FontKey => {
  const lang = locale.toLowerCase().split(/[-_]/)[0];
  return lang === 'zh' ? 'sc' : lang === 'ko' ? 'kr' : 'jp';
};

async function loadFonts(needed: ReadonlySet<FontKey>): Promise<Map<FontKey, ArrayBuffer>> {
  const out = new Map<FontKey, ArrayBuffer>();
  await Promise.all(
    [...needed].map(async (key) => {
      const r = await fetch(new URL(FONT_FILES[key], document.baseURI));
      if (!r.ok) throw new Error(`font ${key}: ${r.status}`);
      out.set(key, await r.arrayBuffer());
    }),
  );
  return out;
}

function textsOf(pages: readonly SheetPage[]): string[] {
  return pages.flatMap((p) => [p.title, p.fiction ?? '', ...p.tables.flatMap((t) => [t.heading, t.note ?? '', ...t.columns, ...t.rows.flat()]), ...p.screens.flatMap((s) => [s.name, s.device])]);
}

const INK = '#1b1e24';
const SOFT = '#4a5160';
const RULE = '#d5dbe8';

export interface Thumbnail {
  /** A duplicated scene has the same screens, by the same ids. */
  sceneId: string;
  deviceId: string;
  screenId: string;
  png: ArrayBuffer;
  width: number;
  height: number;
}

/**
 * Builds the PDF. `lang` is the interface's language (the sheet's words);
 * `thumbnails`, when given, are drawn after the tables, each with its name as
 * alternative text.
 */
export async function sheetPdf(pages: readonly SheetPage[], paper: Paper, lang: string, w: Texts, thumbnails: readonly Thumbnail[] = []): Promise<Blob> {
  const title = pages.length === 1 ? `${w.ex.sheetHeading} · ${pages[0]!.title}` : w.ex.sheetHeading;
  const needed = new Set<FontKey>(['inter']);
  const han = hanFor(pages[0]?.locale ?? lang);
  for (const text of textsOf(pages)) for (const run of fontRuns(text, han)) needed.add(run.font);
  // The same bytes object for every use, so pdfkit opens and embeds each font once.
  const fonts = new Map([...(await loadFonts(needed))].map(([key, data]) => [key, new Uint8Array(data)]));

  const doc = new PDFDocument({
    size: paper,
    margin: 48,
    pdfVersion: '1.7',
    // PDF/UA is in pdfkit 0.21; its published types stop at PDF/A.
    subset: 'PDF/UA' as PDFKit.Mixins.PDFSubsets,
    tagged: true,
    displayTitle: true,
    lang,
    info: { Title: title, Creator: 'simulacrum' },
    autoFirstPage: false,
    // The browser build carries no standard fonts: without this it asks for Helvetica.
    font: fonts.get('inter')! as unknown as string,
  });
  for (const [key, data] of fonts) doc.registerFont(key, data as unknown as ArrayBuffer);
  const chunks: Uint8Array[] = [];
  doc.on('data', (c: Uint8Array) => chunks.push(c));
  const done = new Promise<Blob>((resolve) => doc.on('end', () => resolve(new Blob(chunks as BlobPart[], { type: 'application/pdf' }))));

  const width = () => doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom;

  /** Writes a line of text in runs of the font each script needs. */
  const write = (text: string, size: number, color: string, options: PDFKit.Mixins.TextOptions = {}) => {
    const runs = fontRuns(text, han);
    runs.forEach((run, i) => {
      doc.font(run.font).fontSize(size).fillColor(color).text(run.text, { ...options, continued: i < runs.length - 1 });
    });
    if (runs.length === 0) doc.font('inter').fontSize(size).text('', options);
  };

  const heading = (section: PDFKit.PDFStructureElement, type: 'H1' | 'H2', text: string, size: number, color: string) => {
    section.add(
      doc.struct(type, {}, () => {
        write(text, size, color);
      }),
    );
  };

  const table = (section: PDFKit.PDFStructureElement, t: SheetTable) => {
    if (doc.y > bottom() - 80) doc.addPage();
    heading(section, 'H2', t.heading.toLocaleUpperCase(lang), 9, SOFT);
    doc.moveDown(0.3);
    const total = t.widths.reduce((a, b) => a + b, 0);
    const cells = [t.columns, ...t.rows];
    doc.font('inter').fontSize(8.5);
    // A cell is one text call: one with another script takes that script's font for the whole cell.
    const cell = (text: string, col: number) => {
      const other = fontRuns(text, han).find((r) => r.font !== 'inter');
      return {
        text,
        ...(other ? { font: { src: other.font } } : {}),
        ...(t.mono.includes(col) ? { textOptions: { features: ['tnum' as const] } } : {}),
      };
    };
    // structParent (the tagged table) is in pdfkit 0.21; its published types do not have it yet.
    const options = {
      structParent: section,
      columnStyles: t.widths.map((x) => ({ width: (width() * x) / total })),
      defaultStyle: { border: [0, 0, 0.5, 0], borderColor: RULE, padding: [4, 5], textColor: INK },
      rowStyles: (i: number) => (i === 0 ? { textColor: SOFT, type: 'TH', scope: 'column' } : {}),
      data: cells.map((row) => row.map(cell)),
    };
    doc.table(options as unknown as PDFKit.Mixins.TableOptionsWithData);
    if (t.note) {
      doc.moveDown(0.3);
      section.add(doc.struct('P', {}, () => write(t.note!, 8, SOFT)));
    }
    doc.moveDown(1);
  };

  pages.forEach((page) => {
    doc.addPage();
    const section = doc.struct('Sect');
    doc.addStructure(section);
    heading(section, 'H1', page.title, 16, INK);
    if (page.fiction) {
      doc.moveDown(0.2);
      section.add(doc.struct('P', {}, () => write(page.fiction!, 9, SOFT)));
    }
    doc.moveDown(0.8);
    for (const t of page.tables) table(section, t);

    const mine = thumbnails.filter((th) => th.sceneId === page.sceneId && page.screens.some((s) => s.deviceId === th.deviceId && s.screenId === th.screenId));
    if (mine.length > 0) {
      if (doc.y > bottom() - 160) doc.addPage();
      heading(section, 'H2', w.ex.h.screens.toLocaleUpperCase(lang), 9, SOFT);
      doc.moveDown(0.5);
      const boxH = 150;
      const gap = 14;
      let x = doc.page.margins.left;
      let y = doc.y;
      for (const th of mine) {
        const s = page.screens.find((q) => q.deviceId === th.deviceId && q.screenId === th.screenId)!;
        const boxW = (boxH * th.width) / th.height;
        if (x + boxW > doc.page.margins.left + width()) {
          x = doc.page.margins.left;
          y += boxH + 34;
        }
        if (y + boxH + 30 > bottom()) {
          doc.addPage();
          x = doc.page.margins.left;
          y = doc.y;
        }
        const label = `${s.name} · ${s.device}`;
        section.add(doc.struct('Figure', { alt: label }, () => doc.image(th.png, x, y, { height: boxH })));
        doc.x = x;
        doc.y = y + boxH + 4;
        section.add(doc.struct('P', {}, () => write(label, 7.5, SOFT, { width: Math.max(boxW, 60), lineBreak: true })));
        x += Math.max(boxW, 60) + gap;
      }
      doc.x = doc.page.margins.left;
      doc.y = y + boxH + 34;
    }
    section.end();
  });

  doc.end();
  return done;
}
