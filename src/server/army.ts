// Armies, caravans and doctrines.
import { TILE, DT, PLAYER_RADIUS } from '../shared/constants';
import {
  UNITS, UNIT_BY_ID, UNIT_CART, levelMult, canAfford, payCost, armyCap, RES, emptyRes, Res, costValue,
  TECH_BY_ID, TECH_TIERS, TECHS, DEPOT_RANGE,
  HEAL_HOME_TILES } from '../shared/defs';
import { moveCircle, steerAround } from '../shared/physics';
import { E } from '../shared/protocol';
import type { World } from './world';
import { UNIT_ORDERS, UNIT_STANCES } from './types';
import type { Account, Building, Footman, Player, Monster, Source, UnitOrder, UnitStance } from './types';
import { hurtPlayer, hurtFootman, hurtMonster, hurtBuilding, spawnProjectile } from './combat';

// ------------------------------------------------------------------ doctrines
export interface Mods {
  gold: number; all: number; power: number; crystal: number; storage: number; upkeep: number; housing: number;
  unitHp: number; unitDmg: number; unitSpeed: number; trainTime: number; armyCap: number;
  cartSpeed: number; cartHp: number; turret: number; weapon: number; ability: number; cdr: number;
}
export function mods(acc: Account): Mods {
  const m: Mods = {
    gold: 1, all: 1, power: 1, crystal: 1, storage: 1, upkeep: 1, housing: 1, unitHp: 1, unitDmg: 1, unitSpeed: 1,
    trainTime: 1, armyCap: 1, cartSpeed: 1, cartHp: 1, turret: 1, weapon: 0, ability: 0, cdr: 0,
  };
  for (const id of acc.techs || []) {
    switch (id) {
      case 'guilds': m.gold *= 1.2; break;
      case 'drill': m.unitHp *= 1.25; break;
      case 'ley': m.power *= 1.25; break;
      case 'roads': m.cartSpeed *= 1.6; m.cartHp *= 2; break;
      case 'steel': m.unitDmg *= 1.2; m.weapon += 0.05; break;
      case 'wards': m.turret *= 1.25; break;
      case 'banking': m.storage *= 1.5; m.upkeep *= 0.75; break;
      case 'conscription': m.housing *= 1.4; m.trainTime *= 0.6; break;
      case 'runes': m.crystal *= 1.4; m.ability += 0.15; break;
      case 'empire': m.all *= 1.2; break;
      case 'warlord': m.unitSpeed *= 1.2; m.unitDmg *= 1.15; m.armyCap *= 1.5; break;
      case 'archmage': m.ability += 0.25; m.cdr += 0.2; break;
    }
  }
  return m;
}

export function chooseTech(w: World, acc: Account, id: string): string | null {
  const t = TECH_BY_ID[id];
  if (!t) return 'Unknown doctrine';
  const tier = TECH_TIERS[t.tier];
  const keepLvl = acc.rt.keep?.level || 0;
  if (keepLvl < tier.keep) return `Requires Keep level ${tier.keep}`;
  if (acc.techs[t.tier] === id) return 'Already your doctrine';
  const switching = !!acc.techs[t.tier];
  const mult = switching ? 1.5 : 1;
  if (!canAfford(acc.res, tier.cost, mult)) return switching ? 'Changing doctrine costs 150% — not enough resources' : 'Not enough resources';
  payCost(acc.res, tier.cost, mult);
  acc.techs[t.tier] = id;
  acc.rt.infoVer++;
  w.toast(acc.id, `${t.icon} Doctrine adopted: ${t.name}`, 'good');
  return null;
}
void TECHS;

// ------------------------------------------------------------------ units
function barracksOf(w: World, acc: Account): Building[] {
  const out: Building[] = [];
  for (const id of acc.rt.bids) { const b = w.buildings.get(id); if (b && b.type === 'barracks' && !b.collapseAt) out.push(b); }
  return out;
}
export function soldiersOf(w: World, accId: number): Footman[] {
  const out: Footman[] = [];
  for (const f of w.footmen.values()) if (f.owner === accId && f.utype < UNIT_CART) out.push(f);   // not caravans or stewards
  return out;
}
function queuedPop(w: World, acc: Account): number {
  let n = 0;
  for (const b of barracksOf(w, acc)) for (const u of b.queue || []) n += UNIT_BY_ID[u]?.pop || 0;
  return n;
}
export function armySize(w: World, acc: Account): { units: number; queued: number; cap: number } {
  const bs = barracksOf(w, acc).filter(b => !b.buildEnd || b.level > 1);
  const levels = bs.reduce((s, b) => s + b.level, 0);
  let queued = 0;
  for (const b of bs) queued += (b.queue || []).length;
  return { units: soldiersOf(w, acc.id).length, queued, cap: Math.floor(armyCap(levels) * mods(acc).armyCap) };
}

