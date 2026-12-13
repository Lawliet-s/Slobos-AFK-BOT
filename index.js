const mineflayer = require('mineflayer');
const mcDataLoader = require('minecraft-data');
const config = require('./settings.json');
const express = require('express');
const http = require('http');
const https = require('https');

// ============================================================
// EXPRESS SERVER - Status Dashboard (Super Ringan)
// ============================================================
const app = express();
app.disable('x-powered-by');
app.disable('etag');
const PORT = process.env.PORT || 5000;

const botState = {
  connected: false,
  startTime: Date.now(),
  reconnectAttempts: 0,
  coords: null,
  lastReason: 'Starting...',
  lastPacket: null,
  droppedPackets: 0
};

function getMemoryMB() {
  const mem = process.memoryUsage();
  return {
    rss: Math.round(mem.rss / 1024 / 1024),
    heapUsed: Math.round(mem.heapUsed / 1024 / 1024)
  };
}

const DASHBOARD_HTML = `<!DOCTYPE html><html><head><title>${config.name} Status</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font-family:sans-serif;background:#0f172a;color:#f8fafc;display:flex;justify-content:center;align-items:center;height:100vh;margin:0;text-align:center;}.card{background:#1e293b;padding:28px;border-radius:15px;box-shadow:0 0 20px rgba(45,212,191,0.2);width:340px;border:1px solid #334155;}h1{color:#2dd4bf;font-size:20px;margin-top:0;}.stat{margin:8px 0;font-size:14px;}.val{color:#2dd4bf;font-weight:bold;}.muted{font-size:11px;color:#94a3b8;word-break:break-word;margin-top:12px;}</style></head><body><div class="card"><h1>${config.name}</h1><div class="stat">Status: <span class="val" id="st">Loading...</span></div><div class="stat">Uptime: <span class="val" id="up">0s</span></div><div class="stat">Server: <span class="val">${config.server.ip}</span></div><div class="stat">RAM: <span class="val" id="ram">-</span></div><div class="stat">Dropped Heavy Packets: <span class="val" id="drp">0</span></div><div class="muted">Last info: <span id="rsn">-</span></div><p style="font-size:10px;color:#64748b;">Super Hemat Mode v2.5.0 (Zero-Chunk | Zero-Entity)</p></div><script>async function u(){try{const r=await fetch('/health');const d=await r.json();document.getElementById('st').innerText=d.status;document.getElementById('up').innerText=Math.floor(d.uptime)+'s';document.getElementById('ram').innerText=d.memoryMB.rss+' MB (heap '+d.memoryMB.heapUsed+' MB)';document.getElementById('drp').innerText=d.droppedPackets||0;document.getElementById('rsn').innerText=d.lastReason||'-';}catch(e){}}u();setInterval(u,10000);</script></body></html>`;

app.get('/', (_req, res) => {
  res.type('html').send(DASHBOARD_HTML);
});

app.get('/health', (_req, res) => {
  res.json({
    status: botState.connected ? 'Connected' : 'Disconnected',
    uptime: Math.floor((Date.now() - botState.startTime) / 1000),
    coords: botState.coords,
    reconnectAttempts: botState.reconnectAttempts,
    droppedPackets: botState.droppedPackets,
    memoryMB: getMemoryMB(),
    lastReason: botState.lastReason
  });
});

app.get('/ping', (_req, res) => res.send('pong'));
app.listen(PORT, '0.0.0.0', () => console.log(`[Web] Port ${PORT}`));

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
// ZERO-CHUNK & ZERO-ENTITY PACKET ALLOWLIST (Hemat RAM & CPU Ekstrem)
// ============================================================
const TARGET_VERSION = config.server.version || '1.21.1';
const AUTH_MODE = (config['bot-account'] && config['bot-account'].type) || 'offline';

// Hanya paket kontrol esensial yang diparse saat fase `play`.
// Semua paket berat (map_chunk, update_light, declare_recipes, advancements,
// spawn_entity, entity_metadata, entity_move, particles, sound, inventory, dll.)
// dibuang di level 1-byte Packet ID SEBELUM protodef mem-parsingnya.
const ALLOWED_PLAY_PACKETS = new Set([
  'keep_alive',
  'ping',
  'common_ping',
  'login',
  'position',
  'respawn',
  'update_health',
  'kick_disconnect',
  'disconnect',
  'start_configuration',
  'transfer',
  'cookie_request',
  'add_resource_pack',
  'resource_pack_send',
  'chunk_batch_start',
  'chunk_batch_finished',
  'game_state_change'
]);

