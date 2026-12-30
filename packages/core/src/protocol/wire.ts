// SPDX-License-Identifier: GPL-3.0-or-later
// Messages between devices over the data channel. Connection handling
// (WebRTC, signalling) is outside the core; these are the envelopes and the
// validation of what arrives.
import * as v from 'valibot';
import { CalibrationSchema, DeviceTypeSchema, IdSchema, KELVIN, MicrosSchema, SafeAreaSchema, ValueSchema } from '../model/schema.ts';
import { ClockCommandSchema, EnvelopeSchema, VarOpSchema } from '../log/schema.ts';

const int = v.pipe(v.number(), v.integer(), v.minValue(0));
const kelvin = v.pipe(v.number(), v.minValue(KELVIN.min), v.maxValue(KELVIN.max));
const unit = v.pipe(v.number(), v.minValue(0), v.maxValue(1));

/** What the camera sees over a device's scene (K, AK): tracking on or off and the image correction. */
export const ShootWireSchema = v.strictObject({ tracking: v.boolean(), colorTemperatureK: kelvin, brightness: unit });
/** "Antes de rodar" (AS): how many of the checks set by hand are marked. */
const ChecksSchema = v.strictObject({ done: int, of: int });

export const WireSchema = v.variant('type', [
  // pairing and identity
  v.strictObject({
    type: v.literal('hello'),
    instanceId: IdSchema,
    /** The name the user gave this device (Settings), shown in the other devices' lists. */
    name: v.pipe(v.string(), v.maxLength(80)),
    appVersion: v.string(),
    formatVersion: int,
    role: v.picklist(['central', 'operator', 'actor']),
  }),
  /** Asked by a joining actor; the central answers with a new roster, whether it took it or not. */
  v.strictObject({ type: v.literal('assign'), instanceId: IdSchema, deviceId: IdSchema }),
  /** From the central: the scene's devices and who holds each, for "¿Qué dispositivo eres?". */
  v.strictObject({
    type: v.literal('roster'),
    projectId: IdSchema,
    scene: v.strictObject({ id: IdSchema, name: v.string() }),
    devices: v.array(
      v.strictObject({
        id: IdSchema,
        name: v.string(),
        type: DeviceTypeSchema,
        profile: v.strictObject({ width: v.pipe(v.number(), v.minValue(1)), height: v.pipe(v.number(), v.minValue(1)), orientation: v.picklist(['portrait', 'landscape']) }),
        /** Its calibration profile, if it has one (AK): Preparar shows it and offers it to a device that replaces this one. */
        calibration: v.exactOptional(CalibrationSchema),
      }),
    ),
    /** deviceId → instanceId */
    assignments: v.record(IdSchema, IdSchema),
    /** Instances linked to the central right now. */
    alive: v.array(IdSchema),
    /** The device asked for, when this roster answers an `assign`: given if the assignments say so. */
    answering: v.exactOptional(IdSchema),
  }),
  // clock offset
  v.strictObject({ type: v.literal('ping'), t0: MicrosSchema }),
  v.strictObject({ type: v.literal('pong'), t0: MicrosSchema, t1: MicrosSchema, t2: MicrosSchema }),
  // project
  /**
   * "Enviar a dispositivos" (L): announces a transfer. Each scene goes as
   * `scenes/<id>.json` (the actor's part of it) and each medium as its file,
   * over the files channel, after the device says which ones it lacks; one it
   * already holds with the same hash is not sent again when `changedOnly`.
   */
  v.strictObject({
    type: v.literal('push'),
    transferId: IdSchema,
    projectId: IdSchema,
    sceneIds: v.array(IdSchema),
    files: v.array(v.strictObject({ path: v.string(), hash: v.string(), bytes: int })),
    changedOnly: v.boolean(),
  }),
  v.strictObject({ type: v.literal('pushNeed'), transferId: IdSchema, need: v.array(v.string()) }),
  /** The central stopped sending ("Cancelar"): the device drops what it had of this transfer. */
  v.strictObject({ type: v.literal('pushCancel'), transferId: IdSchema }),
  /** From a device: the scenes of the project it holds, each with the hash of its part, for "enviada a 2 de 3". */
  v.strictObject({ type: v.literal('held'), projectId: IdSchema, scenes: v.record(IdSchema, v.string()) }),
  /** The device kept the transfer (ok), could not (failed), or would not with its clock running (refused). */
  v.strictObject({ type: v.literal('pushDone'), transferId: IdSchema, status: v.picklist(['ok', 'failed', 'refused']) }),
  /** The scene the devices play; one not in `deviceIds` shows its rest screen. */
  v.strictObject({ type: v.literal('activateScene'), sceneId: IdSchema, name: v.string(), deviceIds: v.array(IdSchema) }),
  /** "Actualizar" for a device whose version cannot read the project: it looks for a new version. */
  v.strictObject({ type: v.literal('updateApp') }),
  // take control
  /**
   * Where the active scene stands, from the central: its take and attempt, and
   * its clock on the central's time. Sent when a device enters the simulation,
   * on Reiniciar, on a jump and when a new attempt starts; the device goes to
   * that instant without firing what came before (seek), and follows the
   * `clock` commands from there. `lateUs`: how late a message may arrive and
   * still count, as set on the central, the same on every device.
   */
  v.strictObject({
    type: v.literal('take'),
    sceneId: IdSchema,
    takeId: v.nullable(IdSchema),
    run: int,
    clock: v.strictObject({ running: v.boolean(), baseUs: v.number(), anchorUs: v.number() }),
    lateUs: v.exactOptional(int),
  }),
  /** From a device, for the operator: where it is, its screen and its battery (null where the browser does not say). */
  v.strictObject({
    type: v.literal('status'),
    deviceId: IdSchema,
    state: v.picklist(['preparing', 'ready', 'simulation', 'rest']),
    screenId: v.nullable(IdSchema),
    battery: v.nullable(v.pipe(v.number(), v.minValue(0), v.maxValue(100))),
    charging: v.nullable(v.boolean()),
    checks: v.exactOptional(ChecksSchema),
    /** In the simulation: tracking and the image correction as the device shows them. */
    shoot: v.exactOptional(ShootWireSchema),
  }),
  /** From the operator: a device enters (from Listo) or leaves the simulation. */
  v.strictObject({ type: v.literal('simulation'), deviceId: IdSchema, on: v.boolean() }),
  /** The central lost the thread of a device's replica: a full one, please. */
  v.strictObject({ type: v.literal('replicaRequest'), deviceId: IdSchema }),
  // Start, pause and full reset of the take, for every device.
  v.strictObject({ type: v.literal('clock'), command: ClockCommandSchema }),
  // "Reiniciar toma" on one device: it joins the running scene clock.
  v.strictObject({ type: v.literal('restartTake'), deviceId: IdSchema }),
  v.strictObject({ type: v.literal('command'), deviceId: IdSchema, commandId: IdSchema }),
  /** From the operator, live (K, AK): tracking on or off, or another image correction, on one device. */
  v.strictObject({ type: v.literal('shoot'), deviceId: IdSchema, tracking: v.exactOptional(v.boolean()), colorTemperatureK: v.exactOptional(kelvin), brightness: v.exactOptional(unit) }),
  /** From the operator (AP, "Mostrar ahora"): the slate once, for its length, without starting the clock. */
  v.strictObject({ type: v.literal('slateNow'), deviceId: IdSchema }),
  /** From the operator (AK): the device opens its calibration. */
  v.strictObject({ type: v.literal('calibrate'), deviceId: IdSchema }),
  /** From a device (AK): the profile it measured, for the central to keep in the project. */
  v.strictObject({ type: v.literal('calibration'), deviceId: IdSchema, profile: CalibrationSchema }),
  /** From an actor in the simulation: what its camera's cutout covers of its screen; null: nothing. */
  v.strictObject({ type: v.literal('cutout'), deviceId: IdSchema, area: v.nullable(SafeAreaSchema) }),
  v.strictObject({ type: v.literal('variableOp'), op: VarOpSchema }),
  v.strictObject({ type: v.literal('message'), envelope: EnvelopeSchema }),
  // logs and supervision
  v.strictObject({ type: v.literal('log'), takeId: IdSchema, run: int, deviceId: IdSchema, text: v.string() }),
  /** A notice raised on a device (engine or runtime), for the operator's panel. */
  v.strictObject({ type: v.literal('notice'), deviceId: IdSchema, code: v.string(), params: v.record(v.string(), v.union([v.string(), v.number()])) }),
  v.strictObject({ type: v.literal('replica'), deviceId: IdSchema, seq: int, full: v.boolean(), changes: v.record(v.string(), v.unknown()), vars: v.exactOptional(v.unknown()) }),
  /**
   * For an operator (boards E, R): where the active scene stands and each of
   * its devices, from the central; the project itself travels as a `push` of
   * project.json and its media.
   */
  v.strictObject({
    type: v.literal('opState'),
    sceneId: v.nullable(IdSchema),
    takeId: v.nullable(IdSchema),
    run: int,
    clock: v.strictObject({ running: v.boolean(), baseUs: v.number(), anchorUs: v.number() }),
    rows: v.array(
      v.strictObject({
        deviceId: IdSchema,
        presence: v.picklist(['simulation', 'ready', 'preparing', 'rest', 'linked', 'offline']),
        screenId: v.nullable(IdSchema),
        battery: v.nullable(v.pipe(v.number(), v.minValue(0), v.maxValue(100))),
        charging: v.nullable(v.boolean()),
        latencyMs: v.nullable(v.number()),
        checks: v.exactOptional(ChecksSchema),
        shoot: v.exactOptional(ShootWireSchema),
      }),
    ),
    /** The shared variables shown to the operator, as a device has them. */
    values: v.record(IdSchema, ValueSchema),
    /** The central this one took over from (board AV): when it comes back as operator, it is told so. */
    formerCentral: v.nullable(IdSchema),
    /**
     * "Ensayo en el editor" (2026-12-28): no actor is linked, so the panel
     * drives the scene open in the central's editor, whose previews play it.
     */
    rehearsal: v.exactOptional(v.literal(true)),
    /** The scene shown is the one open in the central's editor: its devices not linked are played there. */
    open: v.exactOptional(v.literal(true)),
  }),
  /** From an operator: another scene becomes the active one (board E). */
  v.strictObject({ type: v.literal('activate'), sceneId: IdSchema }),
  /** From an operator: "Enviar ahora", a message a device dropped for arriving late (board AW). */
  v.strictObject({ type: v.literal('resend'), deviceId: IdSchema, messageId: IdSchema }),
  /**
   * Signalling through the central (board AV): an offer or answer code between
   * two linked instances, so an operator opens its own link with each actor
   * and with the other operators without a QR.
   */
  v.strictObject({ type: v.literal('signal'), from: IdSchema, to: IdSchema, code: v.pipe(v.string(), v.maxLength(20_000)) }),
  // coming back after leaving the page (design of 2026-12-22)
  /**
   * From the central to an actor: the offer of a standby connection kept for
   * it, so it can come back without a QR if its page closes or reloads.
   * null: no standby (this central cannot keep one).
   */
  v.strictObject({ type: v.literal('rejoinOffer'), reserveId: IdSchema, code: v.nullable(v.pipe(v.string(), v.maxLength(20_000))) }),
  /** From the actor: the answer it will give again after reloading; null when its browser cannot fix its ICE credentials. */
  v.strictObject({ type: v.literal('rejoinAnswer'), reserveId: IdSchema, code: v.nullable(v.pipe(v.string(), v.maxLength(20_000))) }),
  /** From the central, before `take`, to a device back in the attempt it left: its own state as the replica last had it. */
  v.strictObject({ type: v.literal('resumeState'), deviceId: IdSchema, takeId: v.nullable(IdSchema), run: int, state: v.record(v.string(), v.unknown()) }),
  // succession
  /** Operators in the order they paired: the first one alive succeeds the central. */
  v.strictObject({ type: v.literal('operators'), order: v.array(IdSchema) }),
  v.strictObject({ type: v.literal('takeover'), instanceId: IdSchema }),
]);
export type Wire = v.InferOutput<typeof WireSchema>;

export function parseWire(data: unknown): Wire | null {
  const r = v.safeParse(WireSchema, data);
  return r.success ? r.output : null;
}
