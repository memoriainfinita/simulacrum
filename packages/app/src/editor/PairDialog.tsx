// SPDX-License-Identifier: GPL-3.0-or-later
// Pairing on the central device (board F), in numbered steps (2026-12-28): the
// code for the device, as a QR and as text to copy; the device's own code,
// read with the camera or pasted; and what comes next. Drawn by Dispositivos
// and, for a device that went, by Reemparejar with the devices paired so far.
import { useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { t } from '../i18n.ts';
import { centralNet, type AcceptResult } from '../net/central.ts';
import type { PeerSession } from '../net/peer.ts';
import { QrCode, QrScanner, type ScanProblem } from '../net/qr.tsx';
import { openOutputWindow } from '../net/localPair.ts';
import { Modal } from './popover.tsx';
import { copyText } from '../system/clipboard.ts';

export function describeAccept(r: AcceptResult): string | null {
  switch (r.status) {
    case 'ok':
      return null;
    case 'invalid':
      return t.net.invalidCode;
    case 'newer':
      return t.net.newerCode;
    case 'notAnswer':
      return t.net.notAnswer;
    case 'failed':
      return t.net.reasons[r.reason];
  }
}


export interface RePairTarget {
  deviceId: string;
  name: string;
  /** Where it stood when it went, if it said. */
  screen: string | null;
}

/** "Reemparejar" from the operator's panel: a device that went, to bring back as itself (boards AV, AW). */
export const rePairing = signal<RePairTarget | null>(null);

export function PairDialog({ onClose, rePair }: { onClose: () => void; rePair: RePairTarget }) {
  return (
    <Modal label={t.net.rePairTitle(rePair.name)} onClose={onClose} wide>
      <div class="sim-modal-form sim-pair" data-repair={rePair.deviceId}>
        <h2>{t.net.rePairTitle(rePair.name)}</h2>
        <p>{t.net.rePairText(rePair.screen)}</p>
        <PairSteps rePair={rePair} onPaired={onClose} />
        <h3 class="sim-form-subhead">{t.net.devices}</h3>
        <PeerList />
        <div class="sim-modal-actions">
          <button type="button" class="sim-button" onClick={onClose}>
            {t.settings.close}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** The two codes, numbered: the one this central gives and the one the device gives back. */
export function PairSteps({ rePair, onPaired }: { rePair?: RePairTarget; onPaired?: () => void }) {
  const net = centralNet();
  const offer = net.offer.value;
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState(false);
  /** Board AW: a central without a camera, or a link that did not open (told only as far as ICE showed, net/linkDiagnosis.ts). */
  const [problem, setProblem] = useState<'noCamera' | 'unreachable' | 'contacted' | null>(null);
  /** A device was paired from here: what comes next is said (2026-12-28). */
  const [paired, setPaired] = useState(false);
  useEffect(() => void net.ensureOffer(), []);
  const connect = async (text: string) => {
    setError(null);
    setCamera(false);
    const r = await net.accept(text);
    if (r.status === 'failed' && (r.reason === 'unreachable' || r.reason === 'contacted')) {
      // That answer is spent with its offer: it must not be sent again.
      setAnswer('');
      setProblem(r.reason);
      return;
    }
    const message = describeAccept(r);
    if (message) setError(message);
    else {
      setAnswer('');
      setPaired(true);
      onPaired?.();
    }
  };
  const paste = () =>
    void navigator.clipboard.readText().then(
      (text) => {
        setAnswer(text);
        if (text.trim()) void connect(text);
      },
      () => setError(t.net.pasteDenied),
    );
  return (
        <div class="sim-pair-cols">
          <section class="sim-pair-offer" aria-labelledby="sim-pair-offer">
            <h3 id="sim-pair-offer" class="sim-form-subhead">{t.net.pairStep1}</h3>
            <p class="sim-muted-text sim-pair-step">{rePair ? t.net.pairStep1Again : t.net.pairStep1Text}</p>
            {offer.status === 'ready' ? (
              <>
                <QrCode text={offer.url} label={t.net.offerQr} />
                <output class="sim-mono sim-pair-code" data-code={offer.code}>
                  {offer.code}
                </output>
                <button
                  type="button"
                  class="sim-button"
                  onClick={() =>
                    void copyText(offer.url).then((ok) => {
                      setCopied(ok);
                      if (ok) setTimeout(() => setCopied(false), 1500);
                    })
                  }
                >
                  {copied ? t.net.copied : t.net.copyCode}
                </button>
                <button type="button" class="sim-button" title={t.net.outputWindowTip} data-output-window onClick={() => setBlocked(!openOutputWindow(offer.url))}>
                  {t.net.outputWindow}
                </button>
                {blocked && (
                  <p role="alert" class="sim-notice">
                    {t.net.outputWindowBlocked}
                  </p>
                )}
              </>
            ) : offer.status === 'making' ? (
              <p class="sim-muted-text">{t.net.making}</p>
            ) : (
              <p role="alert" class="sim-notice">
                {t.net.reasons[offer.reason]}
              </p>
            )}
          </section>
          <section class="sim-pair-answer" aria-labelledby="sim-pair-answer">
            <h3 id="sim-pair-answer" class="sim-form-subhead">{t.net.pairStep2}</h3>
            <p class="sim-muted-text sim-pair-step">{t.net.pairStep2Text}</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (answer.trim()) void connect(answer);
              }}
            >
              <label class="sim-field">
                <span>{t.net.answerCode}</span>
                <input class="sim-mono" value={answer} autocomplete="off" spellcheck={false} onInput={(e) => setAnswer(e.currentTarget.value)} />
              </label>
              <div class="sim-row">
                <button type="button" class="sim-button" aria-pressed={camera} onClick={() => setCamera(!camera)}>
                  {camera ? t.net.stopCamera : rePair ? t.net.readAnswer : t.net.readCamera}
                </button>
                <button type="submit" class="sim-button sim-primary" disabled={answer.trim() === '' || offer.status !== 'ready'}>
                  {t.net.connect}
                </button>
              </div>
            </form>
            <p role="status" class="sim-muted-text" data-contact={net.contact.value ? '' : undefined}>
              {net.contact.value ? t.net.centralContact : ''}
            </p>
            {camera && (
              <QrScanner
                onCode={(text) => {
                  setAnswer(text);
                  void connect(text);
                }}
                onProblem={(p: ScanProblem) => {
                  setCamera(false);
                  if (p === 'noCamera') setProblem('noCamera');
                  else setError(t.net.camera[p]);
                }}
              />
            )}
            {problem === 'noCamera' && (
              <div role="alertdialog" aria-labelledby="sim-pair-problem" class="sim-notice sim-pair-problem" data-problem="noCamera">
                <b id="sim-pair-problem">{t.net.noCameraTitle}</b>
                <p>{t.net.noCameraText}</p>
                <div class="sim-row">
                  <button type="button" class="sim-button" onClick={() => (setProblem(null), paste())}>
                    {t.net.pasteCode}
                  </button>
                  <button type="button" class="sim-button sim-primary" onClick={() => setProblem(null)}>
                    {t.net.understood}
                  </button>
                </div>
              </div>
            )}
            {(problem === 'unreachable' || problem === 'contacted') && (
              <div role="alertdialog" aria-labelledby="sim-pair-problem" aria-describedby="sim-pair-problem-text" class="sim-notice sim-pair-problem" data-problem={problem}>
                <b id="sim-pair-problem">{t.net.unreachableTitle}</b>
                <p id="sim-pair-problem-text">{problem === 'contacted' ? t.net.contactedText : t.net.centralUnreachableText}</p>
                <div class="sim-row">
                  {/* No camera here: the device needs the new code first, and its new answer is read as usual. */}
                  <button type="button" class="sim-button sim-primary" onClick={() => setProblem(null)}>
                    {t.net.understood}
                  </button>
                </div>
              </div>
            )}
            {error && (
              <p role="alert" class="sim-notice">
                {error}
              </p>
            )}
            {paired && !rePair && (
              <p role="status" class="sim-notice sim-pair-next" data-paired>
                {t.net.pairedNext}
              </p>
            )}
          </section>
        </div>
  );
}

function PeerList() {
  const net = centralNet();
  const peers = net.peers.value;
  const connecting = net.connecting.value;
  if (peers.length === 0 && connecting === 0) return <p class="sim-muted-text">{t.net.noDevices}</p>;
  return (
    <ul class="sim-peers">
      {Array.from({ length: connecting }, (_, i) => (
        <li key={`c${i}`} class="sim-peer" data-state="connecting">
          <span class="sim-peer-dot" aria-hidden="true" />
          <span class="sim-peer-name">{t.net.newDevice}</span>
          <span class="sim-mono sim-muted-text">{t.net.connecting}</span>
        </li>
      ))}
      {peers.map((p) => (
        <PeerRow key={p.id} session={p} />
      ))}
    </ul>
  );
}

export function PeerRow({ session }: { session: PeerSession }) {
  const remote = session.remote.value;
  const est = session.estimate.value;
  const compat = session.compat.value;
  const name = remote?.name ?? t.net.newDevice;
  const plays = remote ? centralNet().deviceOf(remote.instanceId) : null;
  const warning =
    compat?.status === 'appDiffers' ? t.net.appDiffers(name) : compat?.status === 'remoteMustUpdate' ? t.net.remoteMustUpdate(name) : compat?.status === 'localMustUpdate' ? t.net.localMustUpdate(name) : null;
  return (
    <li class="sim-peer" data-state={session.open.value ? 'open' : 'closed'} data-instance={remote?.instanceId}>
      <span class="sim-peer-dot" aria-hidden="true" />
      <span class="sim-peer-name">
        {name}
        {remote && (
          <small>
            {' · '}
            {t.net.roles[remote.role]}
            {plays && (
              <span class="sim-peer-plays" data-device={plays.id}>
                {' · '}
                {plays.name}
              </span>
            )}
          </small>
        )}
        {warning && <small class="sim-peer-warning">{warning}</small>}
      </span>
      <span class="sim-mono sim-muted-text">{est ? t.net.ms(Math.max(1, Math.round(est.rttUs / 1000))) : t.net.connecting}</span>
    </li>
  );
}
