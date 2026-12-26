import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Flag,
  Menu,
  Mic,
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
import {
  ADVANCED_NOISE_STORAGE_KEY,
  calibrateRoomNoise,
  createVoiceAnalyser,
  DEFAULT_NOISE_FLOOR,
  detectVoicePitch,
  freqToNoteInfo,
  midiToNoteName,
  openVoiceStream,
} from './utils/audio';
import { calculateVoiceScore, combineVoiceBreakdowns } from './utils/voiceScoring';
import { extractYouTubeId, getYouTubeThumbnail } from './utils/youtube';

const STORAGE_SINGERS = 'nota100_v2_singers';
const STORAGE_HISTORY = 'nota100_v2_history';
const STORAGE_SETTINGS = 'nota100_v2_settings';
const STORAGE_ROOM = 'nota100_v2_room';
const STORAGE_NOISE_FLOOR = 'nota100_noise_floor';
const STORAGE_SHOW_CURVE = 'nota100_show_curve';
const STORAGE_SHOW_METRICS = 'nota100_show_metrics';

const PHONE_COLORS = ['#a855f7', '#38bdf8', '#10b981', '#fb7185', '#f59e0b', '#e879f9'];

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

interface PhoneLiveStat {
  note: string;
  pitch: number;
  sustain: number;
  dynamics: number;
  total: number;
}

