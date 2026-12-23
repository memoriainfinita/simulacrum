// SPDX-License-Identifier: GPL-3.0-or-later
// The operator on another device (boards E, R): the scene clock with
// Iniciar, Parar and Reiniciar on top, and the same panel as the editor's,
// fed from the central. Narrow, the panel stacks (board R). Without the
// central, the first operator paired that is still here may take control,
// and the others wait for it (board AV).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { t } from '../i18n.ts';
import { Operator } from '../editor/OperatorPanel.tsx';
import { clockTime } from '../editor/words.ts';
import type { BecomeCentral } from '../net/handoff.ts';
import type { JoinedOperator } from '../net/joinedOperator.ts';
import { useScreenAwake } from '../system/useScreenAwake.ts';
import { usePhone } from '../system/usePhone.ts';

export function OperatorView({ op, becomeCentral }: { op: JoinedOperator; becomeCentral?: BecomeCentral | undefined }) {
  const source = useMemo(() => op.source(), [op]);
  const project = op.project.value;
  const state = op.state.value;
  const receiving = op.receiving.value;
  const copied = op.copied.value;
  const central = op.central.current.value;
  const linked = central !== null;
  const centralName = central?.remote.value?.name ?? '…';
  const takeover = op.takeover.value;
  const followed = op.mesh.followed.value !== null;
  const demoted = state?.formerCentral === op.self;
  const [waiting, setWaiting] = useState(false);
  const [taking, setTaking] = useState(false);
  const [, setBeat] = useState(0);
  const running = state?.clock.running ?? false;
  // The take's planned length beside the clock, and the time in amber once past it (boards E, R; 2026-11-26).
  const take = state?.takeId ? project?.scenes.find((s) => s.id === state.sceneId)?.takes.find((x) => x.id === state.takeId) : undefined;
  // The time shown moves while the clock runs.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setBeat((n) => n + 1), 250);
    return () => clearInterval(timer);
  }, [running]);
  const [failed, setFailed] = useState(false);
  const { awake, retry: retryAwake } = useScreenAwake();
  const phone = usePhone();
  useEffect(() => {
    if (takeover.kind !== 'canTakeOver') setWaiting(false);
  }, [takeover.kind]);
  // The editor's code is here before it is needed: the wifi on set may have no internet.
  useEffect(() => {
    if (project) void becomeCentral?.prepare().catch(() => {});
  }, [project !== null]);
  const takeControl = () => {
    if (!becomeCentral) return;
    setTaking(true);
    setFailed(false);
    becomeCentral.become(() => op.takeOver()).catch(() => {
      setTaking(false);
      setFailed(true);
    });
  };
  return (
    <div class="sim-op-view" data-operator="">
      {takeover.kind === 'canTakeOver' && !waiting && (
        <div role="alertdialog" aria-labelledby="sim-op-lost" class="sim-notice sim-op-lost" data-takeover="">
          <b id="sim-op-lost">{t.operatorPanel.lostTitle}</b>
          <p>{t.operatorPanel.lostCanTake}</p>
          <div class="sim-row">
            <button type="button" class="sim-button" onClick={() => setWaiting(true)}>
              {t.operatorPanel.wait}
            </button>
            <button type="button" class="sim-button sim-primary" disabled={taking || !becomeCentral} onClick={takeControl}>
              {t.operatorPanel.takeControl}
            </button>
          </div>
        </div>
      )}
      {takeover.kind === 'canTakeOver' && waiting && (
        <p role="status" class="sim-notice sim-op-lost">
          {t.operatorPanel.lostTitle}.{' '}
          <button type="button" class="sim-button sim-primary" disabled={taking || !becomeCentral} onClick={takeControl}>
            {t.operatorPanel.takeControl}
          </button>
        </p>
      )}
      {awake === false && (
        <div role="status" class="sim-notice sim-op-awake" data-may-turn-off="">
          <p>{t.operatorPanel.mayTurnOff}</p>
          {!phone && <p class="sim-muted-text">{/Windows/.test(navigator.userAgent) ? t.operatorPanel.powerWindows : t.operatorPanel.powerDesktop}</p>}
          <button type="button" class="sim-button" onClick={retryAwake}>
            {t.operatorPanel.retry}
          </button>
        </div>
      )}
      {failed && (
        <p role="alert" class="sim-notice">
          {t.operatorPanel.takeFailed}
        </p>
      )}
      {takeover.kind === 'waiting' && (
        <p role="status" class="sim-notice sim-op-lost" data-waiting-for={takeover.name}>
          {t.operatorPanel.lostTitle}. {t.operatorPanel.waitingFor(takeover.name)}
        </p>
      )}
      {linked && (demoted || followed) && (
        <p role="status" class="sim-notice" data-new-central="">
          {demoted ? t.operatorPanel.demoted(centralName) : t.operatorPanel.nowCentral(centralName)}
        </p>
      )}
      {copied && (
        <div role="alertdialog" aria-labelledby="sim-op-copied" class="sim-notice sim-op-copied">
          <b id="sim-op-copied">{t.operatorPanel.copiedTitle}</b>
          <p>{t.operatorPanel.copied(copied.name, copied.central)}</p>
          <div class="sim-row">
            <a class="sim-button" href={`./?editor&project=${encodeURIComponent(copied.id)}`} target="_blank" rel="noopener">
              {t.operatorPanel.openCopy}
            </a>
            <button type="button" class="sim-button sim-primary" onClick={() => (op.copied.value = null)}>
              {t.operatorPanel.understood}
            </button>
          </div>
        </div>
      )}
      <div class="sim-op-clock" role="group" aria-label={t.operatorPanel.sceneClock}>
        {(() => {
          const now = op.sceneNow();
          const over = take?.durationUs !== undefined && now > take.durationUs;
          return (
            <span class={`sim-mono sim-op-time${over ? ' sim-op-over' : ''}`} title={over ? t.tl.overrun : undefined} data-over={over || undefined}>
              <span data-scene-time>{clockTime(now)}</span>
              {take?.durationUs !== undefined && <span class="sim-tl-dim"> / {clockTime(take.durationUs)}</span>}
            </span>
          );
        })()}
        <button type="button" class="sim-button sim-primary" disabled={!linked || running || !state?.sceneId} onClick={() => op.clock('start')}>
          {t.operatorPanel.start}
        </button>
        <button type="button" class="sim-button" disabled={!linked || !running} onClick={() => op.clock('pause')}>
          {t.operatorPanel.pause}
        </button>
        <button type="button" class="sim-button" disabled={!linked || !state?.sceneId} onClick={() => op.clock('reset')}>
          {t.operatorPanel.restart}
        </button>
      </div>
      {project ? (
        <Operator source={source} />
      ) : (
        <p class="sim-muted-text" aria-busy="true">
          {t.operatorPanel.waitingProject}
          {receiving && receiving.total > 0 && ` ${Math.round((receiving.sent / receiving.total) * 100)} %`}
        </p>
      )}
    </div>
  );
}
