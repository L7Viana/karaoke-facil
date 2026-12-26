import type { VoiceFrame, VoiceScoreBreakdown } from '../types';

/**
 * Filtra picos isolados de 1 frame (ruído de microfone ou salto de oitava momentâneo)
 * antes de avaliar a afinação real do cantor.
 */
function smoothGlitches(voiced: VoiceFrame[]): VoiceFrame[] {
  if (voiced.length < 3) return voiced;
  const cleaned: VoiceFrame[] = [];
  for (let i = 0; i < voiced.length; i++) {
    const prev = voiced[i - 1];
    const curr = voiced[i];
    const next = voiced[i + 1];
    if (prev && next) {
      const jumpPrev = Math.abs(curr.midi - prev.midi);
      const jumpNext = Math.abs(curr.midi - next.midi);
      const span = Math.abs(prev.midi - next.midi);
      // Pico isolado (ex.: microfone captou harmônico/barulho por 1 frame)
      if (jumpPrev >= 8 && jumpNext >= 8 && span <= 4) {
        continue;
      }
    }
    cleaned.push(curr);
  }
  return cleaned;
}

/**
 * Avaliação vocal equilibrada (meio-termo entre divertido e criterioso):
 * - Sustentação & Controle (50%): presença vocal nas frases (considerando intros/solos instrumentais),
 *   fluidez melódica e firmeza de tom.
 * - Afinação (30%): desvio médio em cents, taxa de acerto (≤22 / ≤34 cents), com filtro de ruído
 *   e tolerância natural ao vibrato (avalia positivamente quando próximo ao tom correto).
 * - Projeção & Expressividade (20%): volume vocal firme (sem sussurro nem grito estourado) e
 *   variação expressiva ao longo da música.
 * - Participação mínima: 6s cantados (tempo real) já liberam 100% da nota (evita nota alta cantando só 2s).
 */
const DEFAULT_FRAME_MS = 60;
const MAX_FRAME_DELTA_MS = 400;

function getFrameDeltaMs(prev: VoiceFrame | undefined, curr: VoiceFrame): number {
  if (prev && Number.isFinite(prev.ts) && Number.isFinite(curr.ts)) {
    const dt = curr.ts - prev.ts;
    if (dt >= 0) {
      return Math.min(dt, MAX_FRAME_DELTA_MS);
    }
  }
  return DEFAULT_FRAME_MS;
}

function measureVoicedTiming(
  frames: VoiceFrame[],
  firstVoicedIdx: number,
): { voicedMs: number; activeElapsedMs: number } {
  if (firstVoicedIdx < 0) return { voicedMs: 0, activeElapsedMs: 0 };
  let voicedMs = 0;
  let activeElapsedMs = 0;
  for (let i = firstVoicedIdx; i < frames.length; i++) {
    const curr = frames[i];
    const dt = i === firstVoicedIdx ? DEFAULT_FRAME_MS : getFrameDeltaMs(frames[i - 1], curr);
    activeElapsedMs += dt;
    if (curr.voiced && curr.freq > 0) {
      voicedMs += dt;
    }
  }
  return { voicedMs, activeElapsedMs };
}

