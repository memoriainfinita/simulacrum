// SPDX-License-Identifier: GPL-3.0-or-later
// Project data model. Types are inferred from these schemas, so the shape
// that is validated on load is the shape the rest of the core works with.
import * as v from 'valibot';
import { DeviceTypeSchema, IdSchema, MicrosSchema, NonNegMicrosSchema, SwipeDirectionSchema, TransitionSchema, type Transition } from './primitives.ts';
import { SystemPackSchema } from './system.ts';

export * from './primitives.ts';

export const ValueSchema = v.union([v.boolean(), v.number(), v.string()]);

// ---------------------------------------------------------------- text

export const MarkerIdSchema = v.picklist(['time', 'date', 'battery', 'screenTime', 'sceneTime']);
export const TextSegmentSchema = v.union([
  v.strictObject({ text: v.string() }),
  v.strictObject({ marker: MarkerIdSchema }),
  v.strictObject({ variable: IdSchema }),
]);

// ---------------------------------------------------------------- logic


export type Condition =
  | { type: 'compare'; variableId: string; op: 'eq' | 'ne' | 'lt' | 'le' | 'gt' | 'ge'; value: boolean | number | string }
  | { type: 'onScreen'; screenId: string }
  | { type: 'all'; of: Condition[] }
  | { type: 'any'; of: Condition[] };

export const ConditionSchema: v.GenericSchema<Condition> = v.variant('type', [
  v.strictObject({
    type: v.literal('compare'),
    variableId: IdSchema,
    op: v.picklist(['eq', 'ne', 'lt', 'le', 'gt', 'ge']),
    value: ValueSchema,
  }),
  v.strictObject({ type: v.literal('onScreen'), screenId: IdSchema }),
  v.strictObject({ type: v.literal('all'), of: v.array(v.lazy(() => ConditionSchema)) }),
  v.strictObject({ type: v.literal('any'), of: v.array(v.lazy(() => ConditionSchema)) }),
]);

/**
 * `key` is the character (KeyboardEvent.key); `code` the physical key
 * (KeyboardEvent.code). With modifiers the character depends on the keyboard
 * layout (Shift+2 is "@" or '"'), so a combo with modifiers and a code is
 * matched by the code.
 */
export const KeyComboSchema = v.strictObject({
  key: v.string(),
  code: v.exactOptional(v.string()),
  ctrl: v.boolean(),
  alt: v.boolean(),
  shift: v.boolean(),
  meta: v.boolean(),
});

export const EventSchema = v.variant('type', [
  // touch
  v.strictObject({ type: v.literal('tap') }),
  v.strictObject({ type: v.literal('doubleTap') }),
  v.strictObject({ type: v.literal('longPress') }),
  v.strictObject({ type: v.literal('swipe'), direction: SwipeDirectionSchema }),
  v.strictObject({ type: v.literal('back') }),
  // mouse and keyboard
  v.strictObject({ type: v.literal('click') }),
  v.strictObject({ type: v.literal('doubleClick') }),
  v.strictObject({ type: v.literal('rightClick') }),
  v.strictObject({ type: v.literal('wheel'), direction: v.picklist(['up', 'down']) }),
  v.strictObject({ type: v.literal('hoverEnter') }),
  v.strictObject({ type: v.literal('hoverLeave') }),
  v.strictObject({ type: v.literal('key'), combo: KeyComboSchema }),
  // content
  v.strictObject({ type: v.literal('textSent') }),
  // time
  v.strictObject({ type: v.literal('sceneTime'), atUs: NonNegMicrosSchema }),
  v.strictObject({ type: v.literal('screenTime'), atUs: NonNegMicrosSchema }),
  // network and state
  v.strictObject({ type: v.literal('remoteCommand'), commandId: IdSchema }),
  v.strictObject({ type: v.literal('variableChanged'), variableId: IdSchema }),
  v.strictObject({ type: v.literal('messageReceived'), messageId: IdSchema }),
  v.strictObject({ type: v.literal('screenShown') }),
  v.strictObject({ type: v.literal('mediaEnded'), mediaId: IdSchema }),
  /** A Conversation showed its last item; only on the conversation element. */
  v.strictObject({ type: v.literal('conversationEnded') }),
]);
export type RuleEvent = v.InferOutput<typeof EventSchema>;


