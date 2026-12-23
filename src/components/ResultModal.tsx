import { useEffect, useRef, useState } from 'react';
import { Mic, RotateCcw, Trophy, X } from 'lucide-react';
import type { PerformanceRecord } from '../types';
import { playFanfare, playTick } from '../utils/audio';
import { getScoreColor } from '../utils/scoring';

interface ResultModalProps {
  records: PerformanceRecord[];
  soundEnabled: boolean;
  onClose: () => void;
  onSingAgain: () => void;
}

export function ResultModal({
  records,
  soundEnabled,
  onClose,
  onSingAgain,
}: ResultModalProps) {
  const [displayScores, setDisplayScores] = useState<Record<string, number>>({});
  const [done, setDone] = useState(false);
  const confettiRef = useRef<HTMLCanvasElement | null>(null);

  const sorted = [...records].sort((a, b) => b.score - a.score);
  const topRecord = sorted[0] ?? null;
  const isGroup = sorted.length >= 2;

  useEffect(() => {
    if (!topRecord) return;
    let rafId = 0;
    let confettiId = 0;
    const start = performance.now();
    const duration = 2000;
    let lastTick = 0;

    const launchConfetti = () => {
      const canvas = confettiRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      const palette = ['#f59e0b', '#a855f7', '#10b981', '#38bdf8', '#fb7185', '#f5f1e8'];
      const pieces = Array.from({ length: 105 }, () => ({
        x: Math.random() * canvas.width,
        y: -20 - Math.random() * canvas.height * 0.35,
        w: 6 + Math.random() * 6,
        h: 8 + Math.random() * 6,
        vx: (Math.random() - 0.5) * 4.5,
        vy: 2.5 + Math.random() * 4.5,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.16,
        color: palette[Math.floor(Math.random() * palette.length)],
      }));

      const cStart = performance.now();
      const draw = (now: number) => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const fade = Math.max(0, 1 - Math.max(0, now - cStart - 2200) / 1000);
        ctx.globalAlpha = fade;
        for (const p of pieces) {
          p.x += p.vx;
          p.y += p.vy;
          p.rot += p.vr;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          ctx.restore();
        }
        ctx.globalAlpha = 1;
        if (now - cStart < 3200) confettiId = requestAnimationFrame(draw);
        else ctx.clearRect(0, 0, canvas.width, canvas.height);
      };
      confettiId = requestAnimationFrame(draw);
    };

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      if (t < 1) {
        const next: Record<string, number> = {};
        for (const r of sorted) {
          next[r.id] = Math.max(
            0,
            Math.min(100, Math.round(r.score + (Math.random() - 0.5) * 52 * (1 - t * 0.65))),
          );
        }
        setDisplayScores(next);
        if (now - lastTick > 46 + t * 115) {
          playTick(soundEnabled, 370 + t * 400, 0.04, 0.055);
          lastTick = now;
        }
        rafId = requestAnimationFrame(step);
      } else {
        const finals: Record<string, number> = {};
        for (const r of sorted) finals[r.id] = r.score;
        setDisplayScores(finals);
        setDone(true);
        playFanfare(soundEnabled, topRecord.score);
        if (topRecord.score >= 80) launchConfetti();
      }
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(confettiId);
    };
  }, [records, soundEnabled]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!topRecord) return null;

  const finalColor = done ? getScoreColor(topRecord.score) : 'var(--border-strong)';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Resultado da apresentação"
      onClick={(e) => {
        if (e.target === e.currentTarget && done) onClose();
      }}
    >
      <canvas ref={confettiRef} className="confetti-layer" />
      <div className={`reveal-card${isGroup ? ' reveal-card-wide' : ''}`}>
        <button
          type="button"
          className="btn btn-icon btn-ghost btn-sm"
          style={{ position: 'absolute', top: 14, right: 14 }}
          onClick={onClose}
          aria-label="Fechar"
        >
          <X size={18} />
        </button>

        {!isGroup ? (
          <>
            <p style={{ margin: 0, fontWeight: 700, color: 'var(--primary)', fontSize: 15 }}>
              {topRecord.singerName}
            </p>
            <p className="truncate" style={{ margin: '2px 24px 0', color: 'var(--text-muted)', fontSize: 12.5 }}>
              {topRecord.songTitle}
            </p>

            <div className="reveal-circle" style={{ borderColor: finalColor }}>
              {done && <span className="reveal-pulse" style={{ borderColor: finalColor }} />}
              <span
                className="mono"
                style={{
                  fontSize: 54,
                  fontWeight: 700,
                  lineHeight: 1,
                  color: done ? finalColor : 'var(--text)',
                }}
              >
                {displayScores[topRecord.id] ?? 0}
              </span>
              <span style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                de 100
              </span>
            </div>

            <div style={{ minHeight: 68 }}>
              <p style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                {done ? topRecord.tierLabel : 'Avaliando sua voz...'}
              </p>
              <p
                style={{
                  margin: '6px auto 0',
                  fontSize: 13.5,
                  lineHeight: 1.5,
                  color: done ? 'var(--text)' : 'var(--text-muted)',
                  maxWidth: 340,
                }}
              >
                {done
                  ? `“${topRecord.phrase}”`
                  : 'Analisando afinação, sustentação e dinâmica vocal.'}
              </p>
            </div>

            {done && (
              <>
                <div className="result-metrics">
                  <div className="result-metric">
                    <span>Afinação</span>
                    <strong className="mono">{topRecord.breakdown.pitch}</strong>
                  </div>
                  <div className="result-metric">
                    <span>Sustentação</span>
                    <strong className="mono">{topRecord.breakdown.sustain}</strong>
                  </div>
                  <div className="result-metric">
                    <span>Expressividade</span>
                    <strong className="mono">{topRecord.breakdown.dynamics}</strong>
                  </div>
                </div>

                <div className="row" style={{ justifyContent: 'center', marginTop: 10, gap: 6 }}>
                  <span className="chip" style={{ fontSize: 11 }}>
                    <Mic size={11} /> {topRecord.micLabel}
                    {topRecord.breakdown.usedSimulator ? ' (simulado)' : ''}
                  </span>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <div className="row" style={{ justifyContent: 'center', gap: 6, marginBottom: 4 }}>
              <Trophy size={18} style={{ color: 'var(--gold)' }} />
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                {done ? 'Placar do Dueto / Grupo' : 'Avaliando as vozes...'}
              </h2>
            </div>
            <p className="truncate" style={{ margin: '0 24px 14px', color: 'var(--text-muted)', fontSize: 12.5 }}>
              {topRecord.songTitle}
            </p>

            <div className="group-result-list">
              {sorted.map((r, i) => {
                const isWinner = done && i === 0;
                const col = done ? getScoreColor(r.score) : 'var(--text)';
                return (
                  <div
                    key={r.id}
                    className={`group-result-card${isWinner ? ' winner' : ''}`}
                  >
                    <div className="row-between" style={{ gap: 10 }}>
                      <div className="row" style={{ gap: 8, minWidth: 0 }}>
                        <span className="mini-rank-pos mono">{i + 1}º</span>
                        {r.color && (
                          <span
                            className="phone-color-dot"
                            style={{ background: r.color }}
                          />
                        )}
                        <strong className="truncate" style={{ fontSize: 14.5 }}>
                          {r.singerName}
                        </strong>
                        {isWinner && <span className="badge badge-primary">Venceu!</span>}
                      </div>
                      <span className="mono" style={{ fontSize: 28, fontWeight: 800, color: col }}>
                        {displayScores[r.id] ?? 0}
                      </span>
                    </div>

                    {done && (
                      <>
                        <p style={{ margin: '6px 0 8px', fontSize: 12.5, color: 'var(--text-muted)', textAlign: 'left' }}>
                          <strong style={{ color: 'var(--text)' }}>{r.tierLabel}:</strong> “{r.phrase}”
                        </p>
                        <div className="row-wrap" style={{ gap: 6 }}>
                          <span className="chip mono" style={{ fontSize: 11 }}>
                            Afinação: {r.breakdown.pitch}
                          </span>
                          <span className="chip mono" style={{ fontSize: 11 }}>
                            Sustentação: {r.breakdown.sustain}
                          </span>
                          <span className="chip mono" style={{ fontSize: 11 }}>
                            Expressividade: {r.breakdown.dynamics}
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {done && (
          <div className="row" style={{ justifyContent: 'center', marginTop: 18 }}>
            <button type="button" className="btn btn-primary" onClick={onSingAgain}>
              <RotateCcw size={15} />
              Cantar outra
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Fechar
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
