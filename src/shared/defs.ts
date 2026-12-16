// All game content definitions. Shared so the client can show costs/tooltips
// and pre-validate actions; the server is always the authority.
import { T, DEP } from './terrain';

export const RES = ['gold', 'wood', 'stone', 'food', 'iron', 'crystal'] as const;
export type ResName = typeof RES[number];
export type Res = Record<ResName, number>;
export type Cost = Partial<Res>;

export const RES_INFO: Record<ResName, { name: string; icon: string; value: number; color: string }> = {
  gold: { name: 'Gold', icon: '🪙', value: 1, color: '#f5c542' },
  wood: { name: 'Wood', icon: '🪵', value: 1, color: '#b07a45' },
  stone: { name: 'Stone', icon: '🪨', value: 1.5, color: '#a8a8a8' },
  food: { name: 'Food', icon: '🌾', value: 1, color: '#e8d36a' },
  iron: { name: 'Iron', icon: '⛓️', value: 3, color: '#8fa3b8' },
  crystal: { name: 'Crystal', icon: '💎', value: 8, color: '#b57dff' },
};

export function emptyRes(): Res { return { gold: 0, wood: 0, stone: 0, food: 0, iron: 0, crystal: 0 }; }
export function canAfford(have: Res, cost: Cost, mult = 1): boolean {
  for (const k of RES) if ((cost[k] || 0) * mult > have[k] + 1e-6) return false;
  return true;
}
export function payCost(have: Res, cost: Cost, mult = 1) {
  for (const k of RES) have[k] -= Math.ceil((cost[k] || 0) * mult);
}
export function costValue(cost: Cost, mult = 1): number {
  let v = 0;
  for (const k of RES) v += (cost[k] || 0) * mult * RES_INFO[k].value;
  return v;
}
export function scaleCost(cost: Cost, mult: number): Cost {
  const c: Cost = {};
  for (const k of RES) if (cost[k]) c[k] = Math.ceil(cost[k]! * mult);
  return c;
}
export function costString(cost: Cost): string {
  return RES.filter(k => cost[k]).map(k => `${RES_INFO[k].icon}${Math.ceil(cost[k]!)}`).join(' ');
}

// ---------------------------------------------------------------- Buildings
export type ProdRule = 'farm' | 'forest' | 'hills' | 'iron' | 'gold' | 'crystal' | 'water' | 'wind';
export interface TurretDef {
  range: number; dmg: number; rate: number; proj: ProjType; splash?: number; chain?: number; siege?: boolean;
}
export interface BuildingDef {
  id: string; name: string; desc: string; cat: 'core' | 'economy' | 'power' | 'military' | 'defense' | 'utility';
  w: number; h: number; cost: Cost; hp: number;
  power: number;               // + produces / - consumes
  prod?: Cost;                 // base production per second (per yield unit if rule)
  rule?: ProdRule;             // production depends on surroundings
  ruleRadius?: number; ruleMin?: number; ruleCap?: number;
  storage?: Cost;
  turret?: TurretDef;
  unlock: number;              // required keep level
  max?: number;                // max per player
  buildTime: number;           // seconds
  workers?: number;            // population this building employs
  housing?: number;            // population it houses (per level multiplier)
  depot?: boolean;             // caravans deliver here
  vision?: number;
  explode?: { dmg: number; r: number };
  npc?: boolean;               // only the Goblin Horde builds these
}