export type TextSegment = v.InferOutput<typeof TextSegmentSchema>;

export type Action =
  | { type: 'goTo'; screenId: string; transition?: Transition }
  | { type: 'back' }
  | { type: 'closePopup' }
  | { type: 'setVariable'; variableId: string; value: boolean | number | string }
  | { type: 'incrementVariable'; variableId: string; by: number }
  | { type: 'if'; condition: Condition; then: Action[]; else: Action[] }
  | { type: 'sendMessage'; messageId: string }
  | {
      type: 'notify';
      app: string;
      title: TextSegment[];
      text: TextSegment[];
      iconMediaId?: string;
      durationUs?: number;
      onTap: Action[];
    }
  | { type: 'playSound'; mediaId: string; loop: boolean }
  | { type: 'playVideo'; elementId: string }
  | { type: 'stopSound'; mediaId?: string }
  | { type: 'vibrate'; patternUs: number[] }
  | { type: 'setTheme'; theme: 'light' | 'dark' }
  | { type: 'setBrightness'; level: number };

export const ActionSchema: v.GenericSchema<Action> = v.variant('type', [
  v.strictObject({ type: v.literal('goTo'), screenId: IdSchema, transition: v.exactOptional(TransitionSchema) }),
  v.strictObject({ type: v.literal('back') }),
  v.strictObject({ type: v.literal('closePopup') }),
  v.strictObject({ type: v.literal('setVariable'), variableId: IdSchema, value: ValueSchema }),
  v.strictObject({ type: v.literal('incrementVariable'), variableId: IdSchema, by: v.number() }),
  v.strictObject({
    type: v.literal('if'),
    condition: ConditionSchema,
    then: v.array(v.lazy(() => ActionSchema)),
    else: v.array(v.lazy(() => ActionSchema)),
  }),
  v.strictObject({ type: v.literal('sendMessage'), messageId: IdSchema }),
  v.strictObject({
    type: v.literal('notify'),
    app: v.string(),
    title: v.array(TextSegmentSchema),
    text: v.array(TextSegmentSchema),
    iconMediaId: v.exactOptional(IdSchema),
    durationUs: v.exactOptional(NonNegMicrosSchema),
    onTap: v.array(v.lazy(() => ActionSchema)),
  }),
  v.strictObject({ type: v.literal('playSound'), mediaId: IdSchema, loop: v.boolean() }),
  v.strictObject({ type: v.literal('playVideo'), elementId: IdSchema }),
  v.strictObject({ type: v.literal('stopSound'), mediaId: v.exactOptional(IdSchema) }),
  v.strictObject({ type: v.literal('vibrate'), patternUs: v.array(NonNegMicrosSchema) }),
  v.strictObject({ type: v.literal('setTheme'), theme: v.picklist(['light', 'dark']) }),
  v.strictObject({ type: v.literal('setBrightness'), level: v.pipe(v.number(), v.minValue(0), v.maxValue(1)) }),
]);

export const RuleSchema = v.strictObject({
  id: IdSchema,
  name: v.exactOptional(v.string()),
  event: EventSchema,
  condition: v.exactOptional(ConditionSchema),
  actions: v.array(ActionSchema),
});
export type Rule = v.InferOutput<typeof RuleSchema>;

// ---------------------------------------------------------------- screens

export const FrameSchema = v.strictObject({ x: v.number(), y: v.number(), w: v.number(), h: v.number() });

export const ConversationArrivalSchema = v.variant('after', [
  v.strictObject({ after: v.literal('previous'), delayUs: NonNegMicrosSchema }),
  v.strictObject({ after: v.literal('message'), messageId: IdSchema }),
  v.strictObject({ after: v.literal('textSent') }),
  /** At an instant of the scene clock; at once if the screen opens later. */
  v.strictObject({ after: v.literal('sceneTime'), atUs: NonNegMicrosSchema }),
]);

