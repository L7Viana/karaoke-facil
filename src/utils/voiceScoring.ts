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
 * - Afinação (50%): desvio médio em cents, taxa de acerto (≤18 / ≤30 cents), com filtro de ruído
 *   e tolerância natural ao vibrato.
 * - Sustentação & Controle (25%): presença vocal nas frases (considerando intros/solos instrumentais),
 *   fluidez melódica e firmeza de tom.
 * - Projeção & Expressividade (25%): volume vocal firme (sem sussurro nem grito estourado) e
 *   variação expressiva ao longo da música.
 * - Participação mínima: 10s cantados já liberam 100% da nota (evita nota alta cantando só 2s).
 */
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

  const rawVoiced = frames.filter((f) => f.voiced && f.freq > 0);
  const usedSimulator = frames.some((f) => f.simulated);
  const voicedSeconds = Math.round(rawVoiced.length * 0.06 * 10) / 10;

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

  // 1) Afinação (50%) — justa para vozes reais com vibrato natural
  const absCentsList = voiced.map((f) => Math.min(50, Math.abs(f.cents)));
  const avgAbsCents = absCentsList.reduce((sum, c) => sum + c, 0) / absCentsList.length;

  let within15 = 0;
  let within24 = 0;
  let veryOff = 0;
  for (const c of absCentsList) {
    if (c <= 15) within15++;
    if (c <= 24) within24++;
    if (c > 30) veryOff++;
  }
  const rate15 = within15 / absCentsList.length;
  const rate24 = within24 / absCentsList.length;
  const veryOffRate = veryOff / absCentsList.length;

  let pitchCurve: number;
  if (avgAbsCents <= 8) {
    pitchCurve = 98 - avgAbsCents * 0.85; // 91.2–98
  } else if (avgAbsCents <= 18) {
    pitchCurve = 91.2 - (avgAbsCents - 8) * 2.1; // 70.2–91.2
  } else if (avgAbsCents <= 30) {
    pitchCurve = 70.2 - (avgAbsCents - 18) * 2.4; // 41.4–70.2
  } else {
    pitchCurve = 41.4 - (avgAbsCents - 30) * 1.45; // 12.4–41.4
  }

  const accuracyScore = (rate15 * 0.64 + rate24 * 0.36) * 100;

  // Penalidade leve apenas para oscilações fortes (tolera vibrato natural)
  const diffs: number[] = [];
  for (let i = 1; i < voiced.length; i++) {
    if (Math.abs(voiced[i].midi - voiced[i - 1].midi) < 0.85) {
      diffs.push(Math.abs(voiced[i].cents - voiced[i - 1].cents));
    }
  }
  const avgJitter = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : 8;
  const wobblePenalty = Math.max(0, Math.min(13, (avgJitter - 9) * 0.85));
  const offPenalty = veryOffRate * 18;

  const pitch = Math.max(
    10,
    Math.min(100, Math.round(pitchCurve * 0.56 + accuracyScore * 0.44 - wobblePenalty - offPenalty)),
  );

  // 2) Sustentação & Controle (25%) — tolera intros/solos instrumentais
  const voicedRatio = rawVoiced.length / Math.max(1, frames.length);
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

  // 3) Projeção & Expressividade (25%)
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

  // Fator de tempo mínimo: 12s cantados liberam 100% da nota
  const coverageFactor = voicedSeconds >= 12 ? 1 : 0.32 + 0.68 * (voicedSeconds / 12);
  const rawTotal = pitch * 0.5 + sustain * 0.25 + dynamics * 0.25;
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