const SKIPPED_DATA = Object.freeze({ name: '_slobos_skipped', params: Object.freeze({}) });

function buildAllowedPlayIds(version) {
  const ids = new Set();
  try {
    const mcData = mcDataLoader(version);
    const mappings = mcData?.protocol?.play?.toClient?.types?.packet?.[1]?.[0]?.type?.[1]?.mappings;
    if (mappings) {
      for (const [hexId, name] of Object.entries(mappings)) {
        if (ALLOWED_PLAY_PACKETS.has(name)) {
          ids.add(parseInt(hexId, 16));
        }
      }
    }
  } catch (err) {
    console.log(`[Filter] Gagal memuat peta paket ${version}, fallback ke mode catch-only: ${err.message}`);
  }
  return ids;
}

const ALLOWED_PLAY_IDS = buildAllowedPlayIds(TARGET_VERSION);
console.log(`[Filter] Active play.toClient allowlist: ${ALLOWED_PLAY_IDS.size} essential packets (all chunks/entities/recipes dropped pre-parse)`);

// Baca VarInt Packet ID tanpa alokasi memori
function readVarIntId(buf) {
  if (!buf || buf.length === 0) return -1;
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

// ============================================================
// BOT LOGIC (Super Hemat RAM & CPU - Fabric 1.21.1 Cobblemon)
// ============================================================
let bot = null;
let afkTimer = null;
let reconnectTimer = null;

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

function clearAfkTimer() {
  if (afkTimer) {
    clearInterval(afkTimer);
    afkTimer = null;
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

function hardenAndFilterDeserializer(client) {
  const deserializer = client && client.deserializer;
  if (!deserializer || deserializer._slobosHardened) return;
  deserializer._slobosHardened = true;

  if (typeof deserializer.parsePacketBuffer === 'function') {
    const origParse = deserializer.parsePacketBuffer.bind(deserializer);
    deserializer.parsePacketBuffer = function (buffer) {
      // Pre-parse drop di fase `play`: buang chunk, entity, recipe, NBT modded dalam nanodetik
      if (client.state === 'play' && ALLOWED_PLAY_IDS.size > 0) {
        const packetId = readVarIntId(buffer);
        if (packetId !== -1 && !ALLOWED_PLAY_IDS.has(packetId)) {
          botState.droppedPackets += 1;
          return {
            data: SKIPPED_DATA,
            metadata: { size: buffer ? buffer.length : 0 }
          };
        }
      }

      try {
        return origParse(buffer);
      } catch (err) {
        if (client.state === 'play') {
          botState.droppedPackets += 1;
          console.log(`[Bot] Skipped malformed play packet: ${err && err.message ? err.message : err}`);
          return {
            data: SKIPPED_DATA,
            metadata: { size: buffer ? buffer.length : 0 }
          };
        }
        throw err;
      }
    };
  }

  if (typeof deserializer._transform === 'function') {
    const origTransform = deserializer._transform.bind(deserializer);
    deserializer._transform = function (chunk, enc, cb) {
      const safeCb = (err, data) => {
        if (err && client.state === 'play') {
          botState.droppedPackets += 1;
          return cb();
        }
        return cb(err, data);
      };

      try {
        return origTransform(chunk, enc, safeCb);
      } catch (err) {
        if (client.state === 'play') {
          botState.droppedPackets += 1;
          return cb();
        }
        return cb(err);
      }
    };
  }
}

function scheduleReconnect(source) {
  if (config.utils && config.utils['auto-reconnect'] === false) {
    console.log('[Bot] Auto-reconnect dimatikan di settings.json.');
    return;
  }
  if (reconnectTimer) return;

  botState.reconnectAttempts += 1;
  const delayMs = Math.min(5000 * Math.pow(2, Math.min(botState.reconnectAttempts - 1, 3)), 30000);
  console.log(`[Bot] Reconnecting in ${delayMs / 1000}s (attempt #${botState.reconnectAttempts}, trigger: ${source})...`);

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    createBot();
  }, delayMs);
}

function createBot() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  if (bot) {
    try {
      bot.removeAllListeners();
      if (bot._client) bot._client.removeAllListeners();
      bot.quit();
    } catch (_) {}
    bot = null;
  }
  clearAfkTimer();
  botState.droppedPackets = 0;

  console.log(`[Bot] Connecting to ${config.server.ip}:${config.server.port} (MC ${TARGET_VERSION}, auth: ${AUTH_MODE})...`);

  bot = mineflayer.createBot({
    host: config.server.ip,
    port: config.server.port,
    username: config['bot-account'].username,
    auth: AUTH_MODE,
    version: TARGET_VERSION,
    viewDistance: 'tiny',        // Kirim render distance minimum (2 chunks) ke server
    physicsEnabled: false,       // Matikan physics tick 20Hz sepenuhnya -> CPU hampir 0%
    checkTimeoutInterval: 60000,
    hideErrors: true,
    plugins: DISABLED_PLUGINS
  });

  if (bot._client) {
    hardenAndFilterDeserializer(bot._client);

    bot._client.on('state', () => {
      hardenAndFilterDeserializer(bot._client);
    });

    // Update koordinat hanya saat server mengirim paket position (tanpa polling interval)
    bot._client.on('position', (packet) => {
      if (packet && typeof packet.x === 'number') {
        botState.coords = {
          x: Math.round(packet.x * 100) / 100,
          y: Math.round(packet.y * 100) / 100,
          z: Math.round(packet.z * 100) / 100
        };
      }
    });

    bot._client.on('disconnect', (packet) => {
      const msg = formatReason(packet && packet.reason);
      botState.lastReason = `Server disconnect: ${msg}`;
      console.log(`[Bot] Server Disconnect Packet: ${msg}`);
    });

    bot._client.on('kick_disconnect', (packet) => {
      const msg = formatReason(packet && packet.reason);
      botState.lastReason = `Kick disconnect: ${msg}`;
      console.log(`[Bot] Kick Disconnect Packet: ${msg}`);
    });
  }

  bot.on('login', () => {
    hardenAndFilterDeserializer(bot._client);
    console.log(`[Bot] Logged in as ${bot.username} (Version: ${bot.version})`);
  });

  bot.on('spawn', () => {
    botState.connected = true;
    botState.reconnectAttempts = 0;
    botState.lastReason = 'Online';
    const mem = getMemoryMB();
    console.log(`[Bot] Online & Spawned (RAM: ${mem.rss}MB RSS / ${mem.heapUsed}MB heap, dropped: ${botState.droppedPackets})`);

    // Anti-AFK super ringan: kirim 1 paket look + arm_animation tiap 20 detik
    const antiAfkCfg = config.utils && config.utils['anti-afk'];
    if (!antiAfkCfg || antiAfkCfg.enabled !== false) {
      const intervalMs = (antiAfkCfg && antiAfkCfg['interval-ms']) || 20000;
      clearAfkTimer();
      afkTimer = setInterval(() => {
        if (!bot || !bot._client || !botState.connected) return;
        try {
          const yaw = (Math.random() * 360) - 180;
          const pitch = (Math.random() * 30) - 15;
          bot._client.write('look', { yaw, pitch, onGround: true });
          bot._client.write('arm_animation', { hand: 0 });
        } catch (_) {}
      }, intervalMs);
    }
  });

  bot.on('kicked', (reason, loggedIn) => {
    const msg = formatReason(reason);
    botState.lastReason = `Kicked (loggedIn=${loggedIn}): ${msg}`;
    console.log(`[Bot] Kicked (loggedIn=${loggedIn}): ${msg}`);
  });

  bot.on('end', (reason) => {
    const msg = formatReason(reason);
    if (!botState.lastReason || botState.lastReason === 'Online' || botState.lastReason === 'Starting...') {
      botState.lastReason = `Disconnected: ${msg}`;
    }
    console.log(`[Bot] Disconnected: ${msg}`);
    botState.connected = false;
    clearAfkTimer();
    scheduleReconnect('end');
  });

  bot.on('error', (err) => {
    const msg = err && err.message ? err.message : String(err);
    botState.lastReason = `Error: ${msg}`;
    console.log(`[Bot Error] ${msg}`);
  });
}

process.on('uncaughtException', (e) => {
  console.error('[System] Exception:', e && e.message ? e.message : e);
  botState.connected = false;
  clearAfkTimer();
  scheduleReconnect('uncaughtException');
});

process.on('unhandledRejection', (reason) => {
  console.error('[System] UnhandledRejection:', reason && reason.message ? reason.message : reason);
});

createBot();
