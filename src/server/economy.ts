// Economy, power grid, upkeep, rankings and the anti-tyrant systems that
// keep the richest player in check.
import { TILE } from '../shared/constants';
import {
  RES, emptyRes, buildingValue, levelMult, netWorthValue, CLASS_BY_ID, Res, UNITS, UNIT_CART, keepTrickle,
} from '../shared/defs';
import { REGION_TYPES, regionTypeAt } from '../shared/terrain';
import { mods, outpostHub, stockGoods } from './army';
import type { World } from './world';
import type { Account } from './types';
import { relicBonus } from './relics';
import { TRIBUTE_BONUS } from './castles';
import { questTick } from './quests';

/** Global pace of the economy (production and upkeep). 1 = fast; default 0.5 for a slower, more strategic pace. */
export const ECONOMY_SPEED = Math.max(0.05, Math.min(10, Number(process.env.ECONOMY_SPEED) || 0.5));
// AI lords fight as well as ever but grow slower: their income and XP are scaled by this (env BOT_PACE).
export const BOT_PACE = Math.max(0.05, Math.min(1, Number(process.env.BOT_PACE) || 0.4));

const BASE_CAPS: Res = { gold: 1000, wood: 300, stone: 300, food: 300, iron: 150, crystal: 80 };

export function upkeepFor(n: number): number {
  return n > 0 ? 0.03 * Math.pow(n, 1.45) : 0;
}

/** Diminishing returns on income as wealth grows. */
export function wealthDamping(nw: number): number {
  return 1 / Math.sqrt(1 + nw / 60000);
}

/**
 * While the server was asleep (no players online) the world was paused. On wake-up, every empire
 * receives what it would have produced in that time — up to 12 hours, and never beyond its storage.
 * Call after one economyTick so incomes and storage caps are known.
 */
export function offlineCatchup(w: World, secs: number): number {
  secs = Math.min(Math.max(0, secs), 12 * 3600);
  if (secs < 60) return 0;
  for (const acc of w.accounts.values()) {
    const rt = acc.rt;
    for (const k of RES) {
      const inc = rt.income[k] || 0;
      if (!inc) continue;
      const cap = Math.max(acc.res[k], rt.caps[k] ?? Infinity);
      acc.res[k] = Math.max(0, Math.min(cap, acc.res[k] + inc * secs));
    }
  }
  return secs;
}

