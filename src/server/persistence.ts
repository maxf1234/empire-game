import { promises as fs, existsSync, readFileSync } from 'fs';
import path from 'path';
import { World, newRuntime } from './world';
import { BUILDING_BY_ID, emptyRes, RES } from '../shared/defs';
import type { Account, Building, Clan } from './types';

const SAVE_VERSION = 1;

export function serialize(w: World): string {
  const accounts = [...w.accounts.values()].map(a => {
    const { rt, ...rest } = a;
    const p = w.players.get(a.id);
    if (p) { rest.x = p.x; rest.y = p.y; rest.inWorld = p.alive; rest.shieldLeft = Math.max(0, p.shieldUntil - w.time); }
    return rest;
  });
  const buildings = [...w.buildings.values()].filter(b => !b.collapseAt).map(b => ({
    id: b.id, type: b.type, owner: b.owner, tx: b.tx, ty: b.ty, level: b.level, hp: Math.round(b.hp), maxHp: b.maxHp,
    buildEnd: b.buildEnd, yieldN: b.yieldN,
  }));
  const clans = [...w.clans.values()];
  return JSON.stringify({
    v: SAVE_VERSION, seed: w.seed, time: w.time, nextId: w.nextId, R: w.R, revoltReadyAt: w.revoltReadyAt,
    accounts, buildings, clans,
  });
}

export function load(file: string): World | null {
  if (!existsSync(file)) return null;
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const w = new World(data.seed);
  w.time = data.time || 0;
  w.nextId = data.nextId || 1;
  w.revoltReadyAt = data.revoltReadyAt || 0;
  for (const raw of data.accounts as Account[]) {
    const res = emptyRes();
    for (const k of RES) res[k] = Number(raw.res?.[k]) || 0;
    const acc: Account = { ...raw, res, rt: newRuntime() };
    acc.slots = acc.slots || [null, null, null, null];
    acc.titles = acc.titles || [];
    acc.email = typeof acc.email === 'string' ? acc.email : '';
    acc.emailVerified = !!acc.emailVerified;
    acc.forge = acc.forge && typeof acc.forge === 'object' ? acc.forge : {};
    w.registerAccount(acc);
  }
  w.R = Math.max(data.R || 0, w.R);
  w.updateRadius();
  w.terrain.setRadius(w.R);
  for (const raw of data.buildings as Partial<Building>[]) {
    const def = BUILDING_BY_ID[raw.type!];
    if (!def || !w.accounts.has(raw.owner!)) continue;
    const b: Building = {
      id: raw.id!, type: raw.type!, def, owner: raw.owner!, tx: raw.tx!, ty: raw.ty!, level: raw.level || 1,
      hp: raw.hp || def.hp, maxHp: raw.maxHp || def.hp, buildEnd: raw.buildEnd || 0, disabledUntil: 0,
      yieldN: raw.yieldN ?? 1, fireReady: 0, collapseAt: 0, lastHit: -100, spawnReady: 0,
    };
    w.addBuilding(b);
  }
  for (const c of (data.clans || []) as Clan[]) {
    c.members = c.members.filter(id => w.accounts.has(id));
    if (!c.members.length) continue;
    w.clans.set(c.tag, c);
  }
  for (const a of w.accounts.values()) if (a.clan && !w.clans.has(a.clan)) a.clan = null;
  return w;
}

export async function save(w: World, file: string) {
  const tmp = file + '.tmp';
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(tmp, serialize(w));
  await fs.rename(tmp, file);
}
