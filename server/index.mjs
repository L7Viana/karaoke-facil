import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
app.use(express.json());

function getLanAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push(net.address);
      }
    }
  }
  return addresses;
}

/**
 * Extrai resultados de vídeo de ytInitialData na página de busca do YouTube
 * (sem necessidade de chave de API).
 */
function parseYouTubeSearchHtml(html) {
  const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  const altMatch = !match ? html.match(/ytInitialData["']?\s*[:=]\s*(\{[\s\S]*?\});/) : null;
  const rawJson = match?.[1] || altMatch?.[1];
  if (!rawJson) return [];

  let data;
  try {
    data = JSON.parse(rawJson);
  } catch {
    return [];
  }

  const contents =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
      ?.contents || [];

  const results = [];
  for (const section of contents) {
    const items = section?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      const video = item?.videoRenderer;
      if (!video?.videoId) continue;
      const title =
        video.title?.runs?.map((r) => r.text).join('') ||
        video.title?.simpleText ||
        'Vídeo sem título';
      const channel =
        video.ownerText?.runs?.map((r) => r.text).join('') ||
        video.shortBylineText?.runs?.map((r) => r.text).join('') ||
        'YouTube';
      const duration = video.lengthText?.simpleText || '';
      const views = video.shortViewCountText?.simpleText || '';
      const thumbs = video.thumbnail?.thumbnails || [];
      const thumbnail =
        thumbs[thumbs.length - 1]?.url ||
        `https://img.youtube.com/vi/${video.videoId}/hqdefault.jpg`;

      results.push({
        id: video.videoId,
        title,
        channel,
        duration,
        views,
        thumbnail,
      });

      if (results.length >= 30) return results;
    }
  }
  return results;
}

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const STRONG_KARAOKE_RE = /\b(karaoke|karaok|sing[\s-]?along|canta junto|versao karaoke|karaoke version)\b/;
const SECONDARY_KARAOKE_RE = /\b(playback|play[\s-]?back|instrumental|sem voz|backing track|minus one|base musical|acompanhamento)\b/;
const KARAOKE_CHANNEL_RE = /\b(karaoke|playback|sing king|karafun|ccaraoke|karaokeando|super karaoke|cantar|instrumental)\b/;
const EXCLUDE_NON_KARAOKE_RE = /\b(official video|clipe oficial|videoclipe oficial|ao vivo no|reaction|reacting|cover oficial|tutorial|aula de canto|violao)\b/;

function scoreKaraokeMatch(video) {
  const title = normalizeText(video.title);
  const channel = normalizeText(video.channel);

  const hasStrongTitle = STRONG_KARAOKE_RE.test(title);
  const hasSecondaryTitle = SECONDARY_KARAOKE_RE.test(title);
  const hasKaraokeChannel = KARAOKE_CHANNEL_RE.test(channel);
  const looksNonKaraoke = EXCLUDE_NON_KARAOKE_RE.test(title);

  if (hasStrongTitle) return 3;
  if (hasSecondaryTitle && !looksNonKaraoke) return 2;
  if (hasKaraokeChannel && !looksNonKaraoke) return 1;
  return 0;
}

function filterKaraokeOnly(videos) {
  return videos
    .map((video) => ({ video, rank: scoreKaraokeMatch(video) }))
    .filter((item) => item.rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .map((item) => item.video)
    .slice(0, 12);
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: 'karaoke-facil' });
});

app.get('/api/network-info', (req, res) => {
  const ips = getLanAddresses();
  const preferredIp =
    ips.find((ip) => ip.startsWith('192.168.')) ||
    ips.find((ip) => ip.startsWith('10.')) ||
    ips[0] ||
    null;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const port = Number(req.headers['x-forwarded-port'] || process.env.PUBLIC_PORT || PORT);
  const hostHeader = String(req.headers.host || '');
  const isLocal = /^localhost|^127\.0\.0\.1/.test(hostHeader);

  let suggestedOrigin = `${proto}://${hostHeader}`;
  if (isLocal && preferredIp) {
    suggestedOrigin = `${proto}://${preferredIp}:${port}`;
  }

  res.json({
    ips,
    preferredIp,
    suggestedOrigin,
    port,
  });
});

