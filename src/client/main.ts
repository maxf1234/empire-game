import { DT, PLAYER_SPEED, PLAYER_RADIUS, TILE, keysToVector, F_DEAD, SAFE_RADIUS_TILES } from '../shared/constants';
import { BUILDING_BY_ID, CLASSES, PLAYER_COLORS } from '../shared/defs';
import { TILE_INFO } from '../shared/terrain';
import { moveCircle } from '../shared/physics';
import { state } from './state';
import { conn } from './net';
import { Input } from './input';
import { Renderer, ViewState } from './render/renderer';
import { UI, classCardsHtml, colorSwatchesHtml } from './ui/hud';
import { processEvents } from './events';
import { audio } from './audio';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('game');
const input = new Input(canvas);
const renderer = new Renderer(canvas, state);
const ui = new UI(state);

// ------------------------------------------------------------------ login screen
let selCls = localStorage.getItem('empire.cls') || 'knight';
let selCol = localStorage.getItem('empire.color') || PLAYER_COLORS[Math.floor(Math.random() * 16)];
let inGame = false;

function renderLogin() {
  $('classes').innerHTML = classCardsHtml(selCls);
  $('colors').innerHTML = colorSwatchesHtml(selCol);
  $('classes').querySelectorAll<HTMLElement>('[data-cls]').forEach(c => c.onclick = () => { selCls = c.dataset.cls!; renderLogin(); });
  $('colors').querySelectorAll<HTMLElement>('[data-col]').forEach(c => c.onclick = () => { selCol = c.dataset.col!; renderLogin(); });
}
$<HTMLInputElement>('lname').value = localStorage.getItem('empire.name') || '';
renderLogin();

function doLogin(useToken: boolean) {
  audio.init();
  const name = $<HTMLInputElement>('lname').value.trim();
  const pass = $<HTMLInputElement>('lpass').value;
  localStorage.setItem('empire.name', name);
  localStorage.setItem('empire.cls', selCls);
  localStorage.setItem('empire.color', selCol);
  const token = useToken ? localStorage.getItem('empire.token') || undefined : undefined;
  conn.send({ t: 'login', name, pass, cls: selCls, color: selCol, token });
  $('lerr').textContent = 'Entering the realm…';
}
$('play').onclick = () => doLogin(!$<HTMLInputElement>('lpass').value);
$('lpass').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(false); });
$('lname').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(!$<HTMLInputElement>('lpass').value); });

conn.on('loginErr', m => { $('lerr').textContent = m.text; });
conn.on('kicked', m => { alert(m.text); location.reload(); });
conn.on('welcome', m => {
  localStorage.setItem('empire.token', m.token);
  state.init(m.id, m.seed, m.R, m.name);
  renderer.terrain.clear();
  pred.x = pred.prevX = m.x; pred.y = pred.prevY = m.y;
  renderer.cam.x = m.x; renderer.cam.y = m.y;
  history.length = 0;
  inGame = true;
  $('login').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (m.isNew) setTimeout(() => ui.open('help'), 600);
});
conn.on('s', m => {
  state.applySnapshot(m, e => state.events.push(e));
  reconcile();
});
conn.on('me', m => {
  const firstKeep = state.me && !state.me.keep && m.keep;
  state.me = m;
  if (firstKeep) ui.dirty();
  ui.dirty();
});
conn.on('lb', m => { state.lb = m; });
conn.on('mini', m => {
  for (const inf of m.i || []) state.infos.set(inf.id, inf);
  state.mini = m;
  if (m.R !== state.R) { state.R = m.R; state.terrain.setRadius(m.R); }
});
conn.on('chat', m => ui.chat(m));
conn.on('toast', m => ui.toast(m.text, m.kind));
conn.on('alert', m => ui.alert(m.x, m.y));
conn.onClose = () => {
  if (inGame) { $('disconnected').classList.remove('hidden'); setTimeout(() => location.reload(), 3000); }
};
conn.onOpen = () => {
  // auto login with saved token
  const tok = localStorage.getItem('empire.token');
  const name = localStorage.getItem('empire.name');
  if (tok && name && new URLSearchParams(location.search).get('fresh') === null) {
    $('lerr').textContent = 'Press Enter the Realm to continue as ' + name;
  }
};
conn.connect();

// ------------------------------------------------------------------ prediction
const pred = { x: 0, y: 0, prevX: 0, prevY: 0, visX: 0, visY: 0, a: 0, moving: false };
const history: { s: number; x: number; y: number }[] = [];
let seq = 0;
let accT = 0;

function myAlive(): boolean {
  const p = state.players.get(state.myId);
  return !!p && !(p.flags & F_DEAD) && !(state.me?.dead);
}

