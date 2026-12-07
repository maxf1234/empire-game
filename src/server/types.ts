import type { Res, BuildingDef, MonsterDef, ProjType } from '../shared/defs';
import type { WebSocket } from 'ws';

export interface AccountRuntime {
  bids: Set<number>;
  keep: Building | null;
  nw: number;
  bldValue: number;
  powerProd: number;
  powerCons: number;
  eff: number;
  income: Res;          // net per-second income (for UI)
  upkeep: number;
  caps: Res;
  blackoutUntil: number;
  infoVer: number;
  rank: number;
  smith: number;        // best blacksmith level
  footmen: number;
  royalBounty: number;
  lastAlert: number;
  invites: Set<string>; // clan tags that invited this account
  chatReady: number;
}

export interface Account {
  id: number;
  name: string;
  nameLower: string;
  email: string;          // lowercase; '' for bots and legacy accounts
  emailVerified: boolean;
  passHash: string;
  salt: string;
  token: string;
  cls: string;
  color: string;
  res: Res;
  weapons: string[];
  weapon: string;
  armor: string;
  abilities: string[];
  slots: (string | null)[];
  potions: number;
  bombs: number;
  xp: number;
  level: number;
  kills: number;
  deaths: number;
  clan: string | null;
  x: number;
  y: number;
  inWorld: boolean;
  bounty: number;
  created: number;
  lastSeen: number;
  bot: boolean;
  titles: string[];
  traitorUntil: number;
  shieldLeft: number;
  bestNW: number;
  destroyed: number;
  forge: Record<string, number>; // weapon id -> masterwork level (+0..+5)
  rt: AccountRuntime;
}

export interface Conn {
  ws: WebSocket;
  acc: Account | null;
  knownInfo: Map<number, number>;
  lastR: number;
  alive: boolean;
  msgBudget: number;
  ip: string;
  busy: boolean;          // an async auth step is in flight
}

export interface Player {
  id: number;
  acc: Account;
  x: number; y: number;
  angle: number;
  hp: number; maxHp: number;
  alive: boolean;
  respawnAt: number;
  mx: number; my: number;
  firing: boolean;
  lastSeq: number;
  inputQ: { s: number; k: number; a: number; f: boolean }[];
  attackReady: number;
  swingT: number;
  shieldUntil: number;
  hasteUntil: number;
  slowUntil: number;
  ironUntil: number;
  cloakUntil: number;
  warcryUntil: number;
  eagleUntil: number;
  pillageUntil: number;
  recallAt: number;
  healUntil: number;
  healRate: number;
  cds: Record<string, number>;
  lastCombat: number;
  lastHitBy: number;      // account id
  lastHitTime: number;
  conn: Conn | null;
  removeAt: number;       // when a disconnected character leaves the world
  bot: BotBrain | null;
}

export interface BotBrain {
  nextThink: number;
  goalX: number; goalY: number;
  mode: 'settle' | 'build' | 'hunt' | 'fight' | 'flee' | 'raid';
  target: number;          // entity id
  targetKind: 'p' | 'm' | 'b' | '';
  aggression: number;
  buildOrder: number;
}

export interface Monster {
  id: number;
  def: MonsterDef;
  typeIdx: number;
  x: number; y: number;
  angle: number;
  hp: number; maxHp: number;
  mult: number;
  homeX: number; homeY: number;
  targetKind: 'p' | 'f' | '';
  target: number;
  attackReady: number;
  nextThink: number;
  wanderX: number; wanderY: number;
  lastNear: number;
  slowUntil: number;
  swingT: number;
}

export interface Footman {
  id: number;
  owner: number;
  barracks: number;
  x: number; y: number;
  angle: number;
  hp: number; maxHp: number;
  targetKind: 'p' | 'm' | 'f' | '';
  target: number;
  attackReady: number;
  nextThink: number;
  slowUntil: number;
  swingT: number;
}

export interface Source { kind: 'p' | 'b' | 'm' | 'f' | 'x'; acc: number; id: number; ability?: boolean; weapon?: boolean }

export interface Projectile {
  id: number;
  type: ProjType;
  typeIdx: number;
  x: number; y: number;
  vx: number; vy: number;
  life: number;
  dmg: number;
  bld: number;
  splash: number;
  src: Source;
  lob: boolean;          // lobbed: explodes at end of flight, no mid-air collision
  siege: boolean;        // only damages buildings
  slow?: number;
  chain?: number;        // stormbow: extra enemies the hit arcs to
  hitMonsters: boolean;
}

export interface Building {
  id: number;
  type: string;
  def: BuildingDef;
  owner: number;
  tx: number; ty: number;
  level: number;
  hp: number; maxHp: number;
  buildEnd: number;
  disabledUntil: number;
  yieldN: number;
  fireReady: number;
  collapseAt: number;
  lastHit: number;
  spawnReady: number;
}

export interface Clan {
  tag: string;
  name: string;
  leader: number;
  members: number[];
  created: number;
}

export interface WorldEvent { x: number; y: number; d: (number | string)[]; to?: number }
