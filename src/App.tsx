import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Flag,
  Menu,
  Mic,
  Music2,
  QrCode,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { PhoneMicPage } from './components/PhoneMicPage';
import { QrPairModal } from './components/QrPairModal';
import { ResultModal } from './components/ResultModal';
import { StageSidebar } from './components/StageSidebar';
import { YouTubePlayer } from './components/YouTubePlayer';
import { pickFunnyPhrase } from './data/phrases';
import { CLASSIC_KARAOKE_SONGS } from './data/presets';
import type {
  ConnectedPhone,
  MicSourceMode,
  PerformanceRecord,
  Singer,
  StageSettings,
  VoiceFrame,
  YouTubeSearchResult,
} from './types';
import { autoCorrelate, freqToNoteInfo, getAudioContext, midiToNoteName } from './utils/audio';
import { calculateVoiceScore } from './utils/voiceScoring';
import { extractYouTubeId, getYouTubeThumbnail } from './utils/youtube';

const STORAGE_SINGERS = 'nota100_v2_singers';
const STORAGE_HISTORY = 'nota100_v2_history';
const STORAGE_SETTINGS = 'nota100_v2_settings';
const STORAGE_ROOM = 'nota100_v2_room';

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function MainKaraokeStage() {
  // Persistent lightweight state (no registration required)
  const [roomCode] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_ROOM);
      if (saved && saved.length === 4) return saved;
      const code = generateRoomCode();
      localStorage.setItem(STORAGE_ROOM, code);
      return code;
    } catch {
      return generateRoomCode();
    }
  });

  const [settings, setSettings] = useState<StageSettings>(() =>
    loadJson<StageSettings>(STORAGE_SETTINGS, {
      theme: 'dark',
      sound: true,
      karaokeFilter: true,
    }),
  );
  const [singers, setSingers] = useState<Singer[]>(() => loadJson<Singer[]>(STORAGE_SINGERS, []));
  const [activeSingerId, setActiveSingerId] = useState<string | null>(null);
  const [history, setHistory] = useState<PerformanceRecord[]>(() =>
    loadJson<PerformanceRecord[]>(STORAGE_HISTORY, []),
  );

  // Mobile drawer & modals
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [resultRecord, setResultRecord] = useState<PerformanceRecord | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // YouTube Search & Stage Video
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<YouTubeSearchResult[]>([]);
  const [showResults, setShowResults] = useState(false);
  const [currentVideo, setCurrentVideo] = useState<{
    id: string;
    title: string;
    channel?: string;
  } | null>(null);
  const [playerKey, setPlayerKey] = useState(0);

  // Mic pairing & scoring state
  const [micMode, setMicMode] = useState<MicSourceMode>('local');
  const [phones, setPhones] = useState<ConnectedPhone[]>([]);
  const [activePhoneId, setActivePhoneId] = useState<string | null>(null);
  const [scoringState, setScoringState] = useState<'idle' | 'active' | 'paused'>('idle');
  const [liveNote, setLiveNote] = useState('—');
  const [liveLevelPct, setLiveLevelPct] = useState(0);
  const [liveStats, setLiveStats] = useState({ pitch: 0, sustain: 0, dynamics: 0 });
  const [micWarning, setMicWarning] = useState<string | null>(null);

  // Refs for real-time audio loop & WebSocket
  const wsRef = useRef<WebSocket | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const framesRef = useRef<VoiceFrame[]>([]);
  const scoringStateRef = useRef<'idle' | 'active' | 'paused'>('idle');
  const micModeRef = useRef<MicSourceMode>('local');
  const activePhoneIdRef = useRef<string | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localAnalyserRef = useRef<AnalyserNode | null>(null);
  const localBufRef = useRef<Float32Array | null>(null);
  const rafRef = useRef<number>(0);
  const simPhaseRef = useRef(0);
  const finishLockRef = useRef(false);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  // Persist localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
    } catch { /* ignore */ }
    document.documentElement.setAttribute('data-theme', settings.theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', settings.theme === 'dark' ? '#12110f' : '#f6f3ed');
    window.dispatchEvent(new Event('themechange'));
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SINGERS, JSON.stringify(singers));
    } catch { /* ignore */ }
  }, [singers]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HISTORY, JSON.stringify(history));
    } catch { /* ignore */ }
  }, [history]);

  useEffect(() => {
    scoringStateRef.current = scoringState;
  }, [scoringState]);

  useEffect(() => {
    micModeRef.current = micMode;
  }, [micMode]);

  useEffect(() => {
    activePhoneIdRef.current = activePhoneId;
  }, [activePhoneId]);

  const activeSingerName =
    singers.find((s) => s.id === activeSingerId)?.name ?? 'Convidado(a)';
  const activePhone = phones.find((p) => p.id === activePhoneId) ?? null;

  const currentMicLabel =
    micMode === 'phone'
      ? activePhone
        ? `Celular: ${activePhone.name}`
        : 'Celular (não conectado)'
      : micMode === 'sim'
        ? 'Simulador de voz'
        : 'Microfone local';

  // Draw live pitch canvas
  const drawPitch = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(240, Math.round(rect.width || 600));
    const h = 72;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cs = getComputedStyle(document.documentElement);
    const borderCol = cs.getPropertyValue('--border').trim() || '#2e2a24';
    const mutedCol = cs.getPropertyValue('--text-subtle').trim() || '#7d776c';
    const primaryCol = cs.getPropertyValue('--primary').trim() || '#f59e0b';
    const successCol = cs.getPropertyValue('--success').trim() || '#10b981';
    const coralCol = cs.getPropertyValue('--coral').trim() || '#ef4444';

    ctx.clearRect(0, 0, w, h);

    // Subtle pitch grid lines
    const minMidi = 46;
    const maxMidi = 78;
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.55;
    for (const m of [52, 60, 67, 74]) {
      const y = h - ((m - minMidi) / (maxMidi - minMidi)) * (h - 18) - 9;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    const frames = framesRef.current;
    if (frames.length < 2) {
      ctx.fillStyle = mutedCol;
      ctx.font = '12px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        scoringStateRef.current === 'active'
          ? 'Cante no microfone para capturar sua afinação...'
          : 'A curva vocal aparece ao iniciar a música',
        w / 2,
        h / 2 + 4,
      );
      ctx.textAlign = 'left';
      return;
    }

    const maxPoints = 110;
    const startIdx = Math.max(0, frames.length - maxPoints);
    const stepX = w / maxPoints;

    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    for (let i = startIdx + 1; i < frames.length; i++) {
      const prev = frames[i - 1];
      const curr = frames[i];
      if (!prev.voiced || !curr.voiced) continue;
      const x1 = (i - 1 - startIdx) * stepX;
      const x2 = (i - startIdx) * stepX;
      const y1 =
        h -
        ((Math.max(minMidi, Math.min(maxMidi, prev.midi)) - minMidi) / (maxMidi - minMidi)) *
          (h - 18) -
        9;
      const y2 =
        h -
        ((Math.max(minMidi, Math.min(maxMidi, curr.midi)) - minMidi) / (maxMidi - minMidi)) *
          (h - 18) -
        9;
      const absC = Math.abs(curr.cents);
      ctx.strokeStyle = absC <= 18 ? successCol : absC <= 34 ? primaryCol : coralCol;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }, []);

  const ingestFrame = useCallback(
    (frame: VoiceFrame) => {
      const pct = Math.min(100, Math.round(frame.rms * 650));
      setLiveLevelPct(pct);
      setLiveNote(frame.voiced ? midiToNoteName(frame.midi) : '—');

      if (scoringStateRef.current === 'active') {
        framesRef.current.push(frame);
        if (framesRef.current.length % 6 === 0) {
          const b = calculateVoiceScore(framesRef.current);
          setLiveStats({ pitch: b.pitch, sustain: b.sustain, dynamics: b.dynamics });
        }
        drawPitch();
      }
    },
    [drawPitch],
  );

  // WebSocket Host connection for phone pairing
  useEffect(() => {
    let closed = false;
    let retryTimer = 0;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'join_host', room: roomCode }));
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type: string;
            phones?: ConnectedPhone[];
            activePhoneId?: string | null;
            deviceId?: string;
            freq?: number;
            midi?: number;
            cents?: number;
            rms?: number;
            voiced?: boolean;
            simulated?: boolean;
            ts?: number;
          };

          if (msg.type === 'phones_update') {
            const list = msg.phones ?? [];
            setPhones(list);
            setActivePhoneId(msg.activePhoneId ?? null);
            if (list.length > 0) {
              setMicMode((prev) => {
                if (prev !== 'phone') {
                  notify(`Celular conectado: ${list[list.length - 1].name}`);
                }
                return 'phone';
              });
            }
          } else if (msg.type === 'voice_frame') {
            if (
              micModeRef.current === 'phone' &&
              (!activePhoneIdRef.current || msg.deviceId === activePhoneIdRef.current)
            ) {
              ingestFrame({
                freq: msg.freq ?? -1,
                midi: msg.midi ?? 0,
                cents: msg.cents ?? 0,
                rms: msg.rms ?? 0,
                voiced: Boolean(msg.voiced),
                simulated: Boolean(msg.simulated),
                ts: msg.ts ?? Date.now(),
              });
            }
          }
        } catch {
          // ignore bad json
        }
      };

      ws.onclose = () => {
        if (!closed) retryTimer = window.setTimeout(connect, 2500);
      };
      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      closed = true;
      window.clearTimeout(retryTimer);
      wsRef.current?.close();
    };
  }, [roomCode, ingestFrame, notify]);

  // Broadcast session status to connected phones
  useEffect(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'session_state',
          room: roomCode,
          active: scoringState === 'active',
          songTitle: currentVideo?.title ?? '',
        }),
      );
    }
  }, [roomCode, scoringState, currentVideo]);

  const stopLocalLoop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    localAnalyserRef.current = null;
    localBufRef.current = null;
  }, []);

  // Start local mic or simulator loop when scoring is active
  useEffect(() => {
    if (scoringState !== 'active') {
      stopLocalLoop();
      return;
    }

    if (micMode === 'phone') {
      stopLocalLoop();
      return;
    }

    let cancelled = false;

    const startLoop = () => {
      let lastTs = 0;
      const tick = (now: number) => {
        if (cancelled || scoringStateRef.current !== 'active') return;
        if (now - lastTs >= 55) {
          lastTs = now;
          if (micModeRef.current === 'local' && localAnalyserRef.current && localBufRef.current) {
            const ctx = getAudioContext();
            localAnalyserRef.current.getFloatTimeDomainData(
              localBufRef.current as Float32Array<ArrayBuffer>,
            );
            const { freq, rms } = autoCorrelate(localBufRef.current, ctx?.sampleRate ?? 44100);
            if (freq > 0) {
              const info = freqToNoteInfo(freq);
              ingestFrame({
                freq,
                midi: info.midi,
                cents: info.cents,
                rms,
                voiced: true,
                simulated: false,
                ts: Date.now(),
              });
            } else {
              ingestFrame({ freq: -1, midi: 0, cents: 0, rms, voiced: false, ts: Date.now() });
            }
          } else if (micModeRef.current === 'sim') {
            simPhaseRef.current += 0.095;
            const melody = [57, 60, 62, 64, 65, 64, 62, 60, 59, 60, 64, 67, 65, 62, 60];
            const idx = Math.floor(simPhaseRef.current / 2.1) % melody.length;
            const breath = simPhaseRef.current % 13 > 11.7;
            if (!breath) {
              const midi =
                melody[idx] +
                Math.sin(simPhaseRef.current * 5.1) * 0.14 +
                Math.sin(simPhaseRef.current * 0.7) * 0.13;
              const freq = 440 * Math.pow(2, (midi - 69) / 12);
              const info = freqToNoteInfo(freq);
              ingestFrame({
                freq,
                midi: info.midi,
                cents: info.cents,
                rms: 0.08 + 0.05 * Math.abs(Math.sin(simPhaseRef.current * 1.5)),
                voiced: true,
                simulated: true,
                ts: Date.now(),
              });
            } else {
              ingestFrame({
                freq: -1,
                midi: 0,
                cents: 0,
                rms: 0.008,
                voiced: false,
                simulated: true,
                ts: Date.now(),
              });
            }
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    };

    if (micMode === 'sim') {
      startLoop();
    } else if (micMode === 'local') {
      if (!navigator.mediaDevices?.getUserMedia) {
        queueMicrotask(() => {
          if (!cancelled) {
            setMicWarning('Microfone local indisponível. Use "Teste" ou conecte um celular via QR Code.');
          }
        });
        return;
      }
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          setMicWarning(null);
          const ctx = getAudioContext();
          if (!ctx) return;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 2048;
          src.connect(analyser);
          localStreamRef.current = stream;
          localAnalyserRef.current = analyser;
          localBufRef.current = new Float32Array(analyser.fftSize);
          startLoop();
        })
        .catch(() => {
          if (!cancelled) {
            setMicWarning(
              'Permissão de microfone negada. Clique em "Teste" na lateral para simular voz ou conecte o celular via QR Code.',
            );
          }
        });
    }

    return () => {
      cancelled = true;
      stopLocalLoop();
    };
  }, [scoringState, micMode, phones.length, ingestFrame, stopLocalLoop]);

  useEffect(() => {
    drawPitch();
    const onResize = () => drawPitch();
    const onTheme = () => drawPitch();
    window.addEventListener('resize', onResize);
    window.addEventListener('themechange', onTheme);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('themechange', onTheme);
    };
  }, [drawPitch]);

  const resetScoringBuffers = useCallback(() => {
    framesRef.current = [];
    simPhaseRef.current = 0;
    finishLockRef.current = false;
    setLiveStats({ pitch: 0, sustain: 0, dynamics: 0 });
    setLiveNote('—');
    setLiveLevelPct(0);
    drawPitch();
  }, [drawPitch]);

  const finishPerformance = useCallback(() => {
    if (!currentVideo || finishLockRef.current) return;
    finishLockRef.current = true;
    setScoringState('idle');
    stopLocalLoop();

    const breakdown = calculateVoiceScore(framesRef.current);
    const { label, phrase } = pickFunnyPhrase(breakdown.total);

    const record: PerformanceRecord = {
      id: `perf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      singerName: activeSingerName,
      songTitle: currentVideo.title,
      youtubeId: currentVideo.id,
      score: breakdown.total,
      phrase,
      tierLabel: label,
      breakdown,
      micLabel: currentMicLabel,
      createdAt: Date.now(),
    };

    setHistory((prev) => [record, ...prev]);
    setResultRecord(record);
  }, [activeSingerName, currentMicLabel, currentVideo, stopLocalLoop]);

  const selectVideo = useCallback(
    (id: string, title: string, channel?: string) => {
      resetScoringBuffers();
      setCurrentVideo({ id, title, channel });
      setPlayerKey((k) => k + 1);
      setScoringState('idle');
      setShowResults(false);
    },
    [resetScoringBuffers],
  );

  // Integrated YouTube Search
  const runSearch = useCallback(
    async (overrideQuery?: string) => {
      const raw = (overrideQuery ?? searchQuery).trim();
      if (!raw) return;

      // Se colou um link direto do YouTube, toca imediatamente!
      const directId = extractYouTubeId(raw);
      if (directId) {
        selectVideo(directId, 'Música do YouTube', 'Link direto');
        setSearchQuery('');
        notify('Vídeo carregado no palco!');
        return;
      }

      const finalQuery = /karaok[eê]/i.test(raw) ? raw : `${raw} karaoke`;

      setSearching(true);
      setSearchError(null);
      setShowResults(true);
      try {
        const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(finalQuery)}`);
        const data = (await res.json()) as {
          results?: YouTubeSearchResult[];
          error?: string;
        };
        if (!res.ok) {
          setSearchResults([]);
          setSearchError(data.error || 'Não foi possível buscar agora. Cole o link do vídeo acima.');
          return;
        }
        setSearchResults(data.results ?? []);
        if ((data.results ?? []).length === 0) {
          setSearchError('Nenhuma versão de karaokê encontrada para essa música. Tente adicionar o nome do artista.');
        }
      } catch {
        setSearchResults([]);
        setSearchError(
          'Servidor de busca offline. Cole um link do YouTube diretamente no campo acima ou inicie com npm run dev.',
        );
      } finally {
        setSearching(false);
      }
    },
    [notify, searchQuery, selectVideo],
  );

  const handleSelectPhone = (deviceId: string) => {
    setActivePhoneId(deviceId);
    setMicMode('phone');
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ type: 'select_phone', room: roomCode, deviceId }),
      );
    }
  };

  return (
    <div className="stage-app">
      <StageSidebar
        openMobile={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        theme={settings.theme}
        soundEnabled={settings.sound}
        onToggleTheme={() =>
          setSettings((s) => ({ ...s, theme: s.theme === 'dark' ? 'light' : 'dark' }))
        }
        onToggleSound={() => setSettings((s) => ({ ...s, sound: !s.sound }))}
        singers={singers}
        activeSingerId={activeSingerId}
        onSelectSinger={(id) => {
          setActiveSingerId(id);
          setSidebarOpen(false);
        }}
        onAddSinger={(name) => {
          const item: Singer = {
            id: `sg_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            name,
            createdAt: Date.now(),
          };
          setSingers((prev) => [...prev, item]);
          setActiveSingerId(item.id);
          notify(`${name} selecionado(a)!`);
        }}
        onRemoveSinger={(id) => {
          setSingers((prev) => prev.filter((s) => s.id !== id));
          if (activeSingerId === id) setActiveSingerId(null);
        }}
        micMode={micMode}
        onChangeMicMode={(mode) => {
          setMicMode(mode);
          setMicWarning(null);
          if (mode === 'phone' && phones.length === 0) setQrOpen(true);
        }}
        phones={phones}
        activePhoneId={activePhoneId}
        onSelectPhone={handleSelectPhone}
        onOpenQr={() => {
          setSidebarOpen(false);
          setQrOpen(true);
        }}
        liveLevelPct={liveLevelPct}
        history={history}
        onReplayRecord={(r) => {
          setSidebarOpen(false);
          setResultRecord(r);
        }}
        onClearHistory={() => {
          setHistory([]);
          notify('Ranking limpo.');
        }}
      />

      <main className="stage-main">
        {/* Top Search Bar (everything on first page!) */}
        <header className="stage-search-header">
          <button
            type="button"
            className="btn btn-icon show-mobile-only"
            onClick={() => setSidebarOpen(true)}
            aria-label="Abrir menu lateral"
          >
            <Menu size={18} />
          </button>

          <form
            className="search-bar"
            onSubmit={(e) => {
              e.preventDefault();
              runSearch();
            }}
          >
            <Search size={17} style={{ color: 'var(--text-subtle)', flexShrink: 0 }} />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar música (somente karaokê) ou colar link..."
              aria-label="Buscar versão karaokê no YouTube"
            />
            {searchQuery && (
              <button
                type="button"
                className="btn btn-icon btn-ghost btn-sm"
                style={{ width: 28, height: 28 }}
                onClick={() => {
                  setSearchQuery('');
                  setShowResults(false);
                }}
                aria-label="Limpar busca"
              >
                <X size={14} />
              </button>
            )}
            <span
              className="karaoke-pill active"
              style={{ cursor: 'default' }}
              title="A busca está limitada a versões de karaokê/playback"
            >
              Só Karaokê
            </span>
            <button type="submit" className="btn btn-primary btn-sm" disabled={searching}>
              {searching ? 'Buscando...' : 'Buscar'}
            </button>
          </form>

          <button
            type="button"
            className="btn btn-sm hide-mobile"
            onClick={() => setQrOpen(true)}
            title="Conectar celular como microfone via QR Code"
          >
            <QrCode size={15} />
            Celular Mic
          </button>
        </header>

        {/* Inline YouTube Search Results Drawer */}
        {showResults && (
          <section className="search-results-panel fade-in" aria-label="Versões de karaokê no YouTube">
            <div className="row-between" style={{ marginBottom: 10 }}>
              <strong style={{ fontSize: 13 }}>
                {searching
                  ? 'Buscando versões de karaokê...'
                  : `Versões de karaokê (${searchResults.length})`}
              </strong>
              <button
                type="button"
                className="btn-link"
                onClick={() => setShowResults(false)}
              >
                Fechar
              </button>
            </div>

            {searchError && (
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--coral)' }}>{searchError}</p>
            )}

            {searchResults.length > 0 && (
              <div className="yt-results-grid">
                {searchResults.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    className="yt-result-card"
                    onClick={() => selectVideo(v.id, v.title, v.channel)}
                  >
                    <div className="yt-thumb-wrap">
                      <img src={v.thumbnail || getYouTubeThumbnail(v.id)} alt="" loading="lazy" />
                      {v.duration && <span className="yt-duration mono">{v.duration}</span>}
                    </div>
                    <div className="yt-meta">
                      <strong className="yt-title">{v.title}</strong>
                      <span className="yt-channel truncate">{v.channel}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Stage Video Player */}
        <section className="stage-card">
          <div className="video-frame-wrap">
            {currentVideo ? (
              <YouTubePlayer
                key={`${currentVideo.id}-${playerKey}`}
                videoId={currentVideo.id}
                autoplay
                onPlay={() => {
                  finishLockRef.current = false;
                  setScoringState('active');
                }}
                onPause={() => {
                  if (scoringStateRef.current === 'active') setScoringState('paused');
                }}
                onEnded={() => {
                  finishPerformance();
                }}
              />
            ) : (
              <div className="video-placeholder">
                <div className="stage-hero-icon">
                  <Music2 size={34} />
                </div>
                <div style={{ maxWidth: 460 }}>
                  <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.025em' }}>
                    Busque uma música e comece a cantar
                  </h1>
                  <p style={{ margin: '8px 0 0', fontSize: 13.5, color: '#bfb7a8', lineHeight: 1.5 }}>
                    Sem cadastro obrigatório. Quando a música terminar, sua nota vocal aparece na hora com uma frase divertida!
                  </p>
                </div>

                <div className="quick-classics">
                  {CLASSIC_KARAOKE_SONGS.slice(0, 6).map((s) => (
                    <button
                      key={`${s.title}-${s.artist}`}
                      type="button"
                      className="classic-chip"
                      onClick={() => {
                        const q = `${s.title} ${s.artist}`;
                        setSearchQuery(q);
                        runSearch(q);
                      }}
                    >
                      <Sparkles size={12} />
                      {s.title}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Control Bar beneath Video */}
          <div className="stage-footer">
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="row-wrap" style={{ gap: 8 }}>
                <span className="badge badge-primary">{activeSingerName}</span>
                <span className={`badge${scoringState === 'active' ? ' badge-success' : ''}`}>
                  <span className={scoringState === 'active' ? 'live-dot' : 'idle-dot'} />
                  {scoringState === 'active'
                    ? 'Avaliando voz'
                    : scoringState === 'paused'
                      ? 'Pausado'
                      : 'Aguardando play'}
                </span>
              </div>
              {currentVideo && (
                <p className="truncate" style={{ margin: '5px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
                  {currentVideo.title}
                </p>
              )}
            </div>

            {currentVideo && (
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    resetScoringBuffers();
                    setPlayerKey((k) => k + 1);
                    setScoringState('idle');
                    notify('Música e pontuação reiniciadas.');
                  }}
                >
                  <RotateCcw size={14} /> Reiniciar
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={finishPerformance}
                >
                  <Flag size={14} /> Finalizar e Ver Nota
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Live Voice-Only Monitor */}
        <section className="voice-strip">
          <div className="voice-strip-head">
            <div className="row-wrap" style={{ gap: 8 }}>
              <span className="label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Mic size={13} style={{ color: 'var(--primary)' }} />
                Avaliação Exclusiva de Voz
              </span>
              <span className="chip" style={{ fontSize: 11.5 }}>{currentMicLabel}</span>
            </div>

            <div className="voice-live-pills">
              <span className="chip mono">Nota: {liveNote}</span>
              <span className="chip mono">Afinação: {liveStats.pitch || '—'}</span>
              <span className="chip mono">Sustentação: {liveStats.sustain || '—'}</span>
              <span className="chip mono">Dinâmica: {liveStats.dynamics || '—'}</span>
            </div>
          </div>

          <div className="voice-canvas-box">
            <canvas ref={canvasRef} style={{ width: '100%', height: 72, display: 'block' }} />
          </div>

          {(micMode === 'phone' && phones.length === 0
            ? 'Escaneie o QR Code na lateral para conectar seu celular como microfone.'
            : micWarning) && (
            <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--primary)' }}>
              {micMode === 'phone' && phones.length === 0
                ? 'Escaneie o QR Code na lateral para conectar seu celular como microfone.'
                : micWarning}
            </p>
          )}
        </section>
      </main>

      <QrPairModal
        open={qrOpen}
        roomCode={roomCode}
        phones={phones}
        activePhoneId={activePhoneId}
        onSelectPhone={handleSelectPhone}
        onClose={() => setQrOpen(false)}
        onNotify={notify}
      />

      <ResultModal
        key={resultRecord?.id ?? 'closed'}
        record={resultRecord}
        soundEnabled={settings.sound}
        onClose={() => setResultRecord(null)}
        onSingAgain={() => {
          setResultRecord(null);
          resetScoringBuffers();
          setCurrentVideo(null);
          setScoringState('idle');
        }}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

export function App() {
  const path = window.location.pathname.replace(/\/+$/, '');
  const isMicView =
    path === '/mic' || new URLSearchParams(window.location.search).get('view') === 'mic';
  return isMicView ? <PhoneMicPage /> : <MainKaraokeStage />;
}

export default App;