export const ConversationItemSchema = v.strictObject({
  id: IdSchema,
  from: v.picklist(['contact', 'actor']),
  text: v.string(),
  arrival: ConversationArrivalSchema,
  /** How long "typing…" shows before the item arrives; 0 hides it. */
  typingUs: NonNegMicrosSchema,
});
export type ConversationItem = v.InferOutput<typeof ConversationItemSchema>;

const elementBase = {
  id: IdSchema,
  name: v.exactOptional(v.string()),
  frame: FrameSchema,
  visibleWhen: v.exactOptional(ConditionSchema),
  rules: v.array(RuleSchema),
  /** Free styling: role references or literal values; interpreted by the runtime. */
  style: v.exactOptional(v.record(v.string(), v.string())),
};

/** Roles of the system pack an author places on a screen; the others the runtime draws by itself. */
export const PlacedRoleSchema = v.picklist(['call', 'lockScreen', 'dialog', 'appIcon', 'window', 'menu', 'desktop', 'taskbar']);
export type PlacedRole = v.InferOutput<typeof PlacedRoleSchema>;

export const ElementSchema = v.variant('type', [
  v.strictObject({ ...elementBase, type: v.literal('image'), mediaId: IdSchema }),
  v.strictObject({ ...elementBase, type: v.literal('text'), content: v.array(TextSegmentSchema) }),
  v.strictObject({ ...elementBase, type: v.literal('button'), label: v.array(TextSegmentSchema) }),
  v.strictObject({ ...elementBase, type: v.literal('field'), script: v.string(), placeholder: v.exactOptional(v.string()) }),
  v.strictObject({ ...elementBase, type: v.literal('list'), items: v.array(v.array(TextSegmentSchema)) }),
  v.strictObject({
    ...elementBase,
    type: v.literal('conversation'),
    contact: v.string(),
    /** When the actor's messages show as read: never, once sent, or when the contact's next message arrives. */
    readWhen: v.picklist(['never', 'sent', 'reply']),
    items: v.array(ConversationItemSchema),
  }),
  v.strictObject({ ...elementBase, type: v.literal('video'), mediaId: IdSchema, loop: v.boolean(), autoplay: v.boolean() }),
  v.strictObject({ ...elementBase, type: v.literal('shape') }),
  v.strictObject({
    ...elementBase,
    type: v.literal('touchZone'),
    /** Free zone: a polygon in the frame's own coordinates; without it, the whole frame. */
    points: v.exactOptional(v.pipe(v.array(v.strictObject({ x: v.number(), y: v.number() })), v.minLength(3))),
    /** Visual response to a touch: shaded while pressed (default), a flash where touched, or none. */
    feedback: v.exactOptional(v.picklist(['press', 'flash', 'none'])),
  }),
  /**
   * A component of the device's system pack (an incoming call, the lock
   * screen...), drawn with the pack's look. Its texts fill the component's
   * slots; time, date and the levels come from the fiction. The whole element
   * is one target: separate buttons are elements of their own.
   */
  v.strictObject({
    ...elementBase,
    type: v.literal('system'),
    role: PlacedRoleSchema,
    texts: v.partial(v.strictObject({ app: v.array(TextSegmentSchema), title: v.array(TextSegmentSchema), text: v.array(TextSegmentSchema) })),
    iconMediaId: v.exactOptional(IdSchema),
  }),
]);
export type Element = v.InferOutput<typeof ElementSchema>;

export const ScreenSchema = v.strictObject({
  id: IdSchema,
  name: v.string(),
  kind: v.picklist(['normal', 'overlay']),
  /** Built from scratch or as touch zones over an imported image. */
  mode: v.picklist(['build', 'overImage']),
  backgroundMediaId: v.exactOptional(IdSchema),
  /** Position of the node in the flow map, set by the user; without it, the map places it (mapPositions). */
  map: v.exactOptional(v.strictObject({ x: v.number(), y: v.number() })),
  elements: v.array(ElementSchema),
  rules: v.array(RuleSchema),
});
export type Screen = v.InferOutput<typeof ScreenSchema>;

