import { useState } from 'react';
import {
  Mic,
  Moon,
  Plus,
  QrCode,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Trophy,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ConnectedPhone,
  MicSourceMode,
  PerformanceRecord,
  Singer,
  ThemeMode,
} from '../types';
import { getScoreColor } from '../utils/scoring';

interface StageSidebarProps {
  openMobile: boolean;
  onCloseMobile: () => void;
  theme: ThemeMode;
  soundEnabled: boolean;
  onToggleTheme: () => void;
  onToggleSound: () => void;

  singers: Singer[];
  activeSingerId: string | null;
  onSelectSinger: (id: string | null) => void;
  onAddSinger: (name: string) => void;
  onRemoveSinger: (id: string) => void;

  micMode: MicSourceMode;
  onChangeMicMode: (mode: MicSourceMode) => void;
  phones: ConnectedPhone[];
  activePhoneIds: string[];
  phoneLevels: Record<string, number>;
  getPhoneColor: (deviceId: string) => string;
  onTogglePhone: (deviceId: string) => void;
  onOpenQr: () => void;
  liveLevelPct: number;

  history: PerformanceRecord[];
  onReplayRecord: (record: PerformanceRecord) => void;
  onClearHistory: () => void;
}

export function StageSidebar({
  openMobile,
  onCloseMobile,
  theme,
  soundEnabled,
  onToggleTheme,
  onToggleSound,
  singers,
  activeSingerId,
  onSelectSinger,
  onAddSinger,
  onRemoveSinger,
  micMode,
  onChangeMicMode,
  phones,
  activePhoneIds,
  phoneLevels,
  getPhoneColor,
  onTogglePhone,
  onOpenQr,
  liveLevelPct,
  history,
  onReplayRecord,
  onClearHistory,
}: StageSidebarProps) {
  const [newSinger, setNewSinger] = useState('');
  const [armedClear, setArmedClear] = useState(false);

  const handleAdd = () => {
    const clean = newSinger.trim();
    if (!clean) return;
    onAddSinger(clean);
    setNewSinger('');
  };

  const ranked = [...history].sort((a, b) => b.score - a.score).slice(0, 6);

  return (
    <>
      {openMobile && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside className={`stage-sidebar${openMobile ? ' open' : ''}`} aria-label="Menu lateral">
        {/* Brand row with new monkeys & Karaokê Facil logo */}
        <div className="sidebar-brand-stack">
          <div className="sidebar-logo-wrap">
            <img src="/logo-wide.png" alt="Karaokê Facil" />
          </div>
          <div className="row-between" style={{ width: '100%' }}>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)', fontWeight: 600 }}>
              Avaliação 100% por voz
            </span>
            <div className="row" style={{ gap: 4 }}>
              <button
                type="button"
                className="btn btn-icon btn-ghost btn-sm"
                style={{ width: 30, height: 30 }}
                onClick={onToggleSound}
                title={soundEnabled ? 'Silenciar efeitos' : 'Ativar efeitos'}
                aria-label="Alternar som"
              >
                {soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
              </button>
              <button
                type="button"
                className="btn btn-icon btn-ghost btn-sm"
                style={{ width: 30, height: 30 }}
                onClick={onToggleTheme}
                title="Alternar tema"
                aria-label="Alternar tema"
              >
                {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              </button>
              <button
                type="button"
                className="btn btn-icon btn-ghost btn-sm show-mobile-only"
                style={{ width: 30, height: 30 }}
                onClick={onCloseMobile}
                aria-label="Fechar menu"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        </div>

        {/* Singers (optional, non-blocking) */}
        <section className="sidebar-section">
          <div className="row-between" style={{ marginBottom: 8 }}>
            <span className="sidebar-label">
              <User size={12} /> Quem está cantando?
            </span>
            <span style={{ fontSize: 11, color: 'var(--text-subtle)' }}>opcional</span>
          </div>

          <div className="row" style={{ gap: 6, marginBottom: 10 }}>
            <input
              type="text"
              className="input"
              style={{ minHeight: 34, fontSize: 12.5, padding: '0 10px' }}
              value={newSinger}
              onChange={(e) => setNewSinger(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAdd();
              }}
              placeholder="Cadastrar nome..."
            />
            <button
              type="button"
              className="btn btn-primary btn-icon btn-sm"
              style={{ width: 34, height: 34, flexShrink: 0 }}
              onClick={handleAdd}
              title="Adicionar cantor"
              aria-label="Adicionar cantor"
            >
              <Plus size={16} />
            </button>
          </div>

          <div className="singer-chips">
            <button
              type="button"
              className={`singer-btn${activeSingerId === null ? ' active' : ''}`}
              onClick={() => onSelectSinger(null)}
            >
              <span className="truncate">Convidado(a)</span>
            </button>

            {singers.map((s) => {
              const active = activeSingerId === s.id;
              return (
                <div key={s.id} className={`singer-btn${active ? ' active' : ''}`}>
                  <button
                    type="button"
                    className="singer-select-inner truncate"
                    onClick={() => onSelectSinger(s.id)}
                  >
                    {s.name}
                  </button>
                  <button
                    type="button"
                    className="singer-del"
                    onClick={() => onRemoveSinger(s.id)}
                    aria-label={`Remover ${s.name}`}
                    title="Remover"
                  >
                    <X size={11} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Microphone Source + Multi-Phone QR Pair */}
        <section className="sidebar-section">
          <div className="row-between" style={{ marginBottom: 8 }}>
            <span className="sidebar-label">
              <Mic size={12} /> Microfone
            </span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {micMode === 'phone' && activePhoneIds.length > 1
                ? `${activePhoneIds.length} ativos`
                : `${liveLevelPct}%`}
            </span>
          </div>

          {!(micMode === 'phone' && phones.length > 0) && (
            <div className="meter-track" style={{ height: 6, marginBottom: 10 }}>
              <div className="meter-fill" style={{ width: `${liveLevelPct}%` }} />
            </div>
          )}

          <div className="mic-source-grid">
            <button
              type="button"
              className={`mic-source-btn${micMode === 'phone' ? ' active' : ''}`}
              onClick={() => onChangeMicMode('phone')}
            >
              <Smartphone size={14} />
              <span>Celular{phones.length > 0 ? ` (${phones.length})` : ''}</span>
            </button>
            <button
              type="button"
              className={`mic-source-btn${micMode === 'local' ? ' active' : ''}`}
              onClick={() => onChangeMicMode('local')}
            >
              <Mic size={14} />
              <span>Local</span>
            </button>
            <button
              type="button"
              className={`mic-source-btn${micMode === 'sim' ? ' active' : ''}`}
              onClick={() => onChangeMicMode('sim')}
            >
              <Sparkles size={14} />
              <span>Teste</span>
            </button>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-full btn-sm"
            style={{ marginTop: 10, height: 36 }}
            onClick={onOpenQr}
          >
            <QrCode size={15} />
            Conectar celulares (QR Code)
          </button>

          {phones.length > 0 && (
            <div className="section-stack" style={{ gap: 6, marginTop: 10 }}>
              {phones.map((p) => {
                const selected = micMode === 'phone' && activePhoneIds.includes(p.id);
                const col = getPhoneColor(p.id);
                const vol = phoneLevels[p.id] ?? 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`phone-row compact multi${selected ? ' active' : ''}`}
                    style={selected ? { borderColor: col } : undefined}
                    onClick={() => {
                      if (micMode !== 'phone') onChangeMicMode('phone');
                      onTogglePhone(p.id);
                    }}
                    title={selected ? 'Clique para tirar do palco' : 'Clique para ativar no palco'}
                  >
                    <div className="row-between" style={{ width: '100%', gap: 6 }}>
                      <span className="row" style={{ gap: 6, minWidth: 0 }}>
                        <span
                          className="phone-color-dot"
                          style={{ background: selected ? col : 'var(--text-subtle)' }}
                        />
                        <span className="truncate" style={{ fontSize: 12, fontWeight: 600 }}>
                          {p.name}
                        </span>
                      </span>
                      <span
                        className="mono"
                        style={{
                          fontSize: 10,
                          fontWeight: 800,
                          color: selected ? col : 'var(--text-subtle)',
                        }}
                      >
                        {selected ? `${vol}%` : 'OFF'}
                      </span>
                    </div>
                    {selected && (
                      <div className="meter-track" style={{ height: 4, width: '100%', marginTop: 5 }}>
                        <div
                          className="meter-fill"
                          style={{ width: `${vol}%`, background: col }}
                        />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Compact Ranking */}
        <section className="sidebar-section" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <div className="row-between" style={{ marginBottom: 8 }}>
            <span className="sidebar-label">
              <Trophy size={12} style={{ color: 'var(--gold)' }} /> Ranking ({history.length})
            </span>
            {history.length > 0 && (
              <button
                type="button"
                className="btn-link"
                style={{ fontSize: 11, color: armedClear ? 'var(--coral)' : 'var(--text-subtle)' }}
                onClick={() => {
                  if (!armedClear) {
                    setArmedClear(true);
                    window.setTimeout(() => setArmedClear(false), 3000);
                    return;
                  }
                  setArmedClear(false);
                  onClearHistory();
                }}
              >
                {armedClear ? 'Confirmar?' : (
                  <span className="row" style={{ gap: 3 }}>
                    <Trash2 size={11} /> Limpar
                  </span>
                )}
              </button>
            )}
          </div>

          {ranked.length === 0 ? (
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-subtle)' }}>
              As notas da noite aparecerão aqui ao final de cada música.
            </p>
          ) : (
            <div className="section-stack" style={{ gap: 6 }}>
              {ranked.map((r, i) => (
                <button
                  key={r.id}
                  type="button"
                  className="mini-rank-row"
                  onClick={() => onReplayRecord(r)}
                  title="Ver resultado novamente"
                >
                  <div className="row" style={{ gap: 8, minWidth: 0, flex: 1 }}>
                    <span className="mini-rank-pos mono">{i + 1}</span>
                    <div style={{ minWidth: 0, textAlign: 'left' }}>
                      <strong className="truncate" style={{ display: 'block', fontSize: 12.5 }}>
                        {r.singerName}
                      </strong>
                      <span className="truncate" style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)' }}>
                        {r.songTitle}
                      </span>
                    </div>
                  </div>
                  <span className="mono" style={{ fontWeight: 800, fontSize: 15, color: getScoreColor(r.score) }}>
                    {r.score}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </aside>
    </>
  );
}
