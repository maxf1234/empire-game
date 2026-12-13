// Hero gear: relics with random bonuses that monsters, bosses and goblin strongholds drop.
import {
  RELIC_AFFIXES, RARITIES, RELIC_BASES, RELIC_SLOTS, RELIC_BAG, relicStats, relicName, Relic, RelicStats, Cost, RES,
} from '../shared/defs';
import type { World } from './world';
import type { Account, Monster } from './types';

const EMPTY: RelicStats = relicStats([]);

export function equippedRelics(acc: Account): Relic[] {
  const eq = acc.relicEq || [];
  return (acc.relics || []).filter(r => eq.includes(r.id));
}

/** Summed bonuses of the relics a lord wears (cached until their gear changes). */
export function relicBonus(acc: Account): RelicStats {
  if (!acc.relicEq?.length) return EMPTY;
  return acc.rt.rstats || (acc.rt.rstats = relicStats(equippedRelics(acc)));
}

function rollRarity(luck: number, minRar: number): number {
  const u = Math.random();
  const r = u < 0.012 + 0.05 * luck ? 3 : u < 0.07 + 0.12 * luck ? 2 : u < 0.28 + 0.2 * luck ? 1 : 0;
  return Math.max(minRar, Math.min(3, r));
}

export function rollRelic(w: World, luck = 0, minRar = 0): Relic {
  const rar = rollRarity(luck, minRar);
  const pool = RELIC_AFFIXES.slice();
  const aff: [string, number][] = [];
  for (let i = 0; i < RARITIES[rar].affixes && pool.length; i++) {
    const a = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    const v = (a.min + (a.max - a.min) * Math.random()) * RARITIES[rar].mult;
    aff.push([a.id, Math.round(v * 1000) / 1000]);
  }
  return { id: w.id(), base: RELIC_BASES[Math.floor(Math.random() * RELIC_BASES.length)].id, rar, aff };
}

function score(r: Relic) { return r.rar * 10 + r.aff.length; }

function refresh(w: World, acc: Account) {
  acc.rt.rstats = null;
  const p = w.players.get(acc.id);
  if (p) { p.maxHp = w.maxHp(acc); p.hp = Math.min(p.hp, p.maxHp); }
}

/** Put a relic in the lord's bag (bots wear the best ones automatically). */
export function grantRelic(w: World, acc: Account, r: Relic, why = 'found') {
  if (acc.npc) return;
  acc.relics = acc.relics || [];
  acc.relicEq = acc.relicEq || [];
  const name = relicName(r);
  if (acc.bot) {
    acc.relics.push(r);
    if (acc.relicEq.length < RELIC_SLOTS) acc.relicEq.push(r.id);
    else {
      const worn = equippedRelics(acc).sort((a, b) => score(a) - score(b))[0];
      if (worn && score(worn) < score(r)) acc.relicEq[acc.relicEq.indexOf(worn.id)] = r.id;
    }
    acc.relics = acc.relics.filter(x => acc.relicEq!.includes(x.id));
    refresh(w, acc);
    return;
  }
  if (acc.relics.length >= RELIC_BAG) {
    salvageValue(acc, r);
    w.toast(acc.id, `🎒 Your bag is full — the ${name} was salvaged for its value.`, 'info');
    return;
  }
  acc.relics.push(r);
  w.toast(acc.id, `${RELIC_BASES.find(b => b.id === r.base)?.icon || '💍'} You ${why} a ${name}! Press I to equip it.`, 'good');
  if (r.rar >= 3) w.system(`🌟 ${acc.name} has ${why} a Legendary relic: ${name}!`);
}

function salvageValue(acc: Account, r: Relic) {
  const c: Cost = RARITIES[r.rar].salvage;
  for (const k of RES) if (c[k]) acc.res[k] += c[k]!;
}

/** A chance at a relic when a lord slays a monster. */
export function monsterRelicDrop(w: World, acc: Account, m: Monster) {
  if (acc.npc || m.def.boss) return;
  const id = m.def.id;
  const base = id === 'golem' || id === 'troll' ? 0.05 : id === 'goblin' ? 0.04 : 0.012;
  if (Math.random() < base * Math.min(3, m.mult)) grantRelic(w, acc, rollRelic(w, Math.min(1, (m.mult - 1) * 0.5)));
}

export function relicOp(w: World, acc: Account, op: string, id: number): string | null {
  acc.relics = acc.relics || [];
  acc.relicEq = acc.relicEq || [];
  const r = acc.relics.find(x => x.id === id);
  if (!r) return 'You do not have that relic';
  const worn = acc.relicEq.includes(id);
  switch (op) {
    case 'equip':
      if (worn) return null;
      if (acc.relicEq.length >= RELIC_SLOTS) return `You can wear ${RELIC_SLOTS} relics. Take one off first.`;
      acc.relicEq.push(id);
      break;
    case 'unequip':
      acc.relicEq = acc.relicEq.filter(x => x !== id);
      break;
    case 'salvage':
      acc.relicEq = acc.relicEq.filter(x => x !== id);
      acc.relics = acc.relics.filter(x => x.id !== id);
      salvageValue(acc, r);
      w.toast(acc.id, `⚒️ Salvaged the ${relicName(r)}.`, 'info');
      break;
    default: return 'Unknown action';
  }
  refresh(w, acc);
  return null;
}
