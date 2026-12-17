const mineflayer = require('mineflayer');
const mcDataLoader = require('minecraft-data');
const config = require('./settings.json');
const express = require('express');
const http = require('http');
const https = require('https');

const VERSION = '2.7.0';
const TARGET_VERSION = (config.server && config.server.version) || '1.21.1';
const AUTH_MODE = (config['bot-account'] && config['bot-account'].type) || 'offline';
// Timeout hanya jika TIDAK ADA data sama sekali dari server (mirip client vanilla),
// bukan hanya karena server jarang mengirim keep_alive.
const READ_TIMEOUT_MS = (config.utils && Number(config.utils['read-timeout-ms'])) || 90000;

function log(msg) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

function logErr(msg) {
  console.error(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

// ============================================================
// EXPRESS SERVER - Status Dashboard (Super Ringan)
// ============================================================
const app = express();
app.disable('x-powered-by');
app.disable('etag');
const PORT = process.env.PORT || 5000;

const droppedCounts = new Uint32Array(256);

const botState = {
  connected: false,
  startTime: Date.now(),
  connectedAt: 0,
  spawnedAt: 0,
  reconnectAttempts: 0,
  coords: null,
  state: 'init',
  lastReason: 'Starting...',
  droppedPackets: 0,
  parseErrors: 0,
  kaRawRx: 0,
  kaEventRx: 0,
  kaTx: 0,
  pingRx: 0,
  lastSocketRxAt: 0,
  lastPlayRxAt: 0,
  lastKeepAliveAt: 0
};

function resetSessionStats() {
  botState.connected = false;
  botState.connectedAt = Date.now();
  botState.spawnedAt = 0;
  botState.coords = null;
  botState.state = 'handshaking';
  botState.droppedPackets = 0;
  botState.parseErrors = 0;
  botState.kaRawRx = 0;
  botState.kaEventRx = 0;
  botState.kaTx = 0;
  botState.pingRx = 0;
  botState.lastSocketRxAt = 0;
  botState.lastPlayRxAt = 0;
  botState.lastKeepAliveAt = 0;
  droppedCounts.fill(0);
}

function getMemoryMB() {
  const mem = process.memoryUsage();
  return {
    rss: Math.round(mem.rss / 1024 / 1024),
    heapUsed: Math.round(mem.heapUsed / 1024 / 1024)
  };
}

const DASHBOARD_HTML = `<!DOCTYPE html><html><head><title>${config.name} Status</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font-family:sans-serif;background:#0f172a;color:#f8fafc;display:flex;justify-content:center;align-items:center;height:100vh;margin:0;text-align:center;}.card{background:#1e293b;padding:28px;border-radius:15px;box-shadow:0 0 20px rgba(45,212,191,0.2);width:340px;border:1px solid #334155;}h1{color:#2dd4bf;font-size:20px;margin-top:0;}.stat{margin:8px 0;font-size:14px;}.val{color:#2dd4bf;font-weight:bold;}.muted{font-size:11px;color:#94a3b8;word-break:break-word;margin-top:12px;}</style></head><body><div class="card"><h1>${config.name}</h1><div class="stat">Status: <span class="val" id="st">Loading...</span></div><div class="stat">Session: <span class="val" id="up">0s</span></div><div class="stat">Server: <span class="val">${config.server.ip}</span></div><div class="stat">RAM: <span class="val" id="ram">-</span></div><div class="stat">KeepAlive (Rx/Tx): <span class="val" id="ka">0 / 0</span></div><div class="stat">Dropped Heavy: <span class="val" id="drp">0</span></div><div class="muted">Last info: <span id="rsn">-</span></div><p style="font-size:10px;color:#64748b;">Super Hemat Mode v${VERSION} (Zero-Chunk | Zero-Entity)</p></div><script>async function u(){try{const r=await fetch('/health');const d=await r.json();document.getElementById('st').innerText=d.status;document.getElementById('up').innerText=d.sessionSeconds+'s';document.getElementById('ram').innerText=d.memoryMB.rss+' MB (heap '+d.memoryMB.heapUsed+' MB)';document.getElementById('ka').innerText=d.keepAlive.rx+' / '+d.keepAlive.tx;document.getElementById('drp').innerText=d.droppedPackets||0;document.getElementById('rsn').innerText=d.lastReason||'-';}catch(e){}}u();setInterval(u,10000);</script></body></html>`;

app.get('/', (_req, res) => {
  res.type('html').send(DASHBOARD_HTML);
});

app.get('/health', (_req, res) => {
  const now = Date.now();
  res.json({
    status: botState.connected ? 'Connected' : 'Disconnected',
    uptime: Math.floor((now - botState.startTime) / 1000),
    sessionSeconds: botState.spawnedAt ? Math.floor((now - botState.spawnedAt) / 1000) : 0,
    coords: botState.coords,
    state: botState.state,
    reconnectAttempts: botState.reconnectAttempts,
    droppedPackets: botState.droppedPackets,
    parseErrors: botState.parseErrors,
    readTimeoutMs: READ_TIMEOUT_MS,
    lastSocketAgeSec: botState.lastSocketRxAt ? Math.floor((now - botState.lastSocketRxAt) / 1000) : null,
    keepAlive: {
      rawRx: botState.kaRawRx,
      rx: botState.kaEventRx,
      tx: botState.kaTx,
      pingRx: botState.pingRx,
      lastAgeSec: botState.lastKeepAliveAt ? Math.floor((now - botState.lastKeepAliveAt) / 1000) : null
    },
    memoryMB: getMemoryMB(),
    lastReason: botState.lastReason
  });
});

app.get('/ping', (_req, res) => res.send('pong'));
app.listen(PORT, '0.0.0.0', () => log(`[Web] Port ${PORT}`));

// Keepalive ping setiap 5 menit
setInterval(() => {
  let url = `http://localhost:${PORT}`;
  if (process.env.RENDER_EXTERNAL_URL) {
    url = process.env.RENDER_EXTERNAL_URL;
  } else if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    url = `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  }
  const protocol = url.startsWith('https') ? https : http;
  protocol.get(`${url}/ping`, (res) => {
    res.resume();
  }).on('error', () => {});
}, 5 * 60 * 1000);

// ============================================================
// ZERO-CHUNK & ZERO-ENTITY PACKET ALLOWLIST (Hemat RAM & CPU)
// ============================================================
const ALLOWED_PLAY_PACKETS = new Set([
  'keep_alive',
  'ping',
  'common_ping',
  'ping_response',
  'login',
  'position',
  'respawn',
  'update_health',
  'kick_disconnect',
  'disconnect',
  'start_configuration',
  'transfer',
  'cookie_request',
  'store_cookie',
  'add_resource_pack',
  'remove_resource_pack',
  'resource_pack_send',
  'chunk_batch_start',
  'chunk_batch_finished',
  'game_state_change',
  'bundle_delimiter',
  'reset_chat'
]);

function buildPlayPacketMaps(version) {
  const allowedIds = new Set();
  const idToName = new Map();
  let keepAliveId = -1;
  let loginId = -1;
  let positionId = -1;
  let pingId = -1;

  try {
    const mcData = mcDataLoader(version);
    const packetFields = mcData?.protocol?.play?.toClient?.types?.packet?.[1];
    const nameField = Array.isArray(packetFields) ? packetFields.find((f) => f && f.name === 'name') : null;
    const mappings = nameField?.type?.[1]?.mappings;

    if (mappings) {
      for (const [rawId, name] of Object.entries(mappings)) {
        const id = parseInt(rawId, rawId.startsWith('0x') ? 16 : 10);
        if (Number.isNaN(id)) continue;
        idToName.set(id, name);
        if (ALLOWED_PLAY_PACKETS.has(name)) {
          allowedIds.add(id);
        }
        if (name === 'keep_alive') keepAliveId = id;
        else if (name === 'login') loginId = id;
        else if (name === 'position') positionId = id;
        else if (name === 'ping') pingId = id;
      }
    }
  } catch (err) {
    log(`[Filter] Gagal memuat peta paket ${version}, fallback ke mode catch-only: ${err.message}`);
  }

  if (idToName.size === 0 || loginId === -1 || positionId === -1) {
    allowedIds.clear();
    log('[Filter] Mapping tidak lengkap, menonaktifkan pre-parse drop (mode catch-only).');
  } else if (keepAliveId === -1) {
    if (version === '1.21' || version === '1.21.1') {
      keepAliveId = 0x26;
      allowedIds.add(0x26);
      idToName.set(0x26, 'keep_alive');
      log('[Filter] Peringatan: keep_alive tidak ada di mapping, menambahkan fallback 0x26.');
    } else {
      allowedIds.clear();
      log('[Filter] Peringatan: keep_alive tidak ditemukan, menonaktifkan pre-parse drop.');
    }
  }

  const hex = (n) => (n >= 0 ? `0x${n.toString(16).padStart(2, '0')}` : 'none');
  log(`[Filter] Allowlist play.toClient: ${allowedIds.size} paket (keep_alive=${hex(keepAliveId)}, login=${hex(loginId)}, position=${hex(positionId)}, ping=${hex(pingId)})`);

  return { allowedIds, idToName, keepAliveId };
}

const { allowedIds: ALLOWED_PLAY_IDS, idToName: PLAY_ID_TO_NAME, keepAliveId: KEEP_ALIVE_PLAY_ID } = buildPlayPacketMaps(TARGET_VERSION);

function readVarIntId(buf) {
  if (!buf || !buf.length) return -1;
  let result = 0;
  let shift = 0;
  const max = buf.length < 5 ? buf.length : 5;
  for (let i = 0; i < max; i++) {
    const byte = buf[i];
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return result;
    shift += 7;
  }
  return -1;
}

function getTopDroppedSummary(limit = 5) {
  const entries = [];
  for (let i = 0; i < droppedCounts.length; i++) {
    if (droppedCounts[i] > 0) entries.push([i, droppedCounts[i]]);
  }
  if (entries.length === 0) return 'none';
  entries.sort((a, b) => b[1] - a[1]);
  return entries
    .slice(0, limit)
    .map(([id, count]) => {
      const name = PLAY_ID_TO_NAME.get(id) || `0x${id.toString(16)}`;
      return `${name}:${count}`;
    })
    .join(',');
}

// ============================================================
// BOT LOGIC (Super Hemat RAM & CPU - Fabric 1.21.1 Cobblemon)
// ============================================================
let bot = null;
let afkTimer = null;
let watchdogTimer = null;
let reconnectTimer = null;
let loggedAfkWriteErr = false;

const DISABLED_PLUGINS = {
  anvil: false,
  bed: false,
  book: false,
  boss_bar: false,
  breath: false,
  chest: false,
  craft: false,
  digging: false,
  enchantment_table: false,
  experience: false,
  explosion: false,
  fishing: false,
  furnace: false,
  inventory: false,
  particle: false,
  place_block: false,
  place_entity: false,
  rain: false,
  ray_trace: false,
  scoreboard: false,
  simple_inventory: false,
  sound: false,
  tablist: false,
  team: false,
  time: false,
  title: false,
  villager: false
};

function clearSessionTimers() {
  if (afkTimer) {
    clearInterval(afkTimer);
    afkTimer = null;
  }
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

function formatReason(reason) {
  if (!reason) return 'unknown';
  if (typeof reason === 'string') return reason;
  try {
    return JSON.stringify(reason);
  } catch (_) {
    return String(reason);
  }
}

function hardenAndFilterDeserializer(client, isCurrent) {
  const deserializer = client && client.deserializer;
  if (!deserializer || deserializer._slobosHardened) return;
  deserializer._slobosHardened = true;

  if (typeof deserializer._transform !== 'function') return;
  const origTransform = deserializer._transform.bind(deserializer);

  deserializer._transform = function (chunk, enc, cb) {
    let packetId = -1;
    const inPlay = client.state === 'play';

    if (inPlay && chunk && chunk.length > 0) {
      if (isCurrent()) botState.lastPlayRxAt = Date.now();
      packetId = readVarIntId(chunk);

      if (packetId !== -1) {
        if (packetId === KEEP_ALIVE_PLAY_ID && isCurrent()) {
          botState.kaRawRx += 1;
        }
        if (ALLOWED_PLAY_IDS.size > 0 && !ALLOWED_PLAY_IDS.has(packetId)) {
          if (isCurrent()) {
            botState.droppedPackets += 1;
            if (packetId < droppedCounts.length) droppedCounts[packetId] += 1;
          }
          return cb();
        }
      }
    }

    let done = false;
    const onceCb = (err, data) => {
      if (done) return;
      done = true;
      cb(err, data);
    };

    const handlePlayError = (err) => {
      if (done) return;
      if (isCurrent()) {
        botState.parseErrors += 1;
        botState.droppedPackets += 1;
        const n = botState.parseErrors;
        if (packetId === KEEP_ALIVE_PLAY_ID || n <= 10 || n % 50 === 0) {
          const pname = packetId >= 0 ? (PLAY_ID_TO_NAME.get(packetId) || `0x${packetId.toString(16)}`) : 'unknown';
          log(`[Bot] Ignored play packet error #${n} (${pname}): ${err && err.message ? err.message : err}`);
        }
      }
      onceCb();
    };

    try {
      return origTransform(chunk, enc, (err, data) => {
        if (err && client.state === 'play') return handlePlayError(err);
        return onceCb(err, data);
      });
    } catch (err) {
      if (client.state === 'play') return handlePlayError(err);
      return onceCb(err);
    }
  };
}