function MainKaraokeStage() {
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

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [resultRecord, setResultRecord] = useState<PerformanceRecord | null>(null);
  const [resultKey, setResultKey] = useState(0);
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

  // Multi-phone pairing & live voice state
  const [micMode, setMicMode] = useState<MicSourceMode>('local');
  const [phones, setPhones] = useState<ConnectedPhone[]>([]);
  const [activePhoneIds, setActivePhoneIds] = useState<string[]>([]);
  const [phoneColors, setPhoneColors] = useState<Record<string, string>>({});
  const [phoneLevels, setPhoneLevels] = useState<Record<string, number>>({});
  const [phoneLiveStats, setPhoneLiveStats] = useState<Record<string, PhoneLiveStat>>({});

  const [scoringState, setScoringState] = useState<'idle' | 'active' | 'paused'>('idle');
  const [liveNote, setLiveNote] = useState('—');
  const [liveLevelPct, setLiveLevelPct] = useState(0);
  const [liveStats, setLiveStats] = useState({ pitch: 0, sustain: 0, dynamics: 0 });
  const [micWarning, setMicWarning] = useState<string | null>(null);
  const [noiseFloor, setNoiseFloor] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_NOISE_FLOOR));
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
  const [showCurve, setShowCurve] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_SHOW_CURVE) !== '0';
    } catch {
      return true;
    }
  });
  const [showMetrics, setShowMetrics] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_SHOW_METRICS) !== '0';
    } catch {
      return true;
    }
  });
  const [calibrating, setCalibrating] = useState(false);

  // Refs for real-time audio loops & WebSocket
  const wsRef = useRef<WebSocket | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const soloFramesRef = useRef<VoiceFrame[]>([]);
  const phoneFramesRef = useRef<Map<string, VoiceFrame[]>>(new Map());
  const colorCacheRef = useRef<Record<string, string>>({});

  const scoringStateRef = useRef<'idle' | 'active' | 'paused'>('idle');
  const micModeRef = useRef<MicSourceMode>('local');
  const activePhoneIdsRef = useRef<string[]>([]);
  const phonesRef = useRef<ConnectedPhone[]>([]);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localAnalyserRef = useRef<AnalyserNode | null>(null);
  const localBufRef = useRef<Float32Array | null>(null);
  const localCleanupRef = useRef<(() => void) | null>(null);
  const localSetAdvancedRef = useRef<((advanced: boolean) => void) | null>(null);
  const noiseFloorRef = useRef(noiseFloor);
  const advancedNoiseRef = useRef(advancedNoise);
  const rafRef = useRef<number>(0);
  const simPhaseRef = useRef(0);
  const finishLockRef = useRef(false);
  const selectVideoRef = useRef<(id: string, title: string, channel?: string) => void>(() => {});
  const singersRef = useRef<Singer[]>(singers);
  const activeSingerIdRef = useRef<string | null>(activeSingerId);

  useEffect(() => {
    noiseFloorRef.current = noiseFloor;
  }, [noiseFloor]);

  useEffect(() => {
    advancedNoiseRef.current = advancedNoise;
    localSetAdvancedRef.current?.(advancedNoise);
  }, [advancedNoise]);

  const getPhoneColor = useCallback(
    (deviceId: string): string => phoneColors[deviceId] ?? PHONE_COLORS[0],
    [phoneColors],
  );

  const ensurePhoneColors = useCallback((list: ConnectedPhone[]) => {
    const cache = colorCacheRef.current;
    let changed = false;
    for (const p of list) {
      if (!cache[p.id]) {
        cache[p.id] = PHONE_COLORS[Object.keys(cache).length % PHONE_COLORS.length];
        changed = true;
      }
    }
    if (changed) setPhoneColors({ ...cache });
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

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
    singersRef.current = singers;
  }, [singers]);

  useEffect(() => {
    activeSingerIdRef.current = activeSingerId;
  }, [activeSingerId]);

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
    activePhoneIdsRef.current = activePhoneIds;
  }, [activePhoneIds]);

  useEffect(() => {
    phonesRef.current = phones;
  }, [phones]);

  const activeSingerName =
    singers.find((s) => s.id === activeSingerId)?.name ?? 'Convidado(a)';
  const activePhonesList = phones.filter((p) => activePhoneIds.includes(p.id));
  const isGroupMode = micMode === 'phone' && activePhonesList.length >= 2;

  const currentMicLabel =
    micMode === 'phone'
      ? activePhonesList.length > 1
        ? `${activePhonesList.length} celulares ao mesmo tempo`
        : activePhonesList.length === 1
          ? `Celular: ${activePhonesList[0].name}`
          : 'Celular (nenhum ativo)'
      : micMode === 'sim'
        ? 'Simulador de voz'
        : 'Microfone local';

  // Draw live pitch curve (single OR multi-phone overlaid colors!)
  const drawPitch = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(240, Math.round(rect.width || 600));
    const h = 76;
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

    const minMidi = 46;
    const maxMidi = 78;
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.55;
    for (const m of [52, 60, 67, 74]) {
      const y = h - ((m - minMidi) / (maxMidi - minMidi)) * (h - 16) - 8;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    const maxPoints = 110;
    const dx = w / maxPoints;
    const drawCurve = (frames: VoiceFrame[], fixedColor?: string) => {
      if (frames.length < 2) return false;
      const startIdx = Math.max(0, frames.length - maxPoints);
      ctx.lineWidth = fixedColor ? 2.4 : 2.6;
      ctx.lineCap = 'round';
      for (let i = startIdx + 1; i < frames.length; i++) {
        const prev = frames[i - 1];
        const curr = frames[i];
        if (!prev.voiced || !curr.voiced) continue;
        const x1 = (i - 1 - startIdx) * dx;
        const x2 = (i - startIdx) * dx;
        const y1 =
          h -
          ((Math.max(minMidi, Math.min(maxMidi, prev.midi)) - minMidi) / (maxMidi - minMidi)) *
            (h - 16) -
          8;
        const y2 =
          h -
          ((Math.max(minMidi, Math.min(maxMidi, curr.midi)) - minMidi) / (maxMidi - minMidi)) *
            (h - 16) -
          8;
        if (fixedColor) {
          ctx.strokeStyle = fixedColor;
        } else {
          const absC = Math.abs(curr.cents);
          ctx.strokeStyle = absC <= 22 ? successCol : absC <= 34 ? primaryCol : coralCol;
        }
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      return true;
    };

    let drewAny = false;
    if (micModeRef.current === 'phone' && activePhoneIdsRef.current.length > 0) {
      const ids = activePhoneIdsRef.current;
      const multi = ids.length > 1;
      for (const id of ids) {
        const arr = phoneFramesRef.current.get(id) ?? [];
        if (drawCurve(arr, multi ? getPhoneColor(id) : undefined)) drewAny = true;
      }
    } else {
      drewAny = drawCurve(soloFramesRef.current);
    }

    if (!drewAny) {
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
    }
  }, [getPhoneColor]);

  const ingestSoloFrame = useCallback(
    (frame: VoiceFrame) => {
      const pct = Math.min(100, Math.round(frame.rms * 650));
      setLiveLevelPct(pct);
      setLiveNote(frame.voiced ? midiToNoteName(frame.midi) : '—');
      if (scoringStateRef.current === 'active') {
        soloFramesRef.current.push(frame);
        if (soloFramesRef.current.length % 6 === 0) {
          const b = calculateVoiceScore(soloFramesRef.current);
          setLiveStats({ pitch: b.pitch, sustain: b.sustain, dynamics: b.dynamics });
        }
        drawPitch();
      }
    },
    [drawPitch],
  );

  const ingestPhoneFrame = useCallback(
    (deviceId: string, frame: VoiceFrame) => {
      const pct = Math.min(100, Math.round(frame.rms * 650));
      const noteLabel = frame.voiced ? midiToNoteName(frame.midi) : '—';
      setPhoneLevels((prev) => ({ ...prev, [deviceId]: pct }));
      setLiveLevelPct(pct);
      setLiveNote(noteLabel);

      if (scoringStateRef.current === 'active') {
        let arr = phoneFramesRef.current.get(deviceId);
        if (!arr) {
          arr = [];
          phoneFramesRef.current.set(deviceId, arr);
        }
        arr.push(frame);
        if (arr.length % 6 === 0) {
          const b = calculateVoiceScore(arr);
          setPhoneLiveStats((prev) => ({
            ...prev,
            [deviceId]: {
              note: noteLabel,
              pitch: b.pitch,
              sustain: b.sustain,
              dynamics: b.dynamics,
              total: b.total,
            },
          }));
          if (activePhoneIdsRef.current.length === 1) {
            setLiveStats({ pitch: b.pitch, sustain: b.sustain, dynamics: b.dynamics });
          }
        }
        drawPitch();
      }
    },
    [drawPitch],
  );

  // WebSocket Host connection for simultaneous multi-phone pairing
  useEffect(() => {
    let closed = false;
    let retryTimer = 0;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'join_host', room: roomCode }));
        if (singersRef.current.length > 0) {
          ws.send(
            JSON.stringify({
              type: 'sync_singers',
              room: roomCode,
              singers: singersRef.current,
              activeSingerId: activeSingerIdRef.current,
            }),
          );
        }
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type: string;
            phones?: ConnectedPhone[];
            activePhoneIds?: string[];
            singers?: Singer[];
            activeSingerId?: string | null;
            deviceId?: string;
            freq?: number;
            midi?: number;
            cents?: number;
            rms?: number;
            voiced?: boolean;
            simulated?: boolean;
            ts?: number;
            deviceName?: string;
            video?: { id: string; title: string; channel?: string };
          };

          if (msg.type === 'phones_update') {
            const list = msg.phones ?? [];
            const prevCount = phonesRef.current.length;
            const nextActive = msg.activePhoneIds ?? list.filter((p) => p.isActive).map((p) => p.id);
            ensurePhoneColors(list);
            setPhones(list);
            setActivePhoneIds(nextActive);

            if (list.length > prevCount) {
              const newest = list[list.length - 1];
              setMicMode('phone');
              notify(
                list.length > 1
                  ? `${newest.name} entrou! (${list.length} celulares conectados)`
                  : `Celular conectado: ${newest.name}`,
              );
            }
          } else if (msg.type === 'singers_update') {
            if (Array.isArray(msg.singers)) {
              setSingers(msg.singers);
            }
            if (msg.activeSingerId !== undefined) {
              setActiveSingerId(msg.activeSingerId);
            }
          } else if (msg.type === 'voice_frame' && msg.deviceId) {
            if (
              micModeRef.current === 'phone' &&
              activePhoneIdsRef.current.includes(msg.deviceId)
            ) {
              ingestPhoneFrame(msg.deviceId, {
                freq: msg.freq ?? -1,
                midi: msg.midi ?? 0,
                cents: msg.cents ?? 0,
                rms: msg.rms ?? 0,
                voiced: Boolean(msg.voiced),
                simulated: Boolean(msg.simulated),
                ts: msg.ts ?? Date.now(),
              });
            }
          } else if (msg.type === 'play_song' && msg.video?.id) {
            selectVideoRef.current(msg.video.id, msg.video.title, msg.video.channel);
            notify(`${msg.deviceName || 'Celular'} colocou: ${msg.video.title}`);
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
  }, [roomCode, ensurePhoneColors, ingestPhoneFrame, notify]);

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
    localCleanupRef.current?.();
    localCleanupRef.current = null;
    localSetAdvancedRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    localAnalyserRef.current = null;
    localBufRef.current = null;
  }, []);

  const toggleAdvancedNoise = useCallback(() => {
    setAdvancedNoise((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(ADVANCED_NOISE_STORAGE_KEY, next ? '1' : '0');
      } catch { /* ignore */ }
      notify(
        next
          ? 'Redução avançada ativada (passa-faixa 85–2800 Hz + clareza estrita).'
          : 'Redução simples ativada (mais leve, não corta voz suave).',
      );
      return next;
    });
  }, [notify]);

  const toggleShowCurve = useCallback(() => {
    setShowCurve((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_SHOW_CURVE, next ? '1' : '0');
      } catch { /* ignore */ }
      return next;
    });
  }, []);

  const toggleShowMetrics = useCallback(() => {
    setShowMetrics((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_SHOW_METRICS, next ? '1' : '0');
      } catch { /* ignore */ }
      return next;
    });
  }, []);

  useEffect(() => {
    if (showCurve) {
      drawPitch();
    }
  }, [showCurve, drawPitch]);

  const handleCalibrateLocal = useCallback(async () => {
    if (calibrating) return;
    setCalibrating(true);
    setMicWarning(null);
    let tempStream: MediaStream | null = null;
    let tempCleanup: (() => void) | null = null;
    try {
      let targetAnalyser = localAnalyserRef.current;
      let targetBuf = localBufRef.current;
      if (!targetAnalyser || !targetBuf) {
        tempStream = await openVoiceStream();
        const pipe = createVoiceAnalyser(tempStream, true);
        if (!pipe) throw new Error('AudioContext indisponível');
        targetAnalyser = pipe.analyser;
        targetBuf = pipe.buffer;
        tempCleanup = pipe.cleanup;
      }
      const floor = await calibrateRoomNoise(targetAnalyser, targetBuf, 2000);
      setNoiseFloor(floor);
      try {
        localStorage.setItem(STORAGE_NOISE_FLOOR, String(floor));
      } catch { /* ignore */ }
      notify(`Ruído calibrado (${Math.round(floor * 100)}%)!`);
    } catch {
      notify('Não foi possível acessar o microfone para calibrar.');
    } finally {
      tempCleanup?.();
      tempStream?.getTracks().forEach((t) => t.stop());
      setCalibrating(false);
    }
  }, [calibrating, notify]);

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
            const sr = localAnalyserRef.current.context.sampleRate;
            localAnalyserRef.current.getFloatTimeDomainData(
              localBufRef.current as Float32Array<ArrayBuffer>,
            );
            const { freq, rms } = detectVoicePitch(
              localBufRef.current,
              sr,
              advancedNoiseRef.current,
              noiseFloorRef.current,
            );
            if (freq > 0) {
              const info = freqToNoteInfo(freq);
              ingestSoloFrame({
                freq,
                midi: info.midi,
                cents: info.cents,
                rms,
                voiced: true,
                simulated: false,
                ts: Date.now(),
              });
            } else {
              ingestSoloFrame({ freq: -1, midi: 0, cents: 0, rms, voiced: false, ts: Date.now() });
            }
          } else if (micModeRef.current === 'sim') {
            simPhaseRef.current += 0.095;
            const melody = [57, 60, 62, 64, 65, 64, 62, 60, 59, 60, 64, 67, 65, 62, 60];
            const idx = Math.floor(simPhaseRef.current / 2.1) % melody.length;
            const breath = simPhaseRef.current % 13 > 11.7;
            if (!breath) {
              const midi =
                melody[idx] +
                Math.sin(simPhaseRef.current * 5.1) * 0.16 +
                Math.sin(simPhaseRef.current * 0.7) * 0.15;
              const freq = 440 * Math.pow(2, (midi - 69) / 12);
              const info = freqToNoteInfo(freq);
              ingestSoloFrame({
                freq,
                midi: info.midi,
                cents: info.cents,
                rms: 0.09 + 0.055 * Math.abs(Math.sin(simPhaseRef.current * 1.5)),
                voiced: true,
                simulated: true,
                ts: Date.now(),
              });
            } else {
              ingestSoloFrame({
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
            setMicWarning('Microfone local indisponível. Use "Teste" ou conecte celulares via QR Code.');
          }
        });
        return;
      }
      openVoiceStream()
        .then((stream) => {
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          const pipeline = createVoiceAnalyser(stream, advancedNoiseRef.current);
          if (!pipeline) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          setMicWarning(null);
          localStreamRef.current = stream;
          localAnalyserRef.current = pipeline.analyser;
          localBufRef.current = pipeline.buffer;
          localCleanupRef.current = pipeline.cleanup;
          localSetAdvancedRef.current = pipeline.setAdvanced;
          startLoop();
        })
        .catch(() => {
          if (!cancelled) {
            setMicWarning(
              'Permissão de microfone negada. Use "Teste" na lateral ou conecte celulares via QR Code.',
            );
          }
        });
    }

    return () => {
      cancelled = true;
      stopLocalLoop();
    };
  }, [scoringState, micMode, ingestSoloFrame, stopLocalLoop]);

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
    soloFramesRef.current = [];
    phoneFramesRef.current.clear();
    simPhaseRef.current = 0;
    finishLockRef.current = false;
    setLiveStats({ pitch: 0, sustain: 0, dynamics: 0 });
    setPhoneLiveStats({});
    setLiveNote('—');
    setLiveLevelPct(0);
    drawPitch();
  }, [drawPitch]);

  const finishPerformance = useCallback(() => {
    if (!currentVideo || finishLockRef.current) return;
    finishLockRef.current = true;
    setScoringState('idle');
    stopLocalLoop();

    const now = Date.now();
    let record: PerformanceRecord;

    if (micModeRef.current === 'phone' && activePhoneIdsRef.current.length >= 2) {
      const activeIds = activePhoneIdsRef.current;
      const frameLists = activeIds.map((id) => phoneFramesRef.current.get(id) ?? []);
      const breakdown = combineVoiceBreakdowns(frameLists);
      const { label, phrase } = pickFunnyPhrase(breakdown.total);

      const names = activeIds
        .map((id) => phonesRef.current.find((p) => p.id === id)?.name)
        .filter((n): n is string => Boolean(n));
      const uniqueNames = Array.from(new Set(names));
      const groupName =
        uniqueNames.length === 2
          ? `${uniqueNames[0]} & ${uniqueNames[1]}`
          : uniqueNames.length > 2
            ? `${uniqueNames.slice(0, -1).join(', ')} & ${uniqueNames[uniqueNames.length - 1]}`
            : `Grupo (${activeIds.length} mics)`;

      record = {
        id: `perf_${now}_grp`,
        singerName: groupName,
        songTitle: currentVideo.title,
        youtubeId: currentVideo.id,
        score: breakdown.total,
        phrase,
        tierLabel: label,
        breakdown,
        micLabel: `Grupo (${activeIds.length} microfones)`,
        createdAt: now,
      };
    } else if (micModeRef.current === 'phone' && activePhoneIdsRef.current.length === 1) {
      const id = activePhoneIdsRef.current[0];
      const phone = phonesRef.current.find((p) => p.id === id);
      const frames = phoneFramesRef.current.get(id) ?? [];
      const breakdown = calculateVoiceScore(frames);
      const { label, phrase } = pickFunnyPhrase(breakdown.total);
      record = {
        id: `perf_${now}_${id}`,
        singerName: activeSingerId ? activeSingerName : phone?.name || activeSingerName,
        songTitle: currentVideo.title,
        youtubeId: currentVideo.id,
        score: breakdown.total,
        phrase,
        tierLabel: label,
        breakdown,
        micLabel: phone ? `Celular: ${phone.name}` : 'Celular',
        color: getPhoneColor(id),
        createdAt: now,
      };
    } else {
      const breakdown = calculateVoiceScore(soloFramesRef.current);
      const { label, phrase } = pickFunnyPhrase(breakdown.total);
      record = {
        id: `perf_${now}_${Math.random().toString(36).slice(2, 6)}`,
        singerName: activeSingerName,
        songTitle: currentVideo.title,
        youtubeId: currentVideo.id,
        score: breakdown.total,
        phrase,
        tierLabel: label,
        breakdown,
        micLabel: currentMicLabel,
        createdAt: now,
      };
    }

    setHistory((prev) => [record, ...prev]);
    setResultRecord(record);
    setResultKey((k) => k + 1);
  }, [activeSingerId, activeSingerName, currentMicLabel, currentVideo, getPhoneColor, stopLocalLoop]);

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

  useEffect(() => {
    selectVideoRef.current = selectVideo;
  }, [selectVideo]);

  // Karaoke-only YouTube Search
  const runSearch = useCallback(
    async (overrideQuery?: string) => {
      const raw = (overrideQuery ?? searchQuery).trim();
      if (!raw) return;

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

  const handleTogglePhone = (deviceId: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ type: 'toggle_phone', room: roomCode, deviceId }),
      );
    }
  };

  const handleSetAllPhones = (active: boolean) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ type: 'set_all_phones', room: roomCode, active }),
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
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: 'select_singer', room: roomCode, id }));
          }
        }}
        onAddSinger={(name) => {
          const item: Singer = {
            id: `sg_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            name,
            createdAt: Date.now(),
          };
          setSingers((prev) => [...prev, item]);
          setActiveSingerId(item.id);
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(
              JSON.stringify({ type: 'add_singer', room: roomCode, id: item.id, name }),
            );
          }
          notify(`${name} selecionado(a)!`);
        }}
        onRemoveSinger={(id) => {
          setSingers((prev) => prev.filter((s) => s.id !== id));
          if (activeSingerId === id) setActiveSingerId(null);
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: 'remove_singer', room: roomCode, id }));
          }
        }}
        micMode={micMode}
        onChangeMicMode={(mode) => {
          setMicMode(mode);
          setMicWarning(null);
          if (mode === 'phone' && phones.length === 0) setQrOpen(true);
        }}
        phones={phones}
        activePhoneIds={activePhoneIds}
        phoneLevels={phoneLevels}
        getPhoneColor={getPhoneColor}
        onTogglePhone={handleTogglePhone}
        onOpenQr={() => {
          setSidebarOpen(false);
          setQrOpen(true);
        }}
        liveLevelPct={liveLevelPct}
        history={history}
        onReplayRecord={(r) => {
          setSidebarOpen(false);
          setResultRecord(r);
          setResultKey((k) => k + 1);
        }}
        onClearHistory={() => {
          setHistory([]);
          notify('Ranking limpo.');
        }}
      />

      <main className="stage-main">
        {/* Top Search Bar */}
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
            title="Conectar celulares como microfone via QR Code"
          >
            <QrCode size={15} />
            {phones.length > 0 ? `Celulares (${activePhoneIds.length})` : 'Celular Mic'}
          </button>
        </header>

        {/* Inline YouTube Search Results */}
        {showResults && (
          <section className="search-results-panel fade-in" aria-label="Versões de karaokê no YouTube">
            <div className="row-between" style={{ marginBottom: 10 }}>
              <strong style={{ fontSize: 13 }}>
                {searching
                  ? 'Buscando versões de karaokê...'
                  : `Versões de karaokê (${searchResults.length})`}
              </strong>
              <button type="button" className="btn-link" onClick={() => setShowResults(false)}>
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
              <div className="video-placeholder" style={{ background: '#000000' }}>
                <img
                  src="/logo-wide.png"
                  alt="Karaokê Facil"
                  className="hero-logo-banner"
                />
                <p style={{ margin: '2px 0 0', fontSize: 13.5, color: '#bfb7a8', maxWidth: 460, lineHeight: 1.45 }}>
                  Busque qualquer música acima (só versões de karaokê) e cante solo ou conecte vários celulares via QR Code ao mesmo tempo!
                </p>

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
                <span className="badge badge-primary">
                  {isGroupMode ? `Grupo (${activePhonesList.length})` : activeSingerName}
                </span>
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
          <div className="voice-strip-bar">
            <div className="voice-strip-id">
              <span className="label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                <Mic size={13} style={{ color: 'var(--primary)' }} />
                Voz ao vivo
              </span>
              <span className="voice-mic-tag" title={currentMicLabel}>
                {currentMicLabel}
              </span>
            </div>

            <div className="voice-toggles">
              <button
                type="button"
                className={`fx-toggle${advancedNoise ? ' is-on' : ''}`}
                aria-pressed={advancedNoise}
                disabled={micMode !== 'local'}
                onClick={toggleAdvancedNoise}
                title={
                  micMode !== 'local'
                    ? 'No modo celular, ajuste o filtro direto na tela do celular (/mic)'
                    : advancedNoise
                      ? 'Redução avançada ativa (85–2800 Hz + clareza estrita). Clique para voltar ao modo simples.'
                      : 'Redução simples ativa (mais leve). Clique para ativar a redução avançada.'
                }
              >
                <span className="fx-toggle-dot" aria-hidden="true" />
                Avançado
              </button>

              <button
                type="button"
                className="fx-toggle fx-calibrate-btn"
                disabled={micMode !== 'local' || !advancedNoise || calibrating}
                onClick={handleCalibrateLocal}
                title={
                  micMode !== 'local'
                    ? 'No modo celular, calibre o ruído direto no celular (/mic)'
                    : !advancedNoise
                      ? 'Ative o filtro avançado para calibrar o ruído da sala'
                      : 'Fique em silêncio por 2s com o som ambiente tocando para calibrar o corte de ruído'
                }
              >
                {calibrating ? 'Calibrando…' : `Calibrar (${Math.round(noiseFloor * 100)}%)`}
              </button>

              <button
                type="button"
                className={`fx-toggle${showMetrics ? ' is-on' : ''}`}
                aria-pressed={showMetrics}
                onClick={toggleShowMetrics}
                title="Mostrar ou ocultar as métricas em tempo real"
              >
                <span className="fx-toggle-dot" aria-hidden="true" />
                Métricas
              </button>

              <button
                type="button"
                className={`fx-toggle${showCurve ? ' is-on' : ''}`}
                aria-pressed={showCurve}
                onClick={toggleShowCurve}
                title="Mostrar ou ocultar o gráfico da curva vocal"
              >
                <span className="fx-toggle-dot" aria-hidden="true" />
                Curva
              </button>
            </div>
          </div>

          {showMetrics &&
            (isGroupMode ? (
              <div className="voice-group-row">
                <span className="voice-group-chip" style={{ borderColor: 'var(--primary)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Nota única</span>
                  <strong>{liveNote}</strong>
                </span>
                {activePhonesList.map((p) => {
                  const col = getPhoneColor(p.id);
                  const st = phoneLiveStats[p.id];
                  return (
                    <span
                      key={p.id}
                      className="voice-group-chip"
                      style={{ borderColor: col }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <span className="phone-color-dot" style={{ background: col }} />
                        <span className="truncate" style={{ maxWidth: 90 }}>{p.name}</span>
                      </span>
                      <strong>{st ? st.note : '—'}</strong>
                    </span>
                  );
                })}
              </div>
            ) : (
              <div className="voice-metrics-grid">
                <div className="voice-metric-card">
                  <span className="voice-metric-label">Nota</span>
                  <span className="voice-metric-value mono">{liveNote}</span>
                </div>
                <div className="voice-metric-card">
                  <span className="voice-metric-label">Sustentação</span>
                  <span className="voice-metric-value mono">{liveStats.sustain || '—'}</span>
                </div>
                <div className="voice-metric-card">
                  <span className="voice-metric-label">Afinação</span>
                  <span className="voice-metric-value mono">{liveStats.pitch || '—'}</span>
                </div>
                <div className="voice-metric-card">
                  <span className="voice-metric-label">Expressiv.</span>
                  <span className="voice-metric-value mono">{liveStats.dynamics || '—'}</span>
                </div>
              </div>
            ))}

          {showCurve && (
            <div className="voice-canvas-box">
              <canvas ref={canvasRef} style={{ width: '100%', height: 76, display: 'block' }} />
            </div>
          )}

          {(micMode === 'phone' && activePhoneIds.length === 0
            ? 'Escaneie o QR Code ou ative um celular na lateral para avaliar a voz.'
            : micWarning) && (
            <p className="voice-notice">
              {micMode === 'phone' && activePhoneIds.length === 0
                ? 'Escaneie o QR Code ou ative um celular na lateral para avaliar a voz.'
                : micWarning}
            </p>
          )}
        </section>
      </main>

      <QrPairModal
        open={qrOpen}
        roomCode={roomCode}
        phones={phones}
        activePhoneIds={activePhoneIds}
        getPhoneColor={getPhoneColor}
        onTogglePhone={handleTogglePhone}
        onSetAllPhones={handleSetAllPhones}
        onClose={() => setQrOpen(false)}
        onNotify={notify}
      />

      <ResultModal
        key={resultKey}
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