export function trainUnit(w: World, acc: Account, barracksId: number, unitId: string): string | null {
  const b = w.buildings.get(barracksId);
  const u = UNIT_BY_ID[unitId];
  if (!b || b.owner !== acc.id || b.type !== 'barracks') return 'Not your barracks';
  if (!u || u.id === 'cart') return 'Unknown unit';
  if (b.buildEnd && b.level === 1) return 'The barracks is still being built';
  if (b.level < u.barracks) return `Requires a level ${u.barracks} Barracks`;
  b.queue = b.queue || [];
  if (b.queue.length >= 5) return 'Training queue is full (5)';
  const a = armySize(w, acc);
  if (a.units + a.queued >= a.cap) return `Army limit reached (${a.cap}). Upgrade or build barracks.`;
  if (acc.rt.pop - acc.rt.popUnits - queuedPop(w, acc) < u.pop) return 'Not enough population — build Houses';
  if (!canAfford(acc.res, u.cost)) return 'Not enough resources';
  payCost(acc.res, u.cost);
  if (!b.queue.length) b.trainEnd = w.time + u.train * mods(acc).trainTime;
  b.queue.push(u.id);
  return null;
}

export function spawnUnit(w: World, acc: Account, b: Building, utype: number): Footman {
  const u = UNITS[utype];
  const m = mods(acc);
  const [cx, cy] = w.bcenter(b);
  const hp = u.hp * levelMult(b.level) * m.unitHp;
  const f: Footman = {
    id: w.id(), owner: acc.id, barracks: b.id, utype, lvl: b.level, order: 'guard', ox: cx, oy: cy, squad: 0, stance: 'aggressive',
    x: cx + (Math.random() - 0.5) * 20, y: cy + b.def.h * TILE / 2 + 16, angle: Math.PI / 2, speed: u.speed * m.unitSpeed,
    hp, maxHp: hp, targetKind: '', target: 0, attackReady: 0, nextThink: 0, slowUntil: 0, swingT: -10,
  };
  // recruits join the reserve and take up its current orders
  const other = soldiersOf(w, acc.id).find(o => o.squad === 0);
  if (other) { f.order = other.order === 'spread' ? 'hold' : other.order; f.ox = other.ox; f.oy = other.oy; f.stance = other.stance; }
  w.footmen.set(f.id, f);
  return f;
}

/** Barracks training progress; called once per tick per barracks. */
export function tickBarracks(w: World, b: Building, acc: Account) {
  if (!b.queue || !b.queue.length || b.buildEnd) return;
  if (w.time < (b.trainEnd || 0)) return;
  if (acc.rt.eff < 0.25) { b.trainEnd = w.time + 2; return; }   // no power: training stalls
  const id = b.queue.shift()!;
  const utype = UNITS.findIndex(u => u.id === id);
  if (utype >= 0) {
    spawnUnit(w, acc, b, utype);
    w.toast(acc.id, `${UNITS[utype].icon} A ${UNITS[utype].name} is ready for battle.`, 'good');
  }
  if (b.queue.length) b.trainEnd = w.time + UNIT_BY_ID[b.queue[0]].train * mods(acc).trainTime;
}

/** Which soldiers an order applies to: one squad (or all), and optionally how many of each unit type. */
export interface ArmySel { sq?: number; n?: Record<string, number> }

export function parseSel(m: unknown): ArmySel {
  const o = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
  const sel: ArmySel = {};
  const sq = Number(o.sq);
  if (Number.isInteger(sq) && sq >= 0 && sq <= 5) sel.sq = sq;
  if (o.n && typeof o.n === 'object') {
    sel.n = {};
    for (const [k, v] of Object.entries(o.n as Record<string, unknown>)) {
      const t = Number(k), c = Math.floor(Number(v));
      if (Number.isInteger(t) && t >= 0 && t < UNIT_CART && c >= 0) sel.n[t] = Math.min(c, 999);
    }
  }
  return sel;
}

