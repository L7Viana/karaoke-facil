const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

let sharedCtx: AudioContext | null = null;

export function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!sharedCtx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx) sharedCtx = new Ctx();
  }
  if (sharedCtx && sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function playTick(enabled: boolean, freq = 520, duration = 0.045, vol = 0.055): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, ctx.currentTime);
  gain.gain.setValueAtTime(vol, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + duration);
}

export function playFanfare(enabled: boolean, score100: number): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes =
    score100 >= 90
      ? [523.25, 659.25, 783.99, 1046.5]
      : score100 >= 75
        ? [440, 554.37, 659.25]
        : score100 >= 55
          ? [392, 493.88]
          : [311.13, 277.18, 220];

  notes.forEach((f, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = score100 >= 55 ? 'triangle' : 'sawtooth';
    const start = now + i * 0.095;
    osc.frequency.setValueAtTime(f, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.11, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(
      0.001,
      start + (i === notes.length - 1 ? 0.65 : 0.25),
    );
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + (i === notes.length - 1 ? 0.7 : 0.28));
  });
}

export function midiToNoteName(midi: number): string {
  const nearest = Math.round(midi);
  const name = NOTE_NAMES[((nearest % 12) + 12) % 12];
  const octave = Math.floor(nearest / 12) - 1;
  return `${name}${octave}`;
}

export function freqToNoteInfo(freq: number): {
  midi: number;
  nearest: number;
  cents: number;
  label: string;
} {
  const midi = 69 + 12 * Math.log2(freq / 440);
  const nearest = Math.round(midi);
  const cents = Math.round((midi - nearest) * 100);
  return { midi, nearest, cents, label: midiToNoteName(nearest) };
}

export function autoCorrelate(buf: Float32Array, sampleRate: number): { freq: number; rms: number } {
  let rms = 0;
  for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / buf.length);
  if (rms < 0.015) return { freq: -1, rms };

  const size = buf.length;
  let r1 = 0;
  let r2 = size - 1;
  const thres = 0.2;
  for (let i = 0; i < size / 2; i++) {
    if (Math.abs(buf[i]) < thres) {
      r1 = i;
      break;
    }
  }
  for (let i = 1; i < size / 2; i++) {
    if (Math.abs(buf[size - i]) < thres) {
      r2 = size - i;
      break;
    }
  }

  const sliced = buf.slice(r1, r2);
  const len = sliced.length;
  if (len < 32) return { freq: -1, rms };

  const c = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let sum = 0;
    for (let j = 0; j < len - i; j++) sum += sliced[j] * sliced[j + i];
    c[i] = sum;
  }

  let d = 0;
  while (d < len - 1 && c[d] > c[d + 1]) d++;
  let maxVal = -1;
  let maxPos = -1;
  for (let i = d; i < len; i++) {
    if (c[i] > maxVal) {
      maxVal = c[i];
      maxPos = i;
    }
  }
  if (maxPos <= 0) return { freq: -1, rms };
  const freq = sampleRate / maxPos;
  if (freq < 70 || freq > 1050) return { freq: -1, rms };
  return { freq, rms };
}
