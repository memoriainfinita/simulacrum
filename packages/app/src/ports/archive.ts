// SPDX-License-Identifier: GPL-3.0-or-later
// The .simulacrum file: a ZIP with project.json (readable, deflated), the
// media under assets/ (stored as they are), the take logs under logs/ and,
// from block 13, the project's own systems under systems/. It is how a project
// leaves this browser and comes into another; the trash stays behind.
import { loadProject, type Notice, type Project } from '@simulacrum/core';
import type { MediaStore } from './mediaFiles.ts';
import { archivePath, liveTakeIds, logOfTakes, mediaFiles, missingMedia } from './projectRules.ts';
import { readZip, writeZip, ZipError, type ZipEntry, type ZipInput } from './zip.ts';

export interface BuiltArchive {
  blob: Blob;
  /** Files of media the browser does not have: the archive goes without them. */
  missing: string[];
}

export async function buildArchive(project: Project, files: Pick<MediaStore, 'read'>, logs: readonly File[], zipOptions = {}): Promise<BuiltArchive> {
  const json = JSON.stringify({ ...project, trash: [] }, null, 2);
  const inputs: ZipInput[] = [{ path: 'project.json', data: new Blob([json], { type: 'application/json' }), compress: true }];
  const missing: string[] = [];
  for (const path of mediaFiles(project)) {
    const file = await files.read(path).catch(() => null);
    if (file) inputs.push({ path, data: file, compress: false, modified: file.lastModified });
    else missing.push(path);
  }
  const takes = liveTakeIds(project);
  for (const log of logs) if (logOfTakes(log.name, takes)) inputs.push({ path: `logs/${log.name}`, data: log, compress: true, modified: log.lastModified });
  return { blob: await writeZip(inputs, zipOptions), missing };
}

export type OpenedArchive =
  | { status: 'notArchive' }
  | { status: 'newer'; version: number }
  | { status: 'invalid'; detail: string }
  | {
      status: 'ok';
      project: Project;
      migratedFrom?: number;
      notices: Notice[];
      /** The files of the project's media that the archive carries. */
      assets: ZipEntry[];
      logs: ZipEntry[];
      /** Names of media whose file is not in the archive. */
      missing: string[];
    };

/** Reads an archive without writing anything: what it holds, and whether it can be opened here. */
export async function openArchive(blob: Blob): Promise<OpenedArchive> {
  let entries: ZipEntry[];
  try {
    entries = await readZip(blob);
  } catch (e) {
    if (e instanceof ZipError && (e.code === 'notZip' || e.code === 'corrupt')) return { status: 'notArchive' };
    return { status: 'invalid', detail: e instanceof Error ? e.message : String(e) };
  }
  const main = entries.find((e) => archivePath(e.path) === 'project');
  if (!main) return { status: 'notArchive' };
  let doc: unknown;
  try {
    doc = JSON.parse(await (await main.read()).text());
  } catch (e) {
    return { status: 'invalid', detail: e instanceof Error ? e.message : String(e) };
  }
  const loaded = loadProject(doc);
  if (loaded.status === 'newer') return { status: 'newer', version: loaded.version };
  if (loaded.status === 'invalid') return { status: 'invalid', detail: loaded.issues.map((i) => `${i.path}: ${i.message}`).join('; ') };
  const project = loaded.value;
  const used = new Set(mediaFiles(project));
  const assets = entries.filter((e) => archivePath(e.path) === 'asset' && used.has(e.path));
  const logs = entries.filter((e) => archivePath(e.path) === 'log');
  const result: OpenedArchive = { status: 'ok', project, notices: loaded.notices, assets, logs, missing: missingMedia(project, new Set(assets.map((a) => a.path))) };
  if (loaded.migratedFrom !== undefined) result.migratedFrom = loaded.migratedFrom;
  return result;
}
