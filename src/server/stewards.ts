// Stewards: base managers that live at the Steward's Hall. Each one walks to a building to work on it,
// picks jobs in the priority order its lord set (repair, train, upgrade, build), prefers buildings that
// fit its focus, never spends below its reserve, and can be killed.
import { TILE, DT, MAX_BUILDING_LEVEL } from '../shared/constants';
import {
  BUILDING_BY_ID, UNITS, UNIT_BY_ID, UNIT_STEWARD, upgradeCost, RES, Cost,
  STEWARD_FOCI, STEWARD_JOBS, STEWARD_RESERVES, stewardHireCost, STEWARD_REHIRE, StewardFocus, StewardJob,
} from '../shared/defs';
import { moveCircle, steerAround } from '../shared/physics';
import type { World } from './world';
import type { Account, Building, Footman, Steward } from './types';
import { placeBuilding, upgradeBuilding, repairBuilding, repairCost, countType, buildCostMult } from './buildings';
import { trainUnit, armySize } from './army';
import { findSite, PLAN } from './bots';

const NAMES = ['Aldous', 'Bertrand', 'Cressida', 'Dunstan', 'Edith', 'Florian', 'Gisela', 'Hamon', 'Ida', 'Jasper', 'Lucan', 'Matilda', 'Norbert', 'Odo', 'Philippa', 'Reginald', 'Sybil', 'Theobald', 'Ursula', 'Wilfred'];

/** What to build for each focus: [type, wanted count], first unmet one wins. */
const PLANS: Record<StewardFocus, [string, number][]> = {
  balanced: PLAN,
  resources: [['farm', 2], ['lumbermill', 2], ['quarry', 1], ['windmill', 2], ['house', 3], ['goldmine', 1], ['warehouse', 1], ['farm', 3], ['ironmine', 1],
    ['lumbermill', 3], ['quarry', 2], ['market', 1], ['goldmine', 2], ['crystalmine', 1], ['treasury', 1], ['watermill', 1], ['farm', 5], ['warehouse', 2], ['manashrine', 1]],
  secure: [['archertower', 2], ['barracks', 1], ['archertower', 4], ['cannontower', 1], ['watchtower', 1], ['magetower', 1], ['cannontower', 2],
    ['barracks', 2], ['archertower', 6], ['temple', 1], ['trebuchet', 1], ['magetower', 2], ['cannontower', 3]],
  expand: [['house', 3], ['outpost', 1], ['farm', 2], ['outpost', 2], ['house', 5], ['windmill', 2], ['outpost', 3], ['house', 7], ['outpost', 4], ['outpost', 5], ['outpost', 6]],
  upgrade: [['house', 2], ['farm', 2], ['windmill', 1]],
};
const ECON = new Set(['economy', 'power']);

/** How much a focus wants a building upgraded (0 = not at all). */
function upgradeWeight(focus: StewardFocus, b: Building): number {
  if (b.type === 'wall' || b.type === 'gate') return 0;
  switch (focus) {
    case 'resources': return ECON.has(b.def.cat) ? 3 : b.type === 'keep' ? 1 : 0;
    case 'secure': return b.def.cat === 'defense' || b.def.cat === 'military' ? 3 : b.type === 'keep' ? 1.5 : 0;
    case 'expand': return b.type === 'keep' ? 4 : b.type === 'outpost' ? 3 : b.type === 'house' ? 2 : 0;
    case 'upgrade': return b.type === 'keep' ? 3 : 2;
    default: return b.type === 'keep' ? 3 : 1;
  }
}

interface Task { job: StewardJob; label: string; bid?: number; type?: string; tx?: number; ty?: number; unit?: string; until: number; workAt?: number }
const tasks = new Map<number, Task>();                  // by footman id
const idle = new Map<number, { x: number; y: number; at: number; why: string }>();
const cooldown = new Map<string, number>();             // `${fid}:${job}` -> retry time
const logs = new Map<number, string[]>();               // by account

function log(acc: Account, text: string) {
  let l = logs.get(acc.id);
  if (!l) logs.set(acc.id, l = []);
  l.unshift(text);
  if (l.length > 8) l.pop();
}

