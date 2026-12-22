// SPDX-License-Identifier: GPL-3.0-or-later
// The joining device while its answer waits for the central, and when it no
// longer can (design of 2026-12-22, docs/captura-2026-12-22.md). Each notice
// says only what ICE showed (net/linkDiagnosis.ts); none blames the wifi.
import { useEffect, useState } from 'preact/hooks';
import { t } from '../i18n.ts';
import type { LinkError, PendingAnswer } from '../net/rtc.ts';

/** The causes a joining device tells with its own notice. */
export type AnswerProblem = Extract<LinkError, 'expired' | 'centralGone' | 'unreachable'>;

export const isAnswerProblem = (r: LinkError): r is AnswerProblem => r === 'expired' || r === 'centralGone' || r === 'unreachable';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** The time waited and, once the central has answered a check, that it has seen this device. */
export function AnswerWaiting({ pending, since }: { pending: PendingAnswer; since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      {/* Not a live region: a screen reader would read it every second. */}
      <p class="sim-muted-text sim-answer-wait" data-waiting>
        {t.net.waitingCentral(clock(Math.max(0, Math.floor((now - since) / 1000))))}
      </p>
      <p role="status" class="sim-muted-text" data-seen={pending.evidence.value.seen ? '' : undefined}>
        {pending.evidence.value.seen ? t.net.seenByCentral : ''}
      </p>
    </>
  );
}

/** The answer is gone: why, as far as is known, and how to try again. "Nueva respuesta" only while the offer may still be open. */
export function AnswerProblemNotice({ reason, firefox, onNewAnswer, onOtherCode }: { reason: AnswerProblem; firefox: boolean; onNewAnswer: () => void; onOtherCode: () => void }) {
  const gone = reason === 'centralGone';
  const title = reason === 'expired' ? t.net.expiredTitle : gone ? t.net.goneTitle : t.net.unreachableTitle;
  const text = reason === 'expired' ? t.net.expiredText : gone ? t.net.goneText : t.net.joinUnreachableText;
  return (
    <div role="alertdialog" aria-labelledby="sim-answer-problem" aria-describedby="sim-answer-problem-text" class="sim-notice" data-problem={reason}>
      <b id="sim-answer-problem">{title}</b>
      <p id="sim-answer-problem-text">{text}</p>
      {reason === 'expired' && firefox && <p>{t.net.firefoxNote}</p>}
      {!gone && <p>{t.net.spentNote}</p>}
      <div class="sim-row">
        {!gone && (
          <button type="button" class="sim-button sim-primary" onClick={onNewAnswer}>
            {t.net.newAnswer}
          </button>
        )}
        <button type="button" class={gone ? 'sim-button sim-primary' : 'sim-button'} onClick={onOtherCode}>
          {t.net.otherCode}
        </button>
      </div>
    </div>
  );
}
