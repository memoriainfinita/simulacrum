// SPDX-License-Identifier: GPL-3.0-or-later
import type { Action, Transition } from '../model/schema.ts';
import type { SceneClock } from '../clock/sceneClock.ts';
import type { Notice } from '../notice.ts';
import type { VarOp, VarStore } from '../vars/store.ts';

// ---------------------------------------------------------------- state
// Plain JSON: it is the snapshot saved to resume after a close.

export interface ConversationState {
  /** Number of items shown, in order. */
  revealed: number;
  /** Scene time when the last item arrived. */
  lastAtUs: number;
  started: boolean;
  /** Next item already scheduled. */
  pending: { index: number; atUs: number; typingFromUs: number } | null;
}

export interface ScreenState {
  /** Scripted typing: steps typed per field. */
  typed: Record<string, number>;
  /** Scripted typing off on the device: the text typed per field, as typed. */
  free?: Record<string, string>;
  scroll: Record<string, number>;
  conversations: Record<string, ConversationState>;
}

export interface ActiveScreen {
  id: string;
  /** Scene time of entry; time on screen counts from here. */
  enteredAtUs: number;
}

export interface PlayingSound {
  key: number;
  mediaId: string;
  startedAtUs: number;
  loop: boolean;
}

export interface PlayingVideo {
  elementId: string;
  screenId: string;
  mediaId: string;
  startedAtUs: number;
  loop: boolean;
}

export interface NotificationState {
  action: Extract<Action, { type: 'notify' }>;
  shownAtUs: number;
  untilUs: number;
}

export interface TimeCursor {
  atUs: number;
  /** Timers already fired at `atUs`. */
  fired: string[];
}

/**
 * How the take began on this device, for the log header: with it and the
 * logged inputs, the take replays exactly. A full reset starts a new origin.
 */
export interface TakeOrigin {
  centralUs: number;
  startScreenId: string | null;
  run: number;
  varSeq: number;
  messageSeq: number;
  soundSeq: number;
}

export interface DeviceState {
  engineVersion: number;
  sceneId: string;
  deviceId: string;
  takeId: string | null;
  mode: 'simulation' | 'preview';
  autoStart: boolean;
  /**
   * Run of the take, set by the operator on each full reset. Variable writes
   * and messages carry it; those of another run are dropped.
   */
  run: number;
  origin: TakeOrigin;
  /** Last central-time instant processed. */
  centralUs: number;
  clock: SceneClock;
  /** "Parar" scheduled at a central instant in the future. */
  pauseAtCentralUs: number | null;
  cursor: TimeCursor;
  /** The take has reached 00:00 and shown its first screen. */
  started: boolean;
  screen: ActiveScreen;
  popup: ActiveScreen | null;
  history: string[];
  screenStates: Record<string, ScreenState>;
  focus: string | null;
  vars: VarStore;
  varSeq: number;
  messageSeq: number;
  receivedMessages: string[];
  /** Envelopes already applied, as "from:seq": a repeated delivery is ignored. */
  seenEnvelopes: string[];
  sounds: PlayingSound[];
  soundSeq: number;
  videos: PlayingVideo[];
  notification: NotificationState | null;
  theme: 'light' | 'dark' | null;
  brightness: number;
  pointer: { x: number; y: number } | null;
  hover: string | null;
}

// ---------------------------------------------------------------- inputs
// Everything that comes from outside. These are what the input log records.

export type PointerGesture =
  | 'tap'
  | 'doubleTap'
  | 'longPress'
  | 'click'
  | 'doubleClick'
  | 'rightClick'
  | 'hoverEnter'
  | 'hoverLeave';

export type PointerTarget = { kind: 'element'; elementId: string } | { kind: 'screen' } | { kind: 'notification' };

export interface MessageEnvelope {
  messageId: string;
  from: string;
  to: string;
  /** Central-time instant of sending. */
  sentAtUs: number;
  /** Chain depth of the rule that sent it: a loop between devices stops at the chain limit. */
  depth?: number;
  seq: number;
  /** Run of the take it was sent in. */
  run: number;
}

export type ClockCommand =
  | { kind: 'start'; atCentralUs: number }
  /** Like start, a pause is scheduled a little ahead so every device stops at the same scene time. */
  | { kind: 'pause'; atCentralUs: number }
  /** Full reset of the take on every device: new run, optionally another take. */
  | { kind: 'reset'; run: number; takeId?: string | null };

export type InputBody =
  | { type: 'advance' }
  | { type: 'pointer'; gesture: PointerGesture; target: PointerTarget; x: number; y: number }
  | { type: 'pointerMove'; x: number; y: number }
  | { type: 'swipe'; direction: 'up' | 'down' | 'left' | 'right'; target: PointerTarget; x: number; y: number }
  | { type: 'wheel'; direction: 'up' | 'down'; target: PointerTarget; x: number; y: number }
  | { type: 'scroll'; elementId: string; offset: number }
  | { type: 'key'; key: string; code?: string; ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }
  | { type: 'back' }
  | { type: 'command'; commandId: string }
  | { type: 'message'; envelope: MessageEnvelope }
  | { type: 'variableOp'; op: VarOp }
  | { type: 'clock'; command: ClockCommand }
  /** This device only: its flow starts again and joins the running scene clock. */
  | { type: 'restartTake' };

export type EngineInput = InputBody & {
  /** Central-time instant at which the input happened. */
  centralUs: number;
};

// ---------------------------------------------------------------- effects

export type Effect =
  | { type: 'navigate'; from: string; to: string; overlay: boolean; transition: Transition | 'system'; atUs: number }
  | { type: 'closePopup'; screenId: string; atUs: number }
  | { type: 'playSound'; key: number; mediaId: string; offsetUs: number; loop: boolean }
  | { type: 'stopSound'; keys: number[] }
  | { type: 'playVideo'; elementId: string; mediaId: string; offsetUs: number; loop: boolean }
  | { type: 'stopVideo'; elementId: string }
  | { type: 'vibrate'; patternUs: number[] }
  | { type: 'notify'; atUs: number }
  | { type: 'hideNotification' }
  | { type: 'undefinedTap'; response: 'flash' | 'vibrate'; x: number; y: number }
  /** A touch zone with "Destello" as its visual response was touched here. */
  | { type: 'touchFlash'; x: number; y: number }
  | { type: 'sendMessage'; envelope: MessageEnvelope }
  | { type: 'broadcastVariable'; op: VarOp }
  | { type: 'theme'; theme: 'light' | 'dark' }
  | { type: 'brightness'; level: number }
  | { type: 'notice'; notice: Notice };

export interface StepResult {
  state: DeviceState;
  effects: Effect[];
}
