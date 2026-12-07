// Wildlife, bandits and footmen AI.
import { TILE, DT, PLAYER_RADIUS, SAFE_RADIUS_TILES } from '../shared/constants';
import { MONSTERS, FOOTMAN, levelMult } from '../shared/defs';
import { T, TILE_INFO } from '../shared/terrain';
import { moveCircle } from '../shared/physics';
import { E } from '../shared/protocol';
import type { World } from './world';
import type { Monster, Footman, Player, Source } from './types';
import { hurtPlayer, hurtFootman, hurtMonster, spawnProjectile } from './combat';

const MAX_MONSTERS = 450;

export function spawnTick(w: World) {
  const t = w.time;
  for (const m of w.monsters.values()) {
    if (w.pHash.query(m.x, m.y, 2200).length) m.lastNear = t;
    else if (t - m.lastNear > 30) w.monsters.delete(m.id);
  }
  if (w.monsters.size >= MAX_MONSTERS) return;
  for (const p of w.players.values()) {
    if (!p.alive) continue;
    const near = w.mHash.query(p.x, p.y, 1600).length;
    if (near >= 7) continue;
    for (let tries = 0; tries < 4; tries++) {
      const a = Math.random() * Math.PI * 2, d = 850 + Math.random() * 650;
      const x = p.x + Math.cos(a) * d, y = p.y + Math.sin(a) * d;
      const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
      const dc = Math.hypot(tx, ty);
      if (dc < SAFE_RADIUS_TILES + 8 || dc > w.R - 4) continue;
      const tile = w.terrain.tile(tx, ty);
      if (!TILE_INFO[tile].walk || w.occ.has(w.tkey(tx, ty))) continue;
      if (w.territoryOwner(tx, ty)) continue;
      const rel = dc / w.R;
      let cands = MONSTERS.filter(m => m.biomes.includes(tile));
      if (tile === T.HILLS) cands = cands.filter(m => m.id !== 'golem' || (rel > 0.3 && Math.random() < 0.35));
      if (!cands.length) continue;
      const def = cands[Math.floor(Math.random() * cands.length)];
      const mult = 1 + 1.3 * Math.pow(rel, 1.5);
      const mon: Monster = {
        id: w.id(), def, typeIdx: MONSTERS.indexOf(def), x, y, angle: Math.random() * 6.28,
        hp: def.hp * mult, maxHp: def.hp * mult, mult, homeX: x, homeY: y, targetKind: '', target: 0,
        attackReady: 0, nextThink: 0, wanderX: x, wanderY: y, lastNear: t, slowUntil: 0, swingT: -10,
      };
      w.monsters.set(mon.id, mon);
      break;
    }
  }
}

function validPlayerTarget(w: World, p: Player | undefined): p is Player {
  return !!p && p.alive && p.shieldUntil <= w.time && p.cloakUntil <= w.time && !w.isSafe(p.x, p.y);
}

export function updateMonsters(w: World) {
  const t = w.time;
  for (const m of w.monsters.values()) {
    const def = m.def;
    if (t >= m.nextThink) {
      m.nextThink = t + 0.35 + Math.random() * 0.2;
      let tx = 0, ty = 0, ok = false;
      if (m.targetKind === 'p') {
        const p = w.players.get(m.target);
        if (validPlayerTarget(w, p)) { tx = p.x; ty = p.y; ok = true; }
      } else if (m.targetKind === 'f') {
        const f = w.footmen.get(m.target);
        if (f) { tx = f.x; ty = f.y; ok = true; }
      }
      if (ok && (Math.hypot(m.x - m.homeX, m.y - m.homeY) > 800 || Math.hypot(tx - m.x, ty - m.y) > def.aggro * 2.5)) ok = false;
      if (!ok) {
        m.targetKind = ''; m.target = 0;
        let bestD = def.aggro;
        for (const p of w.pHash.query(m.x, m.y, def.aggro)) {
          if (!validPlayerTarget(w, p)) continue;
          const d = Math.hypot(p.x - m.x, p.y - m.y);
          if (d < bestD) { bestD = d; m.targetKind = 'p'; m.target = p.id; }
        }
        for (const f of w.fHash.query(m.x, m.y, def.aggro * 0.8)) {
          const d = Math.hypot(f.x - m.x, f.y - m.y);
          if (d < bestD) { bestD = d; m.targetKind = 'f'; m.target = f.id; }
        }
        if (!m.target && Math.random() < 0.25) {
          m.wanderX = m.homeX + (Math.random() - 0.5) * 300;
          m.wanderY = m.homeY + (Math.random() - 0.5) * 300;
        }
      }
    }
    const spd = def.speed * (m.slowUntil > t ? 0.5 : 1) * DT;
    let gx = m.wanderX, gy = m.wanderY, tr = 0;
    let tgtP: Player | undefined, tgtF: Footman | undefined;
    if (m.targetKind === 'p') { tgtP = w.players.get(m.target); if (tgtP) { gx = tgtP.x; gy = tgtP.y; tr = PLAYER_RADIUS; } }
    else if (m.targetKind === 'f') { tgtF = w.footmen.get(m.target); if (tgtF) { gx = tgtF.x; gy = tgtF.y; tr = 13; } }
    const dx = gx - m.x, dy = gy - m.y, d = Math.hypot(dx, dy);
    const hasTarget = !!(tgtP || tgtF);
    if (hasTarget) m.angle = Math.atan2(dy, dx);
    const reach = def.range + tr + def.r;
    const want = def.ranged ? def.range * 0.75 : reach - 6;
    if (d > want && d > 2) {
      const step = Math.min(spd * (hasTarget ? 1 : 0.45), d - (hasTarget ? want : 0));
      if (step > 0) {
        [m.x, m.y] = moveCircle(m.x, m.y, def.r * 0.8, dx / d * step, dy / d * step, w.monsterBlock);
        if (!hasTarget) m.angle = Math.atan2(dy, dx);
      }
    }
    if (hasTarget && t >= m.attackReady && d <= (def.ranged ? def.range : reach)) {
      m.attackReady = t + def.rate;
      m.swingT = t;
      const src: Source = { kind: 'm', acc: 0, id: m.id };
      const dmg = def.dmg * m.mult;
      if (def.ranged) {
        spawnProjectile(w, m.x, m.y, m.angle, 620, def.range + 40, 'arrow', dmg, src);
      } else {
        w.ev(m.x, m.y, [E.SWING, 1, m.id, Math.round(m.angle * 100), 0]);
        if (tgtP) hurtPlayer(w, tgtP, dmg, src);
        else if (tgtF) hurtFootman(w, tgtF, dmg, src);
      }
    }
  }
}