function attachSocketTuning(client, isCurrent) {
  const sock = client && client.socket;
  if (!sock || sock._slobosTuned) return;
  sock._slobosTuned = true;
  try {
    if (typeof sock.setNoDelay === 'function') sock.setNoDelay(true);
    if (typeof sock.setKeepAlive === 'function') sock.setKeepAlive(true, 15000);
  } catch (_) {}
  sock.on('data', () => {
    if (isCurrent()) botState.lastSocketRxAt = Date.now();
  });
}

function scheduleReconnect(source) {
  if (config.utils && config.utils['auto-reconnect'] === false) {
    log('[Bot] Auto-reconnect dimatikan di settings.json.');
    return;
  }
  if (reconnectTimer) return;

  botState.reconnectAttempts += 1;
  const delayMs = Math.min(5000 * Math.pow(2, Math.min(botState.reconnectAttempts - 1, 3)), 30000);
  log(`[Bot] Reconnecting in ${delayMs / 1000}s (attempt #${botState.reconnectAttempts}, trigger: ${source})...`);

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    createBot();
  }, delayMs);
}

function disposeOldBot() {
  if (!bot) return;
  const oldBot = bot;
  const oldClient = oldBot._client;
  bot = null;

  try {
    if (oldClient) oldClient.end('reconnecting');
    else oldBot.quit();
  } catch (_) {}

  try {
    oldBot.removeAllListeners();
    oldBot.on('error', () => {});
    if (oldClient) {
      oldClient.removeAllListeners();
      oldClient.on('error', () => {});
      if (oldClient.socket && !oldClient.socket.destroyed) {
        oldClient.socket.destroy();
      }
    }
  } catch (_) {}
}

