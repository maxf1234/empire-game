import { TILE, DT, PLAYER_RADIUS, SAFE_RADIUS_TILES, MAX_BUILDING_LEVEL } from '../shared/constants';
import {
  BUILDING_BY_ID, BuildingDef, CLASS_BY_ID, canAfford, payCost, scaleCost, upgradeCost, buildingValue, levelMult, hpMult,
  ruleMatches, costValue, keepRadius, outpostRadius, maxOutposts, FOOTMAN, Cost, RES,
} from '../shared/defs';
import { T, TILE_INFO } from '../shared/terrain';
import { distToRect } from '../shared/physics';
import { E, BOOM } from '../shared/protocol';
import type { World } from './world';
import type { Account, Building, Source, Player, Monster, Footman } from './types';
import { explode, hurtPlayer, hurtMonster, hurtFootman, hurtBuilding, spawnProjectile, lob } from './combat';

export function buildCostMult(acc: Account): number { return 1 - CLASS_BY_ID[acc.cls].buildCost; }

export function buildingMaxHp(def: BuildingDef, level: number, acc?: Account): number {
  return Math.round(def.hp * hpMult(level) * (1 + (acc ? CLASS_BY_ID[acc.cls].buildHp : 0)));
}

export function countType(w: World, acc: Account, type: string): number {
  let n = 0;
  for (const id of acc.rt.bids) if (w.buildings.get(id)?.type === type) n++;
  return n;
}

export function computeYield(w: World, def: BuildingDef, tx: number, ty: number): number {
  if (!def.rule) return 1;
  if (def.rule === 'farm') return 1;
  if (def.rule === 'wind') {
    for (let y = 0; y < def.h; y++) for (let x = 0; x < def.w; x++)
      if (w.terrain.tile(tx + x, ty + y) === T.HILLS) return 1.5;
    return 1;
  }
  const n = w.terrain.countAround(tx, ty, def.w, def.h, def.ruleRadius || 2, raw => ruleMatches(def.rule!, raw));
  return Math.min(n, def.ruleCap || 99);
}

export function validatePlacement(w: World, acc: Account, def: BuildingDef | undefined, tx: number, ty: number): string | null {
  if (!def) return 'Unknown building';
  const keep = acc.rt.keep;
  if (def.id === 'keep') {
    if (keep) return 'You already have a Keep';
  } else {
    if (!keep) return 'Build your Keep first (it claims your territory)';
    if (def.unlock > keep.level) return `Requires Keep level ${def.unlock}`;
  }
  if (def.max && countType(w, acc, def.id) >= def.max) return `You can only have ${def.max} ${def.name}`;
  const cx = tx + def.w / 2, cy = ty + def.h / 2;
  if (Math.hypot(cx, cy) > w.R - 8) return 'Too close to the edge of the realm';
  for (let y = 0; y < def.h; y++)
    for (let x = 0; x < def.w; x++) {
      const X = tx + x, Y = ty + y;
      if (!w.terrain.buildable(X, Y)) {
        if (Math.hypot(X + 0.5, Y + 0.5) < SAFE_RADIUS_TILES + 2) return 'Cannot build in the Royal Town';
        return `Cannot build on ${TILE_INFO[w.terrain.tile(X, Y)].name}`;
      }
      if (w.occ.has(w.tkey(X, Y))) return 'Something is already built there';
      if (def.id === 'farm') {
        const t = w.terrain.tile(X, Y);
        if (t !== T.GRASS && t !== T.PLAINS) return 'Farms need grassland or plains';
      }
      if (def.id !== 'keep') {
        if (!w.inTerritoryOf(X, Y, acc.id) && !(def.id !== 'outpost' && acc.clan && w.inFriendlyTerritory(X, Y, acc)))
          return def.id === 'outpost' ? 'Outposts must stand inside your own territory (build near the border to push it outward)' : 'Must be inside your territory';
        if (w.inHostileTerritory(X, Y, acc.id)) return 'That land belongs to someone else';
      }
    }
  if (def.id === 'keep') {
    const myR = keepRadius(1);
    for (const k of w.claims) {
      const [kx, ky, kr] = w.claimOf(k);
      if (Math.hypot(cx - kx, cy - ky) < myR + kr) return `Too close to ${w.accounts.get(k.owner)?.name || 'another'}'s territory`;
    }
  }
  if (def.id === 'outpost') {
    const have = countType(w, acc, 'outpost'), cap = maxOutposts(keep!.level);
    if (have >= cap) return `Your Keep (level ${keep!.level}) can hold ${cap} outposts. Upgrade it for more.`;
    const myR = outpostRadius(1);
    for (const k of w.claims) {
      if (w.friendly(k.owner, acc.id)) continue;
      const [kx, ky, kr] = w.claimOf(k);
      if (Math.hypot(cx - kx, cy - ky) < (myR + kr) * 0.85) return `Too close to ${w.accounts.get(k.owner)?.name || 'another'}'s territory`;
    }
  }
  const rx = tx * TILE, ry = ty * TILE, rw = def.w * TILE, rh = def.h * TILE;
  for (const p of w.pHash.queryRect(rx - 40, ry - 40, rx + rw + 40, ry + rh + 40)) {
    if (distToRect(p.x, p.y, rx, ry, rw, rh) < PLAYER_RADIUS) return 'Someone is standing there';
  }
  if (def.rule && def.ruleMin) {
    const n = computeYield(w, def, tx, ty);
    if (n < def.ruleMin) {
      const need: Record<string, string> = {
        forest: 'forest tiles nearby', hills: 'hill tiles nearby', iron: 'iron ore nearby', gold: 'a gold vein nearby',
        crystal: 'crystal deposits nearby', water: 'water nearby',
      };
      return `Needs ${def.ruleMin}+ ${need[def.rule] || 'resources nearby'} (found ${n})`;
    }
  }
  if (!canAfford(acc.res, def.cost, buildCostMult(acc))) return 'Not enough resources';
  return null;
}

