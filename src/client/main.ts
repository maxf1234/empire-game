import { gfx } from './render/quality';
import { fx } from './render/fx';
import { DT, PLAYER_SPEED, PLAYER_RADIUS, TILE, keysToVector, F_DEAD, SAFE_RADIUS_TILES } from '../shared/constants';
import { BUILDING_BY_ID, WEAPON_BY_ID } from '../shared/defs';
import { TILE_INFO } from '../shared/terrain';
import { moveCircle } from '../shared/physics';
import { state } from './state';
import { conn } from './net';
import { Input } from './input';
import { Renderer, ViewState } from './render/renderer';
import { UI } from './ui/hud';
import { initAuth, logout } from './auth';
import { processEvents } from './events';
import { audio } from './audio';
import { TouchControls } from './touch';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('game');
const input = new Input(canvas);
const renderer = new Renderer(canvas, state);
const ui = new UI(state);

// ------------------------------------------------------------------ login screen
let inGame = false;
initAuth();

conn.on('kicked', m => { if (m.logout) return logout(); inGame = false; alert(m.text); location.reload(); });
let softTipShown = false;
conn.on('welcome', m => {
  state.init(m.id, m.seed, m.R, m.name);
  renderer.terrain.clear();
  pred.x = pred.prevX = m.x; pred.y = pred.prevY = m.y;
  renderer.cam.x = m.x; renderer.cam.y = m.y;
  history.length = 0;
  inGame = true;
  gfx.warmup();
  if (gfx.software && !softTipShown) {
    softTipShown = true;
    setTimeout(() => ui.toast('🐢 Your browser is drawing without your graphics card, which makes the game slow. Turn on hardware acceleration — Chrome/Edge: Settings → System → "Use graphics acceleration when available"; Firefox: Settings → General → Performance — then restart the browser.', 'bad'), 4000);
  }
  $('login').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (m.isNew) setTimeout(() => { if (ui.panel !== 'away') ui.open('help'); }, 600);   // the away report wins
  else if (m.needsEmail) setTimeout(() => { if (ui.panel !== 'away') ui.open('account'); ui.toast('🔐 Secure your lord: add an email so you can recover your account.', 'info'); }, 900);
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
conn.on('account', m => { ui.account = m; if (!m.pending) ui.acctStep = null; ui.dirty(); });
conn.on('acctStep', m => { ui.acctStep = m.step; if (ui.account) ui.account.pending = m.email; ui.dirty(); });
conn.on('toast', m => ui.toast(m.text, m.kind));
conn.on('alert', m => ui.alert(m));
conn.on('away', m => ui.showAway(m));
conn.on('quest', m => ui.questDone(m.done));
conn.onClose = () => {
  if (inGame) { $('disconnected').classList.remove('hidden'); setTimeout(() => location.reload(), 3000); }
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

let localAttackReady = 0;
function fixedStep() {
  const k = input.moveBits() | (touch.enabled ? touch.moveBits() : 0);
  const mw = renderer.screenToWorld(input.mouseX, input.mouseY);
  const aim = touch.enabled && !buildMode() ? touch.aimAngle : Math.atan2(mw.y - pred.y, mw.x - pred.x);
  const fire = touch.enabled ? touch.firing && !buildMode() : input.mouseDown && !buildMode() && !overUI;
  seq++;
  conn.send({ t: 'in', s: seq, k, a: +aim.toFixed(3), f: fire });
  pred.a = aim;
  // show your own attack at once instead of a round trip later (the server still decides the hit)
  if (fire && myAlive() && state.me && Math.hypot(pred.x, pred.y) >= SAFE_RADIUS_TILES * TILE) {
    const wd = WEAPON_BY_ID[state.me.weapon] || WEAPON_BY_ID.sword;
    const now = state.renderTime();
    if (now >= localAttackReady) {
      localAttackReady = now + wd.rate;
      const p = state.players.get(state.myId);
      if (p) p.swingStart = now;
      state.predSwingUntil = now + Math.max(0.6, wd.rate);
      if (wd.kind === 'melee') audio.play('swing', 0.8);
    }
  }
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

input.onMouseDown = (btn, e) => {
  audio.init();
  if (!inGame) return;
  if (btn === 1 || (btn === 0 && e.altKey)) {   // middle click or Alt+click: mark this spot for your allies
    e.preventDefault();
    const mw = renderer.screenToWorld(input.mouseX, input.mouseY);
    ui.mark(mw.x, mw.y);
    return;
  }
  if (btn === 0 && ui.armyTarget) { const o = ui.armyTarget; ui.armyTarget = null; armyAt(o); return; }
  if (btn === 0 && ui.buildType) tryPlace();
  if (btn === 2) {
    if (ui.armyTarget) { ui.armyTarget = null; return; }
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
  if (ui.armyTarget) ui.armyTarget = null;
  else if (ui.buildType) ui.buildType = null;
  else if (ui.bigMap) ui.toggleBigMap();
  else ui.close();
});
input.on('u', () => {
  if (!inGame) return;
  const mw = renderer.screenToWorld(input.mouseX, input.mouseY);
  const id = state.occ.get(state.tkey(Math.floor(mw.x / TILE), Math.floor(mw.y / TILE))) || (ui.panel === 'building' ? ui.selected : 0);
  const b = id ? state.buildings.get(id) : null;
  if (!b || b.owner !== state.myId) { ui.toast('Hover one of your buildings and press U to upgrade it', 'info'); return; }
  conn.send({ t: 'upgrade', id: b.id });
  audio.play('build');
});
input.on('g', () => inGame && ui.toggle('forge'));
input.on('k', () => inGame && ui.toggle('tech'));
input.on('l', () => inGame && ui.toggle('diplo'));
const armyAt = (o: string) => {
  const mw = renderer.screenToWorld(input.mouseX, input.mouseY);
  ui.armyCommand(o, mw.x, mw.y);
  fx.spawn({ x: mw.x, y: mw.y, life: 0.8, max: 0.8, size: 10, grow: 30, kind: 2, color: 'rgba(255,220,120,0.6)' });
};
input.on('n', () => inGame && ui.armyCommand('follow'));
input.on('j', () => inGame && armyAt('move'));
input.on('p', () => inGame && ui.armyCommand('guard'));
input.on('o', () => inGame && ui.toggle('army'));
input.on('i', () => inGame && ui.toggle('relics'));
input.on(' ', () => inGame && ui.viewLastAlert());

// ------------------------------------------------------------------ touch (phones and tablets)
const selectAt = (sx: number, sy: number) => {
  const mw = renderer.screenToWorld(sx, sy);
  const id = state.occ.get(state.tkey(Math.floor(mw.x / TILE), Math.floor(mw.y / TILE)));
  if (id) { ui.selected = id; ui.open('building'); audio.play('click'); }
};
const touch = new TouchControls(canvas, {
  key: k => {
    audio.init();
    if (!inGame) return;
    if (k === 'zoom+' || k === 'zoom-') { renderer.cam.zoom = Math.max(0.5, Math.min(1.6, renderer.cam.zoom * (k === 'zoom+' ? 1.15 : 0.87))); return; }
    if (k === 'j') { ui.armyTarget = 'move'; ui.toast('🪖 Tap the map where your army should march', 'info'); return; }
    input.trigger(k === 'space' ? ' ' : k);
  },
  tap: (sx, sy) => {
    audio.init();
    if (!inGame) return;
    input.mouseX = sx; input.mouseY = sy;
    if (ui.armyTarget) { const o = ui.armyTarget; ui.armyTarget = null; armyAt(o); return; }
    if (ui.buildType) return;          // the ghost moves there; ✅ places it
    selectAt(sx, sy);
  },
  drag: (sx, sy) => { if (ui.buildType || ui.armyTarget) { input.mouseX = sx; input.mouseY = sy; } },
  hold: (sx, sy) => {
    if (!inGame || ui.buildType) return;
    const mw = renderer.screenToWorld(sx, sy);
    ui.mark(mw.x, mw.y);
    navigator.vibrate?.(30);
  },
  zoom: f => { renderer.cam.zoom = Math.max(0.5, Math.min(1.6, renderer.cam.zoom * f)); },
});
$('menu').addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  $('menu').classList.toggle('open', b.id === 'menu-more' && !$('menu').classList.contains('open'));
});
if (touch.enabled) ui.questOpen = false;
$('tb-place').addEventListener('click', () => { tryPlace(); });
$('tb-cancel').addEventListener('click', () => { ui.buildType = null; });
let wasBuilding: string | null = null;
for (let i = 1; i <= 9; i++) input.on(String(i), () => {
  const w = state.me?.weapons[i - 1];
  if (w) conn.send({ t: 'weapon', id: w });
});

// ------------------------------------------------------------------ main loop
let last = performance.now(), lastDrawn = performance.now(), pendingDt = 0;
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

  if (touch.enabled) {
    // in build mode the ghost starts in the middle of the screen; otherwise abilities aim along the right stick
    if (ui.buildType !== wasBuilding) {
      wasBuilding = ui.buildType;
      if (ui.buildType) { input.mouseX = innerWidth / 2; input.mouseY = innerHeight / 2 - 60; }
      $('tbuild').classList.toggle('hidden', !ui.buildType);
    }
    if (!ui.buildType && !ui.armyTarget && meView) {
      const s = renderer.worldToScreen(meView.x, meView.y);
      input.mouseX = s.x + Math.cos(touch.aimAngle) * 170;
      input.mouseY = s.y + Math.sin(touch.aimAngle) * 170;
    }
  }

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
  const view: ViewState = { me: meView, mouseWorld: touch.enabled && !ui.buildType && meView ? { x: meView.x, y: meView.y } : mw, ghost, selected: ui.panel === 'building' ? ui.selected : 0, hover: hoverId, showTerritory: input.keys.has('t'), camTarget: ui.camTarget(), marks: ui.marks() };
  pendingDt += dt;
  if (gfx.shouldDraw(now)) {
    const t0 = performance.now();
    renderer.render(Math.min(0.1, pendingDt), view);
    gfx.frame((now - lastDrawn) / 1000, performance.now() - t0);
    pendingDt = 0; lastDrawn = now;
  }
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
void SAFE_RADIUS_TILES;
