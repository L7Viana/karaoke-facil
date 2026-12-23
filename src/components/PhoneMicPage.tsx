import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Mic, MicOff, Radio, Smartphone } from 'lucide-react';
import { autoCorrelate, freqToNoteInfo, getAudioContext } from '../utils/audio';

const DEVICE_ID_KEY = 'nota100_phone_device_id';
const DEVICE_NAME_KEY = 'nota100_phone_device_name';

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

  const [micMode, setMicMode] = useState<'off' | 'real' | 'sim'>('off');
  const [liveNote, setLiveNote] = useState('—');
  const [levelPct, setLevelPct] = useState(0);
  const [warning, setWarning] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const rafRef = useRef<number>(0);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const bufRef = useRef<Float32Array | null>(null);
  const simPhaseRef = useRef(0);
  const lastSendRef = useRef(0);
  const modeRef = useRef<'off' | 'real' | 'sim'>('off');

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
          };
          if (msg.type === 'phone_status') {
            setIsActiveOnStage(Boolean(msg.isActive));
            setTotalActive(Math.max(1, Number(msg.totalActive) || 1));
            setSessionSong(msg.session?.songTitle || '');
            setSessionScoring(Boolean(msg.session?.active));
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!closedByUser) {
          retryTimer = window.setTimeout(connect, 1800);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();
    return () => {
      closedByUser = true;
      window.clearTimeout(retryTimer);
      wsRef.current?.close();
    };
  }, [room, deviceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleRename = (val: string) => {
    setDeviceName(val);
    try {
      localStorage.setItem(DEVICE_NAME_KEY, val);
    } catch {
      // ignore
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ type: 'rename_phone', room, deviceId, deviceName: val }),
      );
    }
  };

  const stopMic = useCallback(() => {
    modeRef.current = 'off';
    setMicMode('off');
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    analyserRef.current = null;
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
        const ctx = getAudioContext();
        analyserRef.current.getFloatTimeDomainData(bufRef.current as Float32Array<ArrayBuffer>);
        const res = autoCorrelate(bufRef.current, ctx?.sampleRate ?? 44100);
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
        'O navegador bloqueou o microfone porque esta página não está em HTTPS. Use "Enviar voz simulada" para testar a conexão agora, ou abra via HTTPS.',
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = getAudioContext();
      if (!ctx) throw new Error('AudioContext indisponível');
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      streamRef.current = stream;
      analyserRef.current = analyser;
      bufRef.current = new Float32Array(analyser.fftSize);
      modeRef.current = 'real';
      setMicMode('real');
    } catch {
      setWarning('Permissão de microfone negada. Libere nas configurações do navegador ou teste no modo simulado.');
    }
  };

  const startSim = () => {
    setWarning(null);
    simPhaseRef.current = 0;
    modeRef.current = 'sim';
    setMicMode('sim');
  };

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="phone-page">
      <div className="phone-card">
        <div style={{ textAlign: 'center', marginBottom: 12 }}>
          <img
            src="/logo-wide.png"
            alt="Karaokê Facil"
            style={{ width: '100%', maxWidth: 210, height: 'auto', display: 'inline-block', borderRadius: 10, background: '#000' }}
          />
        </div>
        <div className="row-between" style={{ marginBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 15.5, fontWeight: 800 }}>Microfone sem fio</h1>
            <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Sala {room}
            </span>
          </div>
          <span className={`badge${connected ? ' badge-success' : ' badge-coral'}`}>
            <span className={connected ? 'live-dot' : 'offline-dot'} />
            {connected ? 'Conectado' : 'Reconectando'}
          </span>
        </div>

        <div className="field" style={{ marginBottom: 16 }}>
          <label className="label" htmlFor="ph-name">Nome deste telefone (ou cantor)</label>
          <input
            id="ph-name"
            type="text"
            className="input"
            value={deviceName}
            maxLength={32}
            onChange={(e) => handleRename(e.target.value)}
            placeholder="Ex.: iPhone da Ana"
          />
        </div>

        <div className={`phone-stage-banner${isActiveOnStage ? ' on-air' : ''}`}>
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

        <div className="phone-mic-center">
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

          <div className="row" style={{ gap: 10, justifyContent: 'center', marginTop: 18 }}>
            <span className="badge mono">Nota: {liveNote}</span>
            <span className="badge mono">Volume: {levelPct}%</span>
          </div>

          {micMode === 'off' && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ marginTop: 14 }}
              onClick={startSim}
            >
              Enviar voz simulada (teste)
            </button>
          )}
          {micMode === 'sim' && (
            <span className="badge badge-primary" style={{ marginTop: 12 }}>
              Enviando voz simulada para o palco
            </span>
          )}
        </div>

        {warning && (
          <div className="notice-box" style={{ marginTop: 16 }}>
            <AlertCircle size={16} style={{ color: 'var(--primary)', flexShrink: 0, marginTop: 2 }} />
            <span>{warning}</span>
          </div>
        )}
      </div>
    </div>
  );
}