export function economyTick(w: World) {
  const t = w.time;
  const unitPop = new Map<number, number>(), unitFood = new Map<number, number>();
  for (const f of w.footmen.values()) {
    const u = UNITS[f.utype];
    if (!u || f.utype === UNIT_CART) continue;
    unitPop.set(f.owner, (unitPop.get(f.owner) || 0) + u.pop);
    unitFood.set(f.owner, (unitFood.get(f.owner) || 0) + u.food);
  }
  for (const acc of w.accounts.values()) {
    const rt = acc.rt;
    if (acc.npc) { rt.vis = []; rt.eff = 1; continue; }
    const m = mods(acc);
    const caps = { ...BASE_CAPS };
    const income = emptyRes();
    let prodPow = 0, cons = 0, smith = 0, nBld = 0, bldValue = 0, housing = 0, workers = 0;

    for (const id of rt.bids) {
      const b = w.buildings.get(id);
      if (!b) continue;
      const def = b.def;
      bldValue += buildingValue(def, b.level);
      nBld += def.id === 'wall' || def.id === 'gate' ? 0.1 : 1;
      if (def.storage) for (const k of RES) caps[k] += (def.storage[k] || 0) * levelMult(b.level) * m.storage;
      if (b.buildEnd || b.collapseAt) continue;
      if (def.housing) housing += def.housing * levelMult(b.level);
      if (def.workers) workers += def.workers;
      if (b.disabledUntil > t) continue;
      if (def.power > 0) {
        let p = def.power;
        if (def.rule === 'wind') p *= b.yieldN;
        else if (def.rule === 'water') p += b.yieldN;
        prodPow += p * levelMult(b.level);
      } else if (def.power < 0) {
        cons += -def.power * (1 + 0.25 * (b.level - 1));
      }
      if (def.id === 'blacksmith') smith = Math.max(smith, b.level);
    }
    housing = Math.floor(housing * m.housing);
    const soldiers = unitPop.get(acc.id) || 0;
    // soldiers get beds first; whoever is left works the buildings
    const staff = workers > 0 ? Math.max(0, Math.min(1, (housing - soldiers) / workers)) : 1;
    prodPow *= m.power * (workers > 0 ? 0.5 + 0.5 * staff : 1);
    if (rt.blackoutUntil > t) prodPow = 0;
    const eff = cons > 0 ? Math.min(1, prodPow / cons) : 1;

    let mult = (1 + CLASS_BY_ID[acc.cls].income) * wealthDamping(rt.nw) * ECONOMY_SPEED * m.all * (acc.bot ? BOT_PACE : 1);
    if (w.revolt && w.revolt.target === acc.id) mult *= 0.75;
    if ((acc.tributeUntil || 0) > t) mult *= 1 + TRIBUTE_BONUS;
    const goldRelic = 1 + relicBonus(acc).gold;
    const direct = emptyRes();
    for (const id of rt.bids) {
      const b = w.buildings.get(id);
      if (!b || !b.def.prod || b.buildEnd || b.collapseAt || b.disabledUntil > t) continue;
      const def = b.def;
      let f = levelMult(b.level) * (def.power < 0 ? eff : 1) * (def.workers ? staff : 1) * mult;
      if (def.rule && def.rule !== 'farm' && def.rule !== 'wind') f *= b.yieldN;
      const reg = REGION_TYPES[regionTypeAt(b.tx + (def.w >> 1), b.ty + (def.h >> 1), w.seed)];
      const prod = def.prod!;
      const out = emptyRes();
      for (const k of RES) {
        if (!prod[k]) continue;
        let v = prod[k]! * f * (reg.prod[k] || 1);
        if (k === 'gold') v *= m.gold * goldRelic;
        if (k === 'crystal') v *= m.crystal;
        out[k] = v;
        income[k] += v;
      }
      const hub = outpostHub(w, acc, b);
      if (hub) stockGoods(w, acc, hub, out);
      else for (const k of RES) direct[k] += out[k];
    }
    // the Keep's peddlers slowly bring in whatever the empire can't make itself (e.g. crystal far from the Crystal Wastes)
    if (rt.keep && !rt.keep.buildEnd) {
      for (const k of RES) {
        if (income[k] > 0) continue;
        const v = keepTrickle(k, rt.keep.level) * ECONOMY_SPEED * m.all * (acc.bot ? BOT_PACE : 1);
        if (v > 0) { direct[k] += v; income[k] += v; }
      }
    }
    const online = w.players.has(acc.id);
    if (online) { direct.gold += ECONOMY_SPEED; income.gold += ECONOMY_SPEED; } // the steady trickle every citizen earns while present

    const upkeep = upkeepFor(nBld) * ECONOMY_SPEED * m.upkeep;
    for (const k of RES) {
      if (direct[k] > 0 && acc.res[k] < caps[k]) acc.res[k] = Math.min(caps[k], acc.res[k] + direct[k]);
    }
    acc.res.gold -= upkeep;
    if (acc.res.gold < 0) {
      acc.res.gold = 0;
      // disrepair: buildings crumble when upkeep can't be paid
      for (const id of rt.bids) {
        const b = w.buildings.get(id);
        if (b && !b.buildEnd) b.hp -= b.maxHp * 0.004;
      }
      if (t - rt.lastAlert > 30 && online) {
        rt.lastAlert = t;
        w.toast(acc.id, '💸 You cannot pay upkeep! Your buildings are falling into disrepair.', 'bad');
      }
    }
    const food = unitFood.get(acc.id) || 0;
    rt.footmen = soldiers;
    if (food) {
      acc.res.food -= food;
      if (acc.res.food < 0) {
        acc.res.food = 0;
        for (const f of w.footmen.values()) if (f.owner === acc.id && f.utype !== UNIT_CART) f.hp -= f.maxHp * 0.03;
        if (t - rt.lastAlert > 30 && online) { rt.lastAlert = t; w.toast(acc.id, '🍖 Your army is starving! Build farms.', 'bad'); }
      }
    }

    income.gold -= upkeep;
    income.food -= food;
    rt.income = income;
    rt.upkeep = upkeep;
    rt.caps = caps;
    rt.powerProd = prodPow;
    rt.powerCons = cons;
    rt.eff = eff;
    rt.smith = smith;
    rt.pop = housing;
    rt.popUnits = soldiers;
    rt.popWork = workers;
    rt.staff = staff;
    rt.vis = w.buildingVision(acc);
    rt.bldValue = bldValue;
    rt.nw = netWorthValue(acc.res) + 0.6 * bldValue;
    for (const k of RES) if (!Number.isFinite(acc.res[k])) acc.res[k] = 0;
    if (!acc.bot && online) questTick(w, acc);
  }

  // building regeneration, footmen starvation cleanup
  for (const b of w.buildings.values()) {
    if (!b.buildEnd && !b.collapseAt && t - b.lastHit > 20 && b.hp < b.maxHp) b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.006);
    if (b.hp <= 0 && !b.collapseAt) b.collapseAt = t;
  }
  for (const f of w.footmen.values()) if (f.hp <= 0) w.footmen.delete(f.id);

  // temples heal friends nearby
  for (const b of w.buildings.values()) {
    if (b.type !== 'temple' || b.buildEnd || b.collapseAt || b.disabledUntil > t) continue;
    const owner = w.accounts.get(b.owner);
    if (!owner || owner.rt.eff < 0.3) continue;
    const [cx, cy] = w.bcenter(b);
    const heal = 3 * levelMult(b.level);
    for (const p of w.pHash.query(cx, cy, 240)) {
      if (w.friendly(b.owner, p.id) && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + heal);
    }
  }
}