export function hallOf(w: World, acc: Account): Building | null {
  for (const id of acc.rt.bids) { const b = w.buildings.get(id); if (b && b.type === 'stewardhall' && !b.collapseAt) return b; }
  return null;
}
const hallReady = (b: Building | null) => !!b && !(b.buildEnd && b.level === 1);

/** Can it pay `cost` and still keep `reserve` of every store full? */
function canSpend(acc: Account, cost: Cost, reserve: number, mult = 1): boolean {
  for (const k of RES) {
    const c = (cost[k] || 0) * mult;
    if (c > 0 && acc.res[k] - c < reserve * (acc.rt.caps?.[k] || 0)) return false;
  }
  return true;
}

function spawnSteward(w: World, acc: Account, hall: Building, rec: Steward): Footman {
  const u = UNITS[UNIT_STEWARD];
  const [cx, cy] = w.bcenter(hall);
  const f: Footman = {
    id: w.id(), owner: acc.id, barracks: hall.id, utype: UNIT_STEWARD, lvl: 1, order: 'guard', ox: cx, oy: cy, squad: 0, stance: 'passive',
    x: cx + (Math.random() - 0.5) * 20, y: cy + hall.def.h * TILE / 2 + 14, angle: Math.PI / 2, speed: u.speed,
    hp: u.hp, maxHp: u.hp, targetKind: '', target: 0, attackReady: 0, nextThink: 0, slowUntil: 0, swingT: -10, mgr: rec.id,
  };
  w.footmen.set(f.id, f);
  rec.fid = f.id;
  return f;
}

/** Hire, rehire, configure or dismiss stewards. */
export function stewardOp(w: World, acc: Account, op: string, m: Record<string, unknown>): string | null {
  const list = acc.stewards || (acc.stewards = []);
  const hall = hallOf(w, acc);
  if (op === 'hire') {
    if (!hallReady(hall)) return "Build a Steward's Hall first (Keep level 3)";
    if (list.length >= hall!.level) return `Your hall (level ${hall!.level}) has room for ${hall!.level} steward${hall!.level > 1 ? 's' : ''}. Upgrade it for more.`;
    const cost = stewardHireCost(list.length);
    if (acc.res.gold < cost) return `Hiring costs ${cost} gold`;
    acc.res.gold -= cost;
    hire(w, acc, hall!);
    return null;
  }
  const rec = list.find(s => s.id === Number(m.id));
  if (!rec) return 'No such steward';
  if (op === 'rehire') {
    if (rec.fid && w.footmen.has(rec.fid)) return 'That steward is alive and well';
    if (!hallReady(hall)) return "You need a Steward's Hall";
    if (acc.res.gold < STEWARD_REHIRE) return `A replacement costs ${STEWARD_REHIRE} gold`;
    acc.res.gold -= STEWARD_REHIRE;
    spawnSteward(w, acc, hall!, rec);
    w.toast(acc.id, `🧑‍💼 ${rec.name} takes up the post again.`, 'good');
    return null;
  }
  if (op === 'dismiss') {
    if (rec.fid) { tasks.delete(rec.fid); w.footmen.delete(rec.fid); }
    acc.stewards = list.filter(s => s !== rec);
    return null;
  }
  if (op === 'set') {
    if (m.focus !== undefined) {
      if (!STEWARD_FOCI.some(f => f[0] === m.focus)) return 'Unknown focus';
      rec.focus = m.focus as StewardFocus;
    }
    if (m.jobs !== undefined) {
      if (!Array.isArray(m.jobs)) return 'Bad priorities';
      const jobs = [...new Set(m.jobs.map(String))].filter(j => STEWARD_JOBS.some(x => x[0] === j)) as StewardJob[];
      rec.jobs = jobs;
    }
    if (m.reserve !== undefined) {
      const r = Number(m.reserve);
      if (!STEWARD_RESERVES.includes(r)) return 'Bad reserve';
      rec.reserve = r;
    }
    if (m.name !== undefined) {
      const n = String(m.name).replace(/[<>]/g, '').trim().slice(0, 16);
      if (n) rec.name = n;
    }
    if (rec.fid) tasks.delete(rec.fid);   // rethink with the new orders
    return null;
  }
  return 'Unknown steward order';
}

