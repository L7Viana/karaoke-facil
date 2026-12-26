const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export const SIMPLE_NOISE_FLOOR = 0.015;
export const SIMPLE_VOCAL_CLARITY = 0.48;
export const DEFAULT_NOISE_FLOOR = 0.022;
export const MIN_VOCAL_CLARITY = 0.62;
export const ADVANCED_NOISE_STORAGE_KEY = 'nota100_noise_advanced';

/**
 * Constraints nativas do navegador para priorizar a voz e reduzir ruído/eco ambiente.
 * autoGainControl fica desligado para não amplificar o som de fundo durante pausas.
 */
export const VOICE_MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: false,
    channelCount: 1,
  },
};

export async function openVoiceStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia(VOICE_MIC_CONSTRAINTS);
  } catch {
    // Fallback para dispositivos/navegadores que rejeitam alguma constraint específica
    return navigator.mediaDevices.getUserMedia({ audio: true });
  }
}

let sharedCtx: AudioContext | null = null;

export function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!sharedCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx) sharedCtx = new Ctx();
  }
  if (sharedCtx && sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export interface VoiceAnalyserPipeline {
  analyser: AnalyserNode;
  buffer: Float32Array;
  setAdvanced: (advanced: boolean) => void;
  cleanup: () => void;
}

/**
 * Cria cadeia Web Audio com dois modos (ajustáveis em tempo real sem reiniciar o microfone):
 * - Simples (padrão): passa-alta leve (65 Hz) + passa-baixa aberto (16 kHz), mantendo a
 *   redução nativa do navegador sem cortar vozes suaves ou agudos naturais.
 * - Avançado: passa-faixa estrito na voz humana (85 Hz – 2800 Hz), cortando graves de
 *   baixo/bumbo/mesa e agudos de pratos/chiados/TV ao fundo.
 */
export function createVoiceAnalyser(
  stream: MediaStream,
  advanced = false,
): VoiceAnalyserPipeline | null {
  const ctx = getAudioContext();
  if (!ctx) return null;

  const source = ctx.createMediaStreamSource(stream);

  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.Q.value = 0.7;

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.Q.value = 0.7;

  const applyMode = (isAdvanced: boolean) => {
    highpass.frequency.value = isAdvanced ? 85 : 65;
    lowpass.frequency.value = isAdvanced ? 2800 : 16000;
  };
  applyMode(advanced);

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0;

  source.connect(highpass);
  highpass.connect(lowpass);
  lowpass.connect(analyser);

  const buffer = new Float32Array(analyser.fftSize);

  return {
    analyser,
    buffer,
    setAdvanced: applyMode,
    cleanup: () => {
      try {
        source.disconnect();
        highpass.disconnect();
        lowpass.disconnect();
        analyser.disconnect();
      } catch {
        // ignore disconnect errors
      }
    },
  };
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

export interface PitchDetectionResult {
  freq: number;
  rms: number;
  clarity: number;
}

/**
 * Calcula RMS simples do buffer (usado também para calibrar o piso de ruído da sala).
 */
export function computeRms(buf: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
}

/**
 * Autocorrelação normalizada com filtro de clareza vocal e interpolação parabólica:
 * - Rejeita sinais abaixo de `noiseFloor` (ruído de fundo / eco leve).
 * - Exige `clarity >= minClarity` (pico harmônico periódico típico de voz humana),
 *   descartando palmas, conversas, bateria, chiados e som embolado.
 */
export function autoCorrelate(
  buf: Float32Array,
  sampleRate: number,
  noiseFloor = DEFAULT_NOISE_FLOOR,
  minClarity = MIN_VOCAL_CLARITY,
): PitchDetectionResult {
  const rms = computeRms(buf);
  if (rms < noiseFloor) return { freq: -1, rms, clarity: 0 };

  // Remove offset DC para não distorcer a correlação
  let mean = 0;
  for (let i = 0; i < buf.length; i++) mean += buf[i];
  mean /= buf.length;

  const size = buf.length;
  const maxSamples = Math.floor(size / 2);
  const minLag = Math.max(12, Math.floor(sampleRate / 980)); // até ~B5
  const maxLag = Math.min(maxSamples - 2, Math.floor(sampleRate / 80)); // até ~E2
  if (maxLag <= minLag) return { freq: -1, rms, clarity: 0 };

  let energy = 0;
  for (let i = 0; i < maxSamples; i++) {
    const v = buf[i] - mean;
    energy += v * v;
  }
  if (energy < 1e-6) return { freq: -1, rms, clarity: 0 };

  let bestLag = -1;
  let bestCorr = -1;
  const corrs = new Float32Array(maxLag + 2);

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let lagEnergy = 0;
    for (let i = 0; i < maxSamples; i++) {
      const a = buf[i] - mean;
      const b = buf[i + lag] - mean;
      sum += a * b;
      lagEnergy += b * b;
    }
    const denom = Math.sqrt(energy * lagEnergy);
    const norm = denom > 0 ? sum / denom : 0;
    corrs[lag] = norm;
    if (norm > bestCorr) {
      bestCorr = norm;
      bestLag = lag;
    }
  }

  if (bestLag < minLag || bestCorr < minClarity) {
    return { freq: -1, rms, clarity: Math.max(0, bestCorr) };
  }

  // Escolhe o PRIMEIRO pico local forte (evita erro de oitava abaixo como 440Hz -> 220Hz)
  const peakThreshold = Math.max(minClarity, bestCorr * 0.92);
  let chosenLag = bestLag;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (
      corrs[lag] >= peakThreshold &&
      corrs[lag] >= corrs[lag - 1] &&
      corrs[lag] >= corrs[lag + 1]
    ) {
      chosenLag = lag;
      bestCorr = corrs[lag];
      break;
    }
  }
  bestLag = chosenLag;

  // Interpolação parabólica para maior precisão em cents
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const y1 = corrs[bestLag - 1];
    const y2 = corrs[bestLag];
    const y3 = corrs[bestLag + 1];
    const denom = y1 - 2 * y2 + y3;
    if (Math.abs(denom) > 1e-6) {
      refinedLag = bestLag + (0.5 * (y1 - y3)) / denom;
    }
  }

  const freq = sampleRate / refinedLag;
  if (!Number.isFinite(freq) || freq < 80 || freq > 980) {
    return { freq: -1, rms, clarity: Math.max(0, bestCorr) };
  }

  return { freq, rms, clarity: Math.min(1, bestCorr) };
}