export const BUILDINGS: BuildingDef[] = [
  { id: 'keep', name: 'Keep', cat: 'core', desc: 'Your seat of power. Claims territory, stores goods, generates gold and power, and shoots arrows at intruders. If it falls, your whole empire collapses.',
    w: 3, h: 3, cost: {}, hp: 2600, power: 6, prod: { gold: 2 }, unlock: 1, max: 1, buildTime: 30,
    storage: { gold: 1500, wood: 600, stone: 600, food: 600, iron: 300, crystal: 150 },
    turret: { range: 290, dmg: 11, rate: 1.0, proj: 'arrow' } },
  { id: 'outpost', name: 'Outpost', cat: 'core', desc: 'Plants your banner anywhere on the map: claims land around it (radius 6, +2 per level) and shoots at intruders. Goods produced on its land are gathered here and sent home to your Keep by caravan. If it falls, its land is lost.',
    w: 2, h: 2, cost: { gold: 250, wood: 100, stone: 100 }, hp: 750, power: -1, unlock: 1, buildTime: 90,
    turret: { range: 260, dmg: 8, rate: 1.1, proj: 'arrow' } },
  { id: 'house', name: 'Houses', cat: 'economy', desc: 'Homes for your people: +6 population (+50% per level). Every building needs workers and every soldier needs a bed.',
    w: 2, h: 2, cost: { gold: 20, wood: 50 }, hp: 260, power: 0, unlock: 1, buildTime: 35, housing: 6 },
  { id: 'warehouse', name: 'Warehouse', cat: 'economy', desc: 'Stores goods: raises how much of every resource your empire can hold.',
    w: 2, h: 2, cost: { gold: 120, wood: 120, stone: 40 }, hp: 650, power: 0, unlock: 1, buildTime: 60,
    storage: { gold: 500, wood: 400, stone: 400, food: 400, iron: 150, crystal: 60 } },
  { id: 'farm', name: 'Farm', cat: 'economy', desc: 'Grows food on open grassland. Food feeds soldiers and can be sold.',
    w: 2, h: 2, cost: { gold: 30, wood: 20 }, hp: 260, power: 0, prod: { food: 0.9 }, rule: 'farm', unlock: 1, buildTime: 40 },
  { id: 'lumbermill', name: 'Lumber Mill', cat: 'economy', desc: 'Cuts nearby forest. Produces more wood the more forest tiles are within 4 tiles.',
    w: 2, h: 2, cost: { gold: 45 }, hp: 300, power: -1, prod: { wood: 0.12 }, rule: 'forest', ruleRadius: 4, ruleMin: 3, ruleCap: 22, unlock: 1, buildTime: 45 },
  { id: 'quarry', name: 'Quarry', cat: 'economy', desc: 'Quarries stone from hills within 3 tiles.',
    w: 2, h: 2, cost: { gold: 60, wood: 30 }, hp: 420, power: -2, prod: { stone: 0.14 }, rule: 'hills', ruleRadius: 3, ruleMin: 3, ruleCap: 18, unlock: 1, buildTime: 60 },
  { id: 'goldmine', name: 'Gold Mine', cat: 'economy', desc: 'Must be built on or next to a gold vein. Each vein tile within 2 tiles yields gold.',
    w: 2, h: 2, cost: { gold: 140, wood: 60, stone: 40 }, hp: 450, power: -3, prod: { gold: 1.6 }, rule: 'gold', ruleRadius: 2, ruleMin: 1, ruleCap: 6, unlock: 1, buildTime: 90 },
  { id: 'ironmine', name: 'Iron Mine', cat: 'economy', desc: 'Must be near iron ore in the hills.',
    w: 2, h: 2, cost: { gold: 120, wood: 40, stone: 50 }, hp: 450, power: -3, prod: { iron: 0.45 }, rule: 'iron', ruleRadius: 2, ruleMin: 1, ruleCap: 5, unlock: 2, buildTime: 90 },
  { id: 'crystalmine', name: 'Crystal Mine', cat: 'economy', desc: 'Extracts precious crystal from deposits high in the hills.',
    w: 2, h: 2, cost: { gold: 300, stone: 100, iron: 40 }, hp: 520, power: -5, prod: { crystal: 0.22 }, rule: 'crystal', ruleRadius: 2, ruleMin: 1, ruleCap: 5, unlock: 3, buildTime: 120 },
  { id: 'market', name: 'Market', cat: 'economy', desc: 'Merchants pay you taxes in gold. Also improves your exchange rates.',
    w: 2, h: 2, cost: { gold: 200, wood: 80 }, hp: 360, power: -2, prod: { gold: 3 }, unlock: 1, buildTime: 75 },
  { id: 'windmill', name: 'Windmill', cat: 'power', desc: 'Cheap power. +50% on hills where the wind blows strong.',
    w: 2, h: 2, cost: { gold: 40, wood: 40 }, hp: 220, power: 6, rule: 'wind', unlock: 1, buildTime: 40 },
  { id: 'watermill', name: 'Watermill', cat: 'power', desc: 'Strong power from nearby water (needs 2+ water tiles within 2).',
    w: 2, h: 2, cost: { gold: 70, wood: 60, stone: 20 }, hp: 320, power: 3, rule: 'water', ruleRadius: 2, ruleMin: 2, ruleCap: 9, unlock: 1, buildTime: 60 },
  { id: 'manashrine', name: 'Mana Shrine', cat: 'power', desc: 'Enormous arcane power. Detonates violently when destroyed.',
    w: 3, h: 3, cost: { gold: 500, stone: 200, crystal: 60 }, hp: 900, power: 36, unlock: 3, buildTime: 180, explode: { dmg: 160, r: 170 } },
  { id: 'treasury', name: 'Treasury', cat: 'utility', desc: 'Vaults that greatly raise how much you can store.',
    w: 2, h: 2, cost: { gold: 150, stone: 80 }, hp: 950, power: 0, unlock: 1, buildTime: 75,
    storage: { gold: 4000, wood: 1200, stone: 1200, food: 1200, iron: 600, crystal: 300 } },
  { id: 'blacksmith', name: 'Blacksmith', cat: 'utility', desc: '+8% weapon damage and +5% armor per level (best blacksmith counts).',
    w: 2, h: 2, cost: { gold: 200, stone: 60, iron: 50 }, hp: 500, power: -3, unlock: 2, max: 1, buildTime: 90 },
  { id: 'stewardhall', name: "Steward's Hall", cat: 'utility', desc: 'Home of your stewards: managers who walk your lands and repair, train, upgrade and build for you, following the focus and priorities you set. Each level allows one more steward. Stewards can be killed.',
    w: 3, h: 3, cost: { gold: 500, wood: 250, stone: 250 }, hp: 1100, power: -2, unlock: 3, max: 1, buildTime: 120 },
  { id: 'temple', name: 'Temple', cat: 'utility', desc: 'Heals you and your clan nearby. Higher levels heal faster.',
    w: 3, h: 3, cost: { gold: 350, stone: 150, crystal: 30 }, hp: 800, power: -3, unlock: 2, buildTime: 120 },
  { id: 'watchtower', name: 'Watchtower', cat: 'utility', desc: 'Reveals enemies far around it on your minimap and warns you of intruders.',
    w: 1, h: 1, cost: { wood: 40, stone: 20 }, hp: 300, power: -1, unlock: 1, buildTime: 30, vision: 750 },
  { id: 'barracks', name: 'Barracks', cat: 'military', desc: 'Train an army: spearmen, archers, knights and rams. Soldiers need population and eat food. Order them with N (follow), J (march to cursor), P (return to guard).',
    w: 3, h: 3, cost: { gold: 300, wood: 120, stone: 100 }, hp: 900, power: -3, unlock: 2, buildTime: 120 },
  { id: 'archertower', name: 'Archer Tower', cat: 'defense', desc: 'Rapid arrows at enemies in range.',
    w: 2, h: 2, cost: { gold: 100, wood: 60, stone: 30 }, hp: 500, power: -1, unlock: 1, buildTime: 60,
    turret: { range: 310, dmg: 12, rate: 0.85, proj: 'arrow' } },
  { id: 'cannontower', name: 'Cannon Tower', cat: 'defense', desc: 'Slow, devastating explosive shots.',
    w: 2, h: 2, cost: { gold: 280, stone: 150, iron: 60 }, hp: 800, power: -3, unlock: 2, buildTime: 100,
    turret: { range: 370, dmg: 46, rate: 2.6, proj: 'cannon', splash: 70 } },
  { id: 'magetower', name: 'Mage Tower', cat: 'defense', desc: 'Chain lightning arcs between up to 3 enemies.',
    w: 2, h: 2, cost: { gold: 450, stone: 120, crystal: 60 }, hp: 620, power: -6, unlock: 3, buildTime: 120,
    turret: { range: 350, dmg: 28, rate: 1.7, proj: 'lightning', chain: 3 } },
  { id: 'trebuchet', name: 'Trebuchet', cat: 'military', desc: 'Siege engine. Hurls boulders at enemy BUILDINGS up to 720px away. Build it at your border to besiege a neighbor.',
    w: 3, h: 3, cost: { gold: 600, wood: 300, iron: 100 }, hp: 700, power: -4, unlock: 3, buildTime: 150,
    turret: { range: 720, dmg: 95, rate: 4.5, proj: 'boulder', splash: 50, siege: true } },
  { id: 'wall', name: 'Stone Wall', cat: 'defense', desc: 'Blocks movement. Cheap and sturdy.',
    w: 1, h: 1, cost: { stone: 6 }, hp: 700, power: 0, unlock: 1, buildTime: 4 },
  { id: 'gate', name: 'Gate', cat: 'defense', desc: 'A wall that you and your clan can walk through.',
    w: 1, h: 1, cost: { wood: 10, stone: 10 }, hp: 550, power: 0, unlock: 1, buildTime: 8 },
  { id: 'goblinhall', name: 'Goblin Stronghold', cat: 'core', desc: 'A goblin warlord\'s hall, ringed by towers and walls. Smash it for a huge hoard, a relic and the Goblin Tribute (+15% production for 30 minutes).',
    w: 4, h: 4, cost: { gold: 4000, stone: 1500, wood: 1500 }, hp: 7000, power: 0, unlock: 99, buildTime: 1, npc: true,
    turret: { range: 320, dmg: 16, rate: 0.7, proj: 'arrow' } },
];
const WORKERS: Record<string, number> = {
  farm: 2, lumbermill: 2, quarry: 3, goldmine: 3, ironmine: 3, crystalmine: 4, market: 2, windmill: 1, watermill: 1,
  manashrine: 3, treasury: 1, blacksmith: 2, temple: 2, watchtower: 1, barracks: 2, archertower: 1, cannontower: 2,
  magetower: 2, trebuchet: 3, outpost: 1, warehouse: 1, stewardhall: 2,
};
for (const b of BUILDINGS) {
  if (WORKERS[b.id]) b.workers = WORKERS[b.id];
  if (b.id === 'keep') { b.housing = 12; b.depot = true; }
}
/** Unused since caravans became outpost-to-Keep only; kept for old saves and tools. */
export const DEPOT_RANGE = 7;
export const BUILDING_BY_ID: Record<string, BuildingDef> = Object.fromEntries(BUILDINGS.map(b => [b.id, b]));
export const BUILDING_INDEX: Record<string, number> = Object.fromEntries(BUILDINGS.map((b, i) => [b.id, i]));

