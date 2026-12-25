// AI lords that inhabit the realm so it never feels empty. They settle,
// build economies, hunt monsters, defend their land and raid rivals.
import { TILE, PLAYER_RADIUS, SAFE_RADIUS_TILES, STYLE_IDS } from '../shared/constants';
import {
  BUILDING_BY_ID, CLASSES, WEAPON_BY_ID, WEAPONS, ARMORS, ARMOR_BY_ID, ABILITY_BY_ID, canAfford, upgradeCost,
  keepRadius, PLAYER_COLORS, RES, forgeCost, TECH_TIERS, TECHS, UNIT_BY_ID,
} from '../shared/defs';
import { trainUnit, armySize, chooseTech, armyOrder, soldiersOf } from './army';
import type { World } from './world';
import type { Player, BotBrain, Account, Building } from './types';
import { validatePlacement, placeBuilding, upgradeBuilding, repairBuilding, countType, computeYield } from './buildings';
import { buy, switchWeapon, trade, forgeWeapon } from './shop';
import { useAbility } from './abilities';
import { usePotion } from './combat';

const FIRST = ['Aldric', 'Brienne', 'Cedric', 'Darian', 'Elowen', 'Fenwick', 'Gwendolyn', 'Harald', 'Isolde', 'Jorah', 'Kestrel',
  'Leofric', 'Merewyn', 'Osric', 'Percival', 'Rowena', 'Sigrid', 'Tristan', 'Ulric', 'Wynne', 'Ysolde', 'Godric', 'Morwen', 'Bors'];
const TITLE = ['Sir', 'Lady', 'Lord', 'Baron', 'Dame', 'Count', 'Duke', 'Earl'];

// Build plan: [type, desired count]. Bots walk this list and build the first unmet, affordable item.
export const PLAN: [string, number][] = [
  ['house', 1], ['farm', 1], ['lumbermill', 1], ['windmill', 1], ['house', 2], ['quarry', 1], ['archertower', 1], ['farm', 2],
  ['goldmine', 1], ['house', 3], ['warehouse', 1], ['treasury', 1], ['outpost', 1], ['house', 4], ['windmill', 2], ['market', 1], ['lumbermill', 2], ['archertower', 2], ['ironmine', 1],
  ['blacksmith', 1], ['watermill', 1], ['barracks', 1], ['windmill', 3], ['cannontower', 1], ['quarry', 2],
  ['temple', 1], ['outpost', 2], ['goldmine', 2], ['crystalmine', 1], ['manashrine', 1], ['magetower', 1], ['treasury', 2],
  ['archertower', 4], ['cannontower', 2], ['trebuchet', 1], ['farm', 4], ['market', 2], ['watchtower', 2],
];

export function ensureBots(w: World, count: number) {
  const bots = [...w.accounts.values()].filter(a => a.bot);
  // older bots predate styles: give each a fixed one so the realm shows its variety
  for (const a of bots) if (!a.style) a.style = STYLE_IDS[(a.id * 3 + 1) % STYLE_IDS.length];
  let i = bots.length;
  while (bots.length < count) {
    let name = '';
    for (let tries = 0; tries < 50; tries++) {
      name = `${TITLE[Math.floor(Math.random() * TITLE.length)]} ${FIRST[Math.floor(Math.random() * FIRST.length)]}`;
      if (!w.byName.has(name.toLowerCase())) break;
    }
    if (w.byName.has(name.toLowerCase())) name += ` ${i}`;
    const cls = CLASSES[Math.floor(Math.random() * CLASSES.length)].id;
    const acc = w.createAccount(name, '', '', '', cls, PLAYER_COLORS[(i * 7 + 3) % PLAYER_COLORS.length], true);
    acc.shieldLeft = 0;
    acc.style = STYLE_IDS[(i * 3 + 1) % STYLE_IDS.length];
    bots.push(acc);
    i++;
  }
  for (const acc of bots) spawnBot(w, acc);
}

export function spawnBot(w: World, acc: Account) {
  const p = w.spawnPlayer(acc, null);
  if (!p.bot) {
    p.bot = {
      nextThink: 0, goalX: p.x, goalY: p.y, mode: 'settle', target: 0, targetKind: '',
      aggression: 0.25 + ((acc.id * 37) % 50) / 100, buildOrder: 0,
    };
  }
  return p;
}

