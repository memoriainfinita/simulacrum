// SPDX-License-Identifier: GPL-3.0-or-later
// "Unirse a una escena" on the device that joins (boards O, F, M6): the offer
// comes in the address (read by the system's camera), or read here with the
// camera, or pasted; then "Como actor" or "Como operador"; the answer is shown
// as a QR and a code for the central; once the central takes it, the link is
// open and this page stays with it (a reload would lose it).
import { useEffect, useState } from 'preact/hooks';
import { t } from '../i18n.ts';
import { browserClock } from '../ports/clock.ts';
import { copyText } from '../system/clipboard.ts';
import { decodeDescription, type Description } from '../net/pairingCode.ts';
import { PeerSession, type Role } from '../net/peer.ts';
import { QrCode, QrScanner } from '../net/qr.tsx';
import { answerOffer, LinkFailed, type LinkError, type PendingAnswer } from '../net/rtc.ts';
import { sendLocalAnswer } from '../net/localPair.ts';
import { usePhone } from '../system/usePhone.ts';
import { JoinedActor } from '../net/joinedActor.ts';
import { ActorPrepare } from './Prepare.tsx';
import { JoinedOperator } from '../net/joinedOperator.ts';
import { OperatorView } from './OperatorView.tsx';
import type { BecomeCentral } from '../net/handoff.ts';

type JoinRole = Exclude<Role, 'central'>;

type Step =
  | { step: 'enter'; role: JoinRole | null }
  | { step: 'role'; offer: Description }
  | { step: 'answering'; offer: Description; role: JoinRole }
  | { step: 'answer'; pending: PendingAnswer; role: JoinRole }
  | { step: 'connected'; session: PeerSession; actor: JoinedActor | null; operator: JoinedOperator | null }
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

export function JoinPage({ initialCode, initialRole, muted = false, local = false, becomeCentral }: { initialCode: string | null; initialRole: JoinRole | null; muted?: boolean; local?: boolean; becomeCentral?: BecomeCentral }) {
  const phone = usePhone();
  const [step, setStep] = useState<Step>({ step: 'enter', role: initialRole });
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => setDismissed(false), [step.step]);

  const answer = async (offer: Description, role: JoinRole) => {
    setStep({ step: 'answering', offer, role });
    try {
      const pending = await answerOffer(offer);
      setStep({ step: 'answer', pending, role });
      // An output window opened by the central (board AI): the answer goes straight back to it.
      if (local && initialCode) sendLocalAnswer(initialCode, pending.code);
      const link = await pending.link;
      const session = new PeerSession(link, role, browserClock);
      // Before anything can arrive: the central sends the roster as soon as it hears the hello.
      const actor = role === 'actor' ? new JoinedActor(session) : null;
      const operator = role === 'operator' ? new JoinedOperator(session) : null;
      if (import.meta.env.DEV) Object.assign(globalThis, operator ? { simOperator: operator } : { simActor: actor });
      // Neither leaves without the central (board AV): the actor keeps its flow, the operator may take control.
      setStep({ step: 'connected', session, actor, operator });
    } catch (e) {
      const reason = e instanceof LinkFailed ? e.reason : 'unreachable';
      if (reason === 'cancelled') setStep({ step: 'enter', role });
      else setStep({ step: 'failed', reason });
    }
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
        <a class="sim-button" href="./">
          {t.proj.home}
        </a>
        <h1>{step.step === 'answer' ? t.net.newDevice : t.net.joinTitle}</h1>
      </header>
      {error && (
        <p role="alert" class="sim-notice">
          {error}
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
      {step.step === 'connected' && <Connected session={step.session} actor={step.actor} operator={step.operator} muted={muted} becomeCentral={becomeCentral} />}
      {step.step === 'failed' && step.reason === 'unreachable' && !dismissed && (
        <section class="sim-join-body">
          <div role="alertdialog" aria-labelledby="sim-join-problem" class="sim-notice" data-problem="unreachable">
            <b id="sim-join-problem">{t.net.unreachableTitle}</b>
            <p>{t.net.unreachableText}</p>
            <div class="sim-row">
              {/* The offer used is gone: the central shows a new one to read. */}
              <button type="button" class="sim-button" onClick={() => setStep({ step: 'enter', role: null })}>
                {t.net.retry}
              </button>
              <button type="button" class="sim-button sim-primary" onClick={() => setDismissed(true)}>
                {t.net.understood}
              </button>
            </div>
          </div>
        </section>
      )}
      {step.step === 'failed' && (step.reason !== 'unreachable' || dismissed) && (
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

function Connected({ session: first, actor, operator, muted, becomeCentral }: { session: PeerSession; actor: JoinedActor | null; operator: JoinedOperator | null; muted: boolean; becomeCentral?: BecomeCentral | undefined }) {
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
      {actor && compat?.status !== 'localMustUpdate' && <ActorPrepare actor={actor} muted={muted} />}
      {operator && compat?.status !== 'localMustUpdate' && <OperatorView op={operator} becomeCentral={becomeCentral} />}
    </section>
  );
}