export function updateFootmen(w: World) {
  const t = w.time;
  for (const f of w.footmen.values()) {
    const bk = w.buildings.get(f.barracks);
    if (!bk) { w.footmen.delete(f.id); continue; }
    const [bx, by] = w.bcenter(bk);
    if (t >= f.nextThink) {
      f.nextThink = t + 0.4 + Math.random() * 0.2;
      let valid = false;
      if (f.targetKind === 'p') {
        const p = w.players.get(f.target);
        valid = validPlayerTarget(w, p) && !w.friendly(f.owner, p!.id) && Math.hypot(p!.x - bx, p!.y - by) < FOOTMAN.leash;
      } else if (f.targetKind === 'm') {
        const m = w.monsters.get(f.target);
        valid = !!m && Math.hypot(m.x - bx, m.y - by) < FOOTMAN.leash;
      } else if (f.targetKind === 'f') {
        const o = w.footmen.get(f.target);
        valid = !!o && Math.hypot(o.x - bx, o.y - by) < FOOTMAN.leash;
      }
      if (!valid) {
        f.targetKind = ''; f.target = 0;
        let bestD = FOOTMAN.guard;
        for (const p of w.pHash.query(bx, by, FOOTMAN.guard)) {
          if (!validPlayerTarget(w, p) || w.friendly(f.owner, p.id)) continue;
          const d = Math.hypot(p.x - f.x, p.y - f.y);
          if (d < bestD) { bestD = d; f.targetKind = 'p'; f.target = p.id; }
        }
        for (const o of w.fHash.query(bx, by, FOOTMAN.guard)) {
          if (w.friendly(f.owner, o.owner)) continue;
          const d = Math.hypot(o.x - f.x, o.y - f.y);
          if (d < bestD) { bestD = d; f.targetKind = 'f'; f.target = o.id; }
        }
        for (const m of w.mHash.query(bx, by, FOOTMAN.guard)) {
          const d = Math.hypot(m.x - f.x, m.y - f.y);
          if (d < bestD) { bestD = d; f.targetKind = 'm'; f.target = m.id; }
        }
      }
    }
    let gx: number, gy: number, tr = 0, has = false;
    let tp: Player | undefined, tm: import('./types').Monster | undefined, tf: Footman | undefined;
    if (f.targetKind === 'p' && (tp = w.players.get(f.target))) { gx = tp.x; gy = tp.y; tr = PLAYER_RADIUS; has = true; }
    else if (f.targetKind === 'm' && (tm = w.monsters.get(f.target))) { gx = tm.x; gy = tm.y; tr = tm.def.r; has = true; }
    else if (f.targetKind === 'f' && (tf = w.footmen.get(f.target))) { gx = tf.x; gy = tf.y; tr = 13; has = true; }
    else {
      const a = (f.id * 2.399) % (Math.PI * 2);
      const r = (bk.def.w * TILE) / 2 + 28 + (f.id % 3) * 14;
      gx = bx + Math.cos(a) * r; gy = by + Math.sin(a) * r;
    }
    const dx = gx - f.x, dy = gy - f.y, d = Math.hypot(dx, dy);
    const reach = FOOTMAN.range + tr + 13;
    if (has) f.angle = Math.atan2(dy, dx);
    if (d > (has ? reach - 6 : 4)) {
      const step = Math.min(FOOTMAN.speed * (f.slowUntil > t ? 0.5 : 1) * DT, d);
      [f.x, f.y] = moveCircle(f.x, f.y, 12, dx / d * step, dy / d * step, w.blockFor(f.owner));
      if (!has) f.angle = Math.atan2(dy, dx);
    }
    if (has && d <= reach && t >= f.attackReady) {
      f.attackReady = t + FOOTMAN.rate;
      f.swingT = t;
      const src: Source = { kind: 'f', acc: f.owner, id: f.id };
      const dmg = FOOTMAN.dmg * levelMult(bk.level);
      w.ev(f.x, f.y, [E.SWING, 2, f.id, Math.round(f.angle * 100), 0]);
      if (tp) hurtPlayer(w, tp, dmg, src);
      else if (tm) hurtMonster(w, tm, dmg, src);
      else if (tf) hurtFootman(w, tf, dmg, src);
    }
  }
}
