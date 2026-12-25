// Network protocol. JSON messages with a `t` discriminator.
// Snapshots use compact arrays to keep bandwidth low.

// Snapshot player tuple: [id, x, y, angle*100, hp, maxHp, flags, weaponIdx, swingT*100]
// Monster tuple:         [id, typeIdx, x, y, angle*100, hpPct, flags]
// Footman tuple:         [id, x, y, angle*100, hpPct, ownerId]
// Projectile tuple:      [id, projTypeIdx, x, y, vx, vy]
// Building tuple:        [id, typeIdx, tx, ty, ownerId, level, hpPct, flags, progressPct]

export const E = {
  HIT: 0, SWING: 1, BOOM: 2, DIE: 3, BDESTROY: 4, LIGHTNING: 5, DASH: 6, SHOOT: 7, LEVEL: 8,
  BUILD: 9, COIN: 10, METEOR_WARN: 11, ABILITY: 12, TELEPORT: 13, NOVA: 14, HEALFX: 15,
} as const;

// BOOM styles
export const BOOM = { FIRE: 0, CANNON: 1, METEOR: 2, FROST: 3, BOMB: 4, SHRINE: 5, MAGIC: 6, BOULDER: 7 } as const;

export interface PlayerInfo {
  id: number; name: string; color: string; cls: string; clan: string | null; armor: number; level: number; bot?: boolean; title?: string; style?: string;
}

export interface LeaderEntry { id: number; name: string; clan: string | null; nw: number; kills: number; level: number; bounty: number; color: string; online: boolean }

export type ClientMsg =
  | { t: 'login'; name: string; pass: string; cls: string; color: string; token?: string }
  | { t: 'in'; s: number; k: number; a: number; f: boolean }
  | { t: 'build'; b: string; x: number; y: number }
  | { t: 'upgrade'; id: number }
  | { t: 'repair'; id: number }
  | { t: 'demolish'; id: number }
  | { t: 'buy'; kind: 'weapon' | 'armor' | 'ability' | 'potion' | 'bomb'; id?: string; n?: number }
  | { t: 'equip'; slot: number; id: string }
  | { t: 'weapon'; id: string }
  | { t: 'ab'; slot: number; x: number; y: number }
  | { t: 'use'; item: 'potion' | 'bomb'; x: number; y: number }
  | { t: 'chat'; ch: 'all' | 'clan'; text: string }
  | { t: 'clan'; op: 'create' | 'invite' | 'accept' | 'decline' | 'leave' | 'kick'; name?: string; tag?: string }
  | { t: 'trade'; res: string; amount: number; dir: 'buy' | 'sell' }
  | { t: 'bounty'; name: string; amount: number }
  | { t: 'give'; name: string; res: string; amount: number }
  | { t: 'ping'; c: number };
