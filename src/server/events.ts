// World events: every so often something happens that pulls the realm together —
// a dragon raid, a rich merchant convoy to rob, or a fallen star full of crystal.
import { TILE, SAFE_RADIUS_TILES } from '../shared/constants';
import { MONSTERS, MONSTER_INDEX, RES, MonsterDef } from '../shared/defs';
import { regionAt } from '../shared/terrain';
import { E } from '../shared/protocol';
import type { World } from './world';
import type { Account, Monster, WorldEventState } from './types';
import { grantRelic, rollRelic } from './relics';

const EVERY = Math.max(2, Number(process.env.EVENT_MINUTES) || 11) * 60;   // average gap between events
export const EVENT_KINDS = ['dragon', 'convoy', 'meteor'] as const;
const DURATION: Record<string, number> = { dragon: 480, convoy: 420, meteor: 480 };

export function spawnMonster(w: World, id: string, x: number, y: number, mult = 1, extra: Partial<Monster> = {}): Monster {
  const def = MONSTERS[MONSTER_INDEX[id]] as MonsterDef;
  const m: Monster = {
    id: w.id(), def, typeIdx: MONSTER_INDEX[id], x, y, angle: Math.random() * 6.28, hp: def.hp * mult, maxHp: def.hp * mult, mult,
    homeX: x, homeY: y, targetKind: '', target: 0, attackReady: 0, nextThink: 0, wanderX: x, wanderY: y, lastNear: w.time,
    slowUntil: 0, swingT: -10, persist: true, ...extra,
  };
  w.monsters.set(m.id, m);
  return m;
}

function wildSpot(w: World, rMin: number, rMax: number): [number, number] | null {
  for (let i = 0; i < 80; i++) {
    const a = Math.random() * Math.PI * 2, r = (rMin + Math.random() * (rMax - rMin)) * w.R;
    const tx = Math.floor(Math.cos(a) * r), ty = Math.floor(Math.sin(a) * r);
    if (Math.hypot(tx, ty) < SAFE_RADIUS_TILES + 15) continue;
    if (!w.terrain.buildable(tx, ty) || w.occ.has(w.tkey(tx, ty)) || w.territoryOwner(tx, ty)) continue;   // dry land, not shallows
    return [(tx + 0.5) * TILE, (ty + 0.5) * TILE];
  }
  return null;
}

function regionName(w: World, x: number, y: number) { return regionAt(Math.floor(x / TILE), Math.floor(y / TILE), w.seed).name; }

function announce(w: World, ev: WorldEventState, text: string) {
  w.system(text);
  w.broadcast({ t: 'alert', kind: 'event', x: Math.round(ev.x), y: Math.round(ev.y), text, quiet: true });
}

export function startEvent(w: World, kind: typeof EVENT_KINDS[number]): WorldEventState | null {
  const t = w.time;
  const ev: WorldEventState = { id: w.id(), kind, x: 0, y: 0, until: t + DURATION[kind], mid: 0, region: '', guards: [] };
  if (kind === 'dragon') {
    // it descends on a grown empire if there is one, otherwise on the wilds
    const targets = [...w.keeps].filter(k => k.level >= 2 && !w.accounts.get(k.owner)?.npc);
    let x: number, y: number;
    if (targets.length) {
      const k = targets[Math.floor(Math.random() * targets.length)];
      [x, y] = w.bcenter(k);
      const a = Math.random() * Math.PI * 2;
      x += Math.cos(a) * 260; y += Math.sin(a) * 260;
    } else {
      const s = wildSpot(w, 0.3, 0.8); if (!s) return null;
      [x, y] = s;
    }
    const m = spawnMonster(w, 'dragon', x, y, 1, { event: ev.id });
    ev.mid = m.id; ev.x = x; ev.y = y; ev.region = regionName(w, x, y);
    w.wevents.push(ev);
    announce(w, ev, `🐉 An EMBER DRAGON descends on ${ev.region}! It burns everything in its path. Fight it together — everyone who wounds it shares its hoard.`);
  } else if (kind === 'convoy') {
    const a0 = Math.random() * Math.PI * 2, dir = Math.random() < 0.5 ? 1 : -1, r = 0.55 * w.R * TILE;
    const route: [number, number][] = [];
    for (let i = 0; i <= 4; i++) { const a = a0 + dir * i * 0.9; route.push([Math.cos(a) * r, Math.sin(a) * r]); }
    const [x, y] = route[0];
    const m = spawnMonster(w, 'convoy', x, y, 1, { event: ev.id });
    m.route = route.slice(1);
    m.wanderX = route[1][0]; m.wanderY = route[1][1];
    ev.mid = m.id; ev.x = x; ev.y = y; ev.region = regionName(w, x, y);
    for (let i = 0; i < 6; i++) {
      const g = spawnMonster(w, i < 4 ? 'bandit' : 'archer', x + (Math.random() - 0.5) * 120, y + (Math.random() - 0.5) * 120, 1.6, { event: ev.id });
      ev.guards.push(g.id);
    }
    w.wevents.push(ev);
    announce(w, ev, `💰 A rich MERCHANT CONVOY sets out from ${ev.region}, guarded by mercenaries. Rob it before it reaches the far side of the realm!`);
  } else {
    const s = wildSpot(w, 0.3, 0.85); if (!s) return null;
    [ev.x, ev.y] = s;
    ev.region = regionName(w, ev.x, ev.y);
    w.meteors.push({ x: ev.x, y: ev.y, at: t + 6, src: { kind: 'x', acc: 0, id: 0, name: 'A falling star' }, dmg: 120 });
    w.ev(ev.x, ev.y, [E.METEOR_WARN, 125, 6]);
    ev.tx = t + 6;      // the star lands after the warning
    w.wevents.push(ev);
    announce(w, ev, `☄️ A STAR is falling on ${ev.region}! Its shards are full of crystal — break it open before the golems claim it.`);
  }
  return ev;
}

