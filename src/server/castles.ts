// Goblin strongholds: neutral fortresses with towers, walls and a garrison.
// Smash the hall for a hoard, a relic and the Goblin Tribute; a new stronghold rises elsewhere later.
import { T } from '../shared/terrain';
import { TILE, MAX_BUILDING_LEVEL } from '../shared/constants';
import { BUILDING_BY_ID, hpMult, claimRadius } from '../shared/defs';
import { E } from '../shared/protocol';
import type { World } from './world';
import type { Account, Building } from './types';
import { spawnMonster } from './events';
import { grantRelic, rollRelic } from './relics';

const COUNT = Math.max(0, Number(process.env.CASTLES ?? 3));
const RESPAWN = 600;          // s before a fallen stronghold is replaced
export const TRIBUTE_TIME = 1800, TRIBUTE_BONUS = 0.15;

export function goblinAccount(w: World): Account {
  let g = w.goblinId ? w.accounts.get(w.goblinId) : undefined;
  if (!g) g = [...w.accounts.values()].find(a => a.npc);
  if (!g) {
    g = w.createAccount('Goblin Horde', '', '', '', 'knight', '#5f8a2a');
    g.npc = true;
    g.shieldLeft = 0;
  }
  w.goblinId = g.id;
  return g;
}

export function goblinHalls(w: World): Building[] {
  return [...w.claims].filter(b => b.type === 'goblinhall');
}

function makeBuilding(w: World, owner: number, type: string, tx: number, ty: number, level: number): Building | null {
  const def = BUILDING_BY_ID[type];
  for (let y = 0; y < def.h; y++) for (let x = 0; x < def.w; x++) {
    if (!w.terrain.buildable(tx + x, ty + y) || w.occ.has(w.tkey(tx + x, ty + y))) return null;
  }
  const maxHp = Math.round(def.hp * hpMult(level));
  const b: Building = {
    id: w.id(), type, def, owner, tx, ty, level, hp: maxHp, maxHp, buildEnd: 0, disabledUntil: 0, yieldN: 1,
    fireReady: 0, collapseAt: 0, lastHit: -100, spawnReady: 0,
  };
  w.addBuilding(b);
  return b;
}

function siteOk(w: World, cx: number, cy: number): boolean {
  if (Math.hypot(cx, cy) > w.R - 16) return false;
  let trees = 0, n = 0;
  for (let y = -10; y <= 10; y++) for (let x = -10; x <= 10; x++) {
    if (x * x + y * y > 100) continue;
    if (!w.terrain.buildable(cx + x, cy + y) || w.occ.has(w.tkey(cx + x, cy + y))) return false;
    n++; if (w.terrain.tile(cx + x, cy + y) === T.FOREST) trees++;
  }
  if (trees > n * 0.2) return false;   // open ground, so the fortress is visible and can be stormed
  for (const k of w.claims) {
    const [kx, ky, kr] = w.claimOf(k);
    if (Math.hypot(cx - kx, cy - ky) < kr + claimRadius('goblinhall', 1) + 8) return false;
  }
  return true;
}

/** Raise a stronghold. Farther from the Royal Town = stronger and richer. */
export function spawnCastle(w: World, level?: number): Building | null {
  const g = goblinAccount(w);
  for (let i = 0; i < 120; i++) {
    const a = Math.random() * Math.PI * 2, rel = 0.3 + Math.random() * 0.55;
    const cx = Math.round(Math.cos(a) * rel * w.R), cy = Math.round(Math.sin(a) * rel * w.R);
    if (!siteOk(w, cx, cy)) continue;
    const L = level || Math.max(1, Math.min(3, Math.round(rel * 3.4 - 0.5 + (Math.random() - 0.5))));
    const hall = makeBuilding(w, g.id, 'goblinhall', cx - 2, cy - 2, L);
    if (!hall) continue;
    const tl = Math.min(MAX_BUILDING_LEVEL, L + 1);
    for (const [dx, dy] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) makeBuilding(w, g.id, 'archertower', cx + dx - 1, cy + dy - 1, tl);
    if (L >= 2) for (const [dx, dy] of [[0, -7], [0, 7]]) makeBuilding(w, g.id, 'cannontower', cx + dx - 1, cy + dy - 1, tl);
    if (L >= 3) for (const [dx, dy] of [[-7, 0], [7, 0]]) makeBuilding(w, g.id, 'magetower', cx + dx - 1, cy + dy - 1, tl);
    // a ring of walls with four breaches on the diagonals
    const done = new Set<number>();
    for (let k = 0; k < 120; k++) {
      const ang = (k / 120) * Math.PI * 2;
      const off = Math.abs(((ang + Math.PI / 4) % (Math.PI / 2)) - Math.PI / 4);   // distance from the nearest diagonal
      if (off > Math.PI / 4 - 0.16) continue;
      const wx = cx + Math.round(Math.cos(ang) * 9), wy = cy + Math.round(Math.sin(ang) * 9);
      const key = w.tkey(wx, wy);
      if (done.has(key)) continue;
      done.add(key);
      makeBuilding(w, g.id, 'wall', wx, wy, Math.min(3, L));
    }
    w.system(`👺 A GOBLIN STRONGHOLD (level ${L}) has risen! Its hoard awaits whoever dares to storm it — look for ☠ on the map.`);
    return hall;
  }
  return null;
}

