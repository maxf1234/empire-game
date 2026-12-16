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
import { BOT_PACE } from './economy';
import { relicBonus } from './relics';
import type {
  Account, AccountRuntime, Player, Monster, Footman, Projectile, Building, Clan, WorldEvent, Conn, Source, ClanWar, TradeOffer, WorldEventState,
} from './types';

export function newRuntime(): AccountRuntime {
  return {
    bids: new Set(), keep: null, nw: 0, bldValue: 0, powerProd: 0, powerCons: 0, eff: 1, income: emptyRes(), upkeep: 0,
    caps: emptyRes(), blackoutUntil: 0, infoVer: 1, rank: 0, smith: 0, footmen: 0, royalBounty: 0, lastAlert: 0,
    invites: new Set(), chatReady: 0, rstats: null, lastUnitAlert: 0, lastCartAlert: 0, markReady: 0, pop: 0, popUnits: 0, popWork: 0, staff: 1, pactOffers: new Set(), vis: [], foes: new Map(), spotted: new Set(),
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
  savedAt = 0;   // wall-clock time of the save this world was loaded from (for offline catch-up)
  meteors: { x: number; y: number; at: number; src: Source; dmg: number }[] = [];
  keeps = new Set<Building>();
  claims = new Set<Building>();   // keeps + outposts + goblin halls: everything that claims territory
  wars: ClanWar[] = [];
  offers = new Map<number, TradeOffer>();
  wevents: WorldEventState[] = [];
  nextEventAt = 0;
  castleNextAt = 0;
  goblinId = 0;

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

  private announcedR = 0;
  updateRadius() {
    if (!this.announcedR) this.announcedR = this.R;
    const R = worldRadiusTiles(this.accounts.size);
    if (R > this.R) {
      this.R = R;
      this.terrain.setRadius(R);
      // announce only noticeable growth, not every single tile
      if (R >= this.announcedR + 8) { this.announcedR = R; this.system(`🗺️ The realm expands! New lands have risen from the sea.`); }
    }
  }

  // ------------------------------------------------------------------ helpers
  tkey(tx: number, ty: number): number { return (tx + 32768) * 65536 + (ty + 32768); }
  ckey(cx: number, cy: number): number { return (cx + 32768) * 65536 + (cy + 32768); }

  isSafe(x: number, y: number): boolean { return Math.hypot(x, y) < SAFE_RADIUS_TILES * TILE; }

  /** Same clan, or bound by a peace pact: they cannot harm each other. */
  friendly(a: number, b: number): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return this.sameClan(a, b) || this.pacts.has(this.pactKey(a, b));
  }
  sameClan(a: number, b: number): boolean {
    if (a === b) return true;
    const A = this.accounts.get(a), B = this.accounts.get(b);
    return !!(A && B && A.clan && A.clan === B.clan);
  }

  // ------------------------------------------------------------------ diplomacy
  pacts = new Map<string, { a: number; b: number; since: number; breakAt: number }>();
  pactKey(a: number, b: number): string { return a < b ? `${a}:${b}` : `${b}:${a}`; }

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
      // lords and soldiers walk through buildings; only walls, and gates of others, stop them
      if (b.type === 'gate') return !this.friendly(b.owner, accId);
      return b.type === 'wall';
    };
  }
  monsterBlock = (tx: number, ty: number): boolean => {
    if (!TILE_INFO[this.terrain.tile(tx, ty)].walk) return true;
    if (Math.hypot(tx + 0.5, ty + 0.5) < SAFE_RADIUS_TILES + 1) return true;
    return this.occ.has(this.tkey(tx, ty));
  };

  /** Flying things (dragons, convoys on the old roads) only avoid the Royal Town. */
  flyBlock = (tx: number, ty: number): boolean => Math.hypot(tx + 0.5, ty + 0.5) < SAFE_RADIUS_TILES + 3;

  /** Is a real person watching this account right now? */
  online(accId: number): boolean { return !!this.players.get(accId)?.conn; }
  /** Is any real person in the realm? Bots only play while someone is. */
  humansOnline(): boolean { for (const p of this.players.values()) if (p.conn && !p.bot) return true; return false; }

  /** Remember something that happened while the lord was away, for their "while you were away" report. */
  awayNote(accId: number, key: string, text: string) {
    const a = this.accounts.get(accId);
    if (!a || a.bot || a.npc || !a.awayAt || this.online(accId)) return;
    const log = a.awayLog || (a.awayLog = []);
    const e = log.find(l => l[0] === key);
    if (e) { e[2]++; return; }
    if (log.length < 40) log.push([key, text, 1]);
  }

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
      bestNW: 0, destroyed: 0, forge: {}, mats: {}, techs: [null, null, null, null], googleSub: '', rt: newRuntime(),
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
    return Math.round(BASE_HP + c.hp + a.hp + 4 * (acc.level - 1) + relicBonus(acc).hp);
  }

  speed(p: Player): number {
    const c = CLASS_BY_ID[p.acc.cls], a = ARMOR_BY_ID[p.acc.armor];
    let s = PLAYER_SPEED * (1 + c.speed + a.speed) * (1 + relicBonus(p.acc).spd);
    if (p.hasteUntil > this.time) s *= 1.3;
    if (p.slowUntil > this.time) s *= 0.5;
    if (p.recallAt) s *= 0.35;
    return s * this.tileSpeed(p.x, p.y);
  }

  addXp(acc: Account, xp: number) {
    if (acc.bot) xp *= BOT_PACE;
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
    if (b.type === 'keep' || b.type === 'outpost' || b.type === 'goblinhall') { this.claims.add(b); if (b.type === 'outpost' && b.connected === undefined) b.connected = true; }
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
    const r = claimRadius(b.type, b.level);
    return [b.tx + b.def.w / 2, b.ty + b.def.h / 2, r];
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
  // ------------------------------------------------------------------ fog of war
  /** Static vision of an account's buildings [x, y, r] (px); refreshed by the economy tick. */
  buildingVision(acc: Account): number[][] {
    const out: number[][] = [];
    for (const id of acc.rt.bids) {
      const b = this.buildings.get(id);
      if (!b || b.collapseAt) continue;
      const [cx, cy] = this.bcenter(b);
      let r = 0;
      if (b.type === 'keep' || b.type === 'outpost') r = this.claimOf(b)[2] * TILE + 160;
      else if (b.def.vision) r = b.def.vision * (1 + 0.15 * (b.level - 1));
      else if (b.def.turret) r = b.def.turret.range + 60;
      else r = 220;
      out.push([Math.round(cx), Math.round(cy), Math.round(r)]);
    }
    // merge sources that are fully inside a bigger one
    out.sort((a, b) => b[2] - a[2]);
    const kept: number[][] = [];
    for (const v of out) if (!kept.some(k => Math.hypot(k[0] - v[0], k[1] - v[1]) + v[2] <= k[2])) kept.push(v);
    return kept;
  }
  private visCache = new Map<number, { tick: number; src: number[][] }>();
  /** Every vision source of an account (and its clan / pact allies) this tick. */
  visionOf(accId: number): number[][] {
    const c = this.visCache.get(accId);
    if (c && c.tick === this.tick) return c.src;
    const src: number[][] = [];
    const add = (id: number) => {
      const a = this.accounts.get(id);
      if (!a) return;
      src.push(...(a.rt.vis || []));
      const p = this.players.get(id);
      if (p && p.alive) src.push([p.x, p.y, p.eagleUntil > this.time ? 1000 : 640]);
    };
    add(accId);
    const A = this.accounts.get(accId);
    if (A?.clan) for (const id of this.clans.get(A.clan)?.members || []) if (id !== accId) add(id);
    for (const p of this.pacts.values()) if (p.a === accId || p.b === accId) add(p.a === accId ? p.b : p.a);
    for (const f of this.footmen.values()) if (this.friendly(f.owner, accId)) src.push([f.x, f.y, f.utype === 4 ? 200 : f.order === 'scout' ? 620 : 340]);
    this.visCache.set(accId, { tick: this.tick, src });
    return src;
  }
  canSee(accId: number, x: number, y: number, src = this.visionOf(accId)): boolean {
    for (const v of src) { const dx = v[0] - x, dy = v[1] - y; if (dx * dx + dy * dy <= v[2] * v[2]) return true; }
    return false;
  }

  /** Outposts only hold land while linked to the Keep through a chain of overlapping claims. */
  updateConnectivity(acc: Account) {
    const keep = acc.rt.keep;
    const mine = [...this.claims].filter(c => c.owner === acc.id && c.type === 'outpost');
    if (!mine.length) return;
    const full = (b: Building): [number, number, number] => [b.tx + b.def.w / 2, b.ty + b.def.h / 2, claimRadius(b.type, b.level)];
    const linked = new Set<Building>();
    const queue: Building[] = keep ? [keep] : [];
    while (queue.length) {
      const c = queue.pop()!;
      const [cx, cy, cr] = full(c);
      for (const o of mine) {
        if (linked.has(o)) continue;
        const [ox, oy, or] = full(o);
        if (Math.hypot(ox - cx, oy - cy) <= cr + or * 0.5) { linked.add(o); queue.push(o); }
      }
    }
    for (const o of mine) {
      const was = o.connected !== false;
      o.connected = linked.has(o);
      if (was && !o.connected) this.toast(acc.id, '🚩 An outpost has been cut off from your Keep! Its land is lost until the chain is restored.', 'bad');
      else if (!was && o.connected) this.toast(acc.id, '🚩 An outpost is linked to your Keep again.', 'good');
    }
  }

  inFriendlyTerritory(tx: number, ty: number, acc: Account): boolean {
    for (const k of this.claims) {
      if (k.owner === acc.id || !this.sameClan(k.owner, acc.id)) continue;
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
