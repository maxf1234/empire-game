import { TILE, PLAYER_RADIUS } from '../shared/constants';
import { ABILITY_BY_ID, ABILITIES, CLASS_BY_ID, canAfford, payCost } from '../shared/defs';
import { E, BOOM } from '../shared/protocol';
import { circleBlocked } from '../shared/physics';
import type { World } from './world';
import type { Player, Source } from './types';
import { mods } from './army';
import { attackMult, spawnProjectile, explode } from './combat';

const OFFENSIVE = new Set(['fireball', 'frostnova', 'sabotage', 'blackout', 'meteor', 'pillage']);

export function useAbility(w: World, p: Player, slot: number, x: number, y: number): string | null {
  const id = p.acc.slots[slot];
  if (!id || !p.alive) return null;
  const def = ABILITY_BY_ID[id];
  if (!def || !p.acc.abilities.includes(id)) return null;
  const t = w.time;
  if ((p.cds[id] || 0) > t) return null;
  if (OFFENSIVE.has(id) && w.isSafe(p.x, p.y)) return 'No fighting in the Royal Town';
  if (def.useCost && !canAfford(p.acc.res, def.useCost)) return 'Not enough crystal';
  const mult = attackMult(w, p, 'ability');
  const src: Source = { kind: 'p', acc: p.id, id: p.id, ability: true };
  const aim = Math.atan2(y - p.y, x - p.x);
  const dist = Math.hypot(x - p.x, y - p.y);

  switch (id) {
    case 'dash': {
      const max = Math.min(def.range || 200, dist || def.range || 200);
      const block = w.blockFor(p.id);
      let nx = p.x, ny = p.y;
      for (let d = 8; d <= max; d += 8) {
        const tx = p.x + Math.cos(aim) * d, ty = p.y + Math.sin(aim) * d;
        if (circleBlocked(tx, ty, PLAYER_RADIUS, block)) break;
        nx = tx; ny = ty;
      }
      w.ev(p.x, p.y, [E.DASH, Math.round(p.x), Math.round(p.y), Math.round(nx), Math.round(ny)]);
      p.x = nx; p.y = ny;
      break;
    }
    case 'heal':
      p.healUntil = t + 3; p.healRate = p.maxHp * 0.4 / 3;
      w.ev(p.x, p.y, [E.HEALFX, p.id]);
      break;
    case 'ironskin': p.ironUntil = t + 4; break;
    case 'warcry':
      for (const q of w.pHash.query(p.x, p.y, 320)) {
        if (w.friendly(p.id, q.id)) { q.warcryUntil = t + 6; q.hasteUntil = t + 6; }
      }
      break;
    case 'fireball':
      spawnProjectile(w, p.x + Math.cos(aim) * 20, p.y + Math.sin(aim) * 20, aim, 560, def.range || 650, 'fireball',
        48 * mult, src, { splash: 95, bld: 1.5 });
      p.cloakUntil = 0;
      break;
    case 'frostnova':
      w.ev(p.x, p.y, [E.NOVA, 150]);
      explode(w, p.x, p.y, 150, 22 * mult, 0.3, src, BOOM.FROST, false, 3);
      p.cloakUntil = 0;
      break;
    case 'cloak': p.cloakUntil = t + 8; break;
    case 'eagle': p.eagleUntil = t + 10; break;
    case 'pillage': p.pillageUntil = t + 6; break;
    case 'recall':
      p.recallAt = t + 3;
      break;
    case 'sabotage':
    case 'blackout': {
      const b = w.buildingAtTile(Math.floor(x / TILE), Math.floor(y / TILE));
      if (!b || w.friendly(p.id, b.owner)) return 'Target an enemy building';
      const [cx, cy] = w.bcenter(b);
      if (Math.hypot(cx - p.x, cy - p.y) > (def.range || 420) + 40) return 'Too far away';
      const owner = w.accounts.get(b.owner);
      if (id === 'sabotage') {
        b.disabledUntil = t + 25;
        w.toast(b.owner, `🔧 ${p.acc.name} sabotaged your ${b.def.name}!`, 'bad');
      } else if (owner) {
        owner.rt.blackoutUntil = t + 20;
        w.toast(b.owner, `⚡ ${p.acc.name} hexed your power grid! Blackout for 20 seconds!`, 'bad');
      }
      w.ev(cx, cy, [E.BOOM, 60, BOOM.MAGIC]);
      if (p.shieldUntil > t) { p.shieldUntil = 0; w.toast(p.id, '🛡️ Your protection shield is gone because you attacked.', 'bad'); }
      p.cloakUntil = 0;
      break;
    }
    case 'meteor': {
      const r = def.range || 750;
      let mx = x, my = y;
      if (dist > r) { mx = p.x + Math.cos(aim) * r; my = p.y + Math.sin(aim) * r; }
      if (w.isSafe(mx, my)) return 'Cannot target the Royal Town';
      w.meteors.push({ x: mx, y: my, at: t + 1.5, src, dmg: 140 * mult });
      w.ev(mx, my, [E.METEOR_WARN, 125, 1.5]);
      p.cloakUntil = 0;
      break;
    }
  }
  if (def.useCost) payCost(p.acc.res, def.useCost);
  p.cds[id] = t + def.cd * (1 - CLASS_BY_ID[p.acc.cls].cdr) * (1 - mods(p.acc).cdr);
  w.ev(p.x, p.y, [E.ABILITY, p.id, ABILITIES.indexOf(def)]);
  return null;
}