/**
 * Executa detecção de afinação no modo simples (mais aberto para não cortar voz suave)
 * ou avançado (exige mais clareza harmônica e usa o piso calibrado da sala).
 */
export function detectVoicePitch(
  buf: Float32Array,
  sampleRate: number,
  advanced: boolean,
  advancedNoiseFloor = DEFAULT_NOISE_FLOOR,
): PitchDetectionResult {
  return advanced
    ? autoCorrelate(buf, sampleRate, advancedNoiseFloor, MIN_VOCAL_CLARITY)
    : autoCorrelate(buf, sampleRate, SIMPLE_NOISE_FLOOR, SIMPLE_VOCAL_CLARITY);
}

/**
 * Amostra ~2s de ruído ambiente da sala/TV e retorna o piso RMS recomendado.
 */
export function calibrateRoomNoise(
  analyser: AnalyserNode,
  buffer: Float32Array,
  durationMs = 2000,
): Promise<number> {
  return new Promise((resolve) => {
    const samples: number[] = [];
    const start = performance.now();

    const step = () => {
      analyser.getFloatTimeDomainData(buffer as Float32Array<ArrayBuffer>);
      samples.push(computeRms(buffer));
      if (performance.now() - start >= durationMs) {
        samples.sort((a, b) => a - b);
        const p85 = samples[Math.floor(samples.length * 0.85)] ?? DEFAULT_NOISE_FLOOR;
        const floor = Math.max(0.018, Math.min(0.18, Math.round((p85 * 1.45 + 0.008) * 1000) / 1000));
        resolve(floor);
        return;
      }
      requestAnimationFrame(step);
    };

    requestAnimationFrame(step);
  });
}