export function findSite(w: World, acc: Account, type: string): [number, number] | null {
  const def = BUILDING_BY_ID[type];
  const keep = acc.rt.keep;
  let best: [number, number] | null = null, bestY = -1;
  const tries = def.rule && def.ruleMin ? 60 : 25;
  for (let i = 0; i < tries; i++) {
    let tx: number, ty: number;
    if (type === 'keep') {
      const a = Math.random() * Math.PI * 2;
      const r = (SAFE_RADIUS_TILES + 20) + Math.random() * (w.R * 0.75 - SAFE_RADIUS_TILES - 20);
      tx = Math.floor(Math.cos(a) * r); ty = Math.floor(Math.sin(a) * r);
    } else {
      if (!keep) return null;
      const R = keepRadius(keep.level) - 1.5;
      const a = Math.random() * Math.PI * 2, r = 2.5 + Math.random() * (R - 2.5);
      // defensive structures toward the edge, economy toward the middle
      const rr = def.cat === 'defense' ? R - 1 - Math.random() * 2 : r;
      tx = Math.floor(keep.tx + 1.5 + Math.cos(a) * rr - def.w / 2);
      ty = Math.floor(keep.ty + 1.5 + Math.sin(a) * rr - def.h / 2);
    }
    if (validatePlacement(w, acc, def, tx, ty)) continue;
    const y = computeYield(w, def, tx, ty);
    if (y > bestY) { bestY = y; best = [tx, ty]; }
    if (!def.rule || def.rule === 'farm' || def.rule === 'wind') break;
  }
  return best;
}

function manageEconomy(w: World, p: Player, b: BotBrain) {
  const acc = p.acc;
  const keep = acc.rt.keep;
  if (!keep) return;
  // repair damaged buildings
  for (const id of acc.rt.bids) {
    const bd = w.buildings.get(id);
    if (bd && bd.hp < bd.maxHp * 0.6 && w.time - bd.lastHit > 6) repairBuilding(w, acc, id);
  }
  // power first
  if (acc.rt.eff < 1 && acc.rt.powerCons > 0) {
    const t = Math.random() < 0.5 && keep.level >= 3 && canAfford(acc.res, BUILDING_BY_ID.manashrine.cost) ? 'manashrine' : 'windmill';
    let type = t;
    let site = findSite(w, acc, t);
    if (!site) { type = 'watermill'; site = findSite(w, acc, type); }
    if (site) { placeBuilding(w, acc, type, site[0], site[1]); return; }
  }
  // housing: keep everyone employed
  if (acc.rt.staff < 0.95 && countType(w, acc, 'house') < 14 && canAfford(acc.res, BUILDING_BY_ID.house.cost)) {
    const site = findSite(w, acc, 'house');
    if (site) { placeBuilding(w, acc, 'house', site[0], site[1]); return; }
  }
  // doctrines
  for (let tier = 0; tier < TECH_TIERS.length; tier++) {
    if (acc.techs[tier] || keep.level < TECH_TIERS[tier].keep || !canAfford(acc.res, TECH_TIERS[tier].cost, 1.5)) continue;
    const opts = TECHS.filter(x => x.tier === tier);
    chooseTech(w, acc, opts[(acc.id + tier) % opts.length].id);
    break;
  }
  // army
  for (const id of acc.rt.bids) {
    const bk = w.buildings.get(id);
    if (!bk || bk.type !== 'barracks' || (bk.queue && bk.queue.length >= 2)) continue;
    const a = armySize(w, acc);
    if (a.units + a.queued >= a.cap || acc.rt.pop - acc.rt.popUnits < acc.rt.popWork * 0.6) continue;
    const unit = bk.level >= 2 && Math.random() < 0.3 ? 'knight' : Math.random() < 0.5 ? 'archer' : 'spearman';
    if (canAfford(acc.res, UNIT_BY_ID[unit].cost, 1.5)) trainUnit(w, acc, bk.id, unit);
  }
  // keep upgrade
  if (keep.level < 5 && canAfford(acc.res, upgradeCost(BUILDING_BY_ID.keep, keep.level + 1)) && acc.rt.bids.size > 5 + keep.level * 3) {
    upgradeBuilding(w, acc, keep.id);
    return;
  }
  for (const [type, n] of PLAN) {
    const def = BUILDING_BY_ID[type];
    if (def.unlock > keep.level) continue;
    if (countType(w, acc, type) >= n) continue;
    if (!canAfford(acc.res, def.cost)) { if (Math.random() < 0.7) return; continue; }
    const site = findSite(w, acc, type);
    if (site) { placeBuilding(w, acc, type, site[0], site[1]); return; }
  }
  // upgrade something random when rich
  if (acc.res.gold > 1500) {
    const ids = [...acc.rt.bids];
    const pick = w.buildings.get(ids[Math.floor(Math.random() * ids.length)]);
    if (pick && pick.type !== 'wall') upgradeBuilding(w, acc, pick.id);
  }
  // sell overflow
  for (const k of RES) {
    if (k === 'gold') continue;
    if (acc.res[k] > acc.rt.caps[k] * 0.95) trade(w, acc, k, Math.floor(acc.res[k] * 0.3), 'sell');
  }
}

