import { TerrainMap } from '../shared/terrain';
import {
  TILE, DT, SAFE_RADIUS_TILES, BASE_HP, PLAYER_SPEED, PLAYER_RADIUS, SPAWN_SHIELD, worldRadiusTiles, levelForXp,
} from '../shared/constants';
import {
  BUILDING_BY_ID, CLASS_BY_ID, ARMOR_BY_ID, emptyRes, Res, RES, BuildingDef, PLAYER_COLORS, claimRadius,
} from '../shared/defs';
import { TILE_INFO } from '../shared/terrain';
import { E, LeaderEntry } from '../shared/protocol';
import { SpatialHash } from './spatial';
import type {
  Account, AccountRuntime, Player, Monster, Footman, Projectile, Building, Clan, WorldEvent, Conn, Source,
} from './types';

export function newRuntime(): AccountRuntime {
  return {
    bids: new Set(), keep: null, nw: 0, bldValue: 0, powerProd: 0, powerCons: 0, eff: 1, income: emptyRes(), upkeep: 0,
    caps: emptyRes(), blackoutUntil: 0, infoVer: 1, rank: 0, smith: 0, footmen: 0, royalBounty: 0, lastAlert: 0,
    invites: new Set(), chatReady: 0,
  };
}

export class World {
  seed: number;
  time = 0;
  tick = 0;
  R: number;
  terrain: TerrainMap;
  nextId = 1;

  accounts = new Map<number, Account>();
  byName = new Map<string, Account>();
  byToken = new Map<string, Account>();
  byEmail = new Map<string, Account>();
  players = new Map<number, Player>();
  monsters = new Map<number, Monster>();
  footmen = new Map<number, Footman>();
  projectiles = new Map<number, Projectile>();
  buildings = new Map<number, Building>();
  clans = new Map<string, Clan>();

  occ = new Map<number, number>();
  bchunks = new Map<number, Set<Building>>();
  pHash = new SpatialHash<Player>(128);
  mHash = new SpatialHash<Monster>(128);
  fHash = new SpatialHash<Footman>(128);

  events: WorldEvent[] = [];
  leaderboard: LeaderEntry[] = [];
  crownId = 0;
  revolt: { target: number; until: number } | null = null;
  revoltReadyAt = 0;
  meteors: { x: number; y: number; at: number; src: Source; dmg: number }[] = [];
  keeps = new Set<Building>();
  claims = new Set<Building>();   // keeps + outposts: everything that claims territory

  // hooks wired up by the network layer
  sendTo: (accId: number, msg: unknown) => void = () => {};
  broadcast: (msg: unknown) => void = () => {};
  sendClan: (tag: string, msg: unknown) => void = () => {};

  constructor(seed: number) {
    this.seed = seed;
    this.R = worldRadiusTiles(0);
    this.terrain = new TerrainMap(seed, this.R);
  }

  id(): number { return this.nextId++; }

  updateRadius() {
    const R = worldRadiusTiles(this.accounts.size);
    if (R > this.R) {
      this.R = R;
      this.terrain.setRadius(R);
      this.system(`🗺️ The realm expands! New lands have risen from the sea.`);
    }
  }

  // ------------------------------------------------------------------ helpers
  tkey(tx: number, ty: number): number { return (tx + 32768) * 65536 + (ty + 32768); }
  ckey(cx: number, cy: number): number { return (cx + 32768) * 65536 + (cy + 32768); }

  isSafe(x: number, y: number): boolean { return Math.hypot(x, y) < SAFE_RADIUS_TILES * TILE; }

