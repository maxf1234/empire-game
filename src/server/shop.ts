import { TILE } from '../shared/constants';
import {
  WEAPON_BY_ID, FORGE_MAX, FORGE_NAMES, forgeCost, forgeMats, MATERIALS, ARMOR_BY_ID, ABILITY_BY_ID, CONSUMABLES, canAfford, payCost, RES, ResName, ARMORS,
} from '../shared/defs';
import type { World } from './world';
import type { Account } from './types';
import { nearHome, tradePrice } from './economy';

function shopAllowed(w: World, acc: Account): boolean {
  const p = w.players.get(acc.id);
  if (!p) return false;
  if (acc.bot) return true;
  return nearHome(w, acc, p.x, p.y);
}

export function buy(w: World, acc: Account, kind: string, id?: string, n = 1): string | null {
  if (!shopAllowed(w, acc)) return 'You can only shop in the Royal Town or inside your own territory';
  n = Math.max(1, Math.min(10, Math.floor(n) || 1));
  switch (kind) {
    case 'weapon': {
      const wd = WEAPON_BY_ID[id || ''];
      if (!wd) return 'Unknown weapon';
      if (acc.weapons.includes(wd.id)) return 'Already owned';
      if (wd.smith) return `The ${wd.name} must be forged at your Blacksmith`;
      if (acc.level < wd.level) return `Requires level ${wd.level}`;
      if (!canAfford(acc.res, wd.cost)) return 'Not enough resources';
      payCost(acc.res, wd.cost);
      acc.weapons.push(wd.id);
      acc.weapon = wd.id;
      acc.rt.infoVer++;
      return null;
    }
    case 'armor': {
      const ad = ARMOR_BY_ID[id || ''];
      if (!ad || ad.id === 'none') return 'Unknown armor';
      if (ARMORS.indexOf(ad) <= ARMORS.indexOf(ARMOR_BY_ID[acc.armor])) return 'You already have better armor';
      if (acc.level < ad.level) return `Requires level ${ad.level}`;
      if (!canAfford(acc.res, ad.cost)) return 'Not enough resources';
      payCost(acc.res, ad.cost);
      acc.armor = ad.id;
      acc.rt.infoVer++;
      const p = w.players.get(acc.id);
      if (p) { const old = p.maxHp; p.maxHp = w.maxHp(acc); p.hp += p.maxHp - old; }
      return null;
    }
    case 'ability': {
      const ab = ABILITY_BY_ID[id || ''];
      if (!ab) return 'Unknown ability';
      if (acc.abilities.includes(ab.id)) return 'Already learned';
      if (acc.level < ab.level) return `Requires level ${ab.level}`;
      if (!canAfford(acc.res, ab.cost)) return 'Not enough resources';
      payCost(acc.res, ab.cost);
      acc.abilities.push(ab.id);
      const free = acc.slots.indexOf(null);
      if (free >= 0) acc.slots[free] = ab.id;
      return null;
    }
    case 'potion':
    case 'bomb': {
      const c = CONSUMABLES[kind];
      const have = kind === 'potion' ? acc.potions : acc.bombs;
      n = Math.min(n, c.max - have);
      if (n <= 0) return `You can carry at most ${c.max}`;
      if (!canAfford(acc.res, c.cost, n)) return 'Not enough resources';
      payCost(acc.res, c.cost, n);
      if (kind === 'potion') acc.potions += n; else acc.bombs += n;
      return null;
    }
  }
  return 'Unknown item';
}

export function equip(acc: Account, slot: number, id: string): string | null {
  if (!(slot >= 0 && slot < 4)) return 'Bad slot';
  if (id && !acc.abilities.includes(id)) return 'Ability not learned';
  const prev = acc.slots.indexOf(id);
  if (prev >= 0) acc.slots[prev] = acc.slots[slot];
  acc.slots[slot] = id || null;
  return null;
}

export function switchWeapon(w: World, acc: Account, id: string) {
  if (!acc.weapons.includes(id)) return;
  acc.weapon = id;
  acc.rt.infoVer++;
  const p = w.players.get(acc.id);
  if (p) p.attackReady = Math.max(p.attackReady, w.time + 0.25);
}

export function trade(w: World, acc: Account, res: string, amount: number, dir: 'buy' | 'sell'): string | null {
  if (!shopAllowed(w, acc)) return 'Trade only in the Royal Town or your territory';
  if (!(RES as readonly string[]).includes(res) || res === 'gold') return 'Bad resource';
  amount = Math.floor(amount);
  if (!(amount > 0 && amount <= 100000)) return 'Bad amount';
  const price = tradePrice(acc, w, res, dir);
  const r = res as ResName;
  if (dir === 'sell') {
    if (acc.res[r] < amount) return `Not enough ${res}`;
    acc.res[r] -= amount;
    acc.res.gold += Math.floor(amount * price);
  } else {
    const cost = Math.ceil(amount * price);
    if (acc.res.gold < cost) return 'Not enough gold';
    acc.res.gold -= cost;
    acc.res[r] += amount;
  }
  return null;
}

