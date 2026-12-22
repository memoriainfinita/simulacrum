// SPDX-License-Identifier: GPL-3.0-or-later
// "Unirse a una escena" on the device that joins (boards O, F, M6): the offer
// comes in the address (read by the system's camera), or read here with the
// camera, or pasted; then "Como actor" or "Como operador"; the answer is shown
// as a QR and a code for the central; once the central takes it, the link is
// open and this page stays with it (a reload would lose it).
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.ts';
import { browserClock } from '../ports/clock.ts';
import { copyText } from '../system/clipboard.ts';
import { decodeDescription, type Description } from '../net/pairingCode.ts';
import { PeerSession, type Role } from '../net/peer.ts';
import { QrCode, QrScanner } from '../net/qr.tsx';
import { answerOffer, comeBack, LinkFailed, type LinkError, type PendingAnswer } from '../net/rtc.ts';
import { forgetReturn, type ReturnRecord } from '../net/rejoin.ts';
import { sendLocalAnswer } from '../net/localPair.ts';
import { usePhone } from '../system/usePhone.ts';
import { JoinedActor } from '../net/joinedActor.ts';
import { ActorPrepare } from './Prepare.tsx';
import { JoinedOperator } from '../net/joinedOperator.ts';
import { OperatorView } from './OperatorView.tsx';
import { AnswerProblemNotice, AnswerWaiting, isAnswerProblem, type AnswerProblem } from './answerWait.tsx';
import type { BecomeCentral } from '../net/handoff.ts';

type JoinRole = Exclude<Role, 'central'>;

/** Without a link after this long, the device may come back with Reemparejar (the standby keeps trying meanwhile). */
const REJOIN_SLOW_MS = 10_000;

type Step =
  | { step: 'rejoining'; slow: boolean }
  | { step: 'enter'; role: JoinRole | null }
  | { step: 'role'; offer: Description }
  | { step: 'answering'; offer: Description; role: JoinRole }
  | { step: 'answer'; pending: PendingAnswer; role: JoinRole; offer: Description; since: number }
  | { step: 'connected'; session: PeerSession; actor: JoinedActor | null; operator: JoinedOperator | null }
  | { step: 'problem'; reason: AnswerProblem; offer: Description; role: JoinRole; firefox: boolean }
  | { step: 'failed'; reason: LinkError | 'lost' };

/** Reads an offer code, or says why it is not one. */
export async function readOffer(text: string): Promise<{ offer: Description } | { error: string }> {
  const d = await decodeDescription(text);
  if (d.status === 'invalid') return { error: t.net.invalidCode };
  if (d.status === 'newer') return { error: t.net.newerCode };
  if (d.description.type !== 'offer') return { error: t.net.notOffer };
  return { offer: d.description };
}

/** The code field with "Leer QR" and "Pegar", shared by Inicio and this page. */
export function OfferField({ onOffer, autofocus }: { onOffer: (offer: Description, code: string) => void; autofocus?: boolean }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const take = async (text: string) => {
    setCode(text);
    setCamera(false);
    const r = await readOffer(text);
    if ('error' in r) setError(r.error);
    else {
      setError(null);
      onOffer(r.offer, text);
    }
  };
  return (
    <div class="sim-offer-field">
      <label class="sim-field">
        <span>{t.net.offerCode}</span>
        <input
          class="sim-mono"
          value={code}
          autocomplete="off"
          spellcheck={false}
          autofocus={autofocus}
          onInput={(e) => setCode(e.currentTarget.value)}
          onChange={(e) => e.currentTarget.value.trim() && void take(e.currentTarget.value)}
        />
      </label>
      <div class="sim-row">
        <button type="button" class="sim-button" aria-pressed={camera} onClick={() => setCamera(!camera)}>
          {camera ? t.net.stopCamera : t.net.readQr}
        </button>
        <button
          type="button"
          class="sim-button"
          onClick={() =>
            void navigator.clipboard.readText().then(
              (text) => void take(text),
              () => setError(t.net.pasteDenied),
            )
          }
        >
          {t.net.paste}
        </button>
      </div>
      {camera && <QrScanner onCode={(text) => void take(text)} onProblem={(p) => (setCamera(false), setError(t.net.camera[p]))} />}
      {error && (
        <p role="alert" class="sim-notice">
          {error}
        </p>
      )}
    </div>
  );
}