// ---------------------------------------------------------------- media and devices

export const MediaSchema = v.strictObject({
  id: IdSchema,
  name: v.string(),
  kind: v.picklist(['image', 'video', 'sound', 'font']),
  /** Path inside the .simulacrum archive. */
  file: v.string(),
  /** Read when the medium is imported; the engine schedules media ends from it. */
  durationUs: v.exactOptional(NonNegMicrosSchema),
  /** Images and videos: size in pixels, read on import. */
  width: v.exactOptional(v.pipe(v.number(), v.integer(), v.minValue(1))),
  height: v.exactOptional(v.pipe(v.number(), v.integer(), v.minValue(1))),
  /** Size of the file. */
  bytes: v.exactOptional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  /** SHA-256 of the file, hex: the same file is not imported twice. */
  hash: v.exactOptional(v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/))),
});
export type Media = v.InferOutput<typeof MediaSchema>;

export const SafeAreaSchema = v.strictObject({ top: v.number(), right: v.number(), bottom: v.number(), left: v.number() });

const unit = v.pipe(v.number(), v.minValue(0), v.maxValue(1));

/**
 * Tracking mode (board K): an image of markers over the scene, for the screen
 * to be replaced in post. The flow keeps running under it.
 */
export const TrackingSchema = v.strictObject({
  /** Shown when the device enters the simulation; the operator turns it on and off live. */
  enabled: v.boolean(),
  /** Without one, the generated cross markers. */
  imageMediaId: v.exactOptional(IdSchema),
  fit: v.picklist(['cover', 'contain', 'stretch', 'tile']),
  /** Size of the image or of the markers: 1 is 100 %. */
  scale: v.pipe(v.number(), v.minValue(0.1), v.maxValue(4)),
  /** Inset from the edges, as a share of the short side. */
  margin: v.pipe(v.number(), v.minValue(0), v.maxValue(0.25)),
  brightness: unit,
  background: v.pipe(v.string(), v.regex(/^#[0-9a-fA-F]{6}$/)),
});
export type Tracking = v.InferOutput<typeof TrackingSchema>;

/** Colour temperature of the image correction, in kelvin; 6500 K leaves it as it is. */
export const KELVIN = { min: 2700, max: 7500, neutral: 6500 } as const;

/**
 * Calibration profile (board AK): measured on the device with a camera in
 * front, saved in the project. It corrects the image simulacrum draws, not the
 * device's own brightness or colour, which are set by hand.
 */
export const CalibrationSchema = v.strictObject({
  /** The screen it was made on; "Aplicar a otro dispositivo" warns when another differs. */
  screen: v.strictObject({ type: DeviceTypeSchema, width: v.number(), height: v.number(), refreshHz: v.number() }),
  /** Step 1: frames measured over a few seconds. */
  frames: v.strictObject({ dropped: v.pipe(v.number(), v.integer(), v.minValue(0)), total: v.pipe(v.number(), v.integer(), v.minValue(0)) }),
  /** Step 2: what the camera saw with the moving pattern. */
  flicker: v.exactOptional(
    v.strictObject({
      pattern: v.picklist(['bars', 'stripes', 'patches']),
      /** Shutter of the camera, as the denominator of 1/x s. */
      shutter: v.pipe(v.number(), v.minValue(1)),
      /** The rate set on the device by hand; null: automatic. */
      refreshHz: v.nullable(v.number()),
      result: v.picklist(['none', 'light', 'strong']),
    }),
  ),
  /** Step 3: correction of the image. */
  colorTemperatureK: v.pipe(v.number(), v.minValue(KELVIN.min), v.maxValue(KELVIN.max)),
  brightness: unit,
});
export type Calibration = v.InferOutput<typeof CalibrationSchema>;

export const DeviceSchema = v.strictObject({
  id: IdSchema,
  name: v.string(),
  type: DeviceTypeSchema,
  /** PC only: adds the touch events. */
  touchscreen: v.boolean(),
  profile: v.strictObject({
    width: v.pipe(v.number(), v.minValue(1)),
    height: v.pipe(v.number(), v.minValue(1)),
    orientation: v.picklist(['portrait', 'landscape']),
    safeArea: SafeAreaSchema,
    letterbox: v.picklist(['black', 'system']),
    systemId: IdSchema,
    /**
     * Fit the stage inside the real screen's safe areas, clear of the camera's
     * cutout, at the cost of a smaller picture (decision of 2026-12-21: a
     * setting per device, off by default).
     */
    fitSafeArea: v.exactOptional(v.boolean()),
  }),
  idleScreen: v.picklist(['black', 'lock']),
  simulation: v.strictObject({
    hiddenGesture: v.strictObject({
      corner: v.picklist(['topLeft', 'topRight', 'bottomLeft', 'bottomRight']),
      holdUs: NonNegMicrosSchema,
      /** Side of the square corner zone, in the profile's coordinates. */
      sizePx: v.pipe(v.number(), v.minValue(24), v.maxValue(200)),
      /** PC: held key combination. */
      keys: v.array(v.string()),
    }),
    undefinedTap: v.picklist(['none', 'flash', 'vibrate']),
    flashUs: v.pipe(NonNegMicrosSchema, v.minValue(40_000), v.maxValue(1_000_000)),
    /** Off: what the actor types is written as typed, the script is ignored. */
    scripted: v.boolean(),
    scriptedTyping: v.picklist(['letter', 'word']),
    emulatedKeyboard: v.boolean(),
    /** Without an operator, the scene clock starts this long after entering the simulation. */
    autoStartDelayUs: v.pipe(NonNegMicrosSchema, v.maxValue(60_000_000)),
  }),
  calibration: v.exactOptional(CalibrationSchema),
  /**
   * What the camera's cutout of the real device assigned to it covers of this
   * screen, in the profile's coordinates, as it measured on entering the
   * simulation: the editor marks it and warns of elements under it.
   */
  cutout: v.exactOptional(SafeAreaSchema),
  tracking: v.exactOptional(TrackingSchema),
});
export type Device = v.InferOutput<typeof DeviceSchema>;

export const SystemRefSchema = v.strictObject({
  id: IdSchema,
  name: v.string(),
  /** Folder inside systems/ of the archive. */
  path: v.string(),
  /**
   * The project's own pack (imported, or a copy made to edit). Without it the
   * reference is to the built-in pack of the same folder, carried by the app.
   * Its fonts and images are files under `path`. In the archive it goes as
   * `<path>/pack.json`, not inside project.json.
   */
  pack: v.exactOptional(v.lazy(() => SystemPackSchema)),
  /**
   * Only in an actor's part, as sent: each font the device may use (named as
   * it is located, `app:fonts/...` or `systems/<folder>/fonts/...`) → the
   * file cut to the characters that part draws, among the files it was sent.
   */
  subsets: v.exactOptional(v.record(v.string(), v.pipe(v.string(), v.regex(/^subsets\/[0-9a-f]{16}\.(ttf|otf)$/)))),
});

// ---------------------------------------------------------------- scenes

export const FictionSchema = v.strictObject({
  mode: v.picklist(['fixed', 'running']),
  /** Wall-clock date and time of the story, no time zone: YYYY-MM-DDTHH:mm:ss */
  start: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/)),
  battery: v.pipe(v.number(), v.minValue(0), v.maxValue(100)),
  signal: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(4)),
  wifi: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(3)),
  /** Network operator shown by the status bar; empty shows none. */
  carrier: v.string(),
});
export type Fiction = v.InferOutput<typeof FictionSchema>;