function hire(w: World, acc: Account, hall: Building): Steward {
  const list = acc.stewards || (acc.stewards = []);
  const used = new Set(list.map(s => s.name));
  const name = NAMES.find(n => !used.has(n)) || `Steward ${list.length + 1}`;
  const rec: Steward = { id: w.id(), name, focus: 'balanced', jobs: ['repair', 'build', 'upgrade', 'train'], reserve: 0.25, fid: 0 };
  list.push(rec);
  spawnSteward(w, acc, hall, rec);
  w.toast(acc.id, `🧑‍💼 ${name} the steward reports for duty at your hall. Set their focus and priorities there.`, 'good');
  log(acc, `${name} was hired`);
  return rec;
}

// ------------------------------------------------------------------ choosing work
function findJob(w: World, acc: Account, rec: Steward, f: Footman, job: StewardJob): Task | null {
  const t = w.time, keep = acc.rt.keep!;
  const res = rec.reserve;
  if (job === 'repair') {
    let best: Building | null = null, bd = Infinity;
    for (const id of acc.rt.bids) {
      const b = w.buildings.get(id);
      if (!b || b.collapseAt || b.hp >= b.maxHp * 0.75 || t - b.lastHit < 8 || (b.buildEnd && b.level === 1)) continue;
      if (!canSpend(acc, repairCost(b), res)) continue;
      const [cx, cy] = w.bcenter(b);
      const d = Math.hypot(cx - f.x, cy - f.y);
      if (d < bd) { bd = d; best = b; }
    }
    return best ? { job, bid: best.id, label: `Repairing the ${best.def.name}`, until: t + 60 } : null;
  }
  if (job === 'train') {
    const a = armySize(w, acc);
    if (a.units + a.queued >= a.cap) return null;
    if (acc.rt.pop - acc.rt.popUnits < 2) return null;   // no beds left
    if (acc.rt.income.food < 0 && acc.res.food < 200) return null;
    for (const id of acc.rt.bids) {
      const b = w.buildings.get(id);
      if (!b || b.type !== 'barracks' || b.collapseAt || (b.buildEnd && b.level === 1) || (b.queue && b.queue.length >= 2)) continue;
      const n = a.units + a.queued;
      let unit = n % 2 ? 'archer' : 'spearman';
      if (rec.focus === 'secure' && b.level >= 2 && n % 4 === 3) unit = 'knight';
      if (rec.focus === 'expand') unit = b.level >= 2 ? 'knight' : 'spearman';
      if (b.level < UNIT_BY_ID[unit].barracks) unit = 'spearman';
      if (!canSpend(acc, UNIT_BY_ID[unit].cost, res)) continue;
      return { job, bid: b.id, unit, label: `Training a ${UNIT_BY_ID[unit].name}`, until: t + 60 };
    }
    return null;
  }
  if (job === 'upgrade') {
    let best: Building | null = null, bs = 0;
    for (const id of acc.rt.bids) {
      const b = w.buildings.get(id);
      if (!b || b.collapseAt || b.buildEnd || b.level >= MAX_BUILDING_LEVEL) continue;
      const wgt = upgradeWeight(rec.focus, b);
      if (!wgt) continue;
      if (b.type !== 'keep' && b.level + 1 > keep.level) continue;
      if (b.type === 'keep' && acc.rt.bids.size < 3 + b.level * 3) continue;   // a bigger Keep with nothing in it is wasted
      const mult = b.type === 'keep' ? 1 : buildCostMult(acc);
      if (!canSpend(acc, upgradeCost(b.def, b.level + 1), res, mult)) continue;
      const score = wgt * 10 - b.level * 3;
      if (score > bs) { bs = score; best = b; }
    }
    return best ? { job, bid: best.id, label: `Upgrading the ${best.def.name} to level ${best.level + 1}`, until: t + 60 } : null;
  }
  // build: power and housing come first whatever the focus, then the focus plan
  const want: string[] = [];
  if (acc.rt.powerCons > 0 && acc.rt.eff < 0.95) want.push('windmill', 'watermill');
  if (acc.rt.staff < 0.9 && countType(w, acc, 'house') < 16) want.push('house');
  for (const [type, n] of PLANS[rec.focus]) {
    const def = BUILDING_BY_ID[type];
    if (!def || def.unlock > keep.level || countType(w, acc, type) >= n) continue;
    want.push(type);
    if (want.length > 4) break;
  }
  for (const type of want) {
    const def = BUILDING_BY_ID[type];
    if (def.unlock > keep.level) continue;
    if (acc.rt.income.gold < 0 && !ECON.has(def.cat) && type !== 'house') continue;   // don't add upkeep while losing money
    if (!canSpend(acc, def.cost, res, buildCostMult(acc))) continue;
    const site = findSite(w, acc, type);
    if (!site) continue;
    return { job, type, tx: site[0], ty: site[1], label: `Building a ${def.name}`, until: t + 60 };
  }
  return null;
}

