import { promises as fs, existsSync, readFileSync } from 'fs';
import path from 'path';
import { World, newRuntime } from './world';
import { BUILDING_BY_ID, emptyRes, RES } from '../shared/defs';
import type { Account, Building, Clan, Footman, ClanWar, TradeOffer } from './types';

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
    buildEnd: b.buildEnd, yieldN: b.yieldN, stock: b.stock || null, stockSince: b.stockSince || 0,
    queue: b.queue || [], trainEnd: b.trainEnd || 0, connected: b.connected,
  }));
  const units = [...w.footmen.values()].filter(f => f.hp > 0).map(f => ({
    id: f.id, owner: f.owner, barracks: f.barracks, utype: f.utype, lvl: f.lvl, order: f.order, ox: f.ox, oy: f.oy, squad: f.squad, stance: f.stance,
    goods: f.goods, dest: f.dest, mgr: f.mgr, speed: f.speed, x: Math.round(f.x), y: Math.round(f.y), hp: Math.round(f.hp), maxHp: f.maxHp,
  }));
  const pacts = [...w.pacts.values()];
  const clans = [...w.clans.values()];
  return JSON.stringify({
    v: SAVE_VERSION, savedAt: Date.now(), seed: w.seed, time: w.time, nextId: w.nextId, R: w.R, revoltReadyAt: w.revoltReadyAt,
    accounts, buildings, clans, units, pacts, wars: w.wars, offers: [...w.offers.values()], castleNextAt: w.castleNextAt,
  });
}

export function load(file: string): World | null {
  if (!existsSync(file)) return null;
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const w = new World(data.seed);
  w.time = data.time || 0;
  w.nextId = data.nextId || 1;
  w.revoltReadyAt = data.revoltReadyAt || 0;
  w.savedAt = Number(data.savedAt) || 0;
  for (const raw of data.accounts as Account[]) {
    const res = emptyRes();
    for (const k of RES) res[k] = Number(raw.res?.[k]) || 0;
    const acc: Account = { ...raw, res, rt: newRuntime() };
    acc.slots = acc.slots || [null, null, null, null];
    acc.titles = acc.titles || [];
    acc.email = typeof acc.email === 'string' ? acc.email : '';
    acc.emailVerified = !!acc.emailVerified;
    acc.forge = acc.forge && typeof acc.forge === 'object' ? acc.forge : {};
    acc.mats = acc.mats && typeof acc.mats === 'object' ? acc.mats : {};
    acc.techs = Array.isArray(acc.techs) ? [0, 1, 2, 3].map(i => acc.techs[i] || null) : [null, null, null, null];
    acc.googleSub = typeof acc.googleSub === 'string' ? acc.googleSub : '';
    acc.relics = Array.isArray(acc.relics) ? acc.relics.filter(r => r && Array.isArray(r.aff)) : [];
    acc.relicEq = Array.isArray(acc.relicEq) ? acc.relicEq.filter(id => acc.relics!.some(r => r.id === id)) : [];
    if (acc.awayRes) { const ar = emptyRes(); for (const k of RES) ar[k] = Number(acc.awayRes[k]) || 0; acc.awayRes = ar; }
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
      stock: raw.stock || null, stockSince: raw.stockSince || 0, queue: raw.queue || [], trainEnd: raw.trainEnd || 0,
      connected: raw.connected,
    };
    w.addBuilding(b);
  }
  for (const c of (data.clans || []) as Clan[]) {
    c.members = c.members.filter(id => w.accounts.has(id));
    if (!c.members.length) continue;
    w.clans.set(c.tag, c);
  }
  for (const a of w.accounts.values()) if (a.clan && !w.clans.has(a.clan)) a.clan = null;
  for (const u of (data.units || []) as Footman[]) {
    if (!w.accounts.has(u.owner)) continue;
    w.footmen.set(u.id, { ...u, squad: u.squad ?? 0, stance: u.stance ?? 'aggressive', angle: 0, targetKind: '', target: 0, attackReady: 0, nextThink: 0, slowUntil: 0, swingT: -10 });
  }
  for (const war of (data.wars || []) as ClanWar[]) if (w.clans.has(war.a) && w.clans.has(war.b)) w.wars.push(war);
  for (const o of (data.offers || []) as TradeOffer[]) if (w.accounts.has(o.from) && w.accounts.has(o.to)) w.offers.set(o.id, o);
  w.castleNextAt = Number(data.castleNextAt) || 0;
  for (const a of w.accounts.values()) if (a.npc) w.goblinId = a.id;
  for (const pc of (data.pacts || []) as { a: number; b: number; since: number; breakAt: number }[]) {
    if (w.accounts.has(pc.a) && w.accounts.has(pc.b)) w.pacts.set(w.pactKey(pc.a, pc.b), pc);
  }
  return w;
}

export async function save(w: World, file: string) {
  const tmp = file + '.tmp';
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(tmp, serialize(w));
  await fs.rename(tmp, file);
}
