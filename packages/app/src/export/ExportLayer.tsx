// SPDX-License-Identifier: GPL-3.0-or-later
// Where the export views open over the editor, from the Project menu or from
// an attempt in Tomas. They are loaded when first asked for: pdfkit,
// Mediabunny and the rest stay out of the editor's start.
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import type { EditorContext } from '../editor/panels.tsx';
import type { VideoRequest } from './ExportView.tsx';

export type ExportRequest = { kind: 'video'; video: VideoRequest } | { kind: 'sheet' };

export const exportRequest = signal<ExportRequest | null>(null);

type Views = { ExportView: typeof import('./ExportView.tsx').ExportView; SheetDialog: typeof import('./SheetDialog.tsx').SheetDialog };

export function ExportLayer({ ctx }: { ctx: EditorContext }) {
  const request = exportRequest.value;
  const [views, setViews] = useState<Views | null>(null);
  useEffect(() => {
    if (!request || views) return;
    void Promise.all([import('./ExportView.tsx'), import('./SheetDialog.tsx')]).then(([a, b]) => setViews({ ExportView: a.ExportView, SheetDialog: b.SheetDialog }));
  }, [request]);
  if (!request || !views) return null;
  const close = () => (exportRequest.value = null);
  return request.kind === 'video' ? <views.ExportView ctx={ctx} request={request.video} onClose={close} /> : <views.SheetDialog ctx={ctx} onClose={close} />;
}
