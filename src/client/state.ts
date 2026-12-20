// Client-side mirror of the world: interpolation buffers, buildings, infos, private state.
import { TerrainMap, TILE_INFO } from '../shared/terrain';
import { BUILDINGS, BuildingDef, PROJ_TYPES, MONSTERS, Relic } from '../shared/defs';
import { TILE, VIEW_HALF_W, VIEW_HALF_H } from '../shared/constants';
import type { PlayerInfo, LeaderEntry } from '../shared/protocol';

export const INTERP_DELAY = 0.1;

export class Interp {
  buf: { t: number; x: number; y: number; a: number }[] = [];
  vx = 0; vy = 0;
  push(t: number, x: number, y: number, a: number) {
    const last = this.buf[this.buf.length - 1];
    if (last && t <= last.t) { last.x = x; last.y = y; last.a = a; return; }
    this.buf.push({ t, x, y, a });
    if (this.buf.length > 8) this.buf.shift();
  }
  sample(t: number): { x: number; y: number; a: number } {
    const b = this.buf;
    if (!b.length) return { x: 0, y: 0, a: 0 };
    if (t <= b[0].t) {
      if (b.length === 1 && (this.vx || this.vy)) {
        const dt = t - b[0].t;
        return { x: b[0].x + this.vx * dt, y: b[0].y + this.vy * dt, a: b[0].a };
      }
      return b[0];
    }
    for (let i = b.length - 1; i >= 0; i--) {
      if (b[i].t <= t) {
        const n = b[i + 1];
        if (!n) {
          const dt = Math.min(0.25, t - b[i].t);
          return { x: b[i].x + this.vx * dt, y: b[i].y + this.vy * dt, a: b[i].a };
        }
        const k = (t - b[i].t) / (n.t - b[i].t);
        let da = n.a - b[i].a;
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        return { x: b[i].x + (n.x - b[i].x) * k, y: b[i].y + (n.y - b[i].y) * k, a: b[i].a + da * k };
      }
    }
    return b[0];
  }
}

export interface CPlayer {
  id: number; it: Interp; x: number; y: number; a: number; hp: number; maxHp: number; flags: number; weapon: number;
  swingStart: number; seen: number; walk: number; lastX: number; lastY: number; moving: boolean;
}
export interface CMonster { id: number; type: number; it: Interp; x: number; y: number; a: number; hp: number; flags: number; swingStart: number; seen: number; walk: number; lastX: number; lastY: number }
export interface CFootman { id: number; utype: number; it: Interp; x: number; y: number; a: number; hp: number; owner: number; swingStart: number; seen: number; walk: number; lastX: number; lastY: number }
export interface CProj { id: number; type: number; it: Interp; x: number; y: number; vx: number; vy: number; life: number; total: number; seen: number; lob: boolean }
export interface CBuilding {
  id: number; type: string; def: BuildingDef; tx: number; ty: number; owner: number; level: number; hp: number; flags: number;
  prog: number; mask: number; born: number;
}

export interface MeState {
  res: Record<string, number>; caps: Record<string, number>; inc: Record<string, number>; upk: number;
  pow: [number, number]; eff: number; xp: number; lvl: number; xpCur: number; xpNext: number;
  weapons: string[]; weapon: string; forge: Record<string, number>; armor: string; abilities: string[]; slots: (string | null)[]; cds: Record<string, number>;
  potions: number; bombs: number; shield: number; keep: { id: number; tx: number; ty: number; level: number; r: number } | null;
  nw: number; rank: number; bounty: number; royal: number; cls: string; kills: number; deaths: number; dead: number;
  spd: number; recall: number; blackout: number; counts: Record<string, number>; nb: number; traitor: number;
  footmen: number; smith: number; hp: number; maxHp: number; titles: string[]; dayTime: number;
  clan: { tag: string; name: string; leader: number; members: { id: number; name: string; level: number; online: boolean; nw: number }[] } | null;
  invites: { tag: string; name: string }[];
  pop: [number, number, number, number];   // soldiers, workers wanted, housed, staffing
  mats: Record<string, number>; techs: (string | null)[];
  army: { units: number; queued: number; cap: number; order: string; groups: (number | string)[][] };
  barracks: { id: number; q: string[]; left: number }[];
  stewards?: {
    hall: { id: number; level: number; ready: boolean } | null; hireCost: number; rehire: number; log: string[];
    list: { id: number; name: string; focus: string; jobs: string[]; reserve: number; alive: boolean; hp: number; maxHp: number; x: number; y: number; status: string }[];
  };
  diplo: {
    pacts: { id: number; name: string; breakIn: number; since: number }[]; offers: { id: number; name: string }[];
    allies?: { id: number; name: string; online: boolean }[]; tradeIn?: TradeView[]; tradeOut?: TradeView[];
  };
  vis: number[][]; caravans: number;
  quest: { i: number; n: number; text: string; hint: string; cur: number; goal: number; reward: string } | null;
  relics: Relic[]; relicEq: number[]; tribute: number;
  clanBank: Record<string, number> | null; clanLog: string[];
  clanWar: { vs: string; vsName: string; us: number; them: number; startIn: number; left: number } | null;
  clanList: { tag: string; name: string; n: number }[];
}
export interface TradeView { id: number; from: string; to: string; give: Record<string, number>; want: Record<string, number>; left: number }

