// SPDX-License-Identifier: GPL-3.0-or-later
// Icons drawn by the runtime, in currentColor so the pack's colour applies.
// Levelled icons (battery 0-100, signal 0-4, wifi 0-3) draw their level.
import type { JSX } from 'preact';

type Name = 'battery' | 'signal' | 'wifi' | 'bell' | 'back' | 'home' | 'close' | 'arrow' | 'hand' | 'textCursor' | 'wait';

const svg = (viewBox: string, children: JSX.Element | JSX.Element[]) => (
  <svg viewBox={viewBox} width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style={{ display: 'block' }}>
    {children}
  </svg>
);

export function Icon({ name, level }: { name: Name; level?: number | undefined }): JSX.Element {
  switch (name) {
    case 'battery': {
      const pct = Math.max(0, Math.min(100, level ?? 100));
      const low = pct <= 20;
      return svg('0 0 26 14', [
        <rect key="b" x="1" y="1" width="21" height="12" rx="3" opacity="0.55" />,
        <rect key="t" x="23.2" y="4.5" width="1.8" height="5" rx="0.9" fill="currentColor" stroke="none" opacity="0.55" />,
        <rect key="f" x="3" y="3" width={(17 * pct) / 100} height="8" rx="1.5" fill={low ? '#d05a5a' : 'currentColor'} stroke="none" />,
      ]);
    }
    case 'signal': {
      const bars = Math.max(0, Math.min(4, Math.round(level ?? 4)));
      return svg(
        '0 0 16 16',
        [0, 1, 2, 3].map((i) => (
          <rect key={i} x={1 + i * 3.8} y={12 - i * 3} width="2.6" height={3 + i * 3} rx="0.8" fill="currentColor" stroke="none" opacity={i < bars ? 1 : 0.3} />
        )),
      );
    }
    case 'wifi': {
      const arcs = Math.max(0, Math.min(3, Math.round(level ?? 3)));
      return svg('0 0 16 16', [
        <circle key="d" cx="8" cy="13" r="1.4" fill="currentColor" stroke="none" opacity={arcs > 0 ? 1 : 0.3} />,
        <path key="a1" d="M5.2 10.2a4 4 0 0 1 5.6 0" opacity={arcs >= 1 ? 1 : 0.3} />,
        <path key="a2" d="M3 7.8a7.2 7.2 0 0 1 10 0" opacity={arcs >= 2 ? 1 : 0.3} />,
        <path key="a3" d="M0.9 5.4a10.2 10.2 0 0 1 14.2 0" opacity={arcs >= 3 ? 1 : 0.3} />,
      ]);
    }
    case 'bell':
      return svg('0 0 16 16', [<path key="b" d="M4 11V7a4 4 0 0 1 8 0v4l1.2 1.4H2.8z" />, <path key="c" d="M6.6 14a1.6 1.6 0 0 0 2.8 0" />]);
    case 'back':
      return svg('0 0 16 16', <path d="M10 3 5 8l5 5" />);
    case 'home':
      return svg('0 0 16 16', <path d="M2.5 7.5 8 3l5.5 4.5V13H2.5z" />);
    case 'close':
      return svg('0 0 16 16', <path d="M4 4l8 8M12 4l-8 8" />);
    case 'arrow':
      return svg('0 0 16 16', <path d="M3 3l9.5 4.2-4.1 1.2-1.2 4.1z" fill="currentColor" />);
    case 'hand':
      return svg('0 0 16 16', <path d="M6 8V3.2a1 1 0 0 1 2 0V7.5m0-.5V2.5a1 1 0 0 1 2 0V7.5m0-.3V3.8a1 1 0 0 1 2 0V10a4.5 4.5 0 0 1-4.5 4.5h-.4A4 4 0 0 1 4 12.7L2.4 10a1 1 0 0 1 1.7-1L6 11" />);
    case 'textCursor':
      return svg('0 0 16 16', <path d="M6 2.5h4M6 13.5h4M8 2.5v11" />);
    case 'wait':
      return svg('0 0 16 16', [<circle key="c" cx="8" cy="8" r="5.5" opacity="0.3" />, <path key="a" d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" />]);
  }
}