function reconcile() {
  const sm = state.serverMe;
  if (!sm) return;
  if (!myAlive()) { pred.x = pred.prevX = sm.x; pred.y = pred.prevY = sm.y; history.length = 0; return; }
  const ack = state.ackSeq;
  while (history.length && history[0].s < ack) history.shift();
  const h = history[0];
  if (h && h.s === ack) {
    const dx = sm.x - h.x, dy = sm.y - h.y;
    const err = Math.hypot(dx, dy);
    if (err > 220) {
      pred.visX += pred.x - sm.x; pred.visY += pred.y - sm.y;
      pred.x = pred.prevX = sm.x; pred.y = pred.prevY = sm.y; history.length = 0;
    } else if (err > 0.25) {
      for (const e of history) { e.x += dx; e.y += dy; }
      pred.x += dx; pred.y += dy; pred.prevX += dx; pred.prevY += dy;
      pred.visX -= dx; pred.visY -= dy;
    }
    history.shift();
  } else if (Math.hypot(sm.x - pred.x, sm.y - pred.y) > 260) {
    pred.x = pred.prevX = sm.x; pred.y = pred.prevY = sm.y; history.length = 0;
  }
}

function fixedStep() {
  const k = buildMode() || ui.chatOpen ? input.moveBits() : input.moveBits();
  const mw = renderer.screenToWorld(input.mouseX, input.mouseY);
  const aim = Math.atan2(mw.y - pred.y, mw.x - pred.x);
  const fire = input.mouseDown && !buildMode() && !overUI;
  seq++;
  conn.send({ t: 'in', s: seq, k, a: +aim.toFixed(3), f: fire });
  pred.a = aim;
  pred.prevX = pred.x; pred.prevY = pred.y;
  if (myAlive() && state.me) {
    const [vx, vy] = keysToVector(k);
    pred.moving = !!(vx || vy);
    if (pred.moving) {
      const ts = TILE_INFO[state.terrain.tile(Math.floor(pred.x / TILE), Math.floor(pred.y / TILE))].speed || 1;
      const sp = PLAYER_SPEED * state.me.spd * ts * DT;
      [pred.x, pred.y] = moveCircle(pred.x, pred.y, PLAYER_RADIUS, vx * sp, vy * sp, state.blocked);
      const lim = (state.R - 2) * TILE, d = Math.hypot(pred.x, pred.y);
      if (d > lim) { pred.x *= lim / d; pred.y *= lim / d; }
    }
    history.push({ s: seq, x: pred.x, y: pred.y });
    if (history.length > 80) history.shift();
  }
}

// ------------------------------------------------------------------ controls
let overUI = false;
document.querySelectorAll('.ui-block').forEach(e => {
  e.addEventListener('mouseenter', () => overUI = true);
  e.addEventListener('mouseleave', () => overUI = false);
});
canvas.addEventListener('mouseenter', () => overUI = false);

function buildMode() { return !!ui.buildType; }
let lastWallTile = '';

function mouseTile(def: { w: number; h: number }) {
  const mw = renderer.screenToWorld(input.mouseX, input.mouseY);
  return { tx: Math.floor(mw.x / TILE - def.w / 2 + 0.5), ty: Math.floor(mw.y / TILE - def.h / 2 + 0.5) };
}

function tryPlace() {
  if (!ui.buildType || !state.me) return;
  const def = BUILDING_BY_ID[ui.buildType];
  const { tx, ty } = mouseTile(def);
  const chk = ui.checkPlacement(def, tx, ty);
  if (!chk.ok) { audio.play('error'); return; }
  conn.send({ t: 'build', b: def.id, x: tx, y: ty });
  lastWallTile = `${tx},${ty}`;
  // optimistic occupancy so walls can be dragged
  if (!(input.keys.has('Shift') || def.id === 'wall' || def.id === 'gate')) ui.buildType = null;
}

input.onMouseDown = (btn) => {
  audio.init();
  if (!inGame) return;
  if (btn === 0 && ui.buildType) tryPlace();
  if (btn === 2) {
    if (ui.buildType) { ui.buildType = null; return; }
    const mw = renderer.screenToWorld(input.mouseX, input.mouseY);
    const id = state.occ.get(state.tkey(Math.floor(mw.x / TILE), Math.floor(mw.y / TILE)));
    if (id) { ui.selected = id; ui.open('building'); audio.play('click'); }
  }
};

const castAbility = (slot: number) => () => {
  if (!inGame) return;
  const mw = renderer.screenToWorld(input.mouseX, input.mouseY);
  conn.send({ t: 'ab', slot, x: Math.round(mw.x), y: Math.round(mw.y) });
};
input.on('q', castAbility(0));
input.on('e', castAbility(1));
input.on('r', castAbility(2));
input.on('f', castAbility(3));
input.on('z', () => conn.send({ t: 'use', item: 'potion', x: 0, y: 0 }));
input.on('x', () => { const mw = renderer.screenToWorld(input.mouseX, input.mouseY); conn.send({ t: 'use', item: 'bomb', x: Math.round(mw.x), y: Math.round(mw.y) }); });
input.on('b', () => inGame && ui.toggle('build'));
input.on('v', () => inGame && ui.toggle('shop'));
input.on('c', () => inGame && ui.toggle('clan'));
input.on('h', () => inGame && ui.toggle('help'));
input.on('Tab', () => inGame && ui.toggle('ranks'));
input.on('m', () => inGame && ui.toggleBigMap());
input.on('Enter', () => { if (inGame) ui.openChat(); });
input.on('Escape', () => {
  if (ui.buildType) ui.buildType = null;
  else if (ui.bigMap) ui.toggleBigMap();
  else ui.close();
});
for (let i = 1; i <= 7; i++) input.on(String(i), () => {
  const w = state.me?.weapons[i - 1];
  if (w) conn.send({ t: 'weapon', id: w });
});