export interface MiniState {
  keeps: number[][]; mine: number[][]; allies: number[][]; crown: number[] | null; intel: number[][]; tyrant: number[][] | null; R: number;
  ev?: number[][];   // world events [x, y, kind, secondsLeft]
}

export interface QueuedEvent { t: number; d: (number | string)[] }

export class GameState {
  myId = 0;
  myName = '';
  seed = 0;
  R = 200;
  terrain!: TerrainMap;
  players = new Map<number, CPlayer>();
  monsters = new Map<number, CMonster>();
  footmen = new Map<number, CFootman>();
  projs = new Map<number, CProj>();
  buildings = new Map<number, CBuilding>();
  occ = new Map<number, number>();
  infos = new Map<number, PlayerInfo>();
  me: MeState | null = null;
  lb: { top: LeaderEntry[]; crown: number; revolt: { target: number; name: string; left: number } | null; players: number; accounts: number } | null = null;
  mini: MiniState | null = null;
  events: QueuedEvent[] = [];
  timeOffset = 0;       // serverTime - localTime
  offsetInit = false;
  lastSnapT = 0;
  ackSeq = 0;
  serverMe: { x: number; y: number } | null = null;
  /** until when your own swings are drawn from your clicks rather than from the server */
  predSwingUntil = 0;
  occDirty = true;
  buildingsVersion = 0;

  init(id: number, seed: number, R: number, name: string) {
    this.myId = id;
    this.seed = seed;
    this.R = R;
    this.myName = name;
    this.terrain = new TerrainMap(seed, R);
    this.players.clear(); this.monsters.clear(); this.footmen.clear(); this.projs.clear(); this.buildings.clear();
    this.occDirty = true;
  }

  localNow() { return performance.now() / 1000; }
  serverNow() { return this.localNow() + this.timeOffset; }
  renderTime() { return this.serverNow() - INTERP_DELAY; }

  tkey(tx: number, ty: number) { return (tx + 32768) * 65536 + (ty + 32768); }

  friendly(a: number, b: number): boolean {
    if (a === b) return true;
    const pacts = this.me?.diplo?.pacts;
    if (pacts && (a === this.myId || b === this.myId)) { const o = a === this.myId ? b : a; if (pacts.some(p => p.id === o)) return true; }
    const A = this.infos.get(a), B = this.infos.get(b);
    return !!(A && B && A.clan && A.clan === B.clan);
  }

  rebuildOcc() {
    if (!this.occDirty) return;
    this.occDirty = false;
    this.occ.clear();
    for (const b of this.buildings.values())
      for (let y = 0; y < b.def.h; y++) for (let x = 0; x < b.def.w; x++) this.occ.set(this.tkey(b.tx + x, b.ty + y), b.id);
    // wall auto-tiling masks
    for (const b of this.buildings.values()) {
      if (b.type !== 'wall' && b.type !== 'gate') continue;
      let m = 0;
      const nb = (dx: number, dy: number) => {
        const o = this.buildings.get(this.occ.get(this.tkey(b.tx + dx, b.ty + dy)) || 0);
        return !!o && (o.type === 'wall' || o.type === 'gate' || o.type === 'keep');
      };
      if (nb(0, -1)) m |= 1; if (nb(1, 0)) m |= 2; if (nb(0, 1)) m |= 4; if (nb(-1, 0)) m |= 8;
      b.mask = m;
    }
    this.buildingsVersion++;
  }

  blocked = (tx: number, ty: number): boolean => {
    if (!TILE_INFO[this.terrain.tile(tx, ty)].walk) return true;
    const id = this.occ.get(this.tkey(tx, ty));
    if (!id) return false;
    const b = this.buildings.get(id);
    if (!b) return false;
    if (b.type === 'gate') return !this.friendly(b.owner, this.myId);
    return b.type === 'wall';   // buildings can be walked through; walls can't
  };

