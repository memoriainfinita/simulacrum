// SPDX-License-Identifier: GPL-3.0-or-later
// The core never carries interface text: it reports codes with parameters and
// the interface turns them into sentences in its own language.

export type NoticeCode =
  | 'brokenReference'
  | 'duplicateId'
  | 'messageWrongSender'
  | 'ruleNeverFires'
  | 'chainLimit'
  | 'mediaWithoutDuration'
  | 'fontWithoutLicense'
  | 'messageDropped'
  | 'variableTypeMismatch'
  | 'vibrateUnsupported'
  | 'blockedWhileClockRunning'
  /** A variable write or message from another run of the take. */
  | 'otherRun'
  /** "Parar" arrived after its instant: applied on arrival. */
  | 'clockCommandLate'
  /** What the actor did could not be written to the take's log (no space, or the browser refused). */
  | 'logNotSaved'
  | 'invalidValue'
  | 'overlayStartScreen'
  | 'mediaKindMismatch'
  /** The rule's event does not exist on this type of device. */
  | 'eventNotForDevice'
  /** A rule on the Volver button: the actor's trap catches it, but a second Volver may leave the app. Information, not an error. */
  | 'backMayLeave'
  /** Editing: the rule cannot live there (`event`, `level`). */
  | 'ruleLevelRefused'
  /** The fiction start is not a real date or time (2026-02-30, 25:00). */
  | 'invalidFictionDate'
  /** The slate is enabled but no device draws it: the pre-roll runs with only idle screens. */
  | 'slateWithoutDevices'
  /** A user id uses a prefix the system keeps for itself (`system:`). */
  | 'reservedId'
  /** The scene time passed the take's duration; the take goes on. */
  | 'takeOverrun'
  /** Editing: the item does not exist (`kind`, `id`). */
  | 'notFound'
  /** Editing: the start screen cannot be deleted until another one is chosen. */
  | 'startScreenInUse'
  /** Editing: scenes, screens, devices, media and packs are deleted to the trash. */
  | 'useTrash'
  /** Editing: `id`, `type` or the device of a participant do not change. */
  | 'fieldNotEditable'
  /** Editing: the result does not fit the model (`kind`, `id`, `path`, `message`). */
  | 'invalidEdit'
  /** Editing: another variable, message, command or option of the scene has this name (`kind`, `name`). */
  | 'nameTaken'
  /** Editing: a message goes from a device to the same device. */
  | 'messageToSelf'
  /** Editing: the last option of an option variable cannot be removed. */
  | 'lastOption'
  /** Editing: system variables are not renamed, retyped or removed; their initial value is the fiction's. */
  | 'systemVariable'
  /** Restoring: a screen whose device is not in the scene needs a target. */
  | 'restoreNeedsTarget'
  /** Editing: a project keeps at least one scene. */
  | 'lastScene'
  /** Editing or restoring: the device already takes part in the scene (`sceneId`, `deviceId`). */
  | 'alreadyInScene'
  /** The take's log was recorded with a different flow: the replay may not match what was shot. */
  | 'logProjectChanged'
  /** The flow set a theme the device's system pack does not have (`theme`, `systemId`): it stays as it is. */
  | 'themeUnavailable'
  /** A system element's role is not in the device's pack (`elementId`, `role`, `systemId`): it is drawn empty. */
  | 'componentMissing'
  /** The device's pack has no font for the scripts of the fiction's language (`systemId`, `locale`, `scripts`): that text falls back to whatever the browser has. */
  | 'fontMissing'
  /** Editing: a built-in pack is not edited; "Duplicar para editar" makes a copy of the project's own (`systemId`). */
  | 'packNotEditable'
  /** Editing: a pack value that cannot go into CSS (`group`, `role`). */
  | 'unsafeValue';

export interface Notice {
  code: NoticeCode;
  params: Record<string, string | number>;
}

export const notice = (code: NoticeCode, params: Record<string, string | number | undefined> = {}): Notice => {
  const clean: Record<string, string | number> = {};
  for (const [k, val] of Object.entries(params)) if (val !== undefined) clean[k] = val;
  return { code, params: clean };
};
