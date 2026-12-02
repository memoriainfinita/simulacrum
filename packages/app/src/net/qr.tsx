// SPDX-License-Identifier: GPL-3.0-or-later
// QR codes for pairing, with paulmillr's qr (MIT, no dependencies): drawn as
// SVG, and read from the camera frame by frame. BarcodeDetector is not used:
// Chrome on Windows and Firefox do not have it.
import { useEffect, useRef, useState } from 'preact/hooks';
import encodeQR from 'qr';
import decodeQR from 'qr/decode.js';
import { t } from '../i18n.ts';

/** Black on white whatever the theme: cameras read dark modules on a light ground. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const svg = encodeQR(text, 'svg', { ecc: 'medium', border: 2 });
  return <div class="sim-qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} />;
}

export type ScanProblem = 'insecure' | 'denied' | 'noCamera';

/** Opens the camera and calls onCode with the first QR it reads; the camera stops when this goes. */
export function QrScanner({ onCode, onProblem }: { onCode: (text: string) => void; onProblem: (p: ScanProblem) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [live, setLive] = useState(false);
  const found = useRef(onCode);
  found.current = onCode;
  useEffect(() => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      onProblem('insecure');
      return;
    }
    let stream: MediaStream | null = null;
    let frame = 0;
    let stopped = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const tick = () => {
      if (stopped) return;
      const v = video.current;
      if (v && v.readyState >= 2 && v.videoWidth > 0) {
        // A smaller copy reads faster and a screen QR is large in the frame.
        const scale = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
        canvas.width = Math.round(v.videoWidth * scale);
        canvas.height = Math.round(v.videoHeight * scale);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        try {
          const text = decodeQR({ width: img.width, height: img.height, data: img.data });
          if (text) {
            stopped = true;
            found.current(text);
            return;
          }
        } catch {
          // No QR in this frame.
        }
      }
      frame = requestAnimationFrame(tick);
    };
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((s) => {
        if (stopped) return s.getTracks().forEach((tr) => tr.stop());
        stream = s;
        const v = video.current!;
        v.srcObject = s;
        void v.play().catch(() => {});
        setLive(true);
        frame = requestAnimationFrame(tick);
      })
      .catch((e: unknown) => onProblem(e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : 'noCamera'));
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);
  return (
    <div class="sim-qr-scanner" data-live={live ? '' : undefined}>
      <video ref={video} muted playsInline aria-label={t.net.cameraView} />
    </div>
  );
}