export function placeBuilding(w: World, acc: Account, type: string, tx: number, ty: number): string | null {
  const def = BUILDING_BY_ID[type];
  const err = validatePlacement(w, acc, def, tx, ty);
  if (err) return err;
  payCost(acc.res, def.cost, buildCostMult(acc));
  const maxHp = buildingMaxHp(def, 1, acc);
  const b: Building = {
    id: w.id(), type, def, owner: acc.id, tx, ty, level: 1, hp: maxHp * 0.15, maxHp,
    buildEnd: w.time + def.buildTime, disabledUntil: 0, yieldN: computeYield(w, def, tx, ty), fireReady: 0,
    collapseAt: 0, lastHit: -100, spawnReady: 0,
  };
  w.addBuilding(b);
  const [cx, cy] = w.bcenter(b);
  w.ev(cx, cy, [E.BUILD, def.w, def.h]);
  w.addXp(acc, 5 + costValue(def.cost) / 12);
  if (type === 'keep') {
    w.toast(acc.id, '🏰 Your Keep rises! The land around it is now your territory. Build farms, mills and towers within it.', 'good');
    w.system(`🏰 ${acc.name} has founded a new domain.`);
  }
  return null;
}

export function upgradeBuilding(w: World, acc: Account, id: number): string | null {
  const b = w.buildings.get(id);
  if (!b || b.owner !== acc.id) return 'Not your building';
  if (b.buildEnd) return 'Still under construction';
  if (b.collapseAt) return 'It is collapsing!';
  if (b.level >= MAX_BUILDING_LEVEL) return 'Already at max level';
  if (b.def.id === 'wall' || b.def.id === 'gate') {
    if (b.level >= 3) return 'Walls max out at level 3';
  }
  const keepLvl = acc.rt.keep?.level || 0;
  if (b.type !== 'keep' && b.level + 1 > keepLvl) return `Upgrade your Keep to level ${b.level + 1} first`;
  const cost = upgradeCost(b.def, b.level + 1);
  const mult = b.type === 'keep' ? 1 : buildCostMult(acc);
  if (!canAfford(acc.res, cost, mult)) return 'Not enough resources';
  payCost(acc.res, cost, mult);
  b.level++;
  const newMax = buildingMaxHp(b.def, b.level, acc);
  b.hp += newMax - b.maxHp;
  b.maxHp = newMax;
  b.buildEnd = w.time + 3 + b.level * 1.5;
  acc.rt.infoVer++;
  const [cx, cy] = w.bcenter(b);
  w.ev(cx, cy, [E.BUILD, b.def.w, b.def.h]);
  w.addXp(acc, costValue(cost) / 10);
  if (b.type === 'keep') {
    w.toast(acc.id, `🏰 Keep upgraded to level ${b.level}! Your territory grows and new buildings unlock.`, 'good');
  }
  return null;
}

export function repairCost(b: Building): Cost {
  const base = b.type === 'keep' ? { gold: 400, stone: 300, wood: 100 } : b.def.cost;
  const missing = 1 - b.hp / b.maxHp;
  return scaleCost(base, missing * 0.35 * levelMult(b.level));
}

export function repairBuilding(w: World, acc: Account, id: number): string | null {
  const b = w.buildings.get(id);
  if (!b || b.owner !== acc.id) return 'Not your building';
  if (b.collapseAt) return 'It is collapsing!';
  if (b.hp >= b.maxHp - 1) return 'Already at full health';
  if (w.time - b.lastHit < 5) return 'Cannot repair while under attack';
  const cost = repairCost(b);
  if (!canAfford(acc.res, cost)) return 'Not enough resources';
  payCost(acc.res, cost);
  b.hp = b.maxHp;
  const [cx, cy] = w.bcenter(b);
  w.ev(cx, cy, [E.BUILD, b.def.w, b.def.h]);
  return null;
}