export const KEEP_UPGRADE: Cost[] = [
  {}, {},
  { gold: 600, wood: 300, stone: 300 },
  { gold: 2000, wood: 800, stone: 900, iron: 200 },
  { gold: 6000, wood: 2000, stone: 2500, iron: 600, crystal: 150 },
  { gold: 15000, wood: 4000, stone: 6000, iron: 1500, crystal: 500 },
];
export function upgradeCost(def: BuildingDef, toLevel: number): Cost {
  if (def.id === 'keep') return KEEP_UPGRADE[toLevel] || {};
  return scaleCost(def.cost, 1.1 * Math.pow(1.65, toLevel - 1));
}
export function buildingValue(def: BuildingDef, level: number): number {
  let v = costValue(def.id === 'keep' ? { gold: 300 } : def.cost);
  for (let l = 2; l <= level; l++) v += costValue(upgradeCost(def, l));
  return v;
}
/** Seconds to upgrade a building to `toLevel`. */
export function upgradeTime(def: BuildingDef, toLevel: number): number {
  if (def.id === 'wall' || def.id === 'gate') return 4 + 3 * toLevel;
  return Math.round(def.buildTime * (0.6 + 0.4 * toLevel));
}
export function levelMult(level: number): number { return 1 + 0.5 * (level - 1); }
/** A turret's reach in pixels: +4% per level above 1. */
export function turretRange(td: TurretDef, level: number): number { return td.range * (1 + 0.04 * (level - 1)); }
/** Soldiers within this many tiles of their Keep or a finished Barracks heal fast. */
export const HEAL_HOME_TILES = 4;
export function hpMult(level: number): number { return 1 + 0.35 * (level - 1); }
export function keepRadius(level: number): number { return 10 + 3 * (level - 1); } // tiles
export function outpostRadius(level: number): number { return 6 + 2 * (level - 1); } // tiles
/** Territory radius (tiles) claimed by a building, 0 if it claims none. */
export function claimRadius(type: string, level: number): number {
  return type === 'keep' ? keepRadius(level) : type === 'outpost' ? outpostRadius(level) : type === 'goblinhall' ? 10 : 0;
}
/** How many outposts a lord may hold at a given keep level. */
export function maxOutposts(keepLevel: number): number { return 1 + keepLevel; }

export function ruleMatches(rule: ProdRule, raw: number): boolean {
  const t = raw & 15, d = raw >> 4;
  switch (rule) {
    case 'forest': return t === T.FOREST;
    case 'hills': return t === T.HILLS || t === T.MOUNTAIN;
    case 'iron': return d === DEP.IRON;
    case 'gold': return d === DEP.GOLD;
    case 'crystal': return d === DEP.CRYSTAL;
    case 'water': return t === T.WATER || t === T.DEEP;
    default: return false;
  }
}

// ---------------------------------------------------------------- Weapons & armor
export type ProjType = 'arrow' | 'bolt' | 'quarrel' | 'fireball' | 'cannon' | 'lightning' | 'boulder' | 'bomb' | 'meteor' | 'magic';
export const PROJ_TYPES: ProjType[] = ['arrow', 'bolt', 'quarrel', 'fireball', 'cannon', 'lightning', 'boulder', 'bomb', 'meteor', 'magic'];