export function JoinPage({
  initialCode,
  initialRole,
  muted = false,
  local = false,
  becomeCentral,
  rejoin = null,
}: {
  initialCode: string | null;
  initialRole: JoinRole | null;
  muted?: boolean;
  local?: boolean;
  becomeCentral?: BecomeCentral;
  /** Reopened after leaving a simulation by accident: back to it (net/rejoin.ts). */
  rejoin?: ReturnRecord | null;
}) {
  const phone = usePhone();
  const [step, setStep] = useState<Step>(rejoin?.key ? { step: 'rejoining', slow: false } : { step: 'enter', role: rejoin ? 'actor' : initialRole });
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answer = async (offer: Description, role: JoinRole) => {
    setStep({ step: 'answering', offer, role });
    let firefox = false;
    try {
      const pending = await answerOffer(offer);
      firefox = pending.firefox;
      setStep({ step: 'answer', pending, role, offer, since: Date.now() });
      // An output window opened by the central (board AI): the answer goes straight back to it.
      if (local && initialCode) sendLocalAnswer(initialCode, pending.code);
      const link = await pending.link;
      connected(new PeerSession(link, role, browserClock), role);
    } catch (e) {
      const reason = e instanceof LinkFailed ? e.reason : 'unreachable';
      if (reason === 'cancelled') setStep({ step: 'enter', role });
      // The dead answer leaves the screen at once: pasted on the central, it would spend the offer for nothing.
      else if (isAnswerProblem(reason)) setStep({ step: 'problem', reason, offer, role, firefox });
      else setStep({ step: 'failed', reason });
    }
  };

  const connected = (session: PeerSession, role: JoinRole) => {
    // Before anything can arrive: the central sends the roster as soon as it hears the hello.
    const actor = role === 'actor' ? new JoinedActor(session) : null;
    const operator = role === 'operator' ? new JoinedOperator(session) : null;
    if (import.meta.env.DEV) Object.assign(globalThis, operator ? { simOperator: operator } : { simActor: actor });
    // Neither leaves without the central (board AV): the actor keeps its flow, the operator may take control.
    setStep({ step: 'connected', session, actor, operator });
  };

  // Coming back on the central's standby connection, without a QR; Reemparejar if it does not answer.
  const back = useRef<PendingAnswer | null>(null);
  useEffect(() => {
    if (!rejoin?.key) return;
    let live = true;
    const slow = setTimeout(() => live && setStep((s) => (s.step === 'rejoining' ? { step: 'rejoining', slow: true } : s)), REJOIN_SLOW_MS);
    void comeBack(rejoin.key).then(
      (pending) => {
        back.current = pending;
        return pending.link.then((link) => {
          if (!live) return link.close();
          clearTimeout(slow);
          connected(new PeerSession(link, 'actor', browserClock), 'actor');
        });
      },
      () => live && setStep({ step: 'enter', role: 'actor' }),
    ).catch(() => {});
    return () => {
      live = false;
      clearTimeout(slow);
    };
  }, []);
  const rePairInstead = () => {
    back.current?.cancel();
    setStep({ step: 'enter', role: 'actor' });
  };

  const gotOffer = (offer: Description, role: JoinRole | null) => (role ? void answer(offer, role) : setStep({ step: 'role', offer }));

  useEffect(() => {
    if (!initialCode) return;
    // The offer is used once: a reload must not answer it again.
    history.replaceState(null, '', location.pathname + location.search);
    void readOffer(initialCode).then((r) => ('error' in r ? setError(r.error) : gotOffer(r.offer, initialRole)));
  }, []);

  return (
    <main class="sim-join" data-phone={phone ? '' : undefined}>
      <header class="sim-join-head">
        {/* Going to Inicio is leaving on purpose: nothing to come back to on reopening. */}
        <a class="sim-button" href="./" onClick={(e) => {
          if (!rejoin) return;
          e.preventDefault();
          void forgetReturn().then(() => location.assign('./'));
        }}>
          {t.proj.home}
        </a>
        <h1>{rejoin && step.step !== 'connected' ? t.rejoin.title : step.step === 'answer' ? t.net.newDevice : t.net.joinTitle}</h1>
      </header>
      {error && (
        <p role="alert" class="sim-notice">
          {error}
        </p>
      )}
      {step.step === 'rejoining' && rejoin && (
        <section class="sim-join-body" data-rejoining>
          <p role="status">{t.rejoin.coming(rejoin.deviceName)}</p>
          {step.slow && (
            <div class="sim-notice" data-rejoin-slow>
              <p>{t.rejoin.slow}</p>
              <button type="button" class="sim-button sim-primary" onClick={rePairInstead}>
                {t.rejoin.rePair}
              </button>
            </div>
          )}
        </section>
      )}
      {step.step === 'enter' && rejoin && (
        <p class="sim-notice" data-rejoin-repair>
          {t.rejoin.readCode(rejoin.deviceName)}
        </p>
      )}
      {step.step === 'enter' && (
        <section class="sim-join-body">
          <OfferField autofocus onOffer={(offer) => gotOffer(offer, step.role)} />
        </section>
      )}
      {step.step === 'role' && (
        <section class="sim-join-body sim-join-roles">
          <button type="button" class="sim-button sim-primary" onClick={() => void answer(step.offer, 'actor')}>
            {t.net.asActor}
          </button>
          <button type="button" class="sim-button" onClick={() => void answer(step.offer, 'operator')}>
            {t.net.asOperator}
          </button>
        </section>
      )}
      {step.step === 'answering' && <p class="sim-muted-text">{t.net.making}</p>}
      {step.step === 'answer' && (
        <section class="sim-join-body sim-join-answer">
          <QrCode text={step.pending.code} label={t.net.answerQr} />
          <output class="sim-mono sim-pair-code" data-code={step.pending.code}>
            {step.pending.code}
          </output>
          <AnswerWaiting pending={step.pending} since={step.since} />
          <div class="sim-row">
            <button
              type="button"
              class="sim-button"
              onClick={() =>
                void copyText(step.pending.code).then((ok) => {
                  setCopied(ok);
                  if (ok) setTimeout(() => setCopied(false), 1500);
                })
              }
            >
              {copied ? t.net.copied : t.net.copyCode}
            </button>
            <button type="button" class="sim-button" onClick={() => step.pending.cancel()}>
              {t.net.cancel}
            </button>
          </div>
        </section>
      )}
      {step.step === 'connected' && <Connected session={step.session} actor={step.actor} operator={step.operator} muted={muted} becomeCentral={becomeCentral} rejoinDevice={rejoin?.deviceId ?? null} />}
      {step.step === 'problem' && (
        <section class="sim-join-body">
          <AnswerProblemNotice
            reason={step.reason}
            firefox={step.firefox}
            onNewAnswer={() => void answer(step.offer, step.role)}
            onOtherCode={() => setStep({ step: 'enter', role: step.role })}
          />
        </section>
      )}
      {step.step === 'failed' && (
        <section class="sim-join-body">
          <p role="alert" class="sim-notice">
            {step.reason === 'lost' ? t.net.lost : t.net.reasons[step.reason]}
          </p>
          <button type="button" class="sim-button" onClick={() => setStep({ step: 'enter', role: null })}>
            {t.net.startAgain}
          </button>
        </section>
      )}
    </main>
  );
}

