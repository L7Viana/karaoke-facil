import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Smartphone, Users, Wifi, X } from 'lucide-react';
import type { ConnectedPhone } from '../types';

interface QrPairModalProps {
  open: boolean;
  roomCode: string;
  phones: ConnectedPhone[];
  activePhoneIds: string[];
  getPhoneColor: (deviceId: string) => string;
  onTogglePhone: (deviceId: string) => void;
  onSetAllPhones: (active: boolean) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function QrPairModal({
  open,
  roomCode,
  phones,
  activePhoneIds,
  getPhoneColor,
  onTogglePhone,
  onSetAllPhones,
  onClose,
  onNotify,
}: QrPairModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [pairUrl, setPairUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [isHttpLan, setIsHttpLan] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const buildUrl = async () => {
      let origin = window.location.origin;
      try {
        const res = await fetch('/api/network-info');
        if (res.ok) {
          const info = (await res.json()) as { suggestedOrigin?: string };
          if (info.suggestedOrigin) origin = info.suggestedOrigin;
        }
      } catch {
        // fallback para origin atual
      }

      const url = `${origin}/mic?room=${encodeURIComponent(roomCode)}`;
      if (cancelled) return;
      setPairUrl(url);
      setIsHttpLan(/^http:\/\/(192\.168\.|10\.|172\.)/.test(url));

      try {
        const dataUrl = await QRCode.toDataURL(url, {
          width: 260,
          margin: 2,
          color: { dark: '#141311', light: '#ffffff' },
        });
        if (!cancelled) setQrDataUrl(dataUrl);
      } catch {
        if (!cancelled) setQrDataUrl('');
      }
    };

    buildUrl();
    return () => {
      cancelled = true;
    };
  }, [open, roomCode]);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(pairUrl);
      setCopied(true);
      onNotify('Link do microfone copiado!');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Não foi possível copiar o link.');
    }
  };

  const allActive = phones.length > 0 && phones.every((p) => activePhoneIds.includes(p.id));

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Conectar celulares como microfone"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="qr-modal">
        <div className="row-between" style={{ marginBottom: 12 }}>
          <div className="row" style={{ gap: 8 }}>
            <Users size={18} style={{ color: 'var(--primary)' }} />
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
              Conectar celulares ({activePhoneIds.length} no palco)
            </h2>
          </div>
          <button
            type="button"
            className="btn btn-icon btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--text-muted)' }}>
          Vários celulares podem escanear o <strong>mesmo QR Code</strong> para cantar juntos — as vozes se somam em uma <strong>nota única</strong> para a apresentação!
        </p>

        <div className="qr-box">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt="QR Code para parear celulares como microfone" width={210} height={210} />
          ) : (
            <div style={{ width: 210, height: 210, display: 'grid', placeItems: 'center', color: '#555' }}>
              Gerando QR Code...
            </div>
          )}
        </div>

        <div className="row-between" style={{ marginTop: 14, gap: 8 }}>
          <div className="room-pill">
            <span>Sala:</span>
            <strong className="mono">{roomCode}</strong>
          </div>
          <button type="button" className="btn btn-sm" onClick={handleCopy} disabled={!pairUrl}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? 'Copiado' : 'Copiar link'}
          </button>
        </div>

        {pairUrl && (
          <p className="mono truncate" style={{ margin: '8px 0 0', fontSize: 11.5, color: 'var(--text-subtle)', textAlign: 'center' }}>
            {pairUrl}
          </p>
        )}

        {isHttpLan && (
          <div className="notice-box" style={{ marginTop: 12, textAlign: 'left', fontSize: 12 }}>
            <Wifi size={15} style={{ color: 'var(--primary)', flexShrink: 0, marginTop: 2 }} />
            <span>
              Em <code>http://</code> local, navegadores móveis podem bloquear o microfone real. Use o link <strong>HTTPS</strong> do Render para liberar o microfone em todos os celulares!
            </span>
          </div>
        )}

        <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)', textAlign: 'left' }}>
          <div className="row-between" style={{ marginBottom: 8 }}>
            <strong style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Celulares conectados ({phones.length})
            </strong>
            {phones.length > 1 && (
              <button
                type="button"
                className="btn-link"
                style={{ fontSize: 11.5 }}
                onClick={() => onSetAllPhones(!allActive)}
              >
                {allActive ? 'Desativar todos' : 'Ativar todos'}
              </button>
            )}
          </div>

          {phones.length === 0 ? (
            <div className="empty-state" style={{ padding: '16px 8px' }}>
              <Smartphone size={22} />
              <p style={{ margin: 0, fontSize: 12.5 }}>
                Aguardando conexão do primeiro telefone...
              </p>
            </div>
          ) : (
            <div className="section-stack" style={{ gap: 6 }}>
              {phones.map((p) => {
                const active = activePhoneIds.includes(p.id);
                const col = getPhoneColor(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`phone-row${active ? ' active' : ''}`}
                    style={active ? { borderColor: col } : undefined}
                    onClick={() => onTogglePhone(p.id)}
                  >
                    <span className="row" style={{ gap: 8, minWidth: 0 }}>
                      <span
                        className="phone-color-dot"
                        style={{ background: active ? col : 'var(--text-subtle)' }}
                      />
                      <strong className="truncate" style={{ fontSize: 13 }}>{p.name}</strong>
                    </span>
                    <span
                      className="badge"
                      style={active ? { color: col, borderColor: col } : undefined}
                    >
                      {active ? 'No palco' : 'Ativar'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