  applySnapshot(msg: any, onEvent: (e: QueuedEvent) => void) {
    const tm: number = msg.tm;
    const local = this.localNow();
    const off = tm - local;
    if (!this.offsetInit) { this.timeOffset = off; this.offsetInit = true; }
    else {
      // follow the fastest-arriving packets, drift slowly
      if (off > this.timeOffset) this.timeOffset += (off - this.timeOffset) * 0.2;
      else this.timeOffset += (off - this.timeOffset) * 0.02;
    }
    this.lastSnapT = tm;
    this.ackSeq = msg.ack;
    if (msg.R && msg.R !== this.R) { this.R = msg.R; this.terrain.setRadius(msg.R); }
    if (msg.i) for (const inf of msg.i as PlayerInfo[]) this.infos.set(inf.id, inf);

    const seenP = new Set<number>();
    this.serverMe = null;
    for (const t of msg.p as number[][]) {
      const [id, x, y, a100, hp, maxHp, flags, weapon, swingAge] = t;
      seenP.add(id);
      let p = this.players.get(id);
      if (!p) {
        p = { id, it: new Interp(), x, y, a: a100 / 100, hp, maxHp, flags, weapon, swingStart: -99, seen: tm, walk: 0, lastX: x, lastY: y, moving: false };
        this.players.set(id, p);
      }
      p.it.push(tm, x, y, a100 / 100);
      p.hp = hp; p.maxHp = maxHp; p.flags = flags; p.weapon = weapon; p.seen = tm;
      // your own swing was already shown when you clicked: don't replay it a round trip later
      if (swingAge < 999 && !(id === this.myId && this.renderTime() < this.predSwingUntil)) { const s = tm - swingAge / 100; if (Math.abs(s - p.swingStart) > 0.05) p.swingStart = s; }
      if (id === this.myId) this.serverMe = { x, y };
    }
    for (const id of this.players.keys()) if (!seenP.has(id)) this.players.delete(id);

    const seenM = new Set<number>();
    for (const t of msg.m as number[][]) {
      const [id, type, x, y, a100, hp, flags, swingAge] = t;
      seenM.add(id);
      let m = this.monsters.get(id);
      if (!m) { m = { id, type, it: new Interp(), x, y, a: a100 / 100, hp, flags, swingStart: -99, seen: tm, walk: 0, lastX: x, lastY: y }; this.monsters.set(id, m); }
      m.it.push(tm, x, y, a100 / 100);
      m.hp = hp; m.flags = flags; m.seen = tm;
      if (swingAge < 999) { const s = tm - swingAge / 100; if (Math.abs(s - m.swingStart) > 0.05) m.swingStart = s; }
    }
    for (const id of this.monsters.keys()) if (!seenM.has(id)) this.monsters.delete(id);

    const seenF = new Set<number>();
    for (const t of msg.f as number[][]) {
      const [id, x, y, a100, hp, owner, swingAge, utype] = t;
      seenF.add(id);
      let f = this.footmen.get(id);
      if (!f) { f = { id, utype: utype || 0, it: new Interp(), x, y, a: a100 / 100, hp, owner, swingStart: -99, seen: tm, walk: 0, lastX: x, lastY: y }; this.footmen.set(id, f); }
      f.it.push(tm, x, y, a100 / 100);
      f.hp = hp; f.seen = tm;
      if (swingAge < 999) { const s = tm - swingAge / 100; if (Math.abs(s - f.swingStart) > 0.05) f.swingStart = s; }
    }
    for (const id of this.footmen.keys()) if (!seenF.has(id)) this.footmen.delete(id);

    const seenPr = new Set<number>();
    for (const t of msg.pr as number[][]) {
      const [id, type, x, y, vx, vy, life100] = t;
      seenPr.add(id);
      let p = this.projs.get(id);
      if (!p) {
        p = { id, type, it: new Interp(), x, y, vx, vy, life: life100 / 100, total: life100 / 100 + 0.05, seen: tm, lob: life100 >= 0 };
        p.it.vx = vx; p.it.vy = vy;
        this.projs.set(id, p);
      }
      p.it.push(tm, x, y, Math.atan2(vy, vx));
      p.life = life100 / 100;
      p.seen = tm;
    }
    // projectiles linger briefly after vanishing so they reach their impact point visually
    for (const [id, p] of this.projs) if (!seenPr.has(id) && tm - p.seen > 0.12) this.projs.delete(id);

    if (msg.b) {
      const me = this.serverMe;
      const changed = new Set<number>();
      for (const t of msg.b as number[][]) {
        const [id, typeIdx, tx, ty, owner, level, hp, flags, prog] = t;
        changed.add(id);
        let b = this.buildings.get(id);
        const def = BUILDINGS[typeIdx];
        if (!b) {
          b = { id, type: def.id, def, tx, ty, owner, level, hp, flags, prog, mask: 0, born: tm };
          this.buildings.set(id, b);
          this.occDirty = true;
        } else {
          if (b.level !== level) this.occDirty = true;
          b.level = level; b.hp = hp; b.flags = flags; b.prog = prog; b.owner = owner;
        }
      }
      if (me) {
        const x0 = me.x - VIEW_HALF_W - 200, x1 = me.x + VIEW_HALF_W + 200, y0 = me.y - VIEW_HALF_H - 200, y1 = me.y + VIEW_HALF_H + 200;
        for (const [id, b] of this.buildings) {
          if (changed.has(id)) continue;
          const bx = b.tx * TILE, by = b.ty * TILE;
          // fully inside the covered rect but not reported -> gone
          if (bx >= x0 + 100 && bx + b.def.w * TILE <= x1 - 100 && by >= y0 + 100 && by + b.def.h * TILE <= y1 - 100) {
            this.buildings.delete(id);
            this.occDirty = true;
          }
        }
      }
    }
    for (const e of msg.e as (number | string)[][]) onEvent({ t: tm, d: e });
  }

  monsterName(i: number) { return MONSTERS[i]?.name || '?'; }
  projName(i: number) { return PROJ_TYPES[i]; }
}

export const state = new GameState();