/** Pick soldiers for an order: from the chosen squad, N of each type (the ones closest to the target), or all. */
export function selectUnits(w: World, acc: Account, sel: ArmySel, x: number, y: number): Footman[] {
  let pool = soldiersOf(w, acc.id);
  if (sel.sq !== undefined) pool = pool.filter(f => f.squad === sel.sq);
  if (!sel.n) return pool;
  const p = w.players.get(acc.id);
  const rx = Number.isFinite(x) ? x : p?.x ?? 0, ry = Number.isFinite(y) ? y : p?.y ?? 0;
  const out: Footman[] = [];
  for (let t = 0; t < UNIT_CART; t++) {
    const of = pool.filter(f => f.utype === t);
    const want = sel.n[t];
    if (want === undefined) { out.push(...of); continue; }
    of.sort((a, b) => Math.hypot(a.x - rx, a.y - ry) - Math.hypot(b.x - rx, b.y - ry));
    out.push(...of.slice(0, want));
  }
  return out;
}

const ORDER_MSG: Record<UnitOrder, string> = {
  guard: '🏰 return to guard your home', follow: '🚩 follow you', move: '⚔️ march to attack', hold: '📍 hold their ground',
  escort: '🛒 escort your caravans', scout: '🔭 ride out to scout', wander: '🎲 roam the area', spread: '✳️ spread out',
  heal: '🏥 fall back to heal at home (they return to their orders when healed)',
};

export function armyOrder(w: World, acc: Account, order: UnitOrder, x: number, y: number, sel: ArmySel = {}, quiet = false): string | null {
  if (!UNIT_ORDERS.includes(order)) return 'Unknown order';
  if (!soldiersOf(w, acc.id).length) return 'You have no army. Train soldiers at a Barracks.';
  const pointed = order === 'move' || order === 'hold' || order === 'wander' || order === 'spread';
  if (pointed) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 'Bad target';
    if (w.isSafe(x, y)) return 'Armies may not enter the Royal Town';
  }
  if (order === 'scout' && !(Number.isFinite(x) && Number.isFinite(y))) {
    const p = w.players.get(acc.id);
    x = p?.x ?? 0; y = p?.y ?? 0;
  }
  const units = selectUnits(w, acc, sel, x, y);
  if (!units.length) return 'No soldiers match that selection';
  units.sort((a, b) => a.id - b.id);
  if (order === 'heal') {
    if (!healPoints(w, acc).length) return 'You need a Keep or Barracks to heal at';
    const hurt = units.filter(f => f.hp < f.maxHp);
    if (!hurt.length) return 'Those soldiers are already at full health';
    for (const f of hurt) {
      if (f.order !== 'heal') f.prev = [f.order, f.ox, f.oy];
      f.order = 'heal'; f.targetKind = ''; f.target = 0; f.nextThink = 0;
    }
    if (!quiet) w.toast(acc.id, `${hurt.length} wounded soldier${hurt.length > 1 ? 's' : ''} ${ORDER_MSG.heal}.`, 'info');
    return null;
  }
  units.forEach((f, i) => {
    f.prev = undefined;
    f.order = order;
    f.ox = x; f.oy = y;
    if (order === 'spread') {
      // sunflower pattern: even coverage of a disc that grows with the number of soldiers
      const r = 85 * Math.sqrt(i + 0.5), a = i * 2.39996;
      f.ox = x + Math.cos(a) * r; f.oy = y + Math.sin(a) * r;
    }
    f.targetKind = ''; f.target = 0; f.nextThink = 0; f.wt = 0;
  });
  if (!quiet) w.toast(acc.id, `${units.length} soldier${units.length > 1 ? 's' : ''} ${ORDER_MSG[order]}.`, 'info');
  return null;
}

export function armyStance(w: World, acc: Account, stance: UnitStance, sel: ArmySel = {}): string | null {
  if (!UNIT_STANCES.includes(stance)) return 'Unknown stance';
  const units = selectUnits(w, acc, sel, NaN, NaN);
  if (!units.length) return 'No soldiers match that selection';
  for (const f of units) { f.stance = stance; if (stance === 'passive') { f.targetKind = ''; f.target = 0; } }
  const txt = stance === 'aggressive' ? '⚔️ attack anyone who comes close' : stance === 'defensive' ? '🛡️ only fight those who attacked you' : '🕊️ hold their fire';
  w.toast(acc.id, `${units.length} soldier${units.length > 1 ? 's' : ''} will ${txt}.`, 'info');
  return null;
}

