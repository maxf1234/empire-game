import { checkMail } from './mailer';
import http from 'http';
import path from 'path';
import { promises as fs } from 'fs';
import { WebSocketServer } from 'ws';
import { TICK_RATE } from '../shared/constants';
import { World } from './world';
import { Net } from './net';
import { step } from './game';
import { load, save } from './persistence';
import { ensureBots } from './bots';
import { economyTick, rankingTick } from './economy';

const PORT = Number(process.env.PORT) || 3000;
const SAVE_FILE = process.env.SAVE_FILE || path.join(process.cwd(), 'data', 'world.json');
const BOTS = Number(process.env.BOTS ?? 10);
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const PUBLIC = path.join(process.cwd(), 'public');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json',
};

let world = load(SAVE_FILE);
if (world) console.log(`Loaded world: ${world.accounts.size} citizens, ${world.buildings.size} buildings, R=${world.R}`);
else {
  world = new World((Math.random() * 2 ** 31) | 0);
  console.log(`New world with seed ${world.seed}`);
}
let w = world;
ensureBots(w, BOTS);
economyTick(w);
rankingTick(w);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  if (url.pathname === '/health') { res.writeHead(200); res.end('ok'); return; }
  if (url.pathname === '/config.json') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify({ googleClientId: GOOGLE_CLIENT_ID || null }));
    return;
  }
  let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (p === '/' || p === '\\') p = '/index.html';
  const file = path.join(PUBLIC, p);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('Not found');
  }
});

// compress larger messages (snapshots, private state): far less data on slow or mobile connections
const wss = new WebSocketServer({
  server, path: '/ws', maxPayload: 8192,
  perMessageDeflate: { threshold: 256, zlibDeflateOptions: { level: 3, memLevel: 7 }, concurrencyLimit: 8 },
});
const net = new Net(w, wss);

/** Admin reset: back up the save, then start a fresh world (optionally keeping everyone's login). */
net.onReset = async (keepAccounts: boolean) => {
  try { await save(w, SAVE_FILE); await fs.copyFile(SAVE_FILE, `${SAVE_FILE}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`); }
  catch (e) { console.error('[admin] backup before reset failed', e); }
  const nw = new World((Math.random() * 2 ** 31) | 0);
  if (keepAccounts) {
    for (const a of w.accounts.values()) {
      if (a.bot) continue;
      const b = nw.createAccount(a.name, a.passHash, a.salt, a.token, a.cls, a.color);
      if (a.email) nw.setEmail(b, a.email, a.emailVerified);
      b.googleSub = a.googleSub; b.created = a.created;
    }
  }
  ensureBots(nw, BOTS);
  economyTick(nw);
  rankingTick(nw);
  net.swapWorld(nw, keepAccounts ? 'The realm has been reset! Sign in again to start your new dynasty.' : 'The realm has been reset and all accounts were cleared. Please create a new account.');
  w = nw;
  await save(w, SAVE_FILE).catch(e => console.error('save failed', e));
  console.log(`[admin] world reset (${keepAccounts ? 'accounts kept' : 'accounts deleted'}), new seed ${nw.seed}`);
};

// Fixed-timestep loop with catch-up.
const TICK_MS = 1000 / TICK_RATE;
let last = performance.now();
let acc = 0;
let slowTicks = 0;
setInterval(() => {
  const now = performance.now();
  acc += now - last;
  last = now;
  let n = 0;
  while (acc >= TICK_MS && n < 4) {
    const t0 = performance.now();
    step(w);
    net.refillBudgets();
    net.flush();
    const dt = performance.now() - t0;
    if (dt > TICK_MS) slowTicks++;
    net.noteTick(dt);
    acc -= TICK_MS;
    n++;
  }
  if (acc > TICK_MS * 8) acc = 0; // way behind: drop time rather than spiral
}, TICK_MS / 2);

setInterval(() => {
  if (slowTicks) console.warn(`[perf] ${slowTicks} slow ticks in the last minute`);
  slowTicks = 0;
  save(w, SAVE_FILE).catch(e => console.error('save failed', e));
}, 60_000);

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('Saving world...');
  try { await save(w, SAVE_FILE); } catch (e) { console.error(e); }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, () => { console.log(`Empire server running on http://localhost:${PORT}`); checkMail(); });
