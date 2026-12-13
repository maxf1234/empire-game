// Wildlife, bandits and footmen AI.
import { TILE, DT, PLAYER_RADIUS, SAFE_RADIUS_TILES } from '../shared/constants';
import { MONSTERS, FOOTMAN, levelMult } from '../shared/defs';
import { T, TILE_INFO } from '../shared/terrain';
import { moveCircle } from '../shared/physics';
import { E } from '../shared/protocol';
import type { World } from './world';
import type { Monster, Footman, Player, Source } from './types';
import { hurtPlayer, hurtFootman, hurtMonster, spawnProjectile, lob } from './combat';

const MAX_MONSTERS = 450;

export function spawnTick(w: World) {
  const t = w.time;
  for (const m of w.monsters.values()) {
    if (m.persist || w.pHash.query(m.x, m.y, 2200).length) m.lastNear = t;
    else if (t - m.lastNear > 30) w.monsters.delete(m.id);
  }
  if (w.monsters.size >= MAX_MONSTERS) return;
  for (const p of w.players.values()) {
    if (!p.alive) continue;
    const near = w.mHash.query(p.x, p.y, 1600).filter(m => !m.persist).length;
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
    if (def.passive) { moveMonster(w, m, m.wanderX, m.wanderY, def.speed * 0.45 * (m.slowUntil > t ? 0.5 : 1) * DT); continue; }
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
          const spread = m.event ? 160 : m.castle ? 360 : 300;
          m.wanderX = m.homeX + (Math.random() - 0.5) * spread;
          m.wanderY = m.homeY + (Math.random() - 0.5) * spread;
        }
        if (!m.target && def.id === 'dragon' && t >= m.attackReady) dragonBurn(w, m);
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
        [m.x, m.y] = moveCircle(m.x, m.y, def.r * 0.8, dx / d * step, dy / d * step, def.fly ? w.flyBlock : w.monsterBlock);
        if (!hasTarget) m.angle = Math.atan2(dy, dx);
      }
    }
    if (hasTarget && t >= m.attackReady && d <= (def.ranged ? def.range : reach)) {
      m.attackReady = t + def.rate;
      m.swingT = t;
      const src: Source = { kind: 'm', acc: 0, id: m.id };
      const dmg = def.dmg * m.mult;
      if (def.ranged) {
        spawnProjectile(w, m.x, m.y, m.angle, def.proj === 'fireball' ? 520 : 620, def.range + 40, def.proj || 'arrow', dmg, src, { splash: def.splash || 0 });
      } else {
        w.ev(m.x, m.y, [E.SWING, 1, m.id, Math.round(m.angle * 100), 0]);
        if (tgtP) hurtPlayer(w, tgtP, dmg, src);
        else if (tgtF) hurtFootman(w, tgtF, dmg, src);
      }
    }
  }
}


function moveMonster(w: World, m: Monster, gx: number, gy: number, step: number) {
  const dx = gx - m.x, dy = gy - m.y, d = Math.hypot(dx, dy);
  if (d < 2 || step <= 0) return;
  const st = Math.min(step, d);
  m.angle = Math.atan2(dy, dx);
  [m.x, m.y] = moveCircle(m.x, m.y, m.def.r * 0.8, dx / d * st, dy / d * st, m.def.fly ? w.flyBlock : w.monsterBlock);
}

/** With nobody to fight, the dragon sets the nearest lord's buildings ablaze. */
function dragonBurn(w: World, m: Monster) {
  let best: [number, number] | null = null, bestD = 420;
  for (const b of w.buildingsInRect(m.x - 420, m.y - 420, m.x + 420, m.y + 420)) {
    if (b.collapseAt || w.accounts.get(b.owner)?.npc) continue;
    const [bx, by] = w.bcenter(b);
    const d = Math.hypot(bx - m.x, by - m.y);
    if (d < bestD) { bestD = d; best = [bx, by]; }
  }
  if (!best) return;
  m.attackReady = w.time + m.def.rate * 1.4;
  m.swingT = w.time;
  m.angle = Math.atan2(best[1] - m.y, best[0] - m.x);
  lob(w, m.x, m.y - 20, best[0], best[1], 480, 'fireball', m.def.dmg * 1.6, 70, { kind: 'x', acc: 0, id: m.id, name: 'The Ember Dragon' }, { bld: 1.5 });
}