export function demolishBuilding(w: World, acc: Account, id: number): string | null {
  const b = w.buildings.get(id);
  if (!b || b.owner !== acc.id) return 'Not your building';
  if (w.time - b.lastHit < 5) return 'Cannot demolish while under attack';
  if (b.type === 'keep') {
    wipeEmpire(w, acc);
    w.toast(acc.id, 'You abandoned your Keep. Your domain crumbles.', 'bad');
    return null;
  }
  const refund = scaleCost(b.def.cost, 0.3 * buildCostMult(acc));
  for (const k of RES) acc.res[k] += refund[k] || 0;
  destroyBuilding(w, b, null);
  return null;
}

export function destroyBuilding(w: World, b: Building, src: Source | null) {
  if (!w.buildings.has(b.id)) return;
  const collapsing = !!b.collapseAt;
  w.removeBuilding(b);
  const [cx, cy] = w.bcenter(b);
  w.ev(cx, cy, [E.BDESTROY, b.def.w, b.def.h]);
  if (b.type === 'barracks') {
    for (const f of w.footmen.values()) if (f.barracks === b.id) { w.footmen.delete(f.id); w.ev(f.x, f.y, [E.DIE, 2, f.id]); }
  }
  const owner = w.accounts.get(b.owner);
  const attacker = src && src.acc && src.acc !== b.owner ? w.accounts.get(src.acc) : undefined;
  if (attacker && !collapsing) {
    const plunder = Math.round(buildingValue(b.def, b.level) * 0.2);
    attacker.res.gold += plunder;
    attacker.destroyed++;
    w.addXp(attacker, 10 + plunder / 8);
    w.ev(cx, cy - 20, [E.COIN, plunder]);
  }
  if (b.def.explode && !collapsing && src) {
    explode(w, cx, cy, b.def.explode.r, b.def.explode.dmg, 1, src, BOOM.SHRINE);
  }
  if (b.type === 'keep' && owner && !collapsing) {
    const n = owner.rt.bids.size;
    let bonus = 0;
    if (attacker) {
      bonus = Math.round(owner.rt.bldValue * 0.1);
      attacker.res.gold += bonus;
    }
    wipeEmpire(w, owner);
    w.system(`🏰🔥 ${owner.name}'s Keep has fallen${attacker ? ` to ${attacker.name}` : ''}! ${n} buildings collapse.${bonus ? ` (+${bonus} gold plundered)` : ''}`);
    w.toast(owner.id, '🏰🔥 Your Keep was destroyed! Your empire is collapsing. Build a new Keep to start again.', 'bad');
  }
}

export function wipeEmpire(w: World, acc: Account) {
  for (const id of acc.rt.bids) {
    const b = w.buildings.get(id);
    if (b && !b.collapseAt) b.collapseAt = w.time + 0.2 + Math.random() * 2.8;
  }
  for (const f of w.footmen.values()) if (f.owner === acc.id) { f.hp = 0; w.footmen.delete(f.id); w.ev(f.x, f.y, [E.DIE, 2, f.id]); }
}

// ------------------------------------------------------------------ turrets & update
type Tgt = { k: 'p'; e: Player } | { k: 'm'; e: Monster } | { k: 'f'; e: Footman };

function findTarget(w: World, owner: number, x: number, y: number, range: number, exclude?: Set<number>): Tgt | null {
  let best: Tgt | null = null, bestD = range * range;
  for (const p of w.pHash.query(x, y, range)) {
    if (w.friendly(owner, p.id) || p.shieldUntil > w.time || p.cloakUntil > w.time || w.isSafe(p.x, p.y)) continue;
    if (exclude?.has(p.id)) continue;
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < bestD) { bestD = d; best = { k: 'p', e: p }; }
  }
  for (const f of w.fHash.query(x, y, range)) {
    if (w.friendly(owner, f.owner) || exclude?.has(f.id)) continue;
    const d = (f.x - x) ** 2 + (f.y - y) ** 2;
    if (d < bestD) { bestD = d; best = { k: 'f', e: f }; }
  }
  if (!best) for (const m of w.mHash.query(x, y, range)) {
    if (exclude?.has(m.id)) continue;
    const d = (m.x - x) ** 2 + (m.y - y) ** 2;
    if (d < bestD) { bestD = d; best = { k: 'm', e: m }; }
  }
  return best;
}

function hurtTgt(w: World, t: Tgt, dmg: number, src: Source) {
  if (t.k === 'p') hurtPlayer(w, t.e, dmg, src);
  else if (t.k === 'm') hurtMonster(w, t.e, dmg, src);
  else hurtFootman(w, t.e, dmg, src);
}