/** Walk-to point for a task, and whether the steward has arrived. */
function taskGoal(w: World, task: Task, f: Footman): { x: number; y: number; near: number } | null {
  if (task.bid) {
    const b = w.buildings.get(task.bid);
    if (!b) return null;
    const rx = b.tx * TILE, ry = b.ty * TILE;
    return { x: Math.max(rx, Math.min(f.x, rx + b.def.w * TILE)), y: Math.max(ry, Math.min(f.y, ry + b.def.h * TILE)), near: 30 };
  }
  const def = BUILDING_BY_ID[task.type!];
  return { x: (task.tx! + def.w / 2) * TILE, y: (task.ty! + def.h / 2) * TILE, near: (Math.max(def.w, def.h) / 2) * TILE + 26 };
}

function doTask(w: World, acc: Account, rec: Steward, task: Task): string | null {
  switch (task.job) {
    case 'repair': return repairBuilding(w, acc, task.bid!);
    case 'upgrade': return upgradeBuilding(w, acc, task.bid!);
    case 'train': return trainUnit(w, acc, task.bid!, task.unit!);
    case 'build': return placeBuilding(w, acc, task.type!, task.tx!, task.ty!);
  }
}

const DONE: Record<StewardJob, (t: Task) => string> = {
  repair: t => t.label.replace('Repairing', 'repaired'),
  train: t => `started training a ${UNIT_BY_ID[t.unit!].name}`,
  upgrade: t => t.label.replace('Upgrading', 'upgraded'),
  build: t => t.label.replace('Building', 'built'),
};

// ------------------------------------------------------------------ every tick
export function updateStewards(w: World) {
  const t = w.time;
  for (const acc of w.accounts.values()) {
    if (!acc.stewards?.length && !acc.rt.bids.size) continue;
    const hall = hallOf(w, acc);
    // the first steward comes with the hall
    if (hallReady(hall) && !acc.stewards?.length) hire(w, acc, hall!);
    for (const rec of acc.stewards || []) {
      if (rec.fid && !w.footmen.has(rec.fid)) { tasks.delete(rec.fid); rec.fid = 0; }
    }
  }
  for (const f of w.footmen.values()) {
    if (f.utype !== UNIT_STEWARD) continue;
    const acc = w.accounts.get(f.owner);
    const rec = acc?.stewards?.find(s => s.id === f.mgr);
    if (!acc || !rec) { w.footmen.delete(f.id); tasks.delete(f.id); continue; }
    stepSteward(w, acc, rec, f, t);
  }
}

function moveTo(w: World, f: Footman, x: number, y: number, fast = 1): number {
  const dx = x - f.x, dy = y - f.y, d = Math.hypot(dx, dy);
  if (d > 2) {
    const step = Math.min(f.speed * fast * (f.slowUntil > w.time ? 0.5 : 1) * DT, d);
    const block = w.blockFor(f.owner);
    let mx: number, my: number;
    [mx, my, f.det] = steerAround(f.x, f.y, x, y, block, f.det, w.time);
    [f.x, f.y] = moveCircle(f.x, f.y, 10, mx * step, my * step, block);
    f.angle = Math.atan2(my, mx);
  }
  return d;
}

