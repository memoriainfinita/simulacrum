// SPDX-License-Identifier: GPL-3.0-or-later
// What the editor says about each rule (board AU): the integrity notices that
// fall on it (a screen, variable, message or medium that is gone, a value that
// is not one of its variable's, an event the device does not have) and two
// that only inform: Vibrar does nothing on a PC or a monitor, and a rule on
// Volver may let a second press leave the app.
import { checkIntegrity, eventOnDevice } from '../format/integrity.ts';
import type { Project } from '../model/schema.ts';
import { actionsOf, rulesOf } from '../model/walk.ts';
import { notice, type Notice, type NoticeCode } from '../notice.ts';

/** Notices that describe how a rule behaves, not something to fix. */
export const INFO_NOTICES: readonly NoticeCode[] = ['vibrateUnsupported', 'backMayLeave'];

export const ruleKey = (sceneId: string, deviceId: string, ruleId: string): string => `${sceneId}/${deviceId}/${ruleId}`;

/** Notices of every rule of the project, by ruleKey; rules without any are left out. */
export function ruleNotices(project: Project): Map<string, Notice[]> {
  const out = new Map<string, Notice[]>();
  const add = (key: string, n: Notice) => {
    const list = out.get(key);
    if (list) list.push(n);
    else out.set(key, [n]);
  };
  for (const n of checkIntegrity(project)) {
    const { sceneId, deviceId, ruleId } = n.params;
    if (ruleId !== undefined) add(ruleKey(String(sceneId), String(deviceId), String(ruleId)), n);
  }
  const devices = new Map(project.devices.map((d) => [d.id, d]));
  for (const scene of project.scenes) {
    for (const p of scene.participants) {
      const device = devices.get(p.deviceId);
      for (const site of rulesOf(p)) {
        const key = ruleKey(scene.id, p.deviceId, site.rule.id);
        const ctx = { sceneId: scene.id, deviceId: p.deviceId, ruleId: site.rule.id };
        if (site.rule.event.type === 'back' && (!device || eventOnDevice('back', device))) add(key, notice('backMayLeave', ctx));
        if (device && (device.type === 'pc' || device.type === 'monitor')) {
          for (const { action } of actionsOf(site.rule.actions)) {
            if (action.type === 'vibrate') {
              add(key, notice('vibrateUnsupported', { ...ctx, deviceType: device.type }));
              break;
            }
          }
        }
      }
    }
  }
  return out;
}
