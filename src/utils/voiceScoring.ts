import type { VoiceFrame, VoiceScoreBreakdown } from '../types';

/**
 * Calcula a nota exclusivamente com base na voz e no desempenho cantando,
 * com critérios rigorosos para tornar notas altas realmente merecidas:
 * - Afinação (60%): precisão em relação às notas (≤12 / ≤20 cents), desvio médio e estabilidade em notas sustentadas
 * - Sustentação & Controle (22%): presença vocal, continuidade de frases e firmeza de tom
 * - Dinâmica & Expressividade (18%): projeção clara (sem sussurro nem grito estourado) e variação expressiva
 * - Participação mínima: cantar menos de 18s reduz proporcionalmente a nota final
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

  const voiced = frames.filter((f) => f.voiced && f.freq > 0);
  const usedSimulator = frames.some((f) => f.simulated);
  const voicedSeconds = Math.round(voiced.length * 0.06 * 10) / 10;

  if (voiced.length < 6) {
    return {
      pitch: 6,
      sustain: 5,
      dynamics: 8,
      total: 6,
      voicedSeconds,
      usedSimulator,
    };
  }

  // 1) Afinação (0–100) — rigorosa
  const absCentsList = voiced.map((f) => Math.min(50, Math.abs(f.cents)));
  const avgAbsCents = absCentsList.reduce((sum, c) => sum + c, 0) / absCentsList.length;

  let within12 = 0;
  let within20 = 0;
  let offKey = 0;
  for (const c of absCentsList) {
    if (c <= 12) within12++;
    if (c <= 20) within20++;
    if (c > 26) offKey++;
  }
  const rate12 = within12 / absCentsList.length;
  const rate20 = within20 / absCentsList.length;
  const offKeyRate = offKey / absCentsList.length;

  let pitchCurve: number;
  if (avgAbsCents <= 6) {
    pitchCurve = 98 - avgAbsCents * 1.1;
  } else if (avgAbsCents <= 14) {
    pitchCurve = 91.4 - (avgAbsCents - 6) * 2.85;
  } else if (avgAbsCents <= 24) {
    pitchCurve = 68.6 - (avgAbsCents - 14) * 2.95;
  } else {
    pitchCurve = 39.1 - (avgAbsCents - 24) * 1.4;
  }

  const accuracyScore = (rate12 * 0.65 + rate20 * 0.35) * 100;

  // Penalidade para oscilação brusca dentro de uma mesma nota
  const diffs: number[] = [];
  for (let i = 1; i < voiced.length; i++) {
    if (Math.abs(voiced[i].midi - voiced[i - 1].midi) < 0.75) {
      diffs.push(Math.abs(voiced[i].cents - voiced[i - 1].cents));
    }
  }
  const avgJitter = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : 10;
  const wobblePenalty = Math.max(0, Math.min(18, (avgJitter - 5.5) * 1.1));
  const offKeyPenalty = offKeyRate * 22;

  const pitch = Math.max(
    6,
    Math.min(100, Math.round(pitchCurve * 0.55 + accuracyScore * 0.45 - wobblePenalty - offKeyPenalty)),
  );

  // 2) Sustentação & Controle (0–100) — inclui firmeza tonal
  const voicedRatio = voiced.length / Math.max(1, frames.length);
  const presenceFactor = Math.min(1, Math.pow(voicedRatio / 0.68, 1.35));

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
      if (Math.abs(curr.midi - prev.midi) <= 4 && Math.abs(curr.cents - prev.cents) <= 18) {
        smoothTransitions++;
      }
    } else if (!curr.voiced && prev.voiced) {
      totalRuns++;
      if (currentRun >= 6) sustainedRuns++;
      currentRun = 0;
    } else if (curr.voiced && !prev.voiced) {
      currentRun = 1;
    }
  }
  if (frames[frames.length - 1].voiced) {
    totalRuns++;
    if (currentRun >= 6) sustainedRuns++;
  }

  const smoothness = totalTransitions > 0 ? smoothTransitions / totalTransitions : 0.35;
  const runQuality = totalRuns > 0 ? sustainedRuns / totalRuns : 0.35;
  const sustainRaw = presenceFactor * 44 + smoothness * 34 + runQuality * 22;
  const sustain = Math.max(
    8,
    Math.min(100, Math.round(sustainRaw * (0.55 + 0.45 * (pitch / 100)))),
  );

  // 3) Dinâmica & Expressividade (0–100)
  const avgRms = voiced.reduce((sum, f) => sum + f.rms, 0) / voiced.length;
  const variance =
    voiced.reduce((sum, f) => sum + Math.pow(f.rms - avgRms, 2), 0) / voiced.length;
  const stdRms = Math.sqrt(variance);

  let projection: number;
  if (avgRms < 0.05) {
    projection = (avgRms / 0.05) * 32;
  } else if (avgRms <= 0.16) {
    projection = 32 + ((avgRms - 0.05) / 0.11) * 40;
  } else if (avgRms <= 0.27) {
    projection = 72;
  } else {
    projection = Math.max(36, 72 - (avgRms - 0.27) * 165);
  }

  const expressivity = Math.min(28, (stdRms / 0.06) * 28);
  const dynamics = Math.max(10, Math.min(100, Math.round(projection + expressivity)));

  // Fator de tempo mínimo de canto (exige pelo menos 18s de voz ativa para nota cheia)
  const coverageFactor = voicedSeconds >= 18 ? 1 : 0.25 + 0.75 * (voicedSeconds / 18);
  const rawTotal = pitch * 0.6 + sustain * 0.22 + dynamics * 0.18;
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
