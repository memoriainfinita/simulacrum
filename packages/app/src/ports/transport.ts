// SPDX-License-Identifier: GPL-3.0-or-later
// Windows of the same browser talk over BroadcastChannel, without QR. WebRTC
// comes with the network layer and implements the same port.
import { parseWire, type Transport, type Wire } from '@simulacrum/core';

export function broadcastTransport(channelName: string): Transport & { close(): void } {
  const channel = new BroadcastChannel(channelName);
  const handlers = new Set<(m: Wire) => void>();
  channel.onmessage = (e: MessageEvent) => {
    const message = parseWire(e.data);
    if (message) for (const h of handlers) h(message);
  };
  return {
    send: (message) => channel.postMessage(message),
    onReceive(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    close: () => channel.close(),
  };
}

/** No network: a device running alone, without operator. */
export const noTransport: Transport = { send: () => {}, onReceive: () => () => {} };
