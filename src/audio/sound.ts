// Optional, muted-by-default cues synthesised on the fly (no audio files,
// no microphone). Kept quiet so they never compete with the call.
let ctx: AudioContext | null = null;

export function unlockAudio() {
  try {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    ctx = null;
  }
}

export type Cue = "draw" | "reveal" | "pair" | "soft";

const NOTES: Record<Cue, { f: number; t: number; d: number }[]> = {
  draw: [
    { f: 587, t: 0, d: 0.1 },
    { f: 784, t: 0.08, d: 0.16 },
  ],
  reveal: [
    { f: 523, t: 0, d: 0.5 },
    { f: 659, t: 0.05, d: 0.5 },
    { f: 784, t: 0.1, d: 0.6 },
  ],
  pair: [
    { f: 440, t: 0, d: 0.2 },
    { f: 660, t: 0.15, d: 0.32 },
  ],
  soft: [{ f: 523, t: 0, d: 0.2 }],
};

export function playCue(cue: Cue) {
  try {
    if (!ctx || ctx.state !== "running") return;
    const now = ctx.currentTime;
    for (const n of NOTES[cue]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = n.f;
      gain.gain.setValueAtTime(0, now + n.t);
      gain.gain.linearRampToValueAtTime(0.035, now + n.t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.d + 0.02);
    }
  } catch {
    /* sound is never required to follow the game */
  }
}