app.get('/api/youtube/search', async (req, res) => {
  const rawQuery = String(req.query.q || '').trim();
  if (!rawQuery) {
    res.status(400).json({ error: 'Informe o nome da música.', results: [] });
    return;
  }

  // Sempre força a busca por versões de karaokê
  const normalizedQuery = normalizeText(rawQuery);
  const karaokeQuery = /\bkaraoke\b/.test(normalizedQuery)
    ? rawQuery
    : `${rawQuery} karaoke`;

  try {
    // sp=EgIQAQ%253D%253D filtra apenas vídeos
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(karaokeQuery)}&hl=pt-BR&gl=BR&sp=EgIQAQ%253D%253D`;
    const response = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
      },
      signal: AbortSignal.timeout(9000),
    });

    if (!response.ok) {
      res.status(502).json({
        error: `YouTube respondeu com status ${response.status}. Você ainda pode colar um link direto.`,
        results: [],
      });
      return;
    }

    const html = await response.text();
    const candidates = parseYouTubeSearchHtml(html);
    const results = filterKaraokeOnly(candidates);
    res.json({ query: karaokeQuery, karaokeOnly: true, results });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Falha de rede';
    res.status(502).json({
      error: `Busca indisponível no momento (${message}). Cole um link do YouTube diretamente.`,
      results: [],
    });
  }
});

// Serve static build in production
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (req, res) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

// rooms: Map<roomCode, { hosts, phones, activePhoneIds, singers, activeSingerId, session }>
const rooms = new Map();

function getRoom(code) {
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  if (!clean) return null;
  if (!rooms.has(clean)) {
    rooms.set(clean, {
      code: clean,
      hosts: new Set(),
      phones: new Map(),
      activePhoneIds: new Set(),
      singers: [],
      activeSingerId: null,
      session: { active: false, songTitle: '' },
    });
  }
  return rooms.get(clean);
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastSingers(room) {
  const payload = {
    type: 'singers_update',
    room: room.code,
    singers: room.singers,
    activeSingerId: room.activeSingerId,
  };
  for (const host of room.hosts) sendJson(host, payload);
  for (const info of room.phones.values()) sendJson(info.ws, payload);
}

function serializePhones(room) {
  return Array.from(room.phones.entries()).map(([id, info]) => ({
    id,
    name: info.name,
    connectedAt: info.connectedAt,
    isActive: room.activePhoneIds.has(id),
  }));
}

function broadcastPhones(room) {
  const list = serializePhones(room);
  const activePhoneIds = Array.from(room.activePhoneIds);

  const payload = {
    type: 'phones_update',
    room: room.code,
    activePhoneIds,
    activePhoneId: activePhoneIds[0] || null,
    phones: list,
  };

  for (const host of room.hosts) sendJson(host, payload);
  for (const [id, info] of room.phones.entries()) {
    sendJson(info.ws, {
      type: 'phone_status',
      room: room.code,
      isActive: room.activePhoneIds.has(id),
      totalActive: room.activePhoneIds.size,
      session: room.session,
    });
  }
}

function cleanupRoomIfEmpty(room) {
  if (room && room.hosts.size === 0 && room.phones.size === 0) {
    rooms.delete(room.code);
  }
}

wss.on('connection', (ws) => {
  let role = null;
  let currentRoom = null;
  let deviceId = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (msg.type === 'join_host') {
      const room = getRoom(msg.room);
      if (!room) return;
      role = 'host';
      currentRoom = room;
      room.hosts.add(ws);
      const activePhoneIds = Array.from(room.activePhoneIds);
      sendJson(ws, {
        type: 'phones_update',
        room: room.code,
        activePhoneIds,
        activePhoneId: activePhoneIds[0] || null,
        phones: serializePhones(room),
      });
      sendJson(ws, {
        type: 'singers_update',
        room: room.code,
        singers: room.singers,
        activeSingerId: room.activeSingerId,
      });
      return;
    }

    if (msg.type === 'join_phone') {
      const room = getRoom(msg.room);
      if (!room) return;
      role = 'phone';
      currentRoom = room;
      deviceId = String(msg.deviceId || `dev_${Date.now()}`).slice(0, 48);
      const name = String(msg.deviceName || 'Celular').trim().slice(0, 32) || 'Celular';

      room.phones.set(deviceId, {
        ws,
        name,
        connectedAt: Date.now(),
      });
      // Ativa automaticamente todo celular que entra (suporte a dueto/grupo!)
      room.activePhoneIds.add(deviceId);
      broadcastPhones(room);
      sendJson(ws, {
        type: 'singers_update',
        room: room.code,
        singers: room.singers,
        activeSingerId: room.activeSingerId,
      });
      return;
    }

    if (!currentRoom) return;

    if (msg.type === 'sync_singers' && role === 'host' && Array.isArray(msg.singers)) {
      if (currentRoom.singers.length === 0 && msg.singers.length > 0) {
        currentRoom.singers = msg.singers
          .filter((s) => s && typeof s.name === 'string' && s.name.trim())
          .slice(0, 40)
          .map((s) => ({
            id: String(s.id || `sg_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`),
            name: String(s.name).trim().slice(0, 32),
            createdAt: Number(s.createdAt) || Date.now(),
          }));
        currentRoom.activeSingerId =
          msg.activeSingerId && currentRoom.singers.some((s) => s.id === msg.activeSingerId)
            ? String(msg.activeSingerId)
            : null;
        broadcastSingers(currentRoom);
      }
      return;
    }

    if (msg.type === 'add_singer') {
      const name = String(msg.name || '').trim().slice(0, 32);
      if (!name) return;
      const existing = currentRoom.singers.find(
        (s) => s.name.toLowerCase() === name.toLowerCase(),
      );
      const singer = existing || {
        id: String(msg.id || `sg_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`),
        name,
        createdAt: Date.now(),
      };
      if (!existing) currentRoom.singers.push(singer);
      currentRoom.activeSingerId = singer.id;
      if (role === 'phone' && deviceId) {
        const info = currentRoom.phones.get(deviceId);
        if (info) info.name = singer.name;
        broadcastPhones(currentRoom);
      }
      broadcastSingers(currentRoom);
      return;
    }

    if (msg.type === 'remove_singer') {
      const targetId = String(msg.id || '');
      if (!targetId) return;
      currentRoom.singers = currentRoom.singers.filter((s) => s.id !== targetId);
      if (currentRoom.activeSingerId === targetId) {
        currentRoom.activeSingerId = null;
      }
      broadcastSingers(currentRoom);
      return;
    }

    if (msg.type === 'select_singer') {
      const targetId = msg.id ? String(msg.id) : null;
      const found = targetId ? currentRoom.singers.find((s) => s.id === targetId) : null;
      currentRoom.activeSingerId = found ? found.id : null;
      if (role === 'phone' && deviceId) {
        const info = currentRoom.phones.get(deviceId);
        if (info) info.name = found ? found.name : 'Convidado(a)';
        broadcastPhones(currentRoom);
      }
      broadcastSingers(currentRoom);
      return;
    }

    if (msg.type === 'rename_phone' && role === 'phone' && deviceId) {
      const info = currentRoom.phones.get(deviceId);
      if (info) {
        info.name = String(msg.deviceName || 'Celular').trim().slice(0, 32) || 'Celular';
        broadcastPhones(currentRoom);
      }
      return;
    }

    if (msg.type === 'toggle_phone' && role === 'host') {
      const target = msg.deviceId ? String(msg.deviceId) : null;
      if (target && currentRoom.phones.has(target)) {
        const shouldEnable =
          typeof msg.active === 'boolean'
            ? msg.active
            : !currentRoom.activePhoneIds.has(target);
        if (shouldEnable) currentRoom.activePhoneIds.add(target);
        else currentRoom.activePhoneIds.delete(target);
        broadcastPhones(currentRoom);
      }
      return;
    }

    if (msg.type === 'select_phone' && role === 'host') {
      const target = msg.deviceId ? String(msg.deviceId) : null;
      if (target && currentRoom.phones.has(target)) {
        currentRoom.activePhoneIds.add(target);
        broadcastPhones(currentRoom);
      }
      return;
    }

    if (msg.type === 'set_all_phones' && role === 'host') {
      const enableAll = Boolean(msg.active);
      currentRoom.activePhoneIds.clear();
      if (enableAll) {
        for (const id of currentRoom.phones.keys()) {
          currentRoom.activePhoneIds.add(id);
        }
      }
      broadcastPhones(currentRoom);
      return;
    }

    if (msg.type === 'session_state' && role === 'host') {
      currentRoom.session = {
        active: Boolean(msg.active),
        songTitle: String(msg.songTitle || '').slice(0, 120),
      };
      for (const [id, info] of currentRoom.phones.entries()) {
        sendJson(info.ws, {
          type: 'phone_status',
          room: currentRoom.code,
          isActive: currentRoom.activePhoneIds.has(id),
          totalActive: currentRoom.activePhoneIds.size,
          session: currentRoom.session,
        });
      }
      return;
    }

    if (msg.type === 'voice_frame' && role === 'phone' && deviceId) {
      const info = currentRoom.phones.get(deviceId);
      const payload = {
        type: 'voice_frame',
        deviceId,
        deviceName: info?.name || 'Celular',
        freq: Number(msg.freq) || -1,
        midi: Number(msg.midi) || 0,
        cents: Number(msg.cents) || 0,
        rms: Number(msg.rms) || 0,
        voiced: Boolean(msg.voiced),
        simulated: Boolean(msg.simulated),
        ts: Date.now(),
      };
      for (const host of currentRoom.hosts) sendJson(host, payload);
      return;
    }

    if (msg.type === 'play_song' && role === 'phone' && deviceId) {
      const info = currentRoom.phones.get(deviceId);
      const vid = msg.video || {};
      const videoId = String(vid.id || '').trim();
      if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return;
      const payload = {
        type: 'play_song',
        deviceId,
        deviceName: info?.name || 'Celular',
        video: {
          id: videoId,
          title: String(vid.title || 'Música de Karaokê').slice(0, 140),
          channel: String(vid.channel || 'YouTube').slice(0, 80),
        },
      };
      for (const host of currentRoom.hosts) sendJson(host, payload);
      return;
    }
  });

  ws.on('close', () => {
    if (!currentRoom) return;
    if (role === 'host') {
      currentRoom.hosts.delete(ws);
    } else if (role === 'phone' && deviceId) {
      const entry = currentRoom.phones.get(deviceId);
      if (entry && entry.ws === ws) {
        currentRoom.phones.delete(deviceId);
        currentRoom.activePhoneIds.delete(deviceId);
        broadcastPhones(currentRoom);
      }
    }
    cleanupRoomIfEmpty(currentRoom);
  });
});

server.listen(PORT, HOST, () => {
  const ips = getLanAddresses();
  console.log(`\n🎤 Servidor Karaoke Facil rodando em http://localhost:${PORT}`);
  if (ips.length) {
    console.log(`📱 Na rede local (Wi-Fi): http://${ips[0]}:${PORT}`);
  }
});
