import type { Detour } from '../shared/physics';
import type { StewardFocus, StewardJob } from '../shared/defs';
import type { Res, BuildingDef, MonsterDef, ProjType, Relic, RelicStats } from '../shared/defs';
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
  pop: number;          // population housed
  popUnits: number;     // population used by soldiers
  popWork: number;      // workers demanded by buildings
  staff: number;        // 0..1 share of jobs filled
  pactOffers: Set<number>; // lords who offered us peace
  vis: number[][];      // static vision sources from buildings
  foes: Map<number, number>; // account id -> last time they attacked us (defensive stance)
  spotted: Set<number>;      // enemy keeps our scouts have reported
  footmen: number;
  royalBounty: number;
  lastAlert: number;
  invites: Set<string>; // clan tags that invited this account
  chatReady: number;
  rstats: RelicStats | null;  // cached bonuses of equipped relics
  lastUnitAlert: number;
  lastCartAlert: number;
  markReady: number;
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
  /** cosmetic civilisation style (STYLES); absent = medieval */
  style?: string;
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
  mats: Record<string, number>;  // monster materials for the forge
  techs: (string | null)[];      // chosen doctrine per tier
  googleSub: string;             // Google account id ('' if none)
  npc?: boolean;                 // the Goblin Horde: owns strongholds, never plays
  quest?: number;                // tutorial quest index (QUESTS.length = done)
  qBase?: number;                // counter value when the current quest began
  mkills?: number;               // monsters slain
  relics?: Relic[];              // bag of hero gear
  relicEq?: number[];            // ids of equipped relics
  tributeUntil?: number;         // world time: Goblin Tribute bonus
  awayAt?: number;               // wall clock when they logged off (for the away report)
  awayRes?: Res;
  awayLog?: [string, string, number][]; // key, text, count
  stewards?: Steward[];          // base managers hired at the Steward's Hall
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
  look?: { x: number; y: number; until: number };  // the camera is peeking somewhere else (alerts, events)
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
  persist?: boolean;      // event / stronghold monsters never despawn
  castle?: number;        // goblin hall this guard belongs to
  event?: number;         // world event id
  dmgBy?: Map<number, number>; // bosses: damage dealt per account (loot is shared)
  route?: [number, number][];  // convoys: waypoints still ahead
}

export type UnitOrder = 'guard' | 'follow' | 'move' | 'hold' | 'escort' | 'scout' | 'wander' | 'spread' | 'heal';
export type UnitStance = 'aggressive' | 'defensive' | 'passive';
export const UNIT_ORDERS: UnitOrder[] = ['guard', 'follow', 'move', 'hold', 'escort', 'scout', 'wander', 'spread', 'heal'];
export const UNIT_STANCES: UnitStance[] = ['aggressive', 'defensive', 'passive'];
export interface Steward {
  id: number;
  name: string;
  focus: StewardFocus;
  jobs: StewardJob[];    // priority order; only these jobs are done
  reserve: number;       // share of storage it never spends
  fid: number;           // its walking unit (0 = slain, waiting to be rehired)
}

export interface Footman {
  id: number;
  owner: number;
  barracks: number;      // home barracks (for carts: the building that shipped the goods)
  utype: number;         // index into UNITS
  lvl: number;           // strength level (barracks level when trained)
  order: UnitOrder;
  ox: number; oy: number; // order point (march target, hold/spread spot, wander/scout centre)
  squad: number;         // 0 = reserve, 1..5 = squads the player formed
  stance: UnitStance;
  wx?: number; wy?: number; wt?: number;  // current wander/scout waypoint and when to pick a new one
  goods?: Res;           // carts only
  dest?: number;         // carts only: depot building id
  speed: number;
  x: number; y: number;
  angle: number;
  hp: number; maxHp: number;
  targetKind: 'p' | 'm' | 'f' | 'b' | '';
  target: number;
  attackReady: number;
  nextThink: number;
  slowUntil: number;
  swingT: number;
  hurtAt?: number;       // when it last took damage (soldiers heal once out of combat)
  prev?: [UnitOrder, number, number];
  det?: Detour;            // travelling round an obstacle (not saved)
  mgr?: number;          // stewards: id of the Steward record they embody  // the order to go back to after healing at base
}

export interface Source { kind: 'p' | 'b' | 'm' | 'f' | 'x'; acc: number; id: number; ability?: boolean; weapon?: boolean; name?: string }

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
  stock?: Res | null;    // goods waiting for a caravan (remote producers)
  stockSince?: number;
  queue?: string[];      // barracks training queue
  trainEnd?: number;
  connected?: boolean;   // outposts: linked to the keep through other claims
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
  bank?: Res;              // shared treasury
  log?: string[];          // recent treasury activity
}

export interface ClanWar { a: string; b: string; start: number; end: number; sa: number; sb: number }

export interface TradeOffer { id: number; from: number; to: number; give: Partial<Res>; want: Partial<Res>; at: number }

export interface WorldEventState { id: number; kind: 'dragon' | 'convoy' | 'meteor'; x: number; y: number; until: number; mid: number; region: string; tx?: number; ty?: number; guards: number[] }

export interface WorldEvent { x: number; y: number; d: (number | string)[]; to?: number }