// ------------------------------------------------------------------ main loop
let last = performance.now();
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!inGame) { drawLoginBackdrop(dt); return; }
  accT += dt;
  let steps = 0;
  while (accT >= DT && steps < 5) { fixedStep(); accT -= DT; steps++; }
  if (steps >= 5) accT = 0;
  const alpha = accT / DT;
  if (input.wheel) {
    renderer.cam.zoom = Math.max(0.6, Math.min(1.6, renderer.cam.zoom * Math.pow(0.9, input.wheel)));
    input.wheel = 0;
  }
  const decay = Math.pow(0.0001, dt);
  pred.visX *= decay; pred.visY *= decay;
  const alive = myAlive();
  const sp = state.players.get(state.myId);
  const meView = alive
    ? { x: pred.prevX + (pred.x - pred.prevX) * alpha + pred.visX, y: pred.prevY + (pred.y - pred.prevY) * alpha + pred.visY, a: pred.a, moving: pred.moving }
    : sp ? { x: sp.x, y: sp.y, a: sp.a, moving: false } : null;

  // wall dragging
  if (ui.buildType && input.mouseDown && (ui.buildType === 'wall' || ui.buildType === 'gate')) {
    const def = BUILDING_BY_ID[ui.buildType];
    const { tx, ty } = mouseTile(def);
    if (`${tx},${ty}` !== lastWallTile) tryPlace();
  }

  processEvents(state, meView);
  const mw = renderer.screenToWorld(input.mouseX, input.mouseY);
  let ghost = null;
  if (ui.buildType && state.me) {
    const def = BUILDING_BY_ID[ui.buildType];
    const { tx, ty } = mouseTile(def);
    const chk = ui.checkPlacement(def, tx, ty);
    ghost = { def, tx, ty, ...chk };
  }
  const hoverId = state.occ.get(state.tkey(Math.floor(mw.x / TILE), Math.floor(mw.y / TILE))) || 0;
  canvas.style.cursor = ui.buildType ? 'cell' : hoverId ? 'pointer' : 'crosshair';
  const view: ViewState = { me: meView, mouseWorld: mw, ghost, selected: ui.panel === 'building' ? ui.selected : 0, hover: hoverId, showTerritory: input.keys.has('t') };
  renderer.render(dt, view);
  ui.update();
  audio.updateMusic(renderer.night);
}
requestAnimationFrame(frame);

// Animated backdrop on the login screen
const bg = $<HTMLCanvasElement>('loginbg');
let bgT = 0;
function drawLoginBackdrop(dt: number) {
  bgT += dt;
  const c = bg.getContext('2d')!;
  if (bg.width !== innerWidth) { bg.width = innerWidth; bg.height = innerHeight; }
  const g = c.createLinearGradient(0, 0, 0, bg.height);
  g.addColorStop(0, '#0d1530'); g.addColorStop(0.6, '#3a2a4a'); g.addColorStop(1, '#a0582a');
  c.fillStyle = g; c.fillRect(0, 0, bg.width, bg.height);
  c.fillStyle = 'rgba(255,255,255,0.8)';
  for (let i = 0; i < 80; i++) {
    const x = (i * 97.3) % bg.width, y = (i * 53.7) % (bg.height * 0.5);
    c.globalAlpha = 0.3 + 0.7 * Math.abs(Math.sin(bgT + i));
    c.fillRect(x, y, 1.5, 1.5);
  }
  c.globalAlpha = 1;
  // castle silhouettes
  const base = bg.height * 0.82;
  c.fillStyle = '#120a14';
  c.beginPath(); c.moveTo(0, bg.height);
  for (let x = 0; x <= bg.width; x += 40) c.lineTo(x, base - 30 * Math.sin(x * 0.004) - 20 * Math.sin(x * 0.013 + 1));
  c.lineTo(bg.width, bg.height); c.fill();
  const cx = bg.width * 0.5, w = Math.min(500, bg.width * 0.5);
  c.fillRect(cx - w / 2, base - 120, w, 140);
  for (let i = 0; i <= 4; i++) {
    const tx = cx - w / 2 + i * w / 4;
    c.fillRect(tx - 22, base - 200 - (i % 2) * 40, 44, 220);
    c.beginPath(); c.moveTo(tx - 28, base - 200 - (i % 2) * 40); c.lineTo(tx, base - 260 - (i % 2) * 40); c.lineTo(tx + 28, base - 200 - (i % 2) * 40); c.fill();
  }
  c.fillStyle = 'rgba(255,190,90,0.85)';
  for (let i = 0; i < 14; i++) c.fillRect(cx - w / 2 + 20 + i * (w - 40) / 14, base - 80 + (i % 3) * 20, 6, 10);
}
void CLASSES; void SAFE_RADIUS_TILES;
