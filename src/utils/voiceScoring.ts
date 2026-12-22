import type { VoiceFrame, VoiceScoreBreakdown } from '../types';

/**
 * Calcula a nota exclusivamente com base na voz e no desempenho cantando:
 * - Afinação (50%): precisão em relação à escala cromática (desvio médio em cents)
 * - Sustentação & Controle (25%): consistência de emissão vocal ao longo da música
 * - Dinâmica & Energia (25%): projeção e variação expressiva de volume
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
  const voicedSeconds = Math.round((voiced.length * 0.06) * 10) / 10;

  if (voiced.length < 3) {
    // Praticamente sem voz captada
    return {
      pitch: 15,
      sustain: 10,
      dynamics: 15,
      total: 14,
      voicedSeconds,
      usedSimulator,
    };
  }

  // 1) Afinação (0–100)
  const avgAbsCents =
    voiced.reduce((sum, f) => sum + Math.min(50, Math.abs(f.cents)), 0) / voiced.length;
  // Penalidade suave até 22 cents; depois cai mais rápido
  const pitchRaw = avgAbsCents <= 22 ? 100 - avgAbsCents * 0.85 : 81.3 - (avgAbsCents - 22) * 1.9;
  const pitch = Math.max(15, Math.min(100, Math.round(pitchRaw)));

  // 2) Sustentação & Controle (0–100)
  const voicedRatio = voiced.length / Math.max(1, frames.length);
  // Estabilidade: frames consecutivos com salto menor que 7 semitons
  let stableTransitions = 0;
  let totalTransitions = 0;
  for (let i = 1; i < voiced.length; i++) {
    const jump = Math.abs(voiced[i].midi - voiced[i - 1].midi);
    totalTransitions++;
    if (jump <= 7) stableTransitions++;
  }
  const stability = totalTransitions > 0 ? stableTransitions / totalTransitions : 0.7;
  const sustainRaw = Math.min(1, voicedRatio * 1.25) * 65 + stability * 35;
  const sustain = Math.max(18, Math.min(100, Math.round(sustainRaw)));

  // 3) Dinâmica & Energia (0–100)
  const avgRms = voiced.reduce((sum, f) => sum + f.rms, 0) / voiced.length;
  const variance =
    voiced.reduce((sum, f) => sum + Math.pow(f.rms - avgRms, 2), 0) / voiced.length;
  const stdRms = Math.sqrt(variance);
  // Projeção ideal entre 0.04 e 0.22 RMS
  const projectionScore = Math.min(1, avgRms / 0.11) * 75;
  // Expressividade (variação saudável, não monotonia)
  const expressivityScore = Math.min(1, stdRms / 0.045) * 25;
  const dynamics = Math.max(20, Math.min(100, Math.round(projectionScore + expressivityScore)));

  const total = Math.max(0, Math.min(100, Math.round(pitch * 0.5 + sustain * 0.25 + dynamics * 0.25)));

  return {
    pitch,
    sustain,
    dynamics,
    total,
    voicedSeconds,
    usedSimulator,
  };
}