  friendly(a: number, b: number): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    const A = this.accounts.get(a), B = this.accounts.get(b);
    return !!(A && B && A.clan && A.clan === B.clan);
  }

  buildingAtTile(tx: number, ty: number): Building | undefined {
    const id = this.occ.get(this.tkey(tx, ty));
    return id ? this.buildings.get(id) : undefined;
  }

  blockFor(accId: number) {
    return (tx: number, ty: number): boolean => {
      if (!TILE_INFO[this.terrain.tile(tx, ty)].walk) return true;
      const id = this.occ.get(this.tkey(tx, ty));
      if (!id) return false;
      const b = this.buildings.get(id)!;
      if (b.type === 'gate' && this.friendly(b.owner, accId)) return false;
      return true;
    };
  }
  monsterBlock = (tx: number, ty: number): boolean => {
    if (!TILE_INFO[this.terrain.tile(tx, ty)].walk) return true;
    if (Math.hypot(tx + 0.5, ty + 0.5) < SAFE_RADIUS_TILES + 1) return true;
    return this.occ.has(this.tkey(tx, ty));
  };

  tileSpeed(x: number, y: number): number {
    return TILE_INFO[this.terrain.tile(Math.floor(x / TILE), Math.floor(y / TILE))].speed || 1;
  }

  ev(x: number, y: number, d: (number | string)[]) { this.events.push({ x, y, d }); }
  personal(to: number, d: (number | string)[]) { this.events.push({ x: 0, y: 0, d, to }); }

  system(text: string, to?: number) {
    const msg = { t: 'chat', ch: 'sys', from: '', text };
    if (to) this.sendTo(to, msg); else this.broadcast(msg);
  }
  toast(to: number, text: string, kind: 'info' | 'bad' | 'good' = 'info') {
    this.sendTo(to, { t: 'toast', text, kind });
  }

  // ------------------------------------------------------------------ accounts
  createAccount(name: string, passHash: string, salt: string, token: string, cls: string, color: string, bot = false): Account {
    if (!CLASS_BY_ID[cls]) cls = 'knight';
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) color = PLAYER_COLORS[this.accounts.size % PLAYER_COLORS.length];
    const res = emptyRes();
    res.gold = 250; res.wood = 80; res.stone = 40; res.food = 40;
    const acc: Account = {
      id: this.id(), name, nameLower: name.toLowerCase(), email: '', emailVerified: false, passHash, salt, token, cls, color, res,
      weapons: [CLASS_BY_ID[cls].weapon], weapon: CLASS_BY_ID[cls].weapon, armor: 'none',
      abilities: ['dash'], slots: ['dash', null, null, null], potions: 2, bombs: 0,
      xp: 0, level: 1, kills: 0, deaths: 0, clan: null, x: 0, y: 0, inWorld: false, bounty: 0,
      created: Date.now(), lastSeen: Date.now(), bot, titles: [], traitorUntil: 0, shieldLeft: SPAWN_SHIELD,
      bestNW: 0, destroyed: 0, forge: {}, rt: newRuntime(),
    };
    this.registerAccount(acc);
    this.updateRadius();
    return acc;
  }

  registerAccount(acc: Account) {
    this.accounts.set(acc.id, acc);
    this.byName.set(acc.nameLower, acc);
    if (acc.token) this.byToken.set(acc.token, acc);
    if (acc.email) this.byEmail.set(acc.email, acc);
  }

  setEmail(acc: Account, email: string, verified: boolean) {
    if (acc.email && this.byEmail.get(acc.email) === acc) this.byEmail.delete(acc.email);
    acc.email = email;
    acc.emailVerified = verified;
    if (email) this.byEmail.set(email, acc);
  }

  /** Replace the session token (invalidates every other logged-in session). */
  setToken(acc: Account, token: string) {
    if (acc.token) this.byToken.delete(acc.token);
    acc.token = token;
    if (token) this.byToken.set(token, acc);
  }

  maxHp(acc: Account): number {
    const c = CLASS_BY_ID[acc.cls], a = ARMOR_BY_ID[acc.armor];
    return Math.round(BASE_HP + c.hp + a.hp + 4 * (acc.level - 1));
  }

  speed(p: Player): number {
    const c = CLASS_BY_ID[p.acc.cls], a = ARMOR_BY_ID[p.acc.armor];
    let s = PLAYER_SPEED * (1 + c.speed + a.speed);
    if (p.hasteUntil > this.time) s *= 1.3;
    if (p.slowUntil > this.time) s *= 0.5;
    if (p.recallAt) s *= 0.35;
    return s * this.tileSpeed(p.x, p.y);
  }

  addXp(acc: Account, xp: number) {
    acc.xp += Math.round(xp);
    const lvl = levelForXp(acc.xp);
    if (lvl > acc.level) {
      acc.level = lvl;
      acc.rt.infoVer++;
      const p = this.players.get(acc.id);
      if (p) {
        const old = p.maxHp;
        p.maxHp = this.maxHp(acc);
        p.hp = Math.min(p.maxHp, p.hp + (p.maxHp - old) + p.maxHp * 0.3);
        this.ev(p.x, p.y, [E.LEVEL, p.id, lvl]);
      }
      this.toast(acc.id, `⭐ Level ${lvl}! New gear and abilities may be unlocked.`, 'good');
    }
  }

  addRes(acc: Account, res: Partial<Res>, mult = 1) {
    for (const k of RES) if (res[k]) acc.res[k] += res[k]! * mult;
  }

  // ------------------------------------------------------------------ players
  spawnPlayer(acc: Account, conn: Conn | null): Player {
    let p = this.players.get(acc.id);
    if (p) {
      p.conn = conn;
      p.removeAt = 0;
      return p;
    }
    let x = acc.x, y = acc.y;
    if (!acc.inWorld || this.blockFor(acc.id)(Math.floor(x / TILE), Math.floor(y / TILE))) {
      [x, y] = this.townSpawnPoint();
    }
    p = {
      id: acc.id, acc, x, y, angle: 0, hp: 1, maxHp: 1, alive: true, respawnAt: 0, mx: 0, my: 0, firing: false,
      lastSeq: 0, inputQ: [], attackReady: 0, swingT: -10, shieldUntil: this.time + acc.shieldLeft,
      hasteUntil: 0, slowUntil: 0, ironUntil: 0, cloakUntil: 0, warcryUntil: 0, eagleUntil: 0, pillageUntil: 0,
      recallAt: 0, healUntil: 0, healRate: 0, cds: {}, lastCombat: -100, lastHitBy: 0, lastHitTime: -100,
      conn, removeAt: 0, bot: null,
    };
    p.maxHp = this.maxHp(acc);
    p.hp = p.maxHp;
    acc.inWorld = true;
    this.players.set(acc.id, p);
    return p;
  }

  townSpawnPoint(): [number, number] {
    for (let i = 0; i < 50; i++) {
      const a = Math.random() * Math.PI * 2, r = (2 + Math.random() * (SAFE_RADIUS_TILES - 4)) * TILE;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      if (!this.blockFor(0)(Math.floor(x / TILE), Math.floor(y / TILE))) return [x, y];
    }
    return [TILE * 2, TILE * 2];
  }

  removePlayer(p: Player) {
    p.acc.x = p.x; p.acc.y = p.y;
    p.acc.inWorld = p.alive;
    p.acc.shieldLeft = Math.max(0, p.shieldUntil - this.time);
    p.acc.lastSeen = Date.now();
    this.players.delete(p.id);
  }

  // ------------------------------------------------------------------ buildings
  addBuilding(b: Building) {
    this.buildings.set(b.id, b);
    for (let y = 0; y < b.def.h; y++)
      for (let x = 0; x < b.def.w; x++) this.occ.set(this.tkey(b.tx + x, b.ty + y), b.id);
    const ck = this.ckey(Math.floor(b.tx / 8), Math.floor(b.ty / 8));
    let s = this.bchunks.get(ck);
    if (!s) { s = new Set(); this.bchunks.set(ck, s); }
    s.add(b);
    const acc = this.accounts.get(b.owner);
    if (acc) {
      acc.rt.bids.add(b.id);
      if (b.type === 'keep') { acc.rt.keep = b; this.keeps.add(b); }
    }
    if (b.type === 'keep' || b.type === 'outpost') this.claims.add(b);
  }

  removeBuilding(b: Building) {
    this.buildings.delete(b.id);
    for (let y = 0; y < b.def.h; y++)
      for (let x = 0; x < b.def.w; x++) {
        const k = this.tkey(b.tx + x, b.ty + y);
        if (this.occ.get(k) === b.id) this.occ.delete(k);
      }
    const ck = this.ckey(Math.floor(b.tx / 8), Math.floor(b.ty / 8));
    const s = this.bchunks.get(ck);
    if (s) { s.delete(b); if (!s.size) this.bchunks.delete(ck); }
    const acc = this.accounts.get(b.owner);
    if (acc) {
      acc.rt.bids.delete(b.id);
      if (acc.rt.keep === b) acc.rt.keep = null;
    }
    this.keeps.delete(b);
    this.claims.delete(b);
  }

  buildingsInRect(x0: number, y0: number, x1: number, y1: number, out: Building[] = []): Building[] {
    // building origin tile can be up to 3 tiles left/up of what overlaps the rect
    const cx0 = Math.floor((x0 / TILE - 3) / 8), cx1 = Math.floor(x1 / TILE / 8);
    const cy0 = Math.floor((y0 / TILE - 3) / 8), cy1 = Math.floor(y1 / TILE / 8);
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) {
        const s = this.bchunks.get(this.ckey(cx, cy));
        if (!s) continue;
        for (const b of s) {
          const bx0 = b.tx * TILE, by0 = b.ty * TILE;
          if (bx0 + b.def.w * TILE >= x0 && bx0 <= x1 && by0 + b.def.h * TILE >= y0 && by0 <= y1) out.push(b);
        }
      }
    return out;
  }

  bcenter(b: Building): [number, number] {
    return [(b.tx + b.def.w / 2) * TILE, (b.ty + b.def.h / 2) * TILE];
  }

  /** Centre (in tiles) and radius of a territory claim. */
  claimOf(b: Building): [number, number, number] {
    return [b.tx + b.def.w / 2, b.ty + b.def.h / 2, claimRadius(b.type, b.level)];
  }

  /** Which account's territory covers this tile (the claim whose edge is farthest away wins). */
  territoryOwner(tx: number, ty: number): number {
    let best = 0, bestM = -Infinity;
    for (const k of this.claims) {
      const [cx, cy, r] = this.claimOf(k);
      const m = r - Math.hypot(tx + 0.5 - cx, ty + 0.5 - cy);
      if (m >= 0 && m > bestM) { bestM = m; best = k.owner; }
    }
    return best;
  }
  inTerritoryOf(tx: number, ty: number, accId: number): boolean {
    for (const k of this.claims) {
      if (k.owner !== accId) continue;
      const [cx, cy, r] = this.claimOf(k);
      if (Math.hypot(tx + 0.5 - cx, ty + 0.5 - cy) <= r) return true;
    }
    return false;
  }
  inHostileTerritory(tx: number, ty: number, accId: number): boolean {
    for (const k of this.claims) {
      if (this.friendly(k.owner, accId)) continue;
      const [cx, cy, r] = this.claimOf(k);
      if (Math.hypot(tx + 0.5 - cx, ty + 0.5 - cy) <= r) return true;
    }
    return false;
  }
  inFriendlyTerritory(tx: number, ty: number, acc: Account): boolean {
    for (const k of this.claims) {
      if (k.owner === acc.id || !this.friendly(k.owner, acc.id)) continue;
      const [cx, cy, r] = this.claimOf(k);
      if (Math.hypot(tx + 0.5 - cx, ty + 0.5 - cy) <= r) return true;
    }
    return false;
  }

  defOf(type: string): BuildingDef { return BUILDING_BY_ID[type]; }

  rebuildHashes() {
    this.pHash.clear(); this.mHash.clear(); this.fHash.clear();
    for (const p of this.players.values()) if (p.alive) this.pHash.insert(p);
    for (const m of this.monsters.values()) this.mHash.insert(m);
    for (const f of this.footmen.values()) this.fHash.insert(f);
  }

  playerRadius() { return PLAYER_RADIUS; }
  dt() { return DT; }
}
