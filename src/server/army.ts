// Armies, caravans and doctrines.
import { TILE, DT, PLAYER_RADIUS } from '../shared/constants';
import {
  UNITS, UNIT_BY_ID, UNIT_CART, levelMult, canAfford, payCost, armyCap, RES, emptyRes, Res, costValue,
  TECH_BY_ID, TECH_TIERS, TECHS, DEPOT_RANGE,
} from '../shared/defs';
import { moveCircle } from '../shared/physics';
import { E } from '../shared/protocol';
import type { World } from './world';
import type { Account, Building, Footman, Player, Monster, Source, UnitOrder } from './types';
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
  for (const f of w.footmen.values()) if (f.owner === accId && f.utype !== UNIT_CART) out.push(f);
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
    id: w.id(), owner: acc.id, barracks: b.id, utype, lvl: b.level, order: 'guard', ox: cx, oy: cy,
    x: cx + (Math.random() - 0.5) * 20, y: cy + b.def.h * TILE / 2 + 16, angle: Math.PI / 2, speed: u.speed * m.unitSpeed,
    hp, maxHp: hp, targetKind: '', target: 0, attackReady: 0, nextThink: 0, slowUntil: 0, swingT: -10,
  };
  // inherit the current army order
  const other = soldiersOf(w, acc.id)[0];
  if (other) { f.order = other.order; f.ox = other.ox; f.oy = other.oy; }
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

export function armyOrder(w: World, acc: Account, order: UnitOrder, x: number, y: number): string | null {
  const units = soldiersOf(w, acc.id);
  if (!units.length) return 'You have no army. Train soldiers at a Barracks.';
  if (order === 'move') {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 'Bad target';
    if (w.isSafe(x, y)) return 'Armies may not march into the Royal Town';
  }
  for (const f of units) {
    f.order = order;
    f.ox = x; f.oy = y;
    f.targetKind = ''; f.target = 0; f.nextThink = 0;
  }
  const msg = order === 'follow' ? '🚩 Your army follows you.' : order === 'move' ? '⚔️ Your army marches!' : '🛡️ Your army returns to guard duty.';
  w.toast(acc.id, msg, 'info');
  return null;
}

// ------------------------------------------------------------------ caravans
export function depotsOf(w: World, acc: Account): Building[] {
  const out: Building[] = [];
  for (const id of acc.rt.bids) { const b = w.buildings.get(id); if (b && b.def.depot && !b.collapseAt && (!b.buildEnd || b.level > 1)) out.push(b); }
  return out;
}
export function nearestDepot(w: World, depots: Building[], x: number, y: number): [Building | null, number] {
  let best: Building | null = null, bd = Infinity;
  for (const d of depots) { const [cx, cy] = w.bcenter(d); const dd = Math.hypot(cx - x, cy - y); if (dd < bd) { bd = dd; best = d; } }
  return [best, bd / TILE];
}
export function isRemote(w: World, depots: Building[], b: Building): boolean {
  if (b.def.depot) return false;
  const [cx, cy] = w.bcenter(b);
  return nearestDepot(w, depots, cx, cy)[1] > DEPOT_RANGE;
}

const CART_LOAD = 45;     // ship once this much value is waiting
const STOCK_MAX = 400;    // remote buildings stop producing when this much value piles up

