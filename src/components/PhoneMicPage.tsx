import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Mic,
  MicOff,
  Play,
  Plus,
  Radio,
  Search,
  Smartphone,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { CLASSIC_KARAOKE_SONGS } from '../data/presets';
import type { Singer, YouTubeSearchResult } from '../types';
import {
  ADVANCED_NOISE_STORAGE_KEY,
  calibrateRoomNoise,
  createVoiceAnalyser,
  DEFAULT_NOISE_FLOOR,
  detectVoicePitch,
  freqToNoteInfo,
  openVoiceStream,
} from '../utils/audio';
import { extractYouTubeId, getYouTubeThumbnail } from '../utils/youtube';

const DEVICE_ID_KEY = 'nota100_phone_device_id';
const DEVICE_NAME_KEY = 'nota100_phone_device_name';
const NOISE_FLOOR_KEY = 'nota100_noise_floor';

function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const id = `ph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return `ph_${Math.random().toString(36).slice(2, 8)}`;
  }
}

export function PhoneMicPage() {
  const params = new URLSearchParams(window.location.search);
  const room = (params.get('room') || 'KARA').toUpperCase();

  const [deviceId] = useState(getOrCreateDeviceId);
  const [deviceName, setDeviceName] = useState(() => {
    try {
      return localStorage.getItem(DEVICE_NAME_KEY) || 'Meu Celular';
    } catch {
      return 'Meu Celular';
    }
  });
  const [connected, setConnected] = useState(false);
  const [isActiveOnStage, setIsActiveOnStage] = useState(false);
  const [totalActive, setTotalActive] = useState(1);
  const [sessionSong, setSessionSong] = useState('');
  const [sessionScoring, setSessionScoring] = useState(false);

  // Synced singers from room (register & pick right on the phone!)
  const [singers, setSingers] = useState<Singer[]>([]);
  const [selectedSingerId, setSelectedSingerId] = useState<string | null>(null);
  const [newSingerName, setNewSingerName] = useState('');

  const [view, setView] = useState<'mic' | 'search'>('mic');
  const [micMode, setMicMode] = useState<'off' | 'real' | 'sim'>('off');
  const [liveNote, setLiveNote] = useState('—');
  const [levelPct, setLevelPct] = useState(0);
  const [warning, setWarning] = useState<string | null>(null);
  const [noiseFloor, setNoiseFloor] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(NOISE_FLOOR_KEY));
      return Number.isFinite(saved) && saved >= 0.015 && saved <= 0.2 ? saved : DEFAULT_NOISE_FLOOR;
    } catch {
      return DEFAULT_NOISE_FLOOR;
    }
  });
  const [advancedNoise, setAdvancedNoise] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ADVANCED_NOISE_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [calibrating, setCalibrating] = useState(false);

  // Song search state (controle remoto karaokê)
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<YouTubeSearchResult[]>([]);
  const [sentNotice, setSentNotice] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const rafRef = useRef<number>(0);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const bufRef = useRef<Float32Array | null>(null);
  const pipelineCleanupRef = useRef<(() => void) | null>(null);
  const setAdvancedRef = useRef<((advanced: boolean) => void) | null>(null);
  const noiseFloorRef = useRef(noiseFloor);
  const advancedNoiseRef = useRef(advancedNoise);
  const simPhaseRef = useRef(0);
  const lastSendRef = useRef(0);
  const modeRef = useRef<'off' | 'real' | 'sim'>('off');
  const sentTimerRef = useRef<number | null>(null);

  useEffect(() => {
    noiseFloorRef.current = noiseFloor;
  }, [noiseFloor]);

  useEffect(() => {
    advancedNoiseRef.current = advancedNoise;
    setAdvancedRef.current?.(advancedNoise);
  }, [advancedNoise]);

  const showSent = (title: string) => {
    setSentNotice(title);
    if (sentTimerRef.current) window.clearTimeout(sentTimerRef.current);
    sentTimerRef.current = window.setTimeout(() => setSentNotice(null), 2600);
  };

  const sendFrame = useCallback(
    (payload: {
      freq: number;
      midi: number;
      cents: number;
      rms: number;
      voiced: boolean;
      simulated: boolean;
    }) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'voice_frame', room, deviceId, ...payload }));
      }
    },
    [room, deviceId],
  );

  const sendPlaySong = (video: { id: string; title: string; channel?: string }) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setSearchError('Sem conexão com o palco. Aguarde reconectar e tente novamente.');
      return;
    }
    ws.send(JSON.stringify({ type: 'play_song', room, deviceId, video }));
    showSent(video.title);
    setView('mic');
  };

  // Connect WebSocket with auto-reconnect
  useEffect(() => {
    let closedByUser = false;
    let retryTimer = 0;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        ws.send(
          JSON.stringify({
            type: 'join_phone',
            room,
            deviceId,
            deviceName,
          }),
        );
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type: string;
            isActive?: boolean;
            totalActive?: number;
            session?: { active?: boolean; songTitle?: string };
            singers?: Singer[];
            activeSingerId?: string | null;
          };
          if (msg.type === 'phone_status') {
            setIsActiveOnStage(Boolean(msg.isActive));
            setTotalActive(Math.max(1, Number(msg.totalActive) || 1));
            setSessionSong(msg.session?.songTitle || '');
            setSessionScoring(Boolean(msg.session?.active));
          } else if (msg.type === 'singers_update') {
            setSingers(msg.singers ?? []);
            setSelectedSingerId((prev) => {
              // Se o cantor anterior foi removido, acompanha o palco
              if (prev && !(msg.singers ?? []).some((s) => s.id === prev)) {
                return msg.activeSingerId ?? null;
              }
              return prev ?? msg.activeSingerId ?? null;
            });
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!closedByUser) retryTimer = window.setTimeout(connect, 1800);
      };

      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      closedByUser = true;
      window.clearTimeout(retryTimer);
      if (sentTimerRef.current) window.clearTimeout(sentTimerRef.current);
      wsRef.current?.close();
    };
  }, [room, deviceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveLocalName = (val: string) => {
    setDeviceName(val);
    try {
      localStorage.setItem(DEVICE_NAME_KEY, val);
    } catch {
      // ignore
    }
  };

  const handleAddSinger = () => {
    const clean = newSingerName.trim();
    if (!clean) return;
    const id = `sg_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    setNewSingerName('');
    setSelectedSingerId(id);
    saveLocalName(clean);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'add_singer', room, id, name: clean }));
    }
  };

  const handleSelectSinger = (singer: Singer | null) => {
    const id = singer?.id ?? null;
    const name = singer?.name ?? 'Convidado(a)';
    setSelectedSingerId(id);
    saveLocalName(name);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'select_singer', room, id, name }));
    }
  };

  const handleRemoveSinger = (id: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'remove_singer', room, id }));
    }
  };

  const stopMic = useCallback(() => {
    modeRef.current = 'off';
    setMicMode('off');
    cancelAnimationFrame(rafRef.current);
    pipelineCleanupRef.current?.();
    pipelineCleanupRef.current = null;
    setAdvancedRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    analyserRef.current = null;
    bufRef.current = null;
    setLevelPct(0);
    setLiveNote('—');
  }, []);

  useEffect(() => {
    if (micMode === 'off') return;
    let active = true;

    const tick = (now: number) => {
      if (!active || modeRef.current === 'off') return;

      let freq = -1;
      let rms = 0;

      if (modeRef.current === 'real' && analyserRef.current && bufRef.current) {
        const sr = analyserRef.current.context.sampleRate;
        analyserRef.current.getFloatTimeDomainData(bufRef.current as Float32Array<ArrayBuffer>);
        const res = detectVoicePitch(
          bufRef.current,
          sr,
          advancedNoiseRef.current,
          noiseFloorRef.current,
        );
        freq = res.freq;
        rms = res.rms;
      } else {
        simPhaseRef.current += 0.09;
        const notes = [57, 60, 62, 64, 65, 64, 62, 60, 64, 67, 65, 60];
        const idx = Math.floor(simPhaseRef.current / 2.2) % notes.length;
        const pause = simPhaseRef.current % 12 > 10.8;
        if (!pause) {
          const midi =
            notes[idx] +
            Math.sin(simPhaseRef.current * 5.0) * 0.14 +
            Math.sin(simPhaseRef.current * 0.8) * 0.12;
          freq = 440 * Math.pow(2, (midi - 69) / 12);
          rms = 0.075 + 0.05 * Math.abs(Math.sin(simPhaseRef.current * 1.4));
        }
      }

      const pct = Math.min(100, Math.round(rms * 650));
      setLevelPct(pct);

      if (now - lastSendRef.current >= 55) {
        lastSendRef.current = now;
        if (freq > 0) {
          const info = freqToNoteInfo(freq);
          setLiveNote(info.label);
          sendFrame({
            freq,
            midi: info.midi,
            cents: info.cents,
            rms,
            voiced: true,
            simulated: modeRef.current === 'sim',
          });
        } else {
          setLiveNote('—');
          sendFrame({
            freq: -1,
            midi: 0,
            cents: 0,
            rms,
            voiced: false,
            simulated: modeRef.current === 'sim',
          });
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      active = false;
      cancelAnimationFrame(rafRef.current);
    };
  }, [micMode, sendFrame]);

  const startRealMic = async () => {
    setWarning(null);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setWarning(
        'O navegador bloqueou o microfone porque esta página não está em HTTPS. Use "Enviar voz simulada" para testar ou abra pelo link HTTPS.',
      );
      return;
    }
    try {
      const stream = await openVoiceStream();
      const pipeline = createVoiceAnalyser(stream, advancedNoiseRef.current);
      if (!pipeline) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error('AudioContext indisponível');
      }
      streamRef.current = stream;
      analyserRef.current = pipeline.analyser;
      bufRef.current = pipeline.buffer;
      pipelineCleanupRef.current = pipeline.cleanup;
      setAdvancedRef.current = pipeline.setAdvanced;
      modeRef.current = 'real';
      setMicMode('real');
    } catch {
      setWarning('Permissão de microfone negada. Libere nas configurações do navegador ou teste no modo simulado.');
    }
  };

  const toggleAdvancedNoise = () => {
    setAdvancedNoise((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(ADVANCED_NOISE_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleCalibrate = async () => {
    if (!analyserRef.current || !bufRef.current || calibrating) return;
    setCalibrating(true);
    setWarning(null);
    const floor = await calibrateRoomNoise(analyserRef.current, bufRef.current, 2000);
    setNoiseFloor(floor);
    try {
      localStorage.setItem(NOISE_FLOOR_KEY, String(floor));
    } catch {
      // ignore
    }
    setCalibrating(false);
  };

  const startSim = () => {
    setWarning(null);
    simPhaseRef.current = 0;
    modeRef.current = 'sim';
    setMicMode('sim');
  };

  const runSearch = async (overrideQuery?: string) => {
    const raw = (overrideQuery ?? query).trim();
    if (!raw) return;

    const directId = extractYouTubeId(raw);
    if (directId) {
      sendPlaySong({ id: directId, title: 'Música do YouTube', channel: 'Link direto' });
      setQuery('');
      return;
    }

    const finalQuery = /karaok[eê]/i.test(raw) ? raw : `${raw} karaoke`;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(finalQuery)}`);
      const data = (await res.json()) as {
        results?: YouTubeSearchResult[];
        error?: string;
      };
      if (!res.ok) {
        setResults([]);
        setSearchError(data.error || 'Erro ao buscar no YouTube.');
        return;
      }
      setResults(data.results ?? []);
      if ((data.results ?? []).length === 0) {
        setSearchError('Nenhuma versão de karaokê encontrada. Tente incluir o artista.');
      }
    } catch {
      setResults([]);
      setSearchError('Sem conexão com o servidor de busca.');
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current);
      pipelineCleanupRef.current?.();
      pipelineCleanupRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="phone-page">
      <div className="phone-card">
        <div style={{ textAlign: 'center', marginBottom: 10 }}>
          <img
            src="/logo-wide.png"
            alt="Karaokê Facil"
            style={{
              width: '100%',
              maxWidth: 196,
              height: 'auto',
              display: 'inline-block',
              borderRadius: 10,
              background: '#000',
            }}
          />
        </div>

        <div className="row-between" style={{ marginBottom: 12 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>Microfone &amp; Controle</h1>
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              Sala {room}
            </span>
          </div>
          <span className={`badge${connected ? ' badge-success' : ' badge-coral'}`}>
            <span className={connected ? 'live-dot' : 'offline-dot'} />
            {connected ? 'Conectado' : 'Reconectando'}
          </span>
        </div>

        {/* Tabs: Microfone | Buscar música */}
        <div className="segmented" style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr', marginBottom: 14 }}>
          <button
            type="button"
            className={`seg-btn row${view === 'mic' ? ' active' : ''}`}
            style={{ justifyContent: 'center', gap: 6 }}
            onClick={() => setView('mic')}
          >
            <Mic size={14} /> Microfone
            {micMode !== 'off' && <span className="live-dot" style={{ width: 6, height: 6 }} />}
          </button>
          <button
            type="button"
            className={`seg-btn row${view === 'search' ? ' active' : ''}`}
            style={{ justifyContent: 'center', gap: 6 }}
            onClick={() => setView('search')}
          >
            <Search size={14} /> Buscar música
          </button>
        </div>

        {sentNotice && (
          <div className="notice-box" style={{ marginBottom: 12, background: 'var(--success-soft)', borderColor: 'var(--success)' }}>
            <Check size={15} style={{ color: 'var(--success)', flexShrink: 0, marginTop: 2 }} />
            <span className="truncate">
              <strong>Enviado para o palco:</strong> {sentNotice}
            </span>
          </div>
        )}

        {view === 'mic' ? (
          <>
            {/* Quem está cantando (sincronizado com o palco e outros celulares!) */}
            <div className="phone-singer-box">
              <div className="row-between" style={{ marginBottom: 8 }}>
                <span className="sidebar-label">
                  <User size={12} /> Quem está cantando?
                </span>
                <span style={{ fontSize: 11, color: 'var(--text-subtle)' }}>opcional</span>
              </div>

              <div className="row" style={{ gap: 6, marginBottom: 8 }}>
                <input
                  type="text"
                  className="input"
                  style={{ minHeight: 34, fontSize: 12.5, padding: '0 10px' }}
                  value={newSingerName}
                  maxLength={32}
                  onChange={(e) => setNewSingerName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddSinger();
                  }}
                  placeholder="Cadastrar nome..."
                />
                <button
                  type="button"
                  className="btn btn-primary btn-icon btn-sm"
                  style={{ width: 34, height: 34, flexShrink: 0 }}
                  onClick={handleAddSinger}
                  aria-label="Cadastrar cantor"
                >
                  <Plus size={16} />
                </button>
              </div>

              <div className="singer-chips">
                <button
                  type="button"
                  className={`singer-btn${selectedSingerId === null ? ' active' : ''}`}
                  onClick={() => handleSelectSinger(null)}
                >
                  <span>Convidado(a)</span>
                </button>
                {singers.map((s) => {
                  const active = selectedSingerId === s.id;
                  return (
                    <div key={s.id} className={`singer-btn${active ? ' active' : ''}`}>
                      <button
                        type="button"
                        className="singer-select-inner truncate"
                        onClick={() => handleSelectSinger(s)}
                      >
                        {s.name}
                      </button>
                      <button
                        type="button"
                        className="singer-del"
                        onClick={() => handleRemoveSinger(s.id)}
                        aria-label={`Remover ${s.name}`}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className={`phone-stage-banner${isActiveOnStage ? ' on-air' : ''}`} style={{ marginTop: 12 }}>
              <div className="row" style={{ gap: 7, justifyContent: 'center' }}>
                {isActiveOnStage ? <Radio size={15} /> : <Smartphone size={15} />}
                <strong>
                  {isActiveOnStage
                    ? sessionScoring
                      ? totalActive > 1
                        ? `NO AR (${totalActive} celulares juntos!)`
                        : 'NO AR — Avaliando sua voz!'
                      : totalActive > 1
                        ? `Conectado (${totalActive} celulares no palco)`
                        : 'Conectado ao palco!'
                    : 'Em espera (ative no painel)'}
                </strong>
              </div>
              {sessionSong && (
                <p style={{ margin: '4px 0 0', fontSize: 12.5, opacity: 0.9 }} className="truncate">
                  {sessionSong}
                </p>
              )}
            </div>

            <div className="phone-mic-center" style={{ paddingTop: 22 }}>
              <div
                className={`phone-mic-ring${micMode !== 'off' ? ' active' : ''}`}
                style={{
                  boxShadow:
                    micMode !== 'off'
                      ? `0 0 0 ${6 + Math.round(levelPct * 0.2)}px rgba(245, 158, 11, 0.18)`
                      : undefined,
                }}
              >
                {micMode === 'off' ? (
                  <button type="button" className="phone-mic-btn" onClick={startRealMic}>
                    <Mic size={36} />
                    <span>Ligar mic</span>
                  </button>
                ) : (
                  <button type="button" className="phone-mic-btn active" onClick={stopMic}>
                    <MicOff size={34} />
                    <span>Parar</span>
                  </button>
                )}
              </div>

              <div className="phone-voice-panel">
                <div className="phone-readout-grid">
                  <div className="phone-readout-card">
                    <span className="phone-readout-label">Nota</span>
                    <span className="phone-readout-val mono">{liveNote}</span>
                  </div>
                  <div className="phone-readout-card">
                    <span className="phone-readout-label">Volume</span>
                    <span className="phone-readout-val mono">{levelPct}%</span>
                    <div className="phone-level-track" aria-hidden="true">
                      <div className="phone-level-fill" style={{ width: `${levelPct}%` }} />
                    </div>
                  </div>
                </div>

                <div className="phone-fx-grid">
                  <button
                    type="button"
                    className={`fx-toggle${advancedNoise ? ' is-on' : ''}`}
                    aria-pressed={advancedNoise}
                    disabled={micMode !== 'real'}
                    onClick={toggleAdvancedNoise}
                    title={
                      micMode !== 'real'
                        ? 'Ligue o microfone para alternar o filtro'
                        : advancedNoise
                          ? 'Redução avançada ativa (85–2800 Hz + clareza estrita). Toque para voltar ao modo simples.'
                          : 'Redução simples ativa (mais leve). Toque para ativar a avançada.'
                    }
                  >
                    <span className="fx-toggle-dot" aria-hidden="true" />
                    Avançado
                  </button>

                  <button
                    type="button"
                    className="fx-toggle"
                    disabled={micMode !== 'real' || !advancedNoise || calibrating}
                    onClick={handleCalibrate}
                    title={
                      !advancedNoise
                        ? 'Ative o filtro avançado para calibrar o ruído da sala'
                        : 'Fique em silêncio por 2s com o som ambiente tocando para filtrar o fundo'
                    }
                  >
                    {calibrating ? 'Calibrando…' : `Calibrar (${Math.round(noiseFloor * 100)}%)`}
                  </button>
                </div>

                <div className="phone-sim-slot">
                  {micMode === 'off' && (
                    <button type="button" className="btn btn-sm" onClick={startSim}>
                      Enviar voz simulada (teste)
                    </button>
                  )}
                  {micMode === 'sim' && (
                    <span className="badge badge-primary">
                      Enviando voz simulada para o palco
                    </span>
                  )}
                  {micMode === 'real' && (
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {advancedNoise
                        ? 'Filtro avançado ativo (85–2800 Hz)'
                        : 'Filtro simples ativo (voz natural)'}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {warning && (
              <div className="notice-box" style={{ marginTop: 14 }}>
                <AlertCircle size={16} style={{ color: 'var(--primary)', flexShrink: 0, marginTop: 2 }} />
                <span>{warning}</span>
              </div>
            )}
          </>
        ) : (
          <div className="section-stack" style={{ gap: 12 }}>
            <form
              className="search-bar"
              style={{ padding: '4px 5px 4px 10px' }}
              onSubmit={(e) => {
                e.preventDefault();
                runSearch();
              }}
            >
              <Search size={15} style={{ color: 'var(--text-subtle)', flexShrink: 0 }} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Digite a música (só karaokê)..."
                aria-label="Buscar versão de karaokê"
                style={{ fontSize: 13.5 }}
              />
              {query && (
                <button
                  type="button"
                  className="btn btn-icon btn-ghost btn-sm"
                  style={{ width: 26, height: 26 }}
                  onClick={() => {
                    setQuery('');
                    setResults([]);
                    setSearchError(null);
                  }}
                  aria-label="Limpar busca"
                >
                  <X size={13} />
                </button>
              )}
              <button type="submit" className="btn btn-primary btn-sm" disabled={searching}>
                {searching ? '...' : 'Ir'}
              </button>
            </form>

            {searchError && (
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--coral)' }}>{searchError}</p>
            )}

            {results.length === 0 && !searching ? (
              <div style={{ paddingTop: 2 }}>
                <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--text-muted)' }}>
                  Sugestões rápidas (toque para buscar a versão karaokê e enviar pro palco):
                </p>
                <div className="row-wrap" style={{ gap: 6 }}>
                  {CLASSIC_KARAOKE_SONGS.slice(0, 6).map((s) => (
                    <button
                      key={`${s.title}-${s.artist}`}
                      type="button"
                      className="singer-btn"
                      onClick={() => {
                        const q = `${s.title} ${s.artist}`;
                        setQuery(q);
                        runSearch(q);
                      }}
                    >
                      <Sparkles size={11} style={{ color: 'var(--primary)' }} />
                      {s.title}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="phone-yt-list">
                {results.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    className="phone-yt-item"
                    onClick={() => sendPlaySong({ id: v.id, title: v.title, channel: v.channel })}
                  >
                    <div className="phone-yt-thumb">
                      <img src={v.thumbnail || getYouTubeThumbnail(v.id)} alt="" loading="lazy" />
                      {v.duration && <span className="yt-duration mono" style={{ fontSize: 10 }}>{v.duration}</span>}
                    </div>
                    <div style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                      <strong className="yt-title" style={{ fontSize: 12.5 }}>{v.title}</strong>
                      <span className="yt-channel truncate" style={{ display: 'block' }}>{v.channel}</span>
                    </div>
                    <span className="phone-yt-play" aria-hidden="true">
                      <Play size={14} />
                    </span>
                  </button>
                ))}
              </div>
            )}

            <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-subtle)', textAlign: 'center' }}>
              A busca retorna somente versões de karaokê. Ao tocar em uma música, ela já começa no palco!
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
