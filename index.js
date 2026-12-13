const mineflayer = require('mineflayer');
const config = require('./settings.json');
const express = require('express');
const http = require('http');
const https = require('https');

// ============================================================
// EXPRESS SERVER - Status Dashboard
// ============================================================
const app = express();
const PORT = process.env.PORT || 5000;

const botState = {
  connected: false,
  startTime: Date.now(),
  reconnectAttempts: 0,
  coords: null,
  lastReason: 'Starting...',
  lastPacket: null
};

function getMemoryMB() {
  const mem = process.memoryUsage();
  return {
    rss: Math.round(mem.rss / 1024 / 1024),
    heapUsed: Math.round(mem.heapUsed / 1024 / 1024)
  };
}

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html><html><head><title>${config.name} Status</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font-family:sans-serif;background:#0f172a;color:#f8fafc;display:flex;justify-content:center;align-items:center;height:100vh;margin:0;text-align:center;}.card{background:#1e293b;padding:28px;border-radius:15px;box-shadow:0 0 20px rgba(45,212,191,0.2);width:340px;border:1px solid #334155;}h1{color:#2dd4bf;font-size:20px;margin-top:0;}.stat{margin:8px 0;font-size:14px;}.val{color:#2dd4bf;font-weight:bold;}.muted{font-size:11px;color:#94a3b8;word-break:break-word;margin-top:12px;}</style></head><body><div class="card"><h1>${config.name}</h1><div class="stat">Status: <span class="val" id="st">Loading...</span></div><div class="stat">Uptime: <span class="val" id="up">0s</span></div><div class="stat">Server: <span class="val">${config.server.ip}</span></div><div class="stat">RAM: <span class="val" id="ram">-</span></div><div class="muted">Last info: <span id="rsn">-</span></div><p style="font-size:10px;color:#64748b;">Ultra Light Mode (Fabric 1.21.1 | RAM &lt; 200MB)</p></div><script>setInterval(async()=>{try{const r=await fetch('/health');const d=await r.json();document.getElementById('st').innerText=d.status;document.getElementById('up').innerText=Math.floor(d.uptime)+'s';document.getElementById('ram').innerText=d.memoryMB.rss+' MB (heap '+d.memoryMB.heapUsed+' MB)';document.getElementById('rsn').innerText=d.lastReason||'-';}catch(e){}},3000);</script></body></html>`);
});

app.get('/health', (req, res) => {
  res.json({
    status: botState.connected ? 'Connected' : 'Disconnected',
    uptime: (Date.now() - botState.startTime) / 1000,
    coords: botState.coords,
    reconnectAttempts: botState.reconnectAttempts,
    memoryMB: getMemoryMB(),
    lastReason: botState.lastReason
  });
});

app.get('/ping', (req, res) => res.send('pong'));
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
// BOT LOGIC (Ultra Light - Fabric 1.21.1 Cobblemon Friendly)
// ============================================================
let bot = null;
let activeIntervals = [];
let reconnectTimer = null;

// Nonaktifkan plugin internal Mineflayer yang tidak dibutuhkan untuk AFK
// agar penggunaan RAM & CPU tetap sangat rendah.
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
  particle: false,
  place_block: false,
  place_entity: false,
  rain: false,
  scoreboard: false,
  sound: false,
  tablist: false,
  team: false,
  title: false,
  villager: false
};

function clearTimers() {
  activeIntervals.forEach(clearInterval);
  activeIntervals = [];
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

function scheduleReconnect(source) {
  if (config.utils && config.utils['auto-reconnect'] === false) {
    console.log('[Bot] Auto-reconnect dimatikan di settings.json.');
    return;
  }
  if (reconnectTimer) return; // Cegah double reconnect

  botState.reconnectAttempts += 1;
  // Exponential backoff: 5s, 10s, 20s, maks 30s agar CPU tidak boros saat server down/kick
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
  clearTimers();

  const targetVersion = config.server.version || '1.21.1';
  const authMode = (config['bot-account'] && config['bot-account'].type) || 'offline';

  console.log(`[Bot] Connecting to ${config.server.ip}:${config.server.port} (MC ${targetVersion}, auth: ${authMode})...`);

  bot = mineflayer.createBot({
    host: config.server.ip,
    port: config.server.port,
    username: config['bot-account'].username,
    auth: authMode,
    version: targetVersion,
    viewDistance: 'tiny',        // Valid minimum 1.21.1 (2 chunks) - hemat RAM tanpa melanggar protokol
    physicsEnabled: false,       // Matikan loop physics 20Hz - hemat CPU & cegah fly-kick di blok modded
    checkTimeoutInterval: 60000,
    hideErrors: false,           // Tampilkan error asli agar mudah diagnosa paket modded
    plugins: DISABLED_PLUGINS
  });

  // Lacak paket terakhir & kick saat fase Configuration/Play
  if (bot._client) {
    bot._client.on('packet', (_data, meta) => {
      if (meta && meta.name) {
        botState.lastPacket = `${meta.state || 'unknown'}.${meta.name}`;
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
    console.log(`[Bot] Logged in as ${bot.username} (Version: ${bot.version})`);
  });

  bot.on('spawn', () => {
    botState.connected = true;
    botState.reconnectAttempts = 0;
    botState.lastReason = 'Online';
    const mem = getMemoryMB();
    console.log(`[Bot] Online & Spawned (Version: ${bot.version}, RAM: ${mem.rss}MB RSS)`);

    // Anti-AFK ringan (tanpa physics loop): random look + swing arm
    const antiAfkCfg = config.utils && config.utils['anti-afk'];
    if (!antiAfkCfg || antiAfkCfg.enabled !== false) {
      const intervalMs = (antiAfkCfg && antiAfkCfg['interval-ms']) || 15000;
      activeIntervals.push(setInterval(() => {
        if (!bot || !bot._client || !botState.connected) return;
        try {
          const yaw = (Math.random() * 360) - 180;
          const pitch = (Math.random() * 30) - 15;
          bot._client.write('look', { yaw, pitch, onGround: true });
          bot._client.write('arm_animation', { hand: 0 });
        } catch (_) {}
      }, intervalMs));
    }

    // Update koordinat untuk /health dashboard
    activeIntervals.push(setInterval(() => {
      if (bot && bot.entity && bot.entity.position) {
        botState.coords = {
          x: Math.round(bot.entity.position.x * 100) / 100,
          y: Math.round(bot.entity.position.y * 100) / 100,
          z: Math.round(bot.entity.position.z * 100) / 100
        };
      }
    }, 5000));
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
    console.log(`[Bot] Disconnected: ${msg} (last packet: ${botState.lastPacket || 'none'})`);
    botState.connected = false;
    clearTimers();
    scheduleReconnect('end');
  });

  bot.on('error', (err) => {
    const msg = err && err.message ? err.message : String(err);
    botState.lastReason = `Error: ${msg}`;
    console.log(`[Bot Error] ${msg} (last packet: ${botState.lastPacket || 'none'})`);
  });
}

// Guard agar uncaughtException tidak mematikan proses Express / membuat double bot
process.on('uncaughtException', (e) => {
  console.error('[System] Exception:', e && e.message ? e.message : e);
  botState.connected = false;
  clearTimers();
  scheduleReconnect('uncaughtException');
});

process.on('unhandledRejection', (reason) => {
  console.error('[System] UnhandledRejection:', reason && reason.message ? reason.message : reason);
});

createBot();
