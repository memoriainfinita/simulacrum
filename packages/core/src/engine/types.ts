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

export interface DeviceState {
  engineVersion: number;
  sceneId: string;
  deviceId: string;
  takeId: string | null;
  mode: 'simulation' | 'preview';
  autoStart: boolean;
  /** Last central-time instant processed. */
  centralUs: number;
  clock: SceneClock;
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
  seq: number;
}

export type ClockCommand =
  | { kind: 'start'; atCentralUs: number }
  | { kind: 'pause'; atCentralUs: number }
  | { kind: 'reset' };

export type InputBody =
  | { type: 'advance' }
  | { type: 'pointer'; gesture: PointerGesture; target: PointerTarget; x: number; y: number }
  | { type: 'pointerMove'; x: number; y: number }
  | { type: 'swipe'; direction: 'up' | 'down' | 'left' | 'right'; target: PointerTarget; x: number; y: number }
  | { type: 'wheel'; direction: 'up' | 'down'; target: PointerTarget; x: number; y: number }
  | { type: 'scroll'; elementId: string; offset: number }
  | { type: 'key'; key: string; ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }
  | { type: 'back' }
  | { type: 'command'; commandId: string }
  | { type: 'message'; envelope: MessageEnvelope }
  | { type: 'variableOp'; op: VarOp }
  | { type: 'clock'; command: ClockCommand }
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
  | { type: 'sendMessage'; envelope: MessageEnvelope }
  | { type: 'broadcastVariable'; op: VarOp }
  | { type: 'theme'; theme: 'light' | 'dark' }
  | { type: 'brightness'; level: number }
  | { type: 'notice'; notice: Notice };

export interface StepResult {
  state: DeviceState;
  effects: Effect[];
}
