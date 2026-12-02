// SPDX-License-Identifier: GPL-3.0-or-later
// "Reemparejar" on a joined actor that lost the central (boards AV, AW): over
// the simulation, which goes on, the central's code is read here (camera or
// pasted, not the system camera, which would open another page and lose the
// simulation); the answer shows as a QR and a code for the central, and once
// it is read the device is back on the network as the same device.
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.ts';
import type { Description } from '../net/pairingCode.ts';
import type { PeerLink } from '../net/rtc.ts';
import { answerOffer, LinkFailed, type PendingAnswer } from '../net/rtc.ts';
import { QrCode } from '../net/qr.tsx';
import { OfferField } from './JoinPage.tsx';

export function RePair({ onLinked, onClose }: { onLinked: (link: PeerLink) => void; onClose: () => void }) {
  const [pending, setPending] = useState<PendingAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const opened = useRef(false);
  // Closed before the central read the answer: that answer is dropped. Once open, the link stays.
  useEffect(() => () => void (opened.current || pending?.cancel()), [pending]);
  const answer = async (offer: Description) => {
    setError(null);
    try {
      const p = await answerOffer(offer);
      setPending(p);
      const link = await p.link;
      opened.current = true;
      onLinked(link);
    } catch (e) {
      const reason = e instanceof LinkFailed ? e.reason : 'unreachable';
      setPending(null);
      if (reason !== 'cancelled') setError(reason === 'unreachable' ? t.net.unreachableText : t.net.reasons[reason]);
    }
  };
  return (
    <div role="dialog" aria-modal="true" aria-label={t.rePair} class="sim-repair" data-repair="" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div class="sim-repair-body">
        <h2>{t.rePair}</h2>
        {pending ? (
          <>
            <p>{t.rePairAnswer}</p>
            <QrCode text={pending.code} label={t.net.answerQr} />
            <output class="sim-mono sim-pair-code" data-code={pending.code}>
              {pending.code}
            </output>
          </>
        ) : (
          <OfferField autofocus onOffer={(offer) => void answer(offer)} />
        )}
        {error && (
          <p role="alert" class="sim-notice">
            {error}
          </p>
        )}
        <button type="button" class="sim-button" onClick={onClose}>
          {t.cancel}
        </button>
      </div>
    </div>
  );
}