export interface WeaponDef {
  id: string; name: string; kind: 'melee' | 'ranged'; dmg: number; rate: number;
  range: number; arc?: number; speed?: number; proj?: ProjType; splash?: number;
  bld: number; cost: Cost; level: number; desc: string;
  smith?: number;        // forged at your Blacksmith: required Blacksmith level (shop weapons have none)
  lifesteal?: number;    // fraction of damage dealt returned as health
  mats?: Record<string, number>; // monster materials needed to forge it
  chain?: number;        // ranged hits arc to this many extra enemies
}
export const WEAPONS: WeaponDef[] = [
  { id: 'sword', name: 'Short Sword', kind: 'melee', dmg: 14, rate: 0.42, range: 62, arc: 1.7, bld: 1, cost: {}, level: 1, desc: 'Reliable melee blade.' },
  { id: 'wand', name: 'Apprentice Wand', kind: 'ranged', dmg: 9, rate: 0.36, range: 520, speed: 640, proj: 'bolt', bld: 0.6, cost: {}, level: 1, desc: 'Quick magic bolts.' },
  { id: 'bow', name: 'Longbow', kind: 'ranged', dmg: 14, rate: 0.6, range: 660, speed: 780, proj: 'arrow', bld: 0.5, cost: { gold: 150, wood: 60 }, level: 1, desc: 'Long range arrows.' },
  { id: 'axe', name: 'Battle Axe', kind: 'melee', dmg: 25, rate: 0.72, range: 68, arc: 2.1, bld: 1.6, cost: { gold: 260, iron: 30 }, level: 3, desc: 'Wide, heavy cleaves. Good against buildings.' },
  { id: 'crossbow', name: 'Crossbow', kind: 'ranged', dmg: 30, rate: 1.1, range: 760, speed: 980, proj: 'quarrel', bld: 0.6, cost: { gold: 400, wood: 100, iron: 80 }, level: 5, smith: 1, desc: 'Powerful piercing bolts.' },
  { id: 'firestaff', name: 'Fire Staff', kind: 'ranged', dmg: 22, rate: 0.9, range: 600, speed: 520, proj: 'fireball', splash: 70, bld: 1.2, cost: { gold: 550, wood: 60, crystal: 50 }, level: 7, smith: 2, desc: 'Explosive fireballs.' },
  { id: 'warhammer', name: 'Warhammer', kind: 'melee', dmg: 40, rate: 1.15, range: 76, arc: 1.9, bld: 3.2, cost: { gold: 700, wood: 60, iron: 160 }, level: 9, smith: 2, desc: 'Crushes walls and bones alike. 3x vs buildings.' },
  { id: 'runeblade', name: 'Runeblade', kind: 'melee', dmg: 32, rate: 0.58, range: 72, arc: 2.0, bld: 1.3, cost: { gold: 1400, iron: 180, crystal: 90 }, level: 11, smith: 3, lifesteal: 0.18, mats: { trollheart: 1 }, desc: 'Rune-etched greatsword. Every hit heals you for 18% of the damage dealt.' },
  { id: 'stormbow', name: 'Stormbow', kind: 'ranged', dmg: 26, rate: 0.7, range: 820, speed: 1150, proj: 'magic', bld: 0.6, cost: { gold: 1700, wood: 250, crystal: 120 }, level: 13, smith: 4, chain: 2, mats: { golemcore: 1 }, desc: 'Lightning-strung bow. Each arrow arcs to 2 more nearby enemies.' },
];
export const WEAPON_BY_ID: Record<string, WeaponDef> = Object.fromEntries(WEAPONS.map(w => [w.id, w]));
export const WEAPON_INDEX: Record<string, number> = Object.fromEntries(WEAPONS.map((w, i) => [w.id, i]));

// ---------------------------------------------------------------- Forge (masterwork upgrades)
export const FORGE_MAX = 5;
export const FORGE_BONUS = 0.1;    // +10% weapon damage per masterwork level
export const FORGE_NAMES = ['', 'Fine', 'Superior', 'Masterwork', 'Exalted', 'Legendary'];
/** Cost to raise a weapon to masterwork level `lvl` (1..5). Needs Blacksmith level >= lvl. */
export function forgeCost(wd: WeaponDef, lvl: number): Cost {
  const base = Math.max(150, costValue(wd.cost));
  const c: Cost = { gold: Math.round(base * 0.3 * lvl + 60 * Math.pow(lvl, 1.6)), iron: Math.round(15 * Math.pow(lvl, 1.5)) };
  if (wd.kind === 'ranged') c.wood = Math.round(20 * lvl);
  if (lvl >= 3) c.crystal = Math.round(12 * Math.pow(lvl - 2, 1.6));
  return c;
}

export interface ArmorDef { id: string; name: string; hp: number; dr: number; speed: number; cost: Cost; level: number; color: string }
export const ARMORS: ArmorDef[] = [
  { id: 'none', name: 'Tunic', hp: 0, dr: 0, speed: 0, cost: {}, level: 1, color: '#7a5c3c' },
  { id: 'leather', name: 'Leather Armor', hp: 30, dr: 0.05, speed: 0, cost: { gold: 100, food: 40 }, level: 1, color: '#8b5a2b' },
  { id: 'chain', name: 'Chainmail', hp: 70, dr: 0.12, speed: 0, cost: { gold: 350, iron: 60 }, level: 4, color: '#9aa4ad' },
  { id: 'plate', name: 'Plate Armor', hp: 120, dr: 0.2, speed: -0.07, cost: { gold: 900, iron: 200 }, level: 8, color: '#c9d1d9' },
  { id: 'enchanted', name: 'Enchanted Plate', hp: 170, dr: 0.26, speed: -0.04, cost: { gold: 2200, iron: 300, crystal: 120 }, level: 12, color: '#9f7bff' },
];
export const ARMOR_BY_ID: Record<string, ArmorDef> = Object.fromEntries(ARMORS.map(a => [a.id, a]));
export const ARMOR_INDEX: Record<string, number> = Object.fromEntries(ARMORS.map((a, i) => [a.id, i]));

export const CONSUMABLES = {
  potion: { name: 'Health Potion', heal: 70, cost: { gold: 40, food: 20 } as Cost, max: 10, key: 'Z' },
  bomb: { name: 'Fire Bomb', dmg: 65, r: 90, bld: 3, cost: { gold: 60, iron: 10 } as Cost, max: 10, key: 'X', range: 420 },
};