function Connected({
  session: first,
  actor,
  operator,
  muted,
  becomeCentral,
  rejoinDevice,
}: {
  session: PeerSession;
  actor: JoinedActor | null;
  operator: JoinedOperator | null;
  muted: boolean;
  becomeCentral?: BecomeCentral | undefined;
  rejoinDevice: string | null;
}) {
  // Without the central the actor goes on where it is; Preparar keeps its place in the tree, so nothing restarts.
  const session = actor ? actor.central.current.value : operator ? operator.central.current.value : first;
  const remote = session?.remote.value;
  const est = session?.estimate.value;
  const compat = session?.compat.value;
  const name = remote?.name ?? '…';
  return (
    <section class="sim-join-body" data-connected={session ? '' : undefined} data-lost={session ? undefined : ''}>
      {session ? (
        <p role="status" class="sim-join-status">
          <span class="sim-peer-dot" aria-hidden="true" data-state="open" />
          {t.net.connectedTo(name)}
          {est && <span class="sim-mono sim-muted-text"> · {t.net.ms(Math.max(1, Math.round(est.rttUs / 1000)))}</span>}
        </p>
      ) : (
        // The operator's own view says who takes control (board AV).
        !operator && (
          <p role="alert" class="sim-notice">
            {t.net.lostCentral}
          </p>
        )
      )}
      {compat?.status === 'appDiffers' && <p class="sim-notice">{t.net.appDiffers(name)}</p>}
      {compat?.status === 'localMustUpdate' && (
        <p role="alert" class="sim-notice">
          {t.net.localMustUpdate(name)}
        </p>
      )}
      {actor && compat?.status !== 'localMustUpdate' && <ActorPrepare actor={actor} muted={muted} rejoin={rejoinDevice} />}
      {operator && compat?.status !== 'localMustUpdate' && <OperatorView op={operator} becomeCentral={becomeCentral} />}
    </section>
  );
}