/** A device's own initial battery, signal or wifi in one scene, over the fiction's. */
export const SystemInitialSchema = v.strictObject({
  battery: v.exactOptional(FictionSchema.entries.battery),
  signal: v.exactOptional(FictionSchema.entries.signal),
  wifi: v.exactOptional(FictionSchema.entries.wifi),
});
export type SystemInitial = v.InferOutput<typeof SystemInitialSchema>;

export const VariableDefSchema = v.strictObject({
  id: IdSchema,
  name: v.string(),
  type: v.picklist(['boolean', 'number', 'text', 'option']),
  options: v.exactOptional(v.array(v.string())),
  initial: ValueSchema,
  showInOperator: v.boolean(),
  /** What it is for, in the operator's words; the operator's panel shows it (2026-12-28). A label: not in a log's fingerprint. */
  purpose: v.exactOptional(v.string()),
});
export type VariableDef = v.InferOutput<typeof VariableDefSchema>;

export const MessageDefSchema = v.strictObject({ id: IdSchema, name: v.string(), from: IdSchema, to: IdSchema });
export type MessageDef = v.InferOutput<typeof MessageDefSchema>;

export const CommandDefSchema = v.strictObject({
  id: IdSchema,
  name: v.string(),
  /** What it is for, as with a variable's `purpose`. */
  purpose: v.exactOptional(v.string()),
});