// ---------------------------------------------------------------- Abilities
export interface AbilityDef {
  id: string; name: string; icon: string; desc: string; cd: number; cost: Cost; useCost?: Cost;
  level: number; target?: 'point' | 'building' | 'self'; range?: number;
}
export const ABILITIES: AbilityDef[] = [
  { id: 'dash', name: 'Dash', icon: '💨', desc: 'Blink forward toward your cursor.', cd: 6, cost: { gold: 120 }, level: 1, target: 'point', range: 200 },
  { id: 'heal', name: 'Second Wind', icon: '❤️', desc: 'Restore 40% of max health over 3 seconds.', cd: 25, cost: { gold: 150, food: 50 }, level: 2, target: 'self' },
  { id: 'ironskin', name: 'Iron Skin', icon: '🛡️', desc: 'Take 55% less damage for 4 seconds.', cd: 22, cost: { gold: 200, iron: 30 }, level: 3, target: 'self' },
  { id: 'warcry', name: 'War Cry', icon: '📯', desc: 'You and nearby clanmates gain +30% speed and +15% damage for 6s.', cd: 30, cost: { gold: 250 }, level: 4, target: 'self' },
  { id: 'fireball', name: 'Fireball', icon: '🔥', desc: 'Hurl a huge fireball: 48 damage in a wide area.', cd: 8, cost: { gold: 300, crystal: 10 }, level: 3, target: 'point', range: 650 },
  { id: 'frostnova', name: 'Frost Nova', icon: '❄️', desc: 'Freeze enemies around you: 22 damage and 50% slow for 3s.', cd: 14, cost: { gold: 300, crystal: 15 }, level: 5, target: 'self' },
  { id: 'cloak', name: 'Shadow Cloak', icon: '👤', desc: 'Become invisible to enemies for 8s. Attacking reveals you.', cd: 35, cost: { gold: 400, crystal: 20 }, level: 6, target: 'self' },
  { id: 'eagle', name: 'Eagle Eye', icon: '🦅', desc: 'Reveal cloaked enemies and see further for 10s.', cd: 30, cost: { gold: 200 }, level: 4, target: 'self' },
  { id: 'sabotage', name: 'Sabotage', icon: '🔧', desc: 'Disable an enemy building for 25s: no production, no turret fire.', cd: 30, cost: { gold: 400, iron: 40 }, useCost: { crystal: 15 }, level: 5, target: 'building', range: 420 },
  { id: 'blackout', name: 'Blackout', icon: '⚡', desc: "Hex an enemy building: its owner's entire power grid goes dark for 20s.", cd: 60, cost: { gold: 800, crystal: 60 }, useCost: { crystal: 50 }, level: 8, target: 'building', range: 420 },
  { id: 'pillage', name: 'Pillage', icon: '💰', desc: 'For 6s, damage you deal to buildings steals gold from their owner.', cd: 25, cost: { gold: 350 }, level: 5, target: 'self' },
  { id: 'recall', name: 'Recall', icon: '🏰', desc: 'Channel for 3s, then teleport home to your Keep (or the Royal Town).', cd: 45, cost: { gold: 150 }, level: 2, target: 'self' },
  { id: 'meteor', name: 'Meteor Strike', icon: '☄️', desc: 'Call down a meteor after 1.5s: 140 damage, double vs buildings.', cd: 50, cost: { gold: 1500, crystal: 120 }, useCost: { crystal: 40 }, level: 10, target: 'point', range: 750 },
];
export const ABILITY_BY_ID: Record<string, AbilityDef> = Object.fromEntries(ABILITIES.map(a => [a.id, a]));

// ---------------------------------------------------------------- Classes
export interface ClassDef {
  id: string; name: string; desc: string; hp: number; speed: number; melee: number; ranged: number;
  ability: number; cdr: number; buildCost: number; buildHp: number; turret: number; income: number; weapon: string; icon: string;
}
export const CLASSES: ClassDef[] = [
  { id: 'knight', name: 'Knight', icon: '⚔️', desc: '+40 health, +12% melee damage. Starts with a sword.', hp: 40, speed: 0, melee: 0.12, ranged: 0, ability: 0, cdr: 0, buildCost: 0, buildHp: 0, turret: 0, income: 0, weapon: 'sword' },
  { id: 'ranger', name: 'Ranger', icon: '🏹', desc: '+10% speed, +15% ranged damage. Starts with a longbow.', hp: 0, speed: 0.1, melee: 0, ranged: 0.15, ability: 0, cdr: 0, buildCost: 0, buildHp: 0, turret: 0, income: 0, weapon: 'bow' },
  { id: 'mage', name: 'Mage', icon: '🔮', desc: '+25% ability damage, 20% shorter cooldowns. Starts with a wand.', hp: -10, speed: 0, melee: 0, ranged: 0.05, ability: 0.25, cdr: 0.2, buildCost: 0, buildHp: 0, turret: 0, income: 0, weapon: 'wand' },
  { id: 'builder', name: 'Architect', icon: '🏗️', desc: 'Buildings cost 15% less, have +20% health, towers deal +15% damage.', hp: 0, speed: 0, melee: 0, ranged: 0, ability: 0, cdr: 0, buildCost: 0.15, buildHp: 0.2, turret: 0.15, income: 0, weapon: 'sword' },
  { id: 'lord', name: 'Merchant Lord', icon: '👑', desc: '+15% income from all sources.', hp: 0, speed: 0, melee: 0, ranged: 0, ability: 0, cdr: 0, buildCost: 0, buildHp: 0, turret: 0, income: 0.15, weapon: 'sword' },
];
export const CLASS_BY_ID: Record<string, ClassDef> = Object.fromEntries(CLASSES.map(c => [c.id, c]));

