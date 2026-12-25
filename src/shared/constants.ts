// Core tunables shared by client and server.
export const TILE = 32;                 // pixels per tile
export const CHUNK = 16;                // tiles per terrain chunk
export const TICK_RATE = 20;            // server simulation ticks / second
export const DT = 1 / TICK_RATE;
export const BUILDING_SNAPSHOT_EVERY = 5; // ticks
export const ME_EVERY = 5;              // ticks between private-state updates

export const PLAYER_RADIUS = 14;
export const PLAYER_SPEED = 185;        // px / s
export const BASE_HP = 100;

export const SAFE_RADIUS_TILES = 12;    // the Royal Town in the center: no combat
export const VIEW_HALF_W = 1500;        // interest-management half extents (px)
export const VIEW_HALF_H = 1000;

export const MAX_CLAN = 5;
export const CLAN_COST = 500;
export const SPAWN_SHIELD = 300;        // s - newbie / respawn protection
export const RESPAWN_TIME = 8;          // s
export const DEATH_LOSS = 0.75;      // share of held goods a slain lord loses
export const KILL_LOOT = 0.2;           // killer takes 20% of victim's wealth
export const TRAITOR_TIME = 600;        // s - betrayal mark
export const DAY_LENGTH = 720;          // s for a full day/night cycle

export const MAX_LEVEL = 50;
export const MAX_BUILDING_LEVEL = 5;

// The map starts large and grows a little with every citizen of the realm.
export const BASE_AREA = 800000;        // tiles^2 for an empty realm (about 505 tiles across the radius)
export const AREA_PER_PLAYER = 8000;    // tiles^2 added per account
export function worldRadiusTiles(numAccounts: number): number {
  return Math.round(Math.sqrt((BASE_AREA + Math.max(0, numAccounts) * AREA_PER_PLAYER) / Math.PI));
}

export function xpForLevel(level: number): number {
  return Math.round(80 * Math.pow(level - 1, 1.8));
}
export function levelForXp(xp: number): number {
  let l = 1;
  while (l < MAX_LEVEL && xp >= xpForLevel(l + 1)) l++;
  return l;
}

// Input bitmask
export const KEY_UP = 1, KEY_DOWN = 2, KEY_LEFT = 4, KEY_RIGHT = 8;

export function keysToVector(keys: number): [number, number] {
  let x = 0, y = 0;
  if (keys & KEY_UP) y -= 1;
  if (keys & KEY_DOWN) y += 1;
  if (keys & KEY_LEFT) x -= 1;
  if (keys & KEY_RIGHT) x += 1;
  if (x && y) { x *= Math.SQRT1_2; y *= Math.SQRT1_2; }
  return [x, y];
}

// Player status flags (sent in snapshots)
export const F_SHIELD = 1, F_CLOAK = 2, F_IRONSKIN = 4, F_HASTE = 8, F_SLOW = 16,
  F_CROWN = 32, F_TRAITOR = 64, F_DEAD = 128, F_ATTACK = 256, F_RECALL = 512,
  F_WARCRY = 1024, F_BOUNTY = 2048, F_REVOLT_TARGET = 4096, F_PILLAGE = 8192;

// Building flags
export const BF_CONSTRUCTING = 1, BF_DISABLED = 2, BF_UNPOWERED = 4, BF_BLACKOUT = 8, BF_COLLAPSING = 16, BF_CUTOFF = 32, BF_STOCK = 64, BF_UNSTAFFED = 128;

/** Cosmetic civilisation styles: how a realm's buildings, lord and soldiers look. Free to switch. */
export const STYLES: { id: string; name: string; icon: string; desc: string }[] = [
  { id: 'medieval', name: 'Medieval', icon: '🏰', desc: 'Stone castles, timber halls and knights in plate.' },
  { id: 'egyptian', name: 'Egyptian', icon: '🏜️', desc: 'A pyramid Keep, sandstone temples and obelisks. Your lord walks as a winged god.' },
  { id: 'modern', name: 'Modern', icon: '🏙️', desc: 'A glass tower HQ, concrete and steel, wind turbines. Soldiers in helmets and camo.' },
  { id: 'eastern', name: 'Eastern', icon: '⛩️', desc: 'Pagoda castles, red lacquer and torii gates. Your lord as a samurai.' },
];
export const STYLE_IDS = STYLES.map(s => s.id);