/** Add remote production to a building's stock, shipping a cart when enough has piled up. */
export function stockGoods(w: World, acc: Account, b: Building, goods: Res, depots: Building[]) {
  if (!b.stock) { b.stock = emptyRes(); b.stockSince = w.time; }
  if (costValue(b.stock) >= STOCK_MAX) return;
  for (const k of RES) b.stock[k] += goods[k];
  const v = costValue(b.stock);
  if (v >= CART_LOAD || (v > 3 && w.time - (b.stockSince || 0) > 90)) {
    let carts = 0;
    for (const f of w.footmen.values()) if (f.owner === acc.id && f.utype === UNIT_CART) carts++;
    if (carts >= 14) return;
    const [cx, cy] = w.bcenter(b);
    const [dep] = nearestDepot(w, depots, cx, cy);
    if (!dep) return;
    const m = mods(acc);
    const u = UNITS[UNIT_CART];
    const f: Footman = {
      id: w.id(), owner: acc.id, barracks: b.id, utype: UNIT_CART, lvl: 1, order: 'move', ox: 0, oy: 0, goods: b.stock, dest: dep.id,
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
    [dep] = nearestDepot(w, depotsOf(w, acc), f.x, f.y) as [Building | undefined, number];
    if (!dep) { w.footmen.delete(f.id); return; }   // nowhere to go: the goods are lost
    f.dest = dep.id;
  }
  const [cx, cy] = w.bcenter(dep);
  const dx = cx - f.x, dy = cy - f.y, d = Math.hypot(dx, dy);
  if (d < dep.def.w * TILE / 2 + 18) {
    // deliver
    for (const k of RES) acc.res[k] = Math.min(Math.max(acc.res[k], acc.rt.caps[k] || Infinity), acc.res[k] + (f.goods?.[k] || 0));
    w.footmen.delete(f.id);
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
  if (owner) w.toast(owner.id, `🛒 A caravan worth ${v} was raided${raider ? ` by ${raider.name}` : ''}!`, 'bad');
  if (owner) w.sendTo(owner.id, { t: 'alert', x: Math.round(f.x), y: Math.round(f.y) });
}

// ------------------------------------------------------------------ unit AI
function validPlayerTarget(w: World, p: Player | undefined): p is Player {
  return !!p && p.alive && p.shieldUntil <= w.time && p.cloakUntil <= w.time && !w.isSafe(p.x, p.y);
}

export function updateUnits(w: World) {
  const t = w.time;
  for (const f of w.footmen.values()) {
    if (f.utype === UNIT_CART) { updateCart(w, f); continue; }
    const def = UNITS[f.utype] || UNITS[0];
    const acc = w.accounts.get(f.owner);
    if (!acc) { w.footmen.delete(f.id); continue; }
    // anchor: where the unit is supposed to be
    let ax: number, ay: number, aggro = 360, leash = 520;
    const owner = w.players.get(f.owner);
    if (f.order === 'follow' && owner && owner.alive) {
      const k = (f.id * 2.399) % (Math.PI * 2), r = 44 + (f.id % 4) * 16;
      ax = owner.x + Math.cos(k) * r; ay = owner.y + Math.sin(k) * r; aggro = 300; leash = 420;
    } else if (f.order === 'move') {
      const k = (f.id * 2.399) % (Math.PI * 2), r = 20 + (f.id % 5) * 14;
      ax = f.ox + Math.cos(k) * r; ay = f.oy + Math.sin(k) * r;
      const marching = Math.hypot(ax - f.x, ay - f.y) > 120;
      aggro = marching ? 240 : 380; leash = marching ? 300 : 520;
      if (marching) { ax = f.x + (ax - f.x); ay = f.y + (ay - f.y); }
    } else {
      const bk = w.buildings.get(f.barracks) || acc.rt.keep;
      if (bk) {
        const [bx, by] = w.bcenter(bk);
        const k = (f.id * 2.399) % (Math.PI * 2), r = (bk.def.w * TILE) / 2 + 28 + (f.id % 3) * 14;
        ax = bx + Math.cos(k) * r; ay = by + Math.sin(k) * r;
      } else { ax = f.x; ay = f.y; }
    }
    const hx = f.order === 'move' && Math.hypot(f.ox - f.x, f.oy - f.y) > 120 ? f.x : ax;  // centre of attention
    const hy = f.order === 'move' && Math.hypot(f.ox - f.x, f.oy - f.y) > 120 ? f.y : ay;

    if (t >= f.nextThink) {
      f.nextThink = t + 0.4 + Math.random() * 0.2;
      let valid = false;
      if (f.targetKind === 'p') { const p = w.players.get(f.target); valid = !def.siege && validPlayerTarget(w, p) && !w.friendly(f.owner, p!.id) && Math.hypot(p!.x - hx, p!.y - hy) < leash; }
      else if (f.targetKind === 'm') { const m = w.monsters.get(f.target); valid = !def.siege && !!m && Math.hypot(m.x - hx, m.y - hy) < leash; }
      else if (f.targetKind === 'f') { const o = w.footmen.get(f.target); valid = !def.siege && !!o && !w.friendly(f.owner, o.owner) && Math.hypot(o.x - hx, o.y - hy) < leash; }
      else if (f.targetKind === 'b') { const b = w.buildings.get(f.target); valid = !!b && !b.collapseAt && !w.friendly(f.owner, b.owner); }
      if (!valid) {
        f.targetKind = ''; f.target = 0;
        let bestD = aggro;
        if (!def.siege) {
          for (const p of w.pHash.query(hx, hy, aggro)) {
            if (!validPlayerTarget(w, p) || w.friendly(f.owner, p.id)) continue;
            const d = Math.hypot(p.x - f.x, p.y - f.y);
            if (d < bestD) { bestD = d; f.targetKind = 'p'; f.target = p.id; }
          }
          for (const o of w.fHash.query(hx, hy, aggro)) {
            if (w.friendly(f.owner, o.owner)) continue;
            const d = Math.hypot(o.x - f.x, o.y - f.y);
            if (d < bestD) { bestD = d; f.targetKind = 'f'; f.target = o.id; }
          }
          if (f.order !== 'move') for (const m of w.mHash.query(hx, hy, aggro)) {
            const d = Math.hypot(m.x - f.x, m.y - f.y);
            if (d < bestD) { bestD = d; f.targetKind = 'm'; f.target = m.id; }
          }
        }
        // marching armies (and rams) assault enemy buildings
        if (!f.targetKind && (f.order === 'move' || def.siege)) {
          let bd = def.siege ? 420 : 300;
          for (const b of w.buildingsInRect(hx - bd, hy - bd, hx + bd, hy + bd)) {
            if (b.collapseAt || w.friendly(f.owner, b.owner) || b.owner === 0) continue;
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
      [f.x, f.y] = moveCircle(f.x, f.y, 12, dx / d * step, dy / d * step, w.blockFor(f.owner));
      if (!has) f.angle = Math.atan2(dy, dx);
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