export function calculateVoiceScore(frames: VoiceFrame[]): VoiceScoreBreakdown {
  if (frames.length === 0) {
    return {
      pitch: 0,
      sustain: 0,
      dynamics: 0,
      total: 0,
      voicedSeconds: 0,
      usedSimulator: false,
    };
  }

  const firstVoicedIdx = frames.findIndex((f) => f.voiced && f.freq > 0);
  const rawVoiced = frames.filter((f) => f.voiced && f.freq > 0);
  const usedSimulator = frames.some((f) => f.simulated);
  const { voicedMs, activeElapsedMs } = measureVoicedTiming(frames, firstVoicedIdx);
  const voicedSeconds = Math.round((voicedMs / 1000) * 10) / 10;

  if (rawVoiced.length < 4) {
    return {
      pitch: 12,
      sustain: 10,
      dynamics: 12,
      total: 12,
      voicedSeconds,
      usedSimulator,
    };
  }

  const voiced = smoothGlitches(rawVoiced);

  // 1) Afinação (30%) — flexível: avalia positivamente quando está próximo ao tom correto
  const absCentsList = voiced.map((f) => Math.min(50, Math.abs(f.cents)));
  const avgAbsCents = absCentsList.reduce((sum, c) => sum + c, 0) / absCentsList.length;

  let within22 = 0;
  let within34 = 0;
  let veryOff = 0;
  for (const c of absCentsList) {
    if (c <= 22) within22++;
    if (c <= 34) within34++;
    if (c > 38) veryOff++;
  }
  const rate22 = within22 / absCentsList.length;
  const rate34 = within34 / absCentsList.length;
  const veryOffRate = veryOff / absCentsList.length;

  let pitchCurve: number;
  if (avgAbsCents <= 12) {
    pitchCurve = 100 - avgAbsCents * 0.5; // 94–100 (cravado ou quase perfeito)
  } else if (avgAbsCents <= 24) {
    pitchCurve = 94 - (avgAbsCents - 12) * 1.35; // 77.8–94 (próximo ao tom: nota boa!)
  } else if (avgAbsCents <= 36) {
    pitchCurve = 77.8 - (avgAbsCents - 24) * 1.8; // 56.2–77.8 (razoável / quase lá)
  } else {
    pitchCurve = 56.2 - (avgAbsCents - 36) * 2.0; // 28.2–56.2
  }

  const accuracyScore = (rate22 * 0.62 + rate34 * 0.38) * 100;

  // Penalidade leve apenas para oscilações bruscas (tolera vibrato natural e micro-ajustes)
  const diffs: number[] = [];
  for (let i = 1; i < voiced.length; i++) {
    if (Math.abs(voiced[i].midi - voiced[i - 1].midi) < 0.85) {
      diffs.push(Math.abs(voiced[i].cents - voiced[i - 1].cents));
    }
  }
  const avgJitter = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : 8;
  const wobblePenalty = Math.max(0, Math.min(9, (avgJitter - 13) * 0.65));
  const offPenalty = veryOffRate * 11;

  const pitch = Math.max(
    18,
    Math.min(100, Math.round(pitchCurve * 0.5 + accuracyScore * 0.5 - wobblePenalty - offPenalty)),
  );

  // 2) Sustentação & Controle (50%) — ignora introdução instrumental (conta a partir da 1ª nota)
  const voicedRatio = activeElapsedMs > 0 ? voicedMs / activeElapsedMs : 0;
  const presenceFactor = Math.min(1, Math.pow(voicedRatio / 0.58, 1.15));

  let smoothTransitions = 0;
  let totalTransitions = 0;
  let sustainedRuns = 0;
  let currentRun = 1;
  let totalRuns = 0;

  for (let i = 1; i < frames.length; i++) {
    const prev = frames[i - 1];
    const curr = frames[i];
    if (curr.voiced && prev.voiced) {
      currentRun++;
      totalTransitions++;
      if (Math.abs(curr.midi - prev.midi) <= 5.5) {
        smoothTransitions++;
      }
    } else if (!curr.voiced && prev.voiced) {
      totalRuns++;
      if (currentRun >= 5) sustainedRuns++;
      currentRun = 0;
    } else if (curr.voiced && !prev.voiced) {
      currentRun = 1;
    }
  }
  if (frames[frames.length - 1].voiced) {
    totalRuns++;
    if (currentRun >= 5) sustainedRuns++;
  }

  const smoothness = totalTransitions > 0 ? smoothTransitions / totalTransitions : 0.45;
  const runQuality = totalRuns > 0 ? sustainedRuns / totalRuns : 0.45;
  const sustainRaw = presenceFactor * 46 + smoothness * 32 + runQuality * 22;
  const sustain = Math.max(
    14,
    Math.min(100, Math.round(sustainRaw * (0.6 + 0.4 * (pitch / 100)))),
  );

  // 3) Projeção & Expressividade (20%)
  const avgRms = voiced.reduce((sum, f) => sum + f.rms, 0) / voiced.length;
  const variance =
    voiced.reduce((sum, f) => sum + Math.pow(f.rms - avgRms, 2), 0) / voiced.length;
  const stdRms = Math.sqrt(variance);

  let projection: number;
  if (avgRms < 0.038) {
    projection = (avgRms / 0.038) * 36;
  } else if (avgRms <= 0.13) {
    projection = 36 + ((avgRms - 0.038) / 0.092) * 38;
  } else if (avgRms <= 0.28) {
    projection = 74;
  } else {
    projection = Math.max(42, 74 - (avgRms - 0.28) * 140);
  }

  const expressivity = Math.min(26, (stdRms / 0.05) * 26);
  const dynamics = Math.max(16, Math.min(100, Math.round(projection + expressivity)));

  // Fator de tempo mínimo: 6s cantados (tempo real) liberam 100% da nota
  const coverageFactor = voicedSeconds >= 6 ? 1 : 0.32 + 0.68 * (voicedSeconds / 6);
  const rawTotal = sustain * 0.5 + pitch * 0.3 + dynamics * 0.2;
  const total = Math.max(0, Math.min(100, Math.round(rawTotal * coverageFactor)));

  return {
    pitch,
    sustain,
    dynamics,
    total,
    voicedSeconds,
    usedSimulator,
  };
}

/**
 * Combina a avaliação de 2 ou mais microfones em UMA única nota de apresentação
 * (sem disputa entre cantores), ponderando pelo tempo efetivamente cantado por cada voz.
 */
export function combineVoiceBreakdowns(frameLists: VoiceFrame[][]): VoiceScoreBreakdown {
  const scored = frameLists
    .map((frames) => ({ frames, breakdown: calculateVoiceScore(frames) }))
    .filter((x) => x.frames.some((f) => f.voiced && f.freq > 0));

  if (scored.length === 0) {
    return calculateVoiceScore([]);
  }
  if (scored.length === 1) {
    return scored[0].breakdown;
  }

  let totalWeight = 0;
  let pitchSum = 0;
  let sustainSum = 0;
  let dynamicsSum = 0;
  let totalSum = 0;
  let voicedSecondsSum = 0;
  let usedSimulator = false;

  for (const item of scored) {
    const w = Math.max(0.5, item.breakdown.voicedSeconds);
    totalWeight += w;
    pitchSum += item.breakdown.pitch * w;
    sustainSum += item.breakdown.sustain * w;
    dynamicsSum += item.breakdown.dynamics * w;
    totalSum += item.breakdown.total * w;
    voicedSecondsSum += item.breakdown.voicedSeconds;
    if (item.breakdown.usedSimulator) usedSimulator = true;
  }

  return {
    pitch: Math.round(pitchSum / totalWeight),
    sustain: Math.round(sustainSum / totalWeight),
    dynamics: Math.round(dynamicsSum / totalWeight),
    total: Math.round(totalSum / totalWeight),
    voicedSeconds: Math.round(voicedSecondsSum * 10) / 10,
    usedSimulator,
  };
}