function shopping(w: World, p: Player) {
  const acc = p.acc;
  for (const wd of WEAPONS) {
    if (!acc.weapons.includes(wd.id) && acc.level >= wd.level && canAfford(acc.res, wd.cost, 2.5)) {
      if (wd.smith) { if (acc.rt.smith >= wd.smith) forgeWeapon(w, acc, 'craft', wd.id); }
      else buy(w, acc, 'weapon', wd.id);
      break;
    }
  }
  // equip strongest weapon by dps
  let best = acc.weapon, bestDps = 0;
  for (const id of acc.weapons) { const wd = WEAPON_BY_ID[id]; const dps = wd.dmg / wd.rate; if (dps > bestDps) { bestDps = dps; best = id; } }
  if (best !== acc.weapon) switchWeapon(w, acc, best);
  const lvl = acc.forge[acc.weapon] || 0;
  if (lvl < acc.rt.smith && canAfford(acc.res, forgeCost(WEAPON_BY_ID[acc.weapon], lvl + 1), 3)) forgeWeapon(w, acc, 'temper', acc.weapon);
  const ai = ARMORS.indexOf(ARMOR_BY_ID[acc.armor]);
  const next = ARMORS[ai + 1];
  if (next && acc.level >= next.level && canAfford(acc.res, next.cost, 2)) buy(w, acc, 'armor', next.id);
  for (const ab of ['heal', 'fireball', 'ironskin', 'frostnova', 'warcry']) {
    const d = ABILITY_BY_ID[ab];
    if (!acc.abilities.includes(ab) && acc.level >= d.level && canAfford(acc.res, d.cost, 3)) { buy(w, acc, 'ability', ab); break; }
  }
  if (acc.potions < 3 && acc.res.gold > 300) buy(w, acc, 'potion', undefined, 3);
}

function slotOf(acc: Account, id: string) { return acc.slots.indexOf(id); }

export function updateBots(w: World) {
  const t = w.time;
  // bots only play while a real person is in the realm; otherwise they stand idle
  const active = w.humansOnline();
  for (const p of w.players.values()) {
    const b = p.bot;
    if (!b || !p.alive) continue;
    if (!active) { p.mx = 0; p.my = 0; p.firing = false; continue; }
    const acc = p.acc;
    if (t >= b.nextThink) {
      b.nextThink = t + 0.4 + Math.random() * 0.3;
      think(w, p, b);
    }
    // continuous steering
    let gx = b.goalX, gy = b.goalY;
    let tx = 0, ty = 0, hasT = false, range = 60;
    const wd = WEAPON_BY_ID[acc.weapon];
    range = wd.kind === 'melee' ? wd.range * 0.8 : wd.range * 0.6;
    if (b.targetKind === 'p') { const q = w.players.get(b.target); if (q && q.alive) { tx = q.x; ty = q.y; hasT = true; } }
    else if (b.targetKind === 'm') { const m = w.monsters.get(b.target); if (m) { tx = m.x; ty = m.y; hasT = true; range += m.def.r; } }
    else if (b.targetKind === 'b') {
      const bd = w.buildings.get(b.target);
      if (bd) { [tx, ty] = w.bcenter(bd); hasT = true; range += bd.def.w * TILE / 2; }
    }
    if (hasT && b.mode !== 'flee') {
      p.angle = Math.atan2(ty - p.y, tx - p.x);
      const d = Math.hypot(tx - p.x, ty - p.y);
      if (d > range) { gx = tx; gy = ty; } else { gx = p.x; gy = p.y; }
      p.firing = d < range + 30;
      // strafe a bit when ranged
      if (wd.kind === 'ranged' && d < range) {
        const s = Math.sin(t * 1.3 + p.id) > 0 ? 1 : -1;
        gx = p.x - Math.sin(p.angle) * 40 * s; gy = p.y + Math.cos(p.angle) * 40 * s;
      }
    } else p.firing = false;
    const dx = gx - p.x, dy = gy - p.y, d = Math.hypot(dx, dy);
    if (d > 6) { p.mx = dx / d; p.my = dy / d; if (!hasT) p.angle = Math.atan2(dy, dx); }
    else { p.mx = 0; p.my = 0; }
    // unstick
    const stuckKey = (p as Player & { _lx?: number; _ly?: number; _st?: number });
    if (d > 6 && stuckKey._lx !== undefined && Math.hypot(p.x - stuckKey._lx, p.y - (stuckKey._ly || 0)) < 0.5) {
      stuckKey._st = (stuckKey._st || 0) + 1;
      if (stuckKey._st > 10) {
        const a = Math.random() * Math.PI * 2;
        b.goalX = p.x + Math.cos(a) * 150; b.goalY = p.y + Math.sin(a) * 150;
        b.targetKind = ''; stuckKey._st = 0;
      }
    } else stuckKey._st = 0;
    stuckKey._lx = p.x; stuckKey._ly = p.y;
  }
}

