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
  | 'blockedWhileClockRunning';

export interface Notice {
  code: NoticeCode;
  params: Record<string, string | number>;
}

export const notice = (code: NoticeCode, params: Record<string, string | number | undefined> = {}): Notice => {
  const clean: Record<string, string | number> = {};
  for (const [k, val] of Object.entries(params)) if (val !== undefined) clean[k] = val;
  return { code, params: clean };
};