// ---------------------------------------------------------------- Monsters
export interface MonsterDef {
  id: string; name: string; hp: number; dmg: number; rate: number; speed: number; r: number;
  range: number; aggro: number; ranged?: boolean; biomes: number[]; loot: Cost; xp: number; color: string;
  boss?: boolean;      // world-event boss: loot is shared by everyone who hurt it
  passive?: boolean;   // never attacks, follows its own route
  fly?: boolean;       // ignores terrain and buildings
  proj?: ProjType; splash?: number;
}
export const MONSTERS: MonsterDef[] = [
  { id: 'wolf', name: 'Wolf', hp: 45, dmg: 7, rate: 0.9, speed: 165, r: 12, range: 30, aggro: 280, biomes: [T.FOREST, T.GRASS], loot: { gold: 7 }, xp: 10, color: '#6b6b70' },
  { id: 'boar', name: 'Wild Boar', hp: 70, dmg: 9, rate: 1.1, speed: 135, r: 14, range: 30, aggro: 200, biomes: [T.GRASS, T.PLAINS], loot: { gold: 8, food: 8 }, xp: 12, color: '#7a4e32' },
  { id: 'bandit', name: 'Bandit', hp: 85, dmg: 10, rate: 0.9, speed: 150, r: 13, range: 34, aggro: 300, biomes: [T.PLAINS, T.SAND], loot: { gold: 20 }, xp: 18, color: '#7b2d26' },
  { id: 'archer', name: 'Bandit Archer', hp: 55, dmg: 8, rate: 1.4, speed: 140, r: 13, range: 380, aggro: 420, ranged: true, biomes: [T.PLAINS, T.SAND, T.GRASS], loot: { gold: 18, wood: 6 }, xp: 18, color: '#3e5a2c' },
  { id: 'troll', name: 'Hill Troll', hp: 320, dmg: 22, rate: 1.5, speed: 95, r: 22, range: 44, aggro: 260, biomes: [T.HILLS], loot: { gold: 45, stone: 25 }, xp: 55, color: '#5e7a5a' },
  { id: 'golem', name: 'Crystal Golem', hp: 520, dmg: 30, rate: 1.8, speed: 80, r: 24, range: 48, aggro: 240, biomes: [T.HILLS], loot: { gold: 70, crystal: 8, iron: 10 }, xp: 85, color: '#8f7ad6' },
  // the ones below never spawn in the wild: goblin strongholds and world events bring them
  { id: 'goblin', name: 'Goblin Raider', hp: 110, dmg: 12, rate: 0.85, speed: 165, r: 12, range: 32, aggro: 330, biomes: [], loot: { gold: 28, iron: 3 }, xp: 24, color: '#6f9a3a' },
  { id: 'dragon', name: 'Ember Dragon', hp: 9000, dmg: 38, rate: 1.7, speed: 120, r: 36, range: 330, aggro: 520, ranged: true, proj: 'fireball', splash: 75, fly: true, boss: true, biomes: [], loot: { gold: 2500, crystal: 90, iron: 120 }, xp: 1400, color: '#c0392b' },
  { id: 'convoy', name: 'Merchant Convoy', hp: 3200, dmg: 0, rate: 9, speed: 140, r: 26, range: 0, aggro: 0, passive: true, fly: true, boss: true, biomes: [], loot: { gold: 1800, iron: 60, crystal: 25, food: 200 }, xp: 450, color: '#d4a017' },
  { id: 'shard', name: 'Fallen Star', hp: 2400, dmg: 0, rate: 9, speed: 0, r: 24, range: 0, aggro: 0, passive: true, boss: true, biomes: [], loot: { crystal: 160, gold: 400, stone: 200 }, xp: 300, color: '#9fd8ff' },
];
export const M_GOBLIN = 6, M_DRAGON = 7, M_CONVOY = 8, M_SHARD = 9;
export const MONSTER_INDEX: Record<string, number> = Object.fromEntries(MONSTERS.map((m, i) => [m.id, i]));

export const FOOTMAN = { hp: 130, dmg: 11, rate: 0.9, speed: 145, r: 13, range: 34, guard: 360, leash: 520, food: 0.15 };

// ---------------------------------------------------------------- Armies
export interface UnitDef {
  id: string; name: string; icon: string; hp: number; dmg: number; rate: number; speed: number; range: number;
  ranged?: boolean; siege?: boolean; bld: number; cost: Cost; food: number; pop: number; train: number; barracks: number; desc: string;
}
export const UNITS: UnitDef[] = [
  { id: 'spearman', name: 'Spearman', icon: '🗡️', hp: 130, dmg: 11, rate: 0.9, speed: 145, range: 34, bld: 1, cost: { gold: 50, food: 40 }, food: 0.08, pop: 1, train: 20, barracks: 1, desc: 'Cheap, sturdy infantry.' },
  { id: 'archer', name: 'Archer', icon: '🏹', hp: 80, dmg: 10, rate: 1.2, speed: 150, range: 330, ranged: true, bld: 0.5, cost: { gold: 60, wood: 50, food: 30 }, food: 0.08, pop: 1, train: 25, barracks: 1, desc: 'Shoots from range. Fragile up close.' },
  { id: 'knight', name: 'Knight', icon: '🐴', hp: 300, dmg: 22, rate: 1.0, speed: 200, range: 38, bld: 1, cost: { gold: 160, iron: 50, food: 60 }, food: 0.15, pop: 2, train: 45, barracks: 2, desc: 'Fast, armored cavalry.' },
  { id: 'ram', name: 'Battering Ram', icon: '🪵', hp: 450, dmg: 70, rate: 2.2, speed: 75, range: 30, siege: true, bld: 4, cost: { gold: 180, wood: 200, iron: 30 }, food: 0, pop: 2, train: 60, barracks: 3, desc: 'Only attacks buildings, but smashes them.' },
  { id: 'cart', name: 'Caravan', icon: '🛒', hp: 140, dmg: 0, rate: 1, speed: 85, range: 0, bld: 0, cost: {}, food: 0, pop: 0, train: 0, barracks: 99, desc: 'Carries goods from an outpost to the Keep.' },
  { id: 'steward', name: 'Steward', icon: '🧑‍💼', hp: 240, dmg: 0, rate: 1, speed: 150, range: 0, bld: 0, cost: {}, food: 0.05, pop: 1, train: 0, barracks: 99, desc: 'Manages your empire from the Steward\'s Hall. Never fights.' },
];
export const UNIT_CART = 4;
export const UNIT_STEWARD = 5;