export function placeBounty(w: World, acc: Account, name: string, amount: number): string | null {
  const target = w.byName.get(String(name).toLowerCase());
  if (!target || target.npc) return 'No such player';
  if (target.id === acc.id) return 'You cannot put a bounty on yourself';
  amount = Math.floor(amount);
  if (!(amount >= 50)) return 'Minimum bounty is 50 gold';
  if (acc.res.gold < amount) return 'Not enough gold';
  acc.res.gold -= amount;
  target.bounty += amount;
  w.system(`🎯 ${acc.name} placed a ${amount} gold bounty on ${target.name}! (total: ${Math.round(target.bounty)})`);
  return null;
}

export function give(w: World, acc: Account, name: string, res: string, amount: number): string | null {
  const target = w.byName.get(String(name).toLowerCase());
  if (!target || target.id === acc.id || target.npc) return 'No such player';
  if (!(RES as readonly string[]).includes(res)) return 'Bad resource';
  amount = Math.floor(amount);
  const r = res as ResName;
  if (!(amount > 0) || acc.res[r] < amount) return `Not enough ${res}`;
  acc.res[r] -= amount;
  target.res[r] += amount;
  w.toast(target.id, `🎁 ${acc.name} gave you ${amount} ${res}.`, 'good');
  return null;
}

function matsMissing(acc: Account, need: Record<string, number>): string | null {
  for (const [k, n] of Object.entries(need)) if ((acc.mats[k] || 0) < n) return `Needs ${n} ${MATERIALS[k].icon} ${MATERIALS[k].name} (dropped by monsters)`;
  return null;
}
function payMats(acc: Account, need: Record<string, number>) {
  for (const [k, n] of Object.entries(need)) acc.mats[k] = (acc.mats[k] || 0) - n;
}

/**
 * The Forge: craft Blacksmith-only weapons and temper owned weapons to masterwork levels.
 * Requires standing in your own territory with a working Blacksmith of high enough level.
 */
export function forgeWeapon(w: World, acc: Account, op: string, id: string): string | null {
  const wd = WEAPON_BY_ID[id];
  if (!wd) return 'Unknown weapon';
  const p = w.players.get(acc.id);
  if (!acc.bot && (!p || !w.inTerritoryOf(Math.floor(p.x / TILE), Math.floor(p.y / TILE), acc.id)))
    return 'You must be inside your own territory to use your forge';
  const smith = acc.rt.smith;
  if (smith <= 0) return 'Build a Blacksmith first (needs Keep level 2), and keep it powered';
  if (op === 'craft') {
    if (!wd.smith) return 'Buy this weapon in the shop';
    if (acc.weapons.includes(wd.id)) return 'Already owned';
    if (smith < wd.smith) return `Requires a level ${wd.smith} Blacksmith`;
    if (acc.level < wd.level) return `Requires level ${wd.level}`;
    if (!canAfford(acc.res, wd.cost)) return 'Not enough resources';
    const mErr = matsMissing(acc, wd.mats || {});
    if (mErr) return mErr;
    payCost(acc.res, wd.cost);
    payMats(acc, wd.mats || {});
    acc.weapons.push(wd.id);
    acc.weapon = wd.id;
    acc.rt.infoVer++;
    w.toast(acc.id, `⚒️ You forged a ${wd.name}!`, 'good');
    return null;
  }
  if (op === 'temper') {
    if (!acc.weapons.includes(wd.id)) return 'You do not own that weapon';
    const cur = acc.forge[wd.id] || 0;
    if (cur >= FORGE_MAX) return 'Already Legendary';
    const next = cur + 1;
    if (smith < next) return `Requires a level ${next} Blacksmith`;
    const cost = forgeCost(wd, next);
    if (!canAfford(acc.res, cost)) return 'Not enough resources';
    const mErr = matsMissing(acc, forgeMats(next));
    if (mErr) return mErr;
    payCost(acc.res, cost);
    payMats(acc, forgeMats(next));
    acc.forge[wd.id] = next;
    acc.rt.infoVer++;
    w.toast(acc.id, `⚒️ ${FORGE_NAMES[next]} ${wd.name} (+${next})!`, 'good');
    if (next === FORGE_MAX && !acc.bot) w.system(`⚒️ ${acc.name} has forged a Legendary ${wd.name}!`);
    return null;
  }
  return 'Unknown forge action';
}