function endEvent(w: World, ev: WorldEventState, text: string) {
  w.wevents = w.wevents.filter(e => e !== ev);
  for (const id of [ev.mid, ...ev.guards]) {
    const m = w.monsters.get(id);
    if (m) { w.monsters.delete(id); w.ev(m.x, m.y, [E.TELEPORT]); }
  }
  if (text) w.system(text);
}

/** Once a second. */
export function eventTick(w: World) {
  const t = w.time;
  for (const ev of [...w.wevents]) {
    if (ev.kind === 'meteor' && ev.tx && t >= ev.tx) {
      ev.tx = 0;
      const m = spawnMonster(w, 'shard', ev.x, ev.y, 1, { event: ev.id });
      ev.mid = m.id;
      for (let i = 0; i < 2; i++) {
        const a = Math.random() * 6.28;
        ev.guards.push(spawnMonster(w, 'golem', ev.x + Math.cos(a) * 140, ev.y + Math.sin(a) * 140, 1.4, { event: ev.id }).id);
      }
      continue;
    }
    const m = w.monsters.get(ev.mid);
    if (!m && !ev.tx) { endEvent(w, ev, ''); continue; }
    if (m) { ev.x = m.x; ev.y = m.y; }
    if (m && ev.kind === 'convoy') {
      const r = m.route || [];
      if (Math.hypot(m.wanderX - m.x, m.wanderY - m.y) < 40) {
        r.shift();
        if (!r.length) { endEvent(w, ev, '💰 The merchant convoy reached safety. Nobody robbed it this time.'); continue; }
        m.wanderX = r[0][0]; m.wanderY = r[0][1];
      }
      for (const gid of ev.guards) { const g = w.monsters.get(gid); if (g) { g.homeX = m.x; g.homeY = m.y; if (!g.target) { g.wanderX = m.x + (Math.random() - 0.5) * 90; g.wanderY = m.y + (Math.random() - 0.5) * 90; } } }
    }
    if (t >= ev.until) {
      endEvent(w, ev, ev.kind === 'dragon' ? '🐉 The Ember Dragon flies off into the clouds...' : ev.kind === 'meteor' ? '☄️ The fallen star crumbled to dust.' : '💰 The merchant convoy slipped away.');
    }
  }
  const humans = [...w.players.values()].some(p => p.conn);
  if (!w.nextEventAt) w.nextEventAt = t + 240;
  if (humans && !w.wevents.length && t >= w.nextEventAt) {
    w.nextEventAt = t + EVERY * (0.75 + Math.random() * 0.5);
    startEvent(w, EVENT_KINDS[Math.floor(Math.random() * EVENT_KINDS.length)]);
  }
}

/** A boss fell: everyone who hurt it shares the hoard by the damage they dealt. */
export function bossKilled(w: World, m: Monster, killer: Account | undefined) {
  const by = m.dmgBy || new Map<number, number>();
  if (killer && !by.size) by.set(killer.id, 1);
  let total = 0;
  for (const v of by.values()) total += v;
  const ranked = [...by.entries()].sort((a, b) => b[1] - a[1]);
  const names: string[] = [];
  ranked.forEach(([id, dmg], i) => {
    const acc = w.accounts.get(id);
    if (!acc || acc.npc) return;
    const share = Math.max(0.1, dmg / Math.max(1, total));
    for (const k of RES) {
      const v = Math.round((m.def.loot[k] || 0) * share);
      if (v > 0) acc.res[k] += v;
    }
    w.addXp(acc, m.def.xp * share);
    w.toast(acc.id, `🏆 Your share of the ${m.def.name}'s hoard: ${Math.round(share * 100)}%`, 'good');
    const luck = m.def.id === 'dragon' ? 2 : 1;
    if (i === 0) grantRelic(w, acc, rollRelic(w, luck, m.def.id === 'dragon' ? 2 : 1), 'won');
    else if (share >= 0.15 || Math.random() < 0.35) grantRelic(w, acc, rollRelic(w, luck - 1), 'won');
    if (i < 3) names.push(acc.name);
  });
  const ev = w.wevents.find(e => e.id === m.event);
  if (ev) {
    ev.mid = 0;
    endEvent(w, ev, '');
  }
  const what = m.def.id === 'dragon' ? '🐉 The Ember Dragon has been SLAIN' : m.def.id === 'convoy' ? '💰 The merchant convoy was plundered' : '☄️ The fallen star was broken open';
  w.system(`${what}${names.length ? ` by ${names.join(', ')}${ranked.length > 3 ? ' and others' : ''}` : ''}!`);
  w.ev(m.x, m.y, [E.COIN, Math.round(m.def.loot.gold || 0)]);
}

/** For the minimap: [x, y, kind, seconds left]. */
export function eventMarkers(w: World): number[][] {
  return w.wevents.map(e => {
    const m = e.mid ? w.monsters.get(e.mid) : undefined;   // follow the boss as it moves
    return [Math.round(m ? m.x : e.x), Math.round(m ? m.y : e.y), EVENT_KINDS.indexOf(e.kind), Math.max(0, Math.round(e.until - w.time))];
  });
}