// ---------------------------------------------------------------- stewards (base managers)
export type StewardFocus = 'balanced' | 'resources' | 'secure' | 'expand' | 'upgrade';
export type StewardJob = 'repair' | 'train' | 'upgrade' | 'build';
export const STEWARD_FOCI: [StewardFocus, string, string][] = [
  ['balanced', '⚖️ Balanced', 'A bit of everything, like a sensible lord would'],
  ['resources', '🌾 Resources', 'Farms, mills, mines, power and storage'],
  ['secure', '🛡️ Secure', 'Towers, barracks and defenders'],
  ['expand', '🚩 Expand', 'Outposts, houses and a bigger Keep'],
  ['upgrade', '⬆️ Upgrade', 'Make what you have stronger before building more'],
];
export const STEWARD_JOBS: [StewardJob, string, string][] = [
  ['repair', '🔧 Repair', 'Repair damaged buildings'],
  ['train', '🪖 Train soldiers', 'Keep your barracks busy until the army limit'],
  ['upgrade', '⬆️ Upgrade', 'Upgrade buildings that fit the focus'],
  ['build', '🔨 Build', 'Place new buildings that fit the focus'],
];
export const STEWARD_RESERVES = [0, 0.25, 0.5, 0.75];   // share of storage they never spend
/** Hiring: the first steward comes with the hall; more cost gold. Each hall level allows one more. */
export function stewardHireCost(have: number): number { return have === 0 ? 0 : 300 * have; }
export const STEWARD_REHIRE = 200;
/** Peddlers' trickle: the Keep slowly gathers any resource your empire doesn't produce itself (per second, before ECONOMY_SPEED). */
export const KEEP_TRICKLE: Partial<Record<ResName, number>> = { wood: 0.15, stone: 0.15, food: 0.15, iron: 0.06, crystal: 0.02 };
export function keepTrickle(k: ResName, keepLevel: number): number { return (KEEP_TRICKLE[k] || 0) * (1 + 0.25 * (keepLevel - 1)); }
export const UNIT_BY_ID: Record<string, UnitDef> = Object.fromEntries(UNITS.map(u => [u.id, u]));
/** Max soldiers per barracks level (population is the other limit). */
export function armyCap(barracksLevels: number): number { return 4 * barracksLevels; }

// ---------------------------------------------------------------- Monster materials (for the forge)
export const MATERIALS: Record<string, { name: string; icon: string }> = {
  fang: { name: 'Beast Fang', icon: '🦷' },
  trollheart: { name: 'Troll Heart', icon: '❤️‍🔥' },
  golemcore: { name: 'Golem Core', icon: '💠' },
};
export const MAT_DROPS: Record<string, [string, number][]> = {
  wolf: [['fang', 0.12]], boar: [['fang', 0.12]], bandit: [['fang', 0.08]], archer: [['fang', 0.08]],
  troll: [['trollheart', 0.3]], golem: [['golemcore', 0.35]], goblin: [['fang', 0.1]],
};

// ---------------------------------------------------------------- Relics (hero gear with random bonuses)
export interface RelicAffix { id: string; name: string; min: number; max: number; pct: boolean; desc: string }
export const RELIC_AFFIXES: RelicAffix[] = [
  { id: 'dmg', name: 'Might', min: 0.03, max: 0.07, pct: true, desc: 'damage' },
  { id: 'hp', name: 'the Bear', min: 10, max: 26, pct: false, desc: 'max health' },
  { id: 'spd', name: 'the Hare', min: 0.02, max: 0.045, pct: true, desc: 'move speed' },
  { id: 'dr', name: 'the Turtle', min: 0.02, max: 0.045, pct: true, desc: 'damage reduction' },
  { id: 'regen', name: 'the Troll', min: 0.6, max: 1.6, pct: false, desc: 'health per second' },
  { id: 'gold', name: 'the Merchant', min: 0.03, max: 0.07, pct: true, desc: 'gold production' },
  { id: 'steal', name: 'the Leech', min: 0.02, max: 0.05, pct: true, desc: 'melee lifesteal' },
];
export const RELIC_AFFIX_BY_ID: Record<string, RelicAffix> = Object.fromEntries(RELIC_AFFIXES.map(a => [a.id, a]));
export const RELIC_BASES = [
  { id: 'ring', name: 'Ring', icon: '💍' }, { id: 'amulet', name: 'Amulet', icon: '📿' }, { id: 'charm', name: 'Charm', icon: '🧿' },
  { id: 'idol', name: 'Idol', icon: '🗿' }, { id: 'sigil', name: 'Sigil', icon: '🔱' }, { id: 'tome', name: 'Tome', icon: '📕' },
];
export const RARITIES = [
  { name: 'Common', color: '#cfcfcf', affixes: 1, mult: 1, salvage: { gold: 40 } as Cost },
  { name: 'Rare', color: '#4da6ff', affixes: 2, mult: 1.25, salvage: { gold: 120, iron: 10 } as Cost },
  { name: 'Epic', color: '#b57dff', affixes: 3, mult: 1.55, salvage: { gold: 300, crystal: 10 } as Cost },
  { name: 'Legendary', color: '#ffa630', affixes: 4, mult: 2, salvage: { gold: 800, crystal: 35 } as Cost },
];
export interface Relic { id: number; base: string; rar: number; aff: [string, number][] }
export const RELIC_SLOTS = 3, RELIC_BAG = 16;
export function relicName(r: Relic): string {
  const b = RELIC_BASES.find(x => x.id === r.base) || RELIC_BASES[0];
  return `${RARITIES[r.rar].name} ${b.name} of ${RELIC_AFFIX_BY_ID[r.aff[0]?.[0]]?.name || 'Mystery'}`;
}
export function relicIcon(r: Relic): string { return (RELIC_BASES.find(x => x.id === r.base) || RELIC_BASES[0]).icon; }
export function affixText(id: string, v: number): string {
  const a = RELIC_AFFIX_BY_ID[id];
  if (!a) return '';
  return a.pct ? `+${(v * 100).toFixed(1)}% ${a.desc}` : `+${v.toFixed(a.id === 'regen' ? 1 : 0)} ${a.desc}`;
}
export type RelicStats = Record<string, number>;
export function relicStats(list: Relic[]): RelicStats {
  const s: RelicStats = { dmg: 0, hp: 0, spd: 0, dr: 0, regen: 0, gold: 0, steal: 0 };
  for (const r of list) for (const [k, v] of r.aff) s[k] = (s[k] || 0) + v;
  s.dr = Math.min(0.3, s.dr); s.spd = Math.min(0.25, s.spd); s.steal = Math.min(0.3, s.steal);
  return s;
}

