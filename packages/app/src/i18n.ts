// SPDX-License-Identifier: GPL-3.0-or-later
// Texts of the app's own interface (not of the fiction, which each scene sets).
// Spanish and English; the browser's language picks one until Settings exist.

const es = {
  menuTitle: 'Menú del actor',
  restartTake: 'Reiniciar toma',
  restartTakeHint: 'Este dispositivo vuelve al principio de su flujo y sigue el reloj de la escena',
  exit: 'Salir',
  exitHint: 'Guarda y deja de simular en este dispositivo',
  cancel: 'Volver',
  exited: 'Simulación detenida en este dispositivo',
  enterAgain: 'Volver a entrar',
};

export type Texts = typeof es;

const en: Texts = {
  menuTitle: 'Actor menu',
  restartTake: 'Restart take',
  restartTakeHint: 'This device goes back to the start of its flow and follows the scene clock',
  exit: 'Exit',
  exitHint: 'Saves and stops simulating on this device',
  cancel: 'Back',
  exited: 'Simulation stopped on this device',
  enterAgain: 'Enter again',
};

export const t: Texts = navigator.language.toLowerCase().startsWith('es') ? es : en;