function think(w: World, p: Player, b: BotBrain) {
  const acc = p.acc;
  const t = w.time;
  const hpf = p.hp / p.maxHp;
  if (Math.random() < 0.08) shopping(w, p);

  // survival
  if (hpf < 0.35) {
    if (acc.potions > 0) usePotion(w, p);
    const hs = slotOf(acc, 'heal'); if (hs >= 0) useAbility(w, p, hs, p.x, p.y);
    if (hpf < 0.25) {
      b.mode = 'flee'; b.targetKind = '';
      const rs = slotOf(acc, 'recall');
      if (rs >= 0) useAbility(w, p, rs, p.x, p.y);
      const k = acc.rt.keep;
      if (k) { b.goalX = (k.tx + 1.5) * TILE; b.goalY = (k.ty + 4) * TILE; } else { b.goalX = 0; b.goalY = 0; }
      return;
    }
  }
  if (b.mode === 'flee' && hpf > 0.7) b.mode = 'hunt';

  // settle
  if (!acc.rt.keep) {
    b.mode = 'settle';
    if (b.target && b.targetKind === '' && Math.hypot(p.x - b.goalX, p.y - b.goalY) < 100) {
      const tx = Math.floor(b.goalX / TILE - 1.5), ty = Math.floor(b.goalY / TILE - 4.5);
      if (!placeBuilding(w, acc, 'keep', tx, ty)) { b.target = 0; return; }
      b.target = 0;
    }
    if (!b.target || Math.random() < 0.02) {
      const site = findSite(w, acc, 'keep');
      if (site) { b.goalX = (site[0] + 1.5) * TILE; b.goalY = (site[1] + 4.5) * TILE; b.target = 1; b.targetKind = ''; }
    }
    // fight monsters that attack us on the way
    engageNearby(w, p, b, 220, false);
    return;
  }

  if (Math.random() < 0.35) manageEconomy(w, p, b);

  const keep = acc.rt.keep;
  const [kx, ky] = w.bcenter(keep);
  // defend home if attacked recently
  if (t - acc.rt.lastAlert < 15) {
    const intr = nearestHostilePlayer(w, p, kx, ky, keepRadius(keep.level) * TILE + 200);
    if (intr) { b.mode = 'fight'; b.targetKind = 'p'; b.target = intr.id; return; }
  }
  if (engageNearby(w, p, b, 420, true)) return;

  // occasionally raid a neighbor's buildings
  if (b.mode !== 'raid' && Math.random() < 0.004 * b.aggression && acc.level >= 6) {
    let best: Building | null = null, bestD = 2600;
    for (const k of w.keeps) {
      if (w.friendly(k.owner, acc.id)) continue;
      const o = w.accounts.get(k.owner)!;
      if (o.rt.nw > acc.rt.nw * 1.6 && !(w.revolt && w.revolt.target === o.id)) continue;
      const [x, y] = w.bcenter(k);
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < bestD) { bestD = d; best = k; }
    }
    if (best) { b.mode = 'raid'; b.targetKind = 'b'; b.target = best.id; if (soldiersOf(w, acc.id).length) armyOrder(w, acc, 'follow', 0, 0); w.toast(best.owner, `⚔️ ${acc.name} is marching on your lands!`, 'bad'); return; }
  }
  if (b.mode === 'raid') {
    const tb = w.buildings.get(b.target);
    if (tb && hpf > 0.4) {
      // pick nearest enemy building around the raid target
      const [x, y] = w.bcenter(tb);
      let near: Building = tb, nd = Math.hypot(x - p.x, y - p.y);
      for (const o of w.buildingsInRect(p.x - 300, p.y - 300, p.x + 300, p.y + 300)) {
        if (w.friendly(o.owner, acc.id)) continue;
        const [ox, oy] = w.bcenter(o);
        const d = Math.hypot(ox - p.x, oy - p.y);
        if (d < nd) { nd = d; near = o; }
      }
      b.targetKind = 'b'; b.target = near.id;
      return;
    }
    b.mode = 'hunt'; b.targetKind = '';
    const army = soldiersOf(w, acc.id);
    if (army.length && army[0].order !== 'guard') armyOrder(w, acc, 'guard', 0, 0);
  }

  // hunt monsters around home
  b.mode = 'hunt';
  if (b.targetKind === 'm' && w.monsters.has(b.target)) return;
  let bestM = 0, bd = 900;
  for (const m of w.mHash.query(p.x, p.y, 900)) {
    if (m.def.hp * m.mult > p.hp * 2.2) continue;
    const d = Math.hypot(m.x - p.x, m.y - p.y);
    if (d < bd) { bd = d; bestM = m.id; }
  }
  if (bestM) { b.targetKind = 'm'; b.target = bestM; return; }
  b.targetKind = '';
  if (Math.hypot(p.x - b.goalX, p.y - b.goalY) < 40 || Math.random() < 0.05) {
    const a = Math.random() * Math.PI * 2, r = (keepRadius(keep.level) + 4 + Math.random() * 18) * TILE;
    b.goalX = kx + Math.cos(a) * r; b.goalY = ky + Math.sin(a) * r;
  }
}

