// SPDX-License-Identifier: GPL-3.0-or-later
// Bringing .simulacrum files in, one or several, and what to say about each.
import { t } from '../i18n.ts';
import { exportProject, importArchive, type Imported } from '../ports/projects.ts';
import { exportName } from '../ports/projectRules.ts';
import { download, outOfSpace } from '../ports/files.ts';

export interface ImportReport {
  file: string;
  result: Imported | { status: 'noSpace' };
}

/** Why something with a project could not be done. */
export const failure = (e: unknown): string => (outOfSpace(e) ? t.proj.noSpace : t.proj.failed);

export async function importFiles(files: readonly File[]): Promise<ImportReport[]> {
  const out: ImportReport[] = [];
  for (const file of files) {
    let result: ImportReport['result'];
    try {
      result = await importArchive(file);
    } catch (e) {
      result = outOfSpace(e) ? { status: 'noSpace' } : { status: 'invalid', detail: e instanceof Error ? e.message : String(e) };
    }
    out.push({ file: file.name, result });
  }
  return out;
}

/** One line per file: what came in and how, or why not. */
export function describeImport(r: ImportReport): string {
  const x = r.result;
  switch (x.status) {
    case 'ok': {
      const parts = [x.copied ? t.home.importedCopy(x.name) : t.home.imported(x.name)];
      if (x.migratedFrom !== undefined) parts.push(t.proj.migrated(x.migratedFrom));
      if (x.missing.length > 0) parts.push(t.home.importMissing(x.missing));
      if (x.unreadablePacks.length > 0) parts.push(t.home.importUnreadablePacks(x.unreadablePacks));
      return parts.join(' ');
    }
    case 'newer':
      return t.home.importNewer(r.file, x.version);
    case 'notArchive':
      return t.home.importNotArchive(r.file);
    case 'invalid':
      return t.home.importInvalid(r.file);
    case 'noSpace':
      return t.home.importNoSpace(r.file);
  }
}

/** Exports a project and hands the file over. Returns the media left out, if any. */
export async function exportToFile(id: string): Promise<string[]> {
  const { blob, name, missing } = await exportProject(id);
  download(blob, exportName(name, t.home.untitled));
  return missing;
}