/** Move the selected soldiers into squad `to` (0 = reserve). */
export function formSquad(w: World, acc: Account, to: number, sel: ArmySel = {}): string | null {
  if (!(Number.isInteger(to) && to >= 0 && to <= 5)) return 'Bad squad';
  const units = selectUnits(w, acc, sel, NaN, NaN).filter(f => f.squad !== to);
  if (!units.length) return 'No soldiers match that selection';
  for (const f of units) f.squad = to;
  w.toast(acc.id, `${units.length} soldier${units.length > 1 ? 's' : ''} joined ${to ? `Squad ${to}` : 'the reserve'}.`, 'info');
  return null;
}

/** Summary per squad for the HUD: [squad, count per unit type..., order, stance]. */
export function armyGroups(w: World, acc: Account): (number | string)[][] {
  const g = new Map<number, (number | string)[]>();
  for (const f of soldiersOf(w, acc.id)) {
    let row = g.get(f.squad);
    if (!row) { row = [f.squad, ...new Array(UNIT_CART).fill(0), f.order, f.stance]; g.set(f.squad, row); }
    (row[1 + f.utype] as number)++;
    if (row[UNIT_CART + 1] !== f.order) row[UNIT_CART + 1] = 'mixed';
    if (row[UNIT_CART + 2] !== f.stance) row[UNIT_CART + 2] = 'mixed';
  }
  return [...g.values()].sort((a, b) => (a[0] as number) - (b[0] as number));
}

// ------------------------------------------------------------------ caravans
/**
 * Caravans run only between outposts and the Keep. Buildings on the Keep's own land deliver
 * directly; buildings on an outpost's land hand their goods to that outpost, which ships them home.
 * Returns the outpost that collects for `b`, or null when it delivers directly.
 */
export function outpostHub(w: World, acc: Account, b: Building): Building | null {
  const keep = acc.rt.keep;
  if (!keep || b.type === 'outpost' || b.type === 'keep') return null;
  const cx = b.tx + b.def.w / 2, cy = b.ty + b.def.h / 2;
  const [kx, ky, kr] = w.claimOf(keep);
  if (Math.hypot(cx - kx, cy - ky) <= kr) return null;
  let best: Building | null = null, bd = Infinity;
  for (const c of w.claims) {
    if (c.owner !== acc.id || c.type !== 'outpost' || c.collapseAt) continue;
    const [ox, oy, or] = w.claimOf(c);
    const d = Math.hypot(cx - ox, cy - oy);
    if (d <= or && d < bd) { bd = d; best = c; }
  }
  return best;
}

const CART_LOAD = 60;     // ship once this much value is waiting at an outpost
const STOCK_MAX = 800;    // an outpost's land stops producing when this much value piles up

/** Gather an outpost's production in its stock, sending a cart to the Keep when enough has piled up. */
export function stockGoods(w: World, acc: Account, b: Building, goods: Res) {
  if (!b.stock) { b.stock = emptyRes(); b.stockSince = w.time; }
  if (costValue(b.stock) >= STOCK_MAX) return;
  for (const k of RES) b.stock[k] += goods[k];
  const v = costValue(b.stock);
  if (v >= CART_LOAD || (v > 3 && w.time - (b.stockSince || 0) > 90)) {
    let carts = 0;
    for (const f of w.footmen.values()) if (f.owner === acc.id && f.utype === UNIT_CART) carts++;
    if (carts >= 14) return;
    const [cx, cy] = w.bcenter(b);
    const dep = acc.rt.keep;
    if (!dep || b.buildEnd) return;
    const m = mods(acc);
    const u = UNITS[UNIT_CART];
    const f: Footman = {
      id: w.id(), owner: acc.id, barracks: b.id, utype: UNIT_CART, lvl: 1, order: 'move', ox: 0, oy: 0, squad: 0, stance: 'passive', goods: b.stock, dest: dep.id,
      x: cx, y: cy + b.def.h * TILE / 2 + 8, angle: 0, speed: u.speed * m.cartSpeed, hp: u.hp * m.cartHp, maxHp: u.hp * m.cartHp,
      targetKind: '', target: 0, attackReady: 0, nextThink: 0, slowUntil: 0, swingT: -10,
    };
    w.footmen.set(f.id, f);
    b.stock = null;
  }
}