function stepSteward(w: World, acc: Account, rec: Steward, f: Footman, t: number) {
  const keep = acc.rt.keep, hall = hallOf(w, acc);
  const home = hall || keep;
  // under attack: drop everything and run to the Keep
  if (keep && t - (f.hurtAt ?? -99) < 4) {
    tasks.delete(f.id);
    const [kx, ky] = w.bcenter(keep);
    moveTo(w, f, kx, ky + keep.def.h * TILE / 2 + 10, 1.25);
    idle.set(f.id, { x: f.x, y: f.y, at: t + 1, why: 'Fleeing to the Keep!' });
    return;
  }
  // a steward at home slowly recovers
  if (f.hp < f.maxHp && t - (f.hurtAt ?? -99) > 10) f.hp = Math.min(f.maxHp, f.hp + f.maxHp * 0.02 * DT);
  // the lord is away: stewards stop work (and spend nothing) and wait at the hall
  if (!w.online(acc.id)) {
    tasks.delete(f.id);
    if (home) { const [hx, hy] = w.bcenter(home); moveTo(w, f, hx, hy + home.def.h * TILE / 2 + 10); }
    idle.set(f.id, { x: f.x, y: f.y, at: t + 1, why: 'Resting until you return' });
    return;
  }
  let task = tasks.get(f.id);
  if (task && t > task.until) { tasks.delete(f.id); task = undefined; }
  if (!task && keep && hallReady(hall) && t >= f.nextThink) {
    f.nextThink = t + 1 + Math.random() * 0.5;
    for (const job of rec.jobs) {
      const k = `${f.id}:${job}`;
      if ((cooldown.get(k) || 0) > t) continue;
      task = findJob(w, acc, rec, f, job) || undefined;
      if (task) { tasks.set(f.id, task); break; }
      cooldown.set(k, t + 4);
    }
  }
  if (task) {
    const g = taskGoal(w, task, f);
    if (!g) { tasks.delete(f.id); return; }
    const d = Math.hypot(g.x - f.x, g.y - f.y);
    if (d > g.near) { moveTo(w, f, g.x, g.y); task.workAt = undefined; return; }
    // arrived: a moment of work, then do it
    if (task.workAt === undefined) { task.workAt = t + 1.5; f.swingT = t; return; }
    if (t < task.workAt) return;
    const err = doTask(w, acc, rec, task);
    tasks.delete(f.id);
    if (err) cooldown.set(`${f.id}:${task.job}`, t + 6);
    else log(acc, `${rec.name} ${DONE[task.job](task)}`);
    f.nextThink = t + 0.5;
    return;
  }
  // nothing to do: potter about near the hall
  if (!home) return;
  let i = idle.get(f.id);
  if (!i || t >= i.at) {
    const [hx, hy] = w.bcenter(home);
    const a = Math.random() * Math.PI * 2, r = (home.def.w / 2 + 1 + Math.random() * 3) * TILE;
    const why = !keep ? 'Waiting for a Keep' : !hallReady(hall) ? "Waiting for the Steward's Hall" : !rec.jobs.length ? 'No jobs allowed' : 'Nothing to do (or saving up)';
    i = { x: hx + Math.cos(a) * r, y: hy + Math.sin(a) * r, at: t + 5 + Math.random() * 4, why };
    idle.set(f.id, i);
  }
  moveTo(w, f, i.x, i.y, 0.6);
}

/** For the hall panel. */
export function stewardInfo(w: World, acc: Account) {
  const hall = hallOf(w, acc);
  const list = acc.stewards || [];
  return {
    hall: hall ? { id: hall.id, level: hall.level, ready: hallReady(hall) } : null,
    hireCost: stewardHireCost(list.length), rehire: STEWARD_REHIRE,
    log: logs.get(acc.id) || [],
    list: list.map(s => {
      const f = s.fid ? w.footmen.get(s.fid) : undefined;
      const task = f ? tasks.get(f.id) : undefined;
      const status = !f ? 'Slain' : task ? (task.workAt !== undefined ? task.label : `${task.label} (on the way)`) : idle.get(f.id)?.why || 'Thinking';
      return { id: s.id, name: s.name, focus: s.focus, jobs: s.jobs, reserve: s.reserve, alive: !!f, hp: f ? Math.ceil(f.hp) : 0, maxHp: f ? f.maxHp : 0,
        x: f ? Math.round(f.x) : 0, y: f ? Math.round(f.y) : 0, status };
    }),
  };
}
