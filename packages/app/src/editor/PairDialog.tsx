// SPDX-License-Identifier: GPL-3.0-or-later
// "Emparejar dispositivos" (board F) on the central device: the offer as a QR
// and as a code to copy; the answer of the joining device, read with the
// camera or pasted; and the devices paired so far with their round trip.
import { useEffect, useState } from 'preact/hooks';
import { t } from '../i18n.ts';
import { centralNet, type AcceptResult } from '../net/central.ts';
import type { PeerSession } from '../net/peer.ts';
import { QrCode, QrScanner, type ScanProblem } from '../net/qr.tsx';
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


export function PairDialog({ onClose }: { onClose: () => void }) {
  const net = centralNet();
  const offer = net.offer.value;
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => void net.ensureOffer(), []);
  const connect = async (text: string) => {
    setError(null);
    setCamera(false);
    const r = await net.accept(text);
    const message = describeAccept(r);
    if (message) setError(message);
    else setAnswer('');
  };
  return (
    <Modal label={t.net.pairTitle} onClose={onClose} wide>
      <div class="sim-modal-form sim-pair">
        <h2>{t.net.pairTitle}</h2>
        <div class="sim-pair-cols">
          <section class="sim-pair-offer" aria-labelledby="sim-pair-offer">
            <h3 id="sim-pair-offer" class="sim-form-subhead">{t.net.offer}</h3>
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
            <h3 id="sim-pair-answer" class="sim-form-subhead">{t.net.answer}</h3>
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
                  {camera ? t.net.stopCamera : t.net.readCamera}
                </button>
                <button type="submit" class="sim-button sim-primary" disabled={answer.trim() === '' || offer.status !== 'ready'}>
                  {t.net.connect}
                </button>
              </div>
            </form>
            {camera && (
              <QrScanner
                onCode={(text) => {
                  setAnswer(text);
                  void connect(text);
                }}
                onProblem={(p: ScanProblem) => {
                  setCamera(false);
                  setError(t.net.camera[p]);
                }}
              />
            )}
            {error && (
              <p role="alert" class="sim-notice">
                {error}
              </p>
            )}
            <h3 class="sim-form-subhead">{t.net.devices}</h3>
            <PeerList />
          </section>
        </div>
        <div class="sim-modal-actions">
          <button type="button" class="sim-button" onClick={onClose}>
            {t.settings.close}
          </button>
        </div>
      </div>
    </Modal>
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
