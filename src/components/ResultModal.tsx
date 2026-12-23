import { useEffect, useRef, useState } from 'react';
import { Mic, RotateCcw, Users, X } from 'lucide-react';
import type { PerformanceRecord } from '../types';
import { playFanfare, playTick } from '../utils/audio';
import { getScoreColor } from '../utils/scoring';

interface ResultModalProps {
  record: PerformanceRecord | null;
  soundEnabled: boolean;
  onClose: () => void;
  onSingAgain: () => void;
}

export function ResultModal({
  record,
  soundEnabled,
  onClose,
  onSingAgain,
}: ResultModalProps) {
  const [displayScore, setDisplayScore] = useState(0);
  const [done, setDone] = useState(false);
  const confettiRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!record) return;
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
        const fake = Math.max(
          0,
          Math.min(100, Math.round(record.score + (Math.random() - 0.5) * 52 * (1 - t * 0.65))),
        );
        setDisplayScore(fake);
        if (now - lastTick > 46 + t * 115) {
          playTick(soundEnabled, 370 + t * 400, 0.04, 0.055);
          lastTick = now;
        }
        rafId = requestAnimationFrame(step);
      } else {
        setDisplayScore(record.score);
        setDone(true);
        playFanfare(soundEnabled, record.score);
        if (record.score >= 80) launchConfetti();
      }
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(confettiId);
    };
  }, [record, soundEnabled]);

  if (!record) return null;

  const finalColor = done ? getScoreColor(record.score) : 'var(--border-strong)';
  const isGroup = /grupo|microfones/i.test(record.micLabel);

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
      <div className="reveal-card">
        <button
          type="button"
          className="btn btn-icon btn-ghost btn-sm"
          style={{ position: 'absolute', top: 14, right: 14 }}
          onClick={onClose}
          aria-label="Fechar"
        >
          <X size={18} />
        </button>

        <p style={{ margin: 0, fontWeight: 700, color: 'var(--primary)', fontSize: 15 }}>
          {record.singerName}
        </p>
        <p className="truncate" style={{ margin: '2px 24px 0', color: 'var(--text-muted)', fontSize: 12.5 }}>
          {record.songTitle}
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
            {displayScore}
          </span>
          <span style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            de 100
          </span>
        </div>

        <div style={{ minHeight: 68 }}>
          <p style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
            {done ? record.tierLabel : isGroup ? 'Avaliando as vozes juntas...' : 'Avaliando sua voz...'}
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
              ? `“${record.phrase}”`
              : 'Analisando afinação, sustentação e expressividade vocal.'}
          </p>
        </div>

        {done && (
          <>
            <div className="result-metrics">
              <div className="result-metric">
                <span>Sustentação (50%)</span>
                <strong className="mono">{record.breakdown.sustain}</strong>
              </div>
              <div className="result-metric">
                <span>Afinação (30%)</span>
                <strong className="mono">{record.breakdown.pitch}</strong>
              </div>
              <div className="result-metric">
                <span>Expressividade (20%)</span>
                <strong className="mono">{record.breakdown.dynamics}</strong>
              </div>
            </div>

            <div className="row" style={{ justifyContent: 'center', marginTop: 10, gap: 6 }}>
              <span className="chip" style={{ fontSize: 11 }}>
                {isGroup ? <Users size={11} /> : <Mic size={11} />} {record.micLabel}
                {record.breakdown.usedSimulator ? ' (simulado)' : ''}
              </span>
            </div>

            <div className="row" style={{ justifyContent: 'center', marginTop: 16 }}>
              <button type="button" className="btn btn-primary" onClick={onSingAgain}>
                <RotateCcw size={15} />
                Cantar outra
              </button>
              <button type="button" className="btn" onClick={onClose}>
                Fechar
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