/** Once a second: keep the right number of strongholds and their garrisons. */
export function castleTick(w: World) {
  if (!COUNT) return;
  const t = w.time;
  const halls = goblinHalls(w);
  if (halls.length < COUNT && t >= w.castleNextAt) {
    w.castleNextAt = t + 20;
    spawnCastle(w);
  }
  for (const h of halls) {
    if (h.collapseAt || t < h.spawnReady) continue;
    let n = 0;
    for (const m of w.monsters.values()) if (m.castle === h.id) n++;
    if (n >= 3 + 2 * h.level) continue;
    h.spawnReady = t + 14;
    const [cx, cy] = w.bcenter(h);
    for (let tries = 0; tries < 10; tries++) {
      const a = Math.random() * 6.28, r = (3.5 + Math.random() * 3) * TILE;
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (w.monsterBlock(Math.floor(x / TILE), Math.floor(y / TILE))) continue;
      const m = spawnMonster(w, 'goblin', x, y, 1 + 0.35 * h.level, { castle: h.id });
      m.homeX = cx; m.homeY = cy;
      break;
    }
  }
}

/** The hall is smashed: the stronghold falls and its conquerors share the spoils. */
export function castleFallen(w: World, hall: Building, attacker: Account | undefined) {
  const L = hall.level;
  const [cx, cy] = w.bcenter(hall);
  for (const b of w.buildingsInRect(cx - 12 * TILE, cy - 12 * TILE, cx + 12 * TILE, cy + 12 * TILE)) {
    if (b.owner === hall.owner && !b.collapseAt) b.collapseAt = w.time + 0.3 + Math.random() * 2.5;
  }
  for (const m of [...w.monsters.values()]) if (m.castle === hall.id) { w.monsters.delete(m.id); w.ev(m.x, m.y, [E.DIE, 1, m.id, m.typeIdx]); }
  w.castleNextAt = w.time + RESPAWN;
  if (!attacker || attacker.npc) { w.system('👺 A goblin stronghold has collapsed.'); return; }
  // the conqueror and allies fighting nearby share the hoard
  const winners = new Set<Account>([attacker]);
  for (const p of w.pHash.query(cx, cy, 1500)) if (p.alive && w.friendly(p.id, attacker.id)) winners.add(p.acc);
  for (const acc of winners) {
    const lead = acc === attacker;
    const k = lead ? 1 : 0.5;
    acc.res.gold += Math.round(500 * L * k);
    acc.res.iron += Math.round(40 * L * k);
    acc.res.crystal += Math.round(14 * L * k);
    acc.tributeUntil = w.time + TRIBUTE_TIME;
    w.addXp(acc, 220 * L * k);
    if (lead) {
      grantRelic(w, acc, rollRelic(w, L * 0.6, Math.min(2, L)), 'won');
      if (!acc.titles.includes('Goblin Slayer')) { acc.titles.push('Goblin Slayer'); acc.rt.infoVer++; }
    } else if (Math.random() < 0.5) grantRelic(w, acc, rollRelic(w, L * 0.4), 'won');
    w.toast(acc.id, `👺 Stronghold conquered! Goblin Tribute: +${Math.round(TRIBUTE_BONUS * 100)}% production for 30 minutes.`, 'good');
  }
  w.ev(cx, cy - 30, [E.COIN, 500 * L]);
  w.system(`👺🔥 ${attacker.name}${winners.size > 1 ? ` and ${winners.size - 1} allies` : ''} stormed a level ${L} goblin stronghold and seized its hoard!`);
}