function startReadWatchdog(client, isCurrent) {
  if (watchdogTimer) clearInterval(watchdogTimer);
  const checkEveryMs = Math.min(15000, Math.max(1000, Math.floor(READ_TIMEOUT_MS / 3)));
  watchdogTimer = setInterval(() => {
    if (!isCurrent()) {
      clearSessionTimers();
      return;
    }
    const now = Date.now();
    const lastActivity = botState.lastSocketRxAt || botState.lastPlayRxAt || botState.connectedAt;
    const idleMs = now - lastActivity;
    if (idleMs >= READ_TIMEOUT_MS) {
      const idleSec = Math.floor(idleMs / 1000);
      botState.lastReason = `Read timeout (${idleSec}s no data from server)`;
      log(`[Bot] Read timeout: tidak ada data sama sekali dari server selama ${idleSec}s, memutus untuk reconnect...`);
      clearSessionTimers();
      try {
        if (client) client.end('readTimeout');
      } catch (_) {}
      try {
        if (client && client.socket && !client.socket.destroyed) client.socket.destroy();
      } catch (_) {}
      scheduleReconnect('readTimeout');
    }
  }, checkEveryMs);
}

function createBot() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  disposeOldBot();
  clearSessionTimers();
  resetSessionStats();
  loggedAfkWriteErr = false;

  log(`[Bot] Connecting to ${config.server.ip}:${config.server.port} (MC ${TARGET_VERSION}, auth: ${AUTH_MODE}, readTimeout: ${READ_TIMEOUT_MS / 1000}s)...`);

  // keepAlive: false mematikan timer keepAliveError bawaan minecraft-protocol
  // yang salah memutus bot saat server jarang mengirim keep_alive (mis. tiap ~120s)
  // padahal paket lain masih mengalir aktif. Balasan keep_alive ditangani langsung di bawah.
  const currentBot = mineflayer.createBot({
    host: config.server.ip,
    port: config.server.port,
    username: config['bot-account'].username,
    auth: AUTH_MODE,
    version: TARGET_VERSION,
    keepAlive: false,
    viewDistance: 'tiny',        // Render distance minimum (2 chunks)
    physicsEnabled: false,       // Matikan physics tick 20Hz -> CPU hampir 0%
    hideErrors: true,
    plugins: DISABLED_PLUGINS
  });

  bot = currentBot;
  const isCurrent = () => bot === currentBot;
  const client = currentBot._client;

  if (client) {
    hardenAndFilterDeserializer(client, isCurrent);
    attachSocketTuning(client, isCurrent);
    startReadWatchdog(client, isCurrent);

    client.once('connect', () => {
      attachSocketTuning(client, isCurrent);
    });

    const origWrite = client.write.bind(client);
    client.write = function (name, params) {
      if (name === 'chunk_batch_received') {
        return origWrite(name, { chunksPerTick: 1 });
      }
      if (name === 'keep_alive' && isCurrent()) {
        botState.kaTx += 1;
      }
      return origWrite(name, params);
    };

    client.on('state', (newState, oldState) => {
      if (!isCurrent()) return;
      botState.state = newState;
      hardenAndFilterDeserializer(client, isCurrent);
      log(`[Bot] State: ${oldState} -> ${newState}`);
    });

    client.on('compress', (packet) => {
      if (!isCurrent()) return;
      log(`[Bot] Compression threshold: ${packet && packet.threshold}`);
    });

    // Balas setiap paket keep_alive dari server (configuration & play) tanpa timer palsu
    client.on('keep_alive', (packet) => {
      if (!isCurrent()) return;
      if (client.state !== 'play' && client.state !== 'configuration') return;
      const now = Date.now();
      const gapSec = botState.lastKeepAliveAt ? Math.floor((now - botState.lastKeepAliveAt) / 1000) : null;
      botState.kaEventRx += 1;
      botState.lastKeepAliveAt = now;

      if (packet && packet.keepAliveId !== undefined && packet.keepAliveId !== null) {
        try {
          client.write('keep_alive', { keepAliveId: packet.keepAliveId });
        } catch (err) {
          log(`[Bot] KeepAlive reply error: ${err && err.message ? err.message : err}`);
        }
      }

      if (botState.kaEventRx <= 5 || botState.kaEventRx % 10 === 0) {
        const mem = getMemoryMB();
        const gapTxt = gapSec !== null ? `, gap=${gapSec}s` : '';
        log(`[Bot] KeepAlive #${botState.kaEventRx} replied (id=${packet && packet.keepAliveId}, tx=${botState.kaTx}${gapTxt}, RAM=${mem.rss}MB RSS/${mem.heapUsed}MB heap)`);
      }
    });

    // Fallback balas play.ping hanya jika minecraft-protocol belum memasang listener
    client.on('ping', (packet) => {
      if (!isCurrent()) return;
      botState.pingRx += 1;
      if (client.listenerCount('ping') === 1 && packet && typeof packet.id === 'number') {
        try {
          client.write('pong', { id: packet.id });
        } catch (_) {}
      }
    });

    client.on('position', (packet) => {
      if (!isCurrent()) return;
      if (packet && typeof packet.x === 'number') {
        botState.coords = {
          x: Math.round(packet.x * 100) / 100,
          y: Math.round(packet.y * 100) / 100,
          z: Math.round(packet.z * 100) / 100
        };
      }
    });

    client.on('disconnect', (packet) => {
      if (!isCurrent()) return;
      const msg = formatReason(packet && packet.reason);
      botState.lastReason = `Server disconnect: ${msg}`;
      log(`[Bot] Server Disconnect Packet: ${msg}`);
    });

    client.on('kick_disconnect', (packet) => {
      if (!isCurrent()) return;
      const msg = formatReason(packet && packet.reason);
      botState.lastReason = `Kick disconnect: ${msg}`;
      log(`[Bot] Kick Disconnect Packet: ${msg}`);
    });
  }

  currentBot.on('login', () => {
    if (!isCurrent()) return;
    hardenAndFilterDeserializer(client, isCurrent);
    log(`[Bot] Logged in as ${currentBot.username} (Version: ${currentBot.version})`);
  });

  currentBot.on('spawn', () => {
    if (!isCurrent()) return;
    botState.connected = true;
    botState.spawnedAt = Date.now();
    botState.reconnectAttempts = 0;
    botState.lastReason = 'Online';
    const mem = getMemoryMB();
    log(`[Bot] Online & Spawned (RAM: ${mem.rss}MB RSS / ${mem.heapUsed}MB heap, dropped: ${botState.droppedPackets})`);

    // Anti-AFK super ringan: putar kepala acak + ayun tangan
    const antiAfkCfg = config.utils && config.utils['anti-afk'];
    if (!antiAfkCfg || antiAfkCfg.enabled !== false) {
      const intervalMs = (antiAfkCfg && Number(antiAfkCfg['interval-ms'])) || 20000;
      if (afkTimer) clearInterval(afkTimer);
      afkTimer = setInterval(() => {
        if (!isCurrent() || !client || !botState.connected || client.state !== 'play') return;
        try {
          const yaw = (Math.random() * 360) - 180;
          const pitch = (Math.random() * 30) - 15;
          client.write('look', { yaw, pitch, onGround: true });
          client.write('arm_animation', { hand: 0 });
        } catch (err) {
          if (!loggedAfkWriteErr) {
            loggedAfkWriteErr = true;
            log(`[Bot] Anti-AFK write warning: ${err && err.message ? err.message : err}`);
          }
        }
      }, intervalMs);
    }
  });

  currentBot.on('kicked', (reason, loggedIn) => {
    if (!isCurrent()) return;
    const msg = formatReason(reason);
    botState.lastReason = `Kicked (loggedIn=${loggedIn}): ${msg}`;
    log(`[Bot] Kicked (loggedIn=${loggedIn}): ${msg}`);
  });

  currentBot.on('end', (reason) => {
    if (!isCurrent()) return;
    const msg = formatReason(reason);
    const now = Date.now();
    const aliveSec = botState.spawnedAt ? Math.floor((now - botState.spawnedAt) / 1000) : 0;
    const sockAge = botState.lastSocketRxAt ? `${Math.floor((now - botState.lastSocketRxAt) / 1000)}s` : 'never';
    const playAge = botState.lastPlayRxAt ? `${Math.floor((now - botState.lastPlayRxAt) / 1000)}s` : 'never';

    if (!botState.lastReason || botState.lastReason === 'Online' || botState.lastReason === 'Starting...') {
      botState.lastReason = `Disconnected: ${msg}`;
    }

    log(
      `[Bot] Disconnected: ${msg} (alive=${aliveSec}s, state=${botState.state}, kaRaw=${botState.kaRawRx}, kaEvt=${botState.kaEventRx}, kaTx=${botState.kaTx}, pingRx=${botState.pingRx}, errs=${botState.parseErrors}, sockAge=${sockAge}, playAge=${playAge}, dropped=${botState.droppedPackets}, topDrop=${getTopDroppedSummary()})`
    );
    botState.connected = false;
    clearSessionTimers();
    scheduleReconnect('end');
  });

  currentBot.on('error', (err) => {
    if (!isCurrent()) return;
    const msg = err && err.message ? err.message : String(err);
    botState.lastReason = `Error: ${msg}`;
    log(`[Bot Error] ${msg}`);
  });
}

process.on('uncaughtException', (e) => {
  logErr(`[System] Exception: ${e && e.message ? e.message : e}`);
  botState.connected = false;
  clearSessionTimers();
  scheduleReconnect('uncaughtException');
});

process.on('unhandledRejection', (reason) => {
  logErr(`[System] UnhandledRejection: ${reason && reason.message ? reason.message : reason}`);
});

createBot();