function updateCart(w: World, f: Footman) {
  const acc = w.accounts.get(f.owner);
  if (!acc) { w.footmen.delete(f.id); return; }
  let dep = f.dest ? w.buildings.get(f.dest) : undefined;
  if (!dep || dep.owner !== f.owner || dep.collapseAt) {
    dep = acc.rt.keep || undefined;
    if (!dep) { w.footmen.delete(f.id); return; }   // no Keep to go home to: the goods are lost
    f.dest = dep.id;
  }
  const [cx, cy] = w.bcenter(dep);
  const dx = cx - f.x, dy = cy - f.y, d = Math.hypot(dx, dy);
  if (d < dep.def.w * TILE / 2 + 18) {
    // deliver
    for (const k of RES) acc.res[k] = Math.min(Math.max(acc.res[k], acc.rt.caps[k] || Infinity), acc.res[k] + (f.goods?.[k] || 0));
    w.footmen.delete(f.id);
    w.awayNote(acc.id, 'cart', '📦 Caravans brought goods home');
    return;
  }
  const tt = w.terrain.tile(Math.floor(f.x / TILE), Math.floor(f.y / TILE));
  const roadK = tt === 9 ? 1.25 : tt === 1 ? 0.6 : 1;
  const step = Math.min(f.speed * roadK * (f.slowUntil > w.time ? 0.5 : 1) * DT, d);
  f.angle = Math.atan2(dy, dx);
  f.x += dx / d * step; f.y += dy / d * step;   // carts follow the old tracks: they are not blocked by terrain
}

/** Raided caravans hand their goods to whoever destroyed them. */
export function cartDestroyed(w: World, f: Footman, src: Source) {
  const raider = w.accounts.get(src.acc);
  const owner = w.accounts.get(f.owner);
  if (!f.goods) return;
  const v = Math.round(costValue(f.goods));
  if (raider && raider.id !== f.owner) {
    for (const k of RES) raider.res[k] += f.goods[k];
    w.ev(f.x, f.y - 20, [E.COIN, v]);
    w.toast(raider.id, `💰 You raided a caravan worth ${v}!`, 'good');
  }
  if (owner) {
    const text = `🛒 A caravan worth ${v} was raided${raider ? ` by ${raider.name}` : ''}!`;
    w.sendTo(owner.id, { t: 'alert', x: Math.round(f.x), y: Math.round(f.y), kind: 'cart', text });
    w.awayNote(owner.id, 'raid', '🛒 Caravans were raided');
  }
}

// ------------------------------------------------------------------ unit AI
function validPlayerTarget(w: World, p: Player | undefined): p is Player {
  return !!p && p.alive && p.shieldUntil <= w.time && p.cloakUntil <= w.time && !w.isSafe(p.x, p.y);
}

// Healing. In the field it is a trickle that only starts long after the last blow, so a wounded army
// can't just wait out a fight. At home (next to its own Keep or a Barracks) it is fast: a full heal in
// about 20 s once nobody has hit them for 5 s. Pulling troops back is the real decision: they are out of
// the fight for the march home, 20 s of healing and the march back.
export const FIELD_HEAL_DELAY = 30;   // s without damage before field healing starts
export const FIELD_HEAL_RATE = 0.003; // share of max health per second (about 5 minutes for a full heal)
export const BASE_HEAL_DELAY = 5;
export const BASE_HEAL_RATE = 0.05;   // about 20 s for a full heal
const BASE_HEAL_RANGE = HEAL_HOME_TILES * TILE;     // how close to the building counts as "home"

/** The lord's Keep and Barracks: where soldiers go to heal. */
const healCache = new Map<number, { tick: number; list: Building[] }>();
function healPoints(w: World, acc: Account): Building[] {
  const c = healCache.get(acc.id);
  if (c && c.tick === w.tick && c.list.every(b => w.buildings.has(b.id))) return c.list;
  const out: Building[] = [];
  healCache.set(acc.id, { tick: w.tick, list: out });
  for (const id of acc.rt.bids) {
    const b = w.buildings.get(id);
    if (b && !b.collapseAt && (b.type === 'keep' || (b.type === 'barracks' && (!b.buildEnd || b.level > 1)))) out.push(b);
  }
  return out;
}
function nearestHealPoint(w: World, acc: Account, x: number, y: number): Building | null {
  let best: Building | null = null, bd = Infinity;
  for (const b of healPoints(w, acc)) { const [cx, cy] = w.bcenter(b); const d = Math.hypot(cx - x, cy - y); if (d < bd) { bd = d; best = b; } }
  return best;
}
export function atHealPoint(w: World, acc: Account, x: number, y: number): boolean {
  for (const b of healPoints(w, acc)) {
    const rx = b.tx * TILE, ry = b.ty * TILE;
    const dx = Math.max(rx - x, 0, x - (rx + b.def.w * TILE)), dy = Math.max(ry - y, 0, y - (ry + b.def.h * TILE));
    if (Math.hypot(dx, dy) <= BASE_HEAL_RANGE) return true;
  }
  return false;
}