export function rankingTick(w: World) {
  const t = w.time;
  const arr = [...w.accounts.values()].filter(a => !a.npc).sort((a, b) => b.rt.nw - a.rt.nw);
  const royal = [0.05, 0.03, 0.02];
  arr.forEach((a, i) => {
    a.rt.rank = i + 1;
    a.rt.royalBounty = i < 3 && a.rt.nw > 3000 ? Math.round(a.rt.nw * royal[i]) : 0;
    if (a.rt.nw > a.bestNW) a.bestNW = Math.round(a.rt.nw);
  });

  const prev = w.crownId;
  w.crownId = arr[0] && arr[0].rt.nw > 2500 ? arr[0].id : 0;
  if (w.crownId !== prev) {
    const nowA = w.accounts.get(w.crownId), prevA = w.accounts.get(prev);
    if (nowA) nowA.rt.infoVer++;
    if (prevA) prevA.rt.infoVer++;
    if (nowA) w.system(`👑 ${nowA.name} now wears the Crown of Envy. Everyone can see where they are... and there is a royal bounty on their head.`);
  }

  if (w.revolt && t >= w.revolt.until) {
    const a = w.accounts.get(w.revolt.target);
    w.system(`🕊️ The Peasant Revolt against ${a?.name || 'the tyrant'} has ended.`);
    w.revolt = null;
    w.revoltReadyAt = t + 1800;
  }
  if (!w.revolt && t >= w.revoltReadyAt && arr.length >= 3) {
    const a = arr[0], b = arr[1];
    if (a.rt.nw > 15000 && a.rt.nw > 2.5 * Math.max(1, b.rt.nw)) {
      w.revolt = { target: a.id, until: t + 600 };
      w.system(`🔥🔥 PEASANT REVOLT! ${a.name} has grown too powerful. For 10 minutes everyone deals +50% damage to them and their buildings, their income drops 25%, and their whole empire is revealed on the map!`);
    }
  }

  w.leaderboard = arr.slice(0, 10).map(a => ({
    id: a.id, name: a.name, clan: a.clan, nw: Math.round(a.rt.nw), kills: a.kills, level: a.level,
    bounty: Math.round(a.bounty + a.rt.royalBounty), color: a.color, online: w.players.has(a.id),
  }));
}

export function tradePrice(acc: Account, w: World, res: string, dir: 'buy' | 'sell'): number {
  const base: Record<string, number> = { wood: 1, stone: 1.5, food: 1, iron: 3, crystal: 8 };
  let hasMarket = false;
  for (const id of acc.rt.bids) { const b = w.buildings.get(id); if (b?.type === 'market' && !b.buildEnd) { hasMarket = true; break; } }
  const p = base[res];
  if (!p) return 0;
  return dir === 'sell' ? p * (hasMarket ? 0.8 : 0.55) : p * (hasMarket ? 1.25 : 1.6);
}

export function nearHome(w: World, acc: Account, x: number, y: number): boolean {
  if (w.isSafe(x, y)) return true;
  return w.inTerritoryOf(Math.floor(x / TILE), Math.floor(y / TILE), acc.id);
}
