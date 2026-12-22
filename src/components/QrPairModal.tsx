import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Smartphone, Wifi, X } from 'lucide-react';
import type { ConnectedPhone } from '../types';

interface QrPairModalProps {
  open: boolean;
  roomCode: string;
  phones: ConnectedPhone[];
  activePhoneId: string | null;
  onSelectPhone: (deviceId: string) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function QrPairModal({
  open,
  roomCode,
  phones,
  activePhoneId,
  onSelectPhone,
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

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Conectar celular como microfone"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="qr-modal">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <div className="row" style={{ gap: 8 }}>
            <Smartphone size={18} style={{ color: 'var(--primary)' }} />
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Usar celular como microfone</h2>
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

        <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--text-muted)' }}>
          Aponte a câmera do celular (na mesma rede Wi-Fi) para o QR Code abaixo. Ele vira um microfone sem fio na hora!
        </p>

        <div className="qr-box">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt="QR Code para parear celular como microfone" width={220} height={220} />
          ) : (
            <div style={{ width: 220, height: 220, display: 'grid', placeItems: 'center', color: '#555' }}>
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
              <strong>Dica de navegador:</strong> em endereços <code>http://</code> locais, iOS e Android podem bloquear o microfone real (eles exigem <code>https://</code>). O pareamento funciona normalmente e o celular já traz um modo de voz simulada para teste! Para microfone real no celular, publique em HTTPS ou use um túnel (ex.: Cloudflare Tunnel).
            </span>
          </div>
        )}

        <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)', textAlign: 'left' }}>
          <div className="row-between" style={{ marginBottom: 8 }}>
            <strong style={{ fontSize: 12.5, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Celulares conectados ({phones.length})
            </strong>
          </div>

          {phones.length === 0 ? (
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-subtle)' }}>
              Aguardando conexão do primeiro telefone...
            </p>
          ) : (
            <div className="section-stack" style={{ gap: 6 }}>
              {phones.map((p) => {
                const active = p.id === activePhoneId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`phone-row${active ? ' active' : ''}`}
                    onClick={() => onSelectPhone(p.id)}
                  >
                    <span className="row" style={{ gap: 8, minWidth: 0 }}>
                      <span className="live-dot" />
                      <strong className="truncate" style={{ fontSize: 13 }}>{p.name}</strong>
                    </span>
                    <span className={`badge${active ? ' badge-primary' : ''}`}>
                      {active ? 'Ativo no palco' : 'Usar este'}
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