export const TakeSchema = v.strictObject({
  id: IdSchema,
  name: v.string(),
  durationUs: v.exactOptional(NonNegMicrosSchema),
  /** Script and continuity notes, for the scene sheet. */
  notes: v.exactOptional(v.string()),
  initial: v.strictObject({
    variables: v.record(IdSchema, ValueSchema),
    startScreens: v.record(IdSchema, IdSchema),
  }),
  /** Input log per device, as a path inside the archive. */
  recordings: v.array(v.strictObject({ deviceId: IdSchema, file: v.string() })),
});
export type Take = v.InferOutput<typeof TakeSchema>;

export const ParticipantSchema = v.strictObject({
  deviceId: IdSchema,
  /** Overrides the scene locale for this device. */
  locale: v.exactOptional(v.string()),
  system: v.exactOptional(SystemInitialSchema),
  startScreenId: IdSchema,
  screens: v.array(ScreenSchema),
  /** Device-level rules: active on any screen. */
  rules: v.array(RuleSchema),
});
export type Participant = v.InferOutput<typeof ParticipantSchema>;

export const SlateSchema = v.strictObject({
  enabled: v.boolean(),
  durationUs: v.picklist([250_000, 500_000, 1_000_000]),
  layout: v.picklist(['full', 'corner']),
  /** Corner layout: side of the code as a share of the screen's short side, never under 15 %. */
  size: v.pipe(v.number(), v.minValue(0.15), v.maxValue(1)),
  deviceIds: v.array(IdSchema),
});

export const SceneSchema = v.strictObject({
  id: IdSchema,
  name: v.string(),
  /** BCP 47 locale of the fiction: time and date format, direction, digits. */
  locale: v.string(),
  fiction: FictionSchema,
  participants: v.array(ParticipantSchema),
  variables: v.array(VariableDefSchema),
  messages: v.array(MessageDefSchema),
  commands: v.array(CommandDefSchema),
  takes: v.array(TakeSchema),
  /** The devices record what the actor does, one input log per attempt at a take (board AE). */
  recordInputs: v.boolean(),
  slate: SlateSchema,
});
export type Scene = v.InferOutput<typeof SceneSchema>;

export const TrashEntrySchema = v.strictObject({
  id: IdSchema,
  /** A flow is a device's participant taken out of one scene, the device staying in the project. */
  kind: v.picklist(['scene', 'screen', 'device', 'media', 'system', 'flow', 'take']),
  deletedAt: v.string(),
  origin: v.strictObject({ sceneId: v.exactOptional(IdSchema), deviceId: v.exactOptional(IdSchema) }),
  item: v.unknown(),
});

export const ProjectSchema = v.strictObject({
  formatVersion: v.pipe(v.number(), v.integer(), v.minValue(1)),
  id: IdSchema,
  name: v.string(),
  systems: v.array(SystemRefSchema),
  media: v.array(MediaSchema),
  devices: v.array(DeviceSchema),
  scenes: v.array(SceneSchema),
  trash: v.array(TrashEntrySchema),
});
export type Project = v.InferOutput<typeof ProjectSchema>;