function nearestHostilePlayer(w: World, p: Player, x: number, y: number, r: number): Player | null {
  let best: Player | null = null, bd = r;
  for (const q of w.pHash.query(x, y, r)) {
    if (q.id === p.id || w.friendly(p.id, q.id) || q.shieldUntil > w.time || q.cloakUntil > w.time || w.isSafe(q.x, q.y)) continue;
    const d = Math.hypot(q.x - x, q.y - y);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

function engageNearby(w: World, p: Player, b: BotBrain, r: number, players: boolean): boolean {
  const acc = p.acc;
  const t = w.time;
  if (players) {
    const q = nearestHostilePlayer(w, p, p.x, p.y, r);
    if (q) {
      const theirTerritory = q.acc.rt.keep && w.inTerritoryOf(Math.floor(q.x / TILE), Math.floor(q.y / TILE), q.id);
      const inMine = w.inTerritoryOf(Math.floor(q.x / TILE), Math.floor(q.y / TILE), acc.id);
      const provoked = p.lastHitBy === q.id && t - p.lastHitTime < 10;
      const brave = q.bot ? Math.random() < b.aggression : Math.random() < b.aggression * 0.35;
      if (provoked || inMine || (!theirTerritory && brave && p.hp > q.hp)) {
        b.mode = 'fight'; b.targetKind = 'p'; b.target = q.id;
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        const fs = slotOf(acc, 'fireball'); if (fs >= 0 && d < 500 && Math.random() < 0.4) useAbility(w, p, fs, q.x, q.y);
        const ns = slotOf(acc, 'frostnova'); if (ns >= 0 && d < 130) useAbility(w, p, ns, p.x, p.y);
        const is = slotOf(acc, 'ironskin'); if (is >= 0 && p.hp < p.maxHp * 0.6) useAbility(w, p, is, p.x, p.y);
        const ds = slotOf(acc, 'dash'); if (ds >= 0 && d > 260 && d < 420 && Math.random() < 0.3) useAbility(w, p, ds, q.x, q.y);
        return true;
      }
    }
  }
  if (p.lastHitTime > t - 3) {
    for (const m of w.mHash.query(p.x, p.y, r)) {
      if (m.targetKind === 'p' && m.target === p.id) { b.targetKind = 'm'; b.target = m.id; return true; }
    }
  }
  if (b.targetKind === 'p') {
    const q = w.players.get(b.target);
    if (!q || !q.alive || q.shieldUntil > t || w.isSafe(q.x, q.y) || Math.hypot(q.x - p.x, q.y - p.y) > 700) b.targetKind = '';
    else return true;
  }
  return false;
}

export { PLAYER_RADIUS };