// ---------------------------------------------------------------- Tutorial quests
export interface QuestDef { text: string; hint: string; goal: number; reward: Cost; xp: number }
export const QUESTS: QuestDef[] = [
  { text: 'Found your Keep', hint: 'Walk out of the Royal Town, press B (or 🔨) and place your Keep. Pick land near forest, hills and water.', goal: 1, reward: { gold: 100 }, xp: 20 },
  { text: 'Build a Farm', hint: 'Farms grow food on open grassland inside your territory.', goal: 1, reward: { gold: 40, wood: 60 }, xp: 20 },
  { text: 'Build a Lumber Mill', hint: 'Place it next to forest — more trees nearby means more wood.', goal: 1, reward: { gold: 60 }, xp: 25 },
  { text: 'Build a Windmill', hint: 'Most buildings need ⚡ power. Windmills on hills give +50%.', goal: 1, reward: { wood: 50, stone: 40 }, xp: 25 },
  { text: 'Build Houses', hint: 'Every building needs workers. Houses give them a home.', goal: 1, reward: { gold: 50, food: 60 }, xp: 25 },
  { text: 'Build a Quarry', hint: 'Place it next to hills to quarry stone.', goal: 1, reward: { gold: 80, wood: 40 }, xp: 30 },
  { text: 'Hunt 3 monsters', hint: 'Leave your walls and slay wolves, boars or bandits (hold left click to attack).', goal: 3, reward: { gold: 60 }, xp: 40 },
  { text: 'Upgrade your Keep to level 2', hint: 'Right-click your Keep and press Upgrade. It widens your land and unlocks new buildings.', goal: 2, reward: { gold: 150, stone: 150 }, xp: 60 },
  { text: 'Build a Barracks', hint: 'Barracks train soldiers. Find it in the Military tab of the build menu.', goal: 1, reward: { gold: 150, food: 100 }, xp: 60 },
  { text: 'Train 3 soldiers', hint: 'Right-click your Barracks and train Spearmen or Archers.', goal: 3, reward: { gold: 100, iron: 40 }, xp: 70 },
  { text: 'Plant an Outpost', hint: 'Outposts claim new land anywhere. Their goods come home by caravan — protect them!', goal: 1, reward: { gold: 200 }, xp: 80 },
];
/** Monster materials needed to temper to `lvl`. */
export function forgeMats(lvl: number): Record<string, number> {
  return lvl === 3 ? { fang: 2 } : lvl === 4 ? { trollheart: 1, fang: 2 } : lvl === 5 ? { golemcore: 1, trollheart: 1 } : {};
}

// ---------------------------------------------------------------- Doctrines (pick one per tier)
export interface TechDef { id: string; tier: number; branch: 'trade' | 'war' | 'arcane'; name: string; icon: string; desc: string }
export const TECH_TIERS = [
  { keep: 2, cost: { gold: 400, wood: 150 } as Cost },
  { keep: 3, cost: { gold: 1200, stone: 300, iron: 80 } as Cost },
  { keep: 4, cost: { gold: 3000, iron: 250, crystal: 60 } as Cost },
  { keep: 5, cost: { gold: 6000, iron: 500, crystal: 200 } as Cost },
];
export const TECHS: TechDef[] = [
  { id: 'guilds', tier: 0, branch: 'trade', name: 'Merchant Guilds', icon: '💰', desc: '+20% gold production.' },
  { id: 'drill', tier: 0, branch: 'war', name: 'Drill Yards', icon: '🛡️', desc: 'Soldiers +25% health.' },
  { id: 'ley', tier: 0, branch: 'arcane', name: 'Ley Lines', icon: '⚡', desc: '+25% power from all generators.' },
  { id: 'roads', tier: 1, branch: 'trade', name: 'Paved Roads', icon: '🛤️', desc: 'Caravans +60% speed and double health.' },
  { id: 'steel', tier: 1, branch: 'war', name: 'Tempered Steel', icon: '⚔️', desc: 'Soldiers +20% damage, your weapons +5%.' },
  { id: 'wards', tier: 1, branch: 'arcane', name: 'Warding Runes', icon: '🔮', desc: 'Towers and the Keep deal +25% damage.' },
  { id: 'banking', tier: 2, branch: 'trade', name: 'Banking', icon: '🏦', desc: '+50% storage, upkeep -25%.' },
  { id: 'conscription', tier: 2, branch: 'war', name: 'Conscription', icon: '📯', desc: 'Housing +40%, training 40% faster.' },
  { id: 'runes', tier: 2, branch: 'arcane', name: 'Crystal Resonance', icon: '💎', desc: '+40% crystal production, abilities +15% damage.' },
  { id: 'empire', tier: 3, branch: 'trade', name: 'Golden Age', icon: '👑', desc: '+20% production of everything.' },
  { id: 'warlord', tier: 3, branch: 'war', name: 'Warlord', icon: '🐎', desc: 'Soldiers +20% speed and +15% damage; army cap +50%.' },
  { id: 'archmage', tier: 3, branch: 'arcane', name: 'Archmage', icon: '🧙', desc: 'Abilities +25% damage and 20% shorter cooldowns.' },
];
export const TECH_BY_ID: Record<string, TechDef> = Object.fromEntries(TECHS.map(t => [t.id, t]));

export function netWorthValue(res: Res): number {
  let v = 0;
  for (const k of RES) v += res[k] * RES_INFO[k].value;
  return v;
}

export const PLAYER_COLORS = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#bfef45', '#fabed4', '#469990', '#dcbeff', '#9a6324', '#fffac8', '#800000', '#aaffc3', '#808000', '#ffd8b1', '#000075', '#ffffff'];