export function updateUnits(w: World) {
  const t = w.time;
  // escorts are shared out among their lord's caravans
  const carts = new Map<number, Footman[]>(), escortIdx = new Map<number, number>(), escortN = new Map<number, number>();
  for (const f of w.footmen.values()) {
    if (f.utype === UNIT_CART) { let l = carts.get(f.owner); if (!l) carts.set(f.owner, l = []); l.push(f); }
    else if (f.utype < UNIT_CART && f.order === 'escort') { const n = escortN.get(f.owner) || 0; escortIdx.set(f.id, n); escortN.set(f.owner, n + 1); }
  }
  for (const f of w.footmen.values()) {
    if (f.utype === UNIT_CART) { updateCart(w, f); continue; }
    if (f.utype > UNIT_CART) continue;   // stewards run their own logic
    const def = UNITS[f.utype] || UNITS[0];
    const acc = w.accounts.get(f.owner);
    if (!acc) { w.footmen.delete(f.id); continue; }
    // healing: fast next to the Keep or a Barracks, a slow trickle anywhere else
    if (f.hp < f.maxHp) {
      const quiet = t - (f.hurtAt ?? -999);
      if (quiet > BASE_HEAL_DELAY && atHealPoint(w, acc, f.x, f.y)) f.hp = Math.min(f.maxHp, f.hp + f.maxHp * BASE_HEAL_RATE * DT);
      else if (quiet > FIELD_HEAL_DELAY) f.hp = Math.min(f.maxHp, f.hp + f.maxHp * FIELD_HEAL_RATE * DT);
    }
    if (f.order === 'heal' && f.hp >= f.maxHp) {
      // healed: back to what they were doing
      const [o, px, py] = f.prev || ['guard', 0, 0];
      f.order = o; f.ox = px; f.oy = py; f.prev = undefined; f.wt = 0; f.targetKind = ''; f.target = 0;
    }
    // anchor: where the unit is supposed to be
    let ax: number, ay: number, aggro = 360, leash = 520;
    const owner = w.players.get(f.owner);
    const k = (f.id * 2.399) % (Math.PI * 2);
    let order = f.order;
    let cart: Footman | undefined;
    if (order === 'escort') {
      const cs = carts.get(f.owner);
      if (cs && cs.length) cart = cs[(escortIdx.get(f.id) || 0) % cs.length];
      else order = 'guard';   // no caravans on the road: wait at home
    }
    if (order === 'follow' && !(owner && owner.alive)) order = 'guard';
    if (order === 'follow') {
      const r = 44 + (f.id % 4) * 16;
      ax = owner!.x + Math.cos(k) * r; ay = owner!.y + Math.sin(k) * r; aggro = 300; leash = 420;
    } else if (order === 'move') {
      const r = 20 + (f.id % 5) * 14;
      ax = f.ox + Math.cos(k) * r; ay = f.oy + Math.sin(k) * r;
      const marching = Math.hypot(ax - f.x, ay - f.y) > 120;
      aggro = marching ? 240 : 380; leash = marching ? 300 : 520;
    } else if (order === 'hold' || order === 'spread') {
      const r = order === 'hold' ? 12 + (f.id % 4) * 12 : 0;
      ax = f.ox + Math.cos(k) * r; ay = f.oy + Math.sin(k) * r; aggro = 330; leash = 360;
    } else if (order === 'escort' && cart) {
      const r = 34 + (f.id % 3) * 14;
      ax = cart.x + Math.cos(k) * r; ay = cart.y + Math.sin(k) * r; aggro = 300; leash = 340;
    } else if (order === 'heal') {
      const hp = nearestHealPoint(w, acc, f.x, f.y);
      if (hp) {
        const [bx, by] = w.bcenter(hp);
        const r = (hp.def.w * TILE) / 2 + 20 + (f.id % 3) * 12;
        ax = bx + Math.cos(k) * r; ay = by + Math.sin(k) * r; aggro = 0; leash = 0;
      } else { ax = f.x; ay = f.y; }
    } else if (order === 'wander' || order === 'scout') {
      const range = order === 'scout' ? 1800 : 450;
      const near = f.wx !== undefined && Math.hypot(f.wx - f.x, f.wy! - f.y) < 30;
      if (near && (f.wt || 0) - t > 4) f.wt = t + 1 + Math.random() * (order === 'scout' ? 1 : 4);   // linger a moment, then move on
      if (f.wx === undefined || !f.wt || t >= f.wt) {
        for (let tries = 0; tries < 6; tries++) {
          const a = Math.random() * Math.PI * 2, r = range * Math.sqrt(Math.random());
          f.wx = f.ox + Math.cos(a) * r; f.wy = f.oy + Math.sin(a) * r;
          if (!w.isSafe(f.wx, f.wy) && w.terrain.walkable(Math.floor(f.wx / TILE), Math.floor(f.wy / TILE))) break;
        }
        f.wt = t + (order === 'scout' ? 30 : 12);
      }
      ax = f.wx!; ay = f.wy!; aggro = 320; leash = 400;
    } else {
      const bk = w.buildings.get(f.barracks) || acc.rt.keep;
      if (bk) {
        const [bx, by] = w.bcenter(bk);
        const r = (bk.def.w * TILE) / 2 + 28 + (f.id % 3) * 14;
        ax = bx + Math.cos(k) * r; ay = by + Math.sin(k) * r;
      } else { ax = f.x; ay = f.y; }
    }
    const roaming = order === 'wander' || order === 'scout' || order === 'heal';
    const travelling = roaming || (order === 'move' && Math.hypot(f.ox - f.x, f.oy - f.y) > 120);
    const hx = travelling ? f.x : ax;  // centre of attention
    const hy = travelling ? f.y : ay;
    const stance: UnitStance = order === 'scout' || order === 'heal' ? 'passive' : f.stance || 'aggressive';   // retreating troops don't stop to fight
    const foes = acc.rt.foes;
    const hostile = (id: number) => stance === 'aggressive' || (foes.get(id) || -99) > t - 30;

    if (t >= f.nextThink) {
      f.nextThink = t + 0.4 + Math.random() * 0.2;
      if (order === 'scout') scoutReport(w, acc, f);
      let valid = false;
      if (stance === 'passive') { f.targetKind = ''; f.target = 0; }
      if (f.targetKind === 'p') { const p = w.players.get(f.target); valid = !def.siege && validPlayerTarget(w, p) && !w.friendly(f.owner, p!.id) && Math.hypot(p!.x - hx, p!.y - hy) < leash; }
      else if (f.targetKind === 'm') { const m = w.monsters.get(f.target); valid = !def.siege && !!m && Math.hypot(m.x - hx, m.y - hy) < leash; }
      else if (f.targetKind === 'f') { const o = w.footmen.get(f.target); valid = !def.siege && !!o && !w.friendly(f.owner, o.owner) && Math.hypot(o.x - hx, o.y - hy) < leash; }
      else if (f.targetKind === 'b') { const b = w.buildings.get(f.target); valid = !!b && !b.collapseAt && !w.friendly(f.owner, b.owner); }
      if (!valid) {
        f.targetKind = ''; f.target = 0;
        let bestD = aggro;
        if (!def.siege && stance !== 'passive') {
          for (const p of w.pHash.query(hx, hy, aggro)) {
            if (!validPlayerTarget(w, p) || w.friendly(f.owner, p.id) || !hostile(p.id)) continue;
            const d = Math.hypot(p.x - f.x, p.y - f.y);
            if (d < bestD) { bestD = d; f.targetKind = 'p'; f.target = p.id; }
          }
          for (const o of w.fHash.query(hx, hy, aggro)) {
            if (w.friendly(f.owner, o.owner) || !hostile(o.owner)) continue;
            const d = Math.hypot(o.x - f.x, o.y - f.y);
            if (d < bestD) { bestD = d; f.targetKind = 'f'; f.target = o.id; }
          }
          if (!travelling) for (const m of w.mHash.query(hx, hy, aggro)) {
            const d = Math.hypot(m.x - f.x, m.y - f.y);
            // defensive soldiers only fight beasts that come for them, their lord or their caravans
            if (stance === 'defensive' && d > aggro * 0.4 && !(m.targetKind === 'p' ? m.target === f.owner : m.targetKind === 'f' && w.footmen.get(m.target)?.owner === f.owner)) continue;
            if (d < bestD) { bestD = d; f.targetKind = 'm'; f.target = m.id; }
          }
        }
        // marching armies (and rams) assault enemy buildings
        if (!f.targetKind && stance !== 'passive' && (order === 'move' || def.siege) && order !== 'escort') {
          let bd = def.siege ? 420 : 300;
          for (const b of w.buildingsInRect(hx - bd, hy - bd, hx + bd, hy + bd)) {
            if (b.collapseAt || w.friendly(f.owner, b.owner) || b.owner === 0 || !hostile(b.owner)) continue;
            const [cx, cy] = w.bcenter(b);
            const d = Math.hypot(cx - f.x, cy - f.y);
            if (d < bd) { bd = d; f.targetKind = 'b'; f.target = b.id; }
          }
        }
      }
    }
    let gx = ax, gy = ay, tr = 0, has = false;
    let tp: Player | undefined, tm: Monster | undefined, tf: Footman | undefined, tb: Building | undefined;
    if (f.targetKind === 'p' && (tp = w.players.get(f.target))) { gx = tp.x; gy = tp.y; tr = PLAYER_RADIUS; has = true; }
    else if (f.targetKind === 'm' && (tm = w.monsters.get(f.target))) { gx = tm.x; gy = tm.y; tr = tm.def.r; has = true; }
    else if (f.targetKind === 'f' && (tf = w.footmen.get(f.target))) { gx = tf.x; gy = tf.y; tr = 13; has = true; }
    else if (f.targetKind === 'b' && (tb = w.buildings.get(f.target))) {
      const rx = tb.tx * TILE, ry = tb.ty * TILE;
      gx = Math.max(rx, Math.min(f.x, rx + tb.def.w * TILE)); gy = Math.max(ry, Math.min(f.y, ry + tb.def.h * TILE)); has = true;
    }
    const dx = gx - f.x, dy = gy - f.y, d = Math.hypot(dx, dy);
    const reach = def.range + tr + 13;
    if (has) f.angle = Math.atan2(dy, dx);
    if (d > (has ? reach - 6 : 4)) {
      const step = Math.min(f.speed * (f.slowUntil > t ? 0.5 : 1) * DT, d);
      const block = w.blockFor(f.owner);
      let mx = dx / d, my = dy / d;
      // travelling (not chasing a foe): glide round the smooth bubbles around water and walls
      if (!has) [mx, my, f.det] = steerAround(f.x, f.y, gx, gy, block, f.det, t);
      else f.det = undefined;
      [f.x, f.y] = moveCircle(f.x, f.y, 12, mx * step, my * step, block);
      if (!has) f.angle = Math.atan2(my, mx);
    }
    if (has && d <= reach && t >= f.attackReady) {
      f.attackReady = t + def.rate;
      f.swingT = t;
      const src: Source = { kind: 'f', acc: f.owner, id: f.id };
      const dmg = def.dmg * levelMult(f.lvl) * mods(acc).unitDmg;
      if (def.ranged) {
        spawnProjectile(w, f.x, f.y, f.angle, 700, def.range + 60, 'arrow', dmg, src, { bld: def.bld });
      } else {
        w.ev(f.x, f.y, [E.SWING, 2, f.id, Math.round(f.angle * 100), 0]);
        if (tp) hurtPlayer(w, tp, dmg, src);
        else if (tm) hurtMonster(w, tm, dmg, src);
        else if (tf) hurtFootman(w, tf, dmg, src);
        else if (tb) hurtBuilding(w, tb, dmg * def.bld, src);
      }
    }
  }
}

/** Scouts report enemy strongholds they discover. */
function scoutReport(w: World, acc: Account, f: Footman) {
  for (const c of w.claims) {
    if (c.type !== 'keep' || c.owner === acc.id || acc.rt.spotted.has(c.id) || w.friendly(acc.id, c.owner)) continue;
    const [cx, cy] = w.bcenter(c);
    if (Math.hypot(cx - f.x, cy - f.y) > 600) continue;
    acc.rt.spotted.add(c.id);
    const o = w.accounts.get(c.owner);
    w.toast(acc.id, `🔭 Your scout found ${o ? o.name + "'s" : 'a'} Keep (level ${c.level})!`, 'info');
    w.sendTo(acc.id, { t: 'alert', x: Math.round(cx), y: Math.round(cy) });
  }
}
