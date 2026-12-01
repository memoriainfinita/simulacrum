// SPDX-License-Identifier: GPL-3.0-or-later
// A project that does not open (board U): of a later format (this version of
// the app does not know it: look for an update), broken, or gone. Never saved
// over; its backups can be opened as a project of their own.
import { useEffect, useState } from 'preact/hooks';
import { t } from '../i18n.ts';
import { listBackups, recoverBackup, type BackupInfo } from '../ports/projects.ts';
import { checkForUpdate } from '../sw/register.ts';
import { pendingUpdate } from '../sw/pending.ts';

export type CannotOpenReason = { code: 'notFound' } | { code: 'newer'; version: number } | { code: 'invalid'; projectId: string; detail: string };

export function CannotOpen({ reason }: { reason: CannotOpenReason }) {
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [checked, setChecked] = useState<'idle' | 'checking' | 'none' | 'unavailable'>('idle');
  useEffect(() => {
    if (reason.code === 'invalid') void listBackups(reason.projectId).then(setBackups, () => {});
  }, []);
  const check = async () => {
    setChecked('checking');
    const r = await checkForUpdate();
    setChecked(r === 'unavailable' ? 'unavailable' : 'none');
  };
  const apply = pendingUpdate.value;
  return (
    <main class="sim-home sim-cannot-open">
      <h1>{reason.code === 'newer' ? t.proj.newerHeading : reason.code === 'invalid' ? t.proj.invalidHeading : t.proj.notFoundHeading}</h1>
      <p>{reason.code === 'newer' ? t.proj.newerText(reason.version) : reason.code === 'invalid' ? t.proj.invalidText : t.proj.notFoundText}</p>
      {reason.code === 'invalid' && (
        <details>
          <summary>{t.proj.details}</summary>
          <pre class="sim-mono">{reason.detail}</pre>
        </details>
      )}
      {reason.code === 'invalid' && backups.length > 0 && (
        <section>
          <h2>{t.proj.backupsHeading}</h2>
          <ul class="sim-backup-list">
            {backups.map((b) => (
              <li key={b.key}>
                <span>{new Date(b.at).toLocaleString()}</span>
                <button type="button" class="sim-button" onClick={() => void recoverBackup(reason.projectId, b.key, t.proj.recoveredName).then((id) => location.assign(`?editor&project=${id}`))}>
                  {t.proj.recover}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div class="sim-row">
        {reason.code === 'newer' &&
          (apply ? (
            <button type="button" class="sim-button sim-primary" onClick={apply}>
              {t.proj.updateNow}
            </button>
          ) : (
            <button type="button" class="sim-button sim-primary" disabled={checked === 'checking'} onClick={() => void check()}>
              {t.proj.checkUpdate}
            </button>
          ))}
        <a class="sim-button" href="./">
          {t.proj.home}
        </a>
      </div>
      {checked === 'none' && !apply && <p role="status">{t.proj.noUpdate}</p>}
      {checked === 'unavailable' && <p role="status">{t.proj.updateUnavailable}</p>}
    </main>
  );
}