function fireTurret(w: World, b: Building, owner: Account) {
  const td = b.def.turret!;
  const [cx, cy0] = w.bcenter(b);
  const cy = cy0 - b.def.h * TILE * 0.35;
  const src: Source = { kind: 'b', acc: b.owner, id: b.id };
  const dmg = td.dmg * levelMult(b.level) * (1 + CLASS_BY_ID[owner.cls].turret);
  const range = td.range * (1 + 0.04 * (b.level - 1));
  if (td.siege) {
    let best: Building | null = null, bestD = range;
    for (const o of w.buildingsInRect(cx - range, cy - range, cx + range, cy + range)) {
      if (w.friendly(b.owner, o.owner) || o.collapseAt) continue;
      const [ox, oy] = w.bcenter(o);
      const d = Math.hypot(ox - cx, oy - cy);
      if (d < bestD) { bestD = d; best = o; }
    }
    if (!best) return false;
    const [tx, ty] = w.bcenter(best);
    lob(w, cx, cy, tx, ty, 380, 'boulder', dmg, td.splash || 40, src, { siege: true, bld: 1 });
    return true;
  }
  const t = findTarget(w, b.owner, cx, cy0, range);
  if (!t) return false;
  if (td.proj === 'lightning') {
    const pts: number[] = [Math.round(cx), Math.round(cy)];
    const hit = new Set<number>();
    let cur: Tgt | null = t;
    let n = td.chain || 1, d = dmg;
    while (cur && n-- > 0) {
      hit.add(cur.e.id);
      pts.push(Math.round(cur.e.x), Math.round(cur.e.y));
      hurtTgt(w, cur, d, src);
      d *= 0.8;
      cur = findTarget(w, b.owner, cur.e.x, cur.e.y, 170, hit);
    }
    w.ev(cx, cy, [E.LIGHTNING, ...pts]);
    return true;
  }
  if (td.proj === 'cannon') {
    lob(w, cx, cy, t.e.x, t.e.y, 560, 'cannon', dmg, td.splash || 60, src, { bld: 0.5 });
    return true;
  }
  const a = Math.atan2(t.e.y - cy, t.e.x - cx);
  spawnProjectile(w, cx, cy, a, 820, range + 60, td.proj, dmg, src, { bld: 0.3 });
  return true;
}

export function updateBuildings(w: World) {
  const t = w.time;
  for (const b of w.buildings.values()) {
    if (b.collapseAt) {
      if (t >= b.collapseAt) destroyBuilding(w, b, null);
      continue;
    }
    if (b.buildEnd) {
      if (b.level === 1) b.hp = Math.min(b.maxHp, b.hp + (b.maxHp * 0.85 / b.def.buildTime) * DT);
      if (t >= b.buildEnd) b.buildEnd = 0;
      continue;
    }
    if (b.disabledUntil > t) continue;
    const owner = w.accounts.get(b.owner);
    if (!owner) continue;
    if (b.def.turret && t >= b.fireReady) {
      const eff = b.def.power < 0 ? owner.rt.eff : 1;
      if (eff < 0.15) { b.fireReady = t + 1; continue; }
      if (fireTurret(w, b, owner)) b.fireReady = t + b.def.turret.rate / Math.min(1, eff) / (1 + 0.08 * (b.level - 1));
      else b.fireReady = t + 0.35;
    }
    if (b.type === 'barracks' && t >= b.spawnReady) {
      b.spawnReady = t + 12;
      if (owner.rt.eff < 0.25 || owner.res.food < 5) continue;
      let n = 0;
      for (const f of w.footmen.values()) if (f.barracks === b.id) n++;
      if (n < 1 + b.level) {
        const [cx, cy] = w.bcenter(b);
        const f: Footman = {
          id: w.id(), owner: b.owner, barracks: b.id, x: cx, y: cy + b.def.h * TILE / 2 + 16, angle: Math.PI / 2,
          hp: FOOTMAN.hp * levelMult(b.level) * 0.8, maxHp: FOOTMAN.hp * levelMult(b.level) * 0.8, targetKind: '', target: 0,
          attackReady: 0, nextThink: 0, slowUntil: 0, swingT: -10,
        };
        w.footmen.set(f.id, f);
      }
    }
  }
  // meteors
  for (let i = w.meteors.length - 1; i >= 0; i--) {
    const m = w.meteors[i];
    if (t >= m.at) {
      w.meteors.splice(i, 1);
      explode(w, m.x, m.y, 125, m.dmg, 2, m.src, BOOM.METEOR);
    }
  }
}

export function isWall(b: Building) { return b.type === 'wall' || b.type === 'gate'; }
export { hurtBuilding };
