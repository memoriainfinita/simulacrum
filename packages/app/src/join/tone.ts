// SPDX-License-Identifier: GPL-3.0-or-later
// "Sonido · Probar" in Preparar: a short tone made here, so the check needs
// no media. Started from the button's click, which is the gesture browsers
// ask for before playing. Muted (?mute), it only starts the audio output.
let ctx: AudioContext | null = null;

export async function playTestTone(muted: boolean): Promise<boolean> {
  try {
    ctx ??= new AudioContext();
    await ctx.resume();
    if (!muted) {
      const t0 = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 660;
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(0.2, t0 + 0.02);
      gain.gain.linearRampToValueAtTime(0, t0 + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.32);
    }
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

/** The audio output this page started, for the simulation to reuse. */
export const unlockAudio = () => playTestTone(true).then(() => undefined);
