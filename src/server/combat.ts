import {
  DT, PLAYER_RADIUS, RESPAWN_TIME, SPAWN_SHIELD, KILL_LOOT, DEATH_LOSS, TILE, keysToVector,
} from '../shared/constants';
import {
  WEAPON_BY_ID, ARMOR_BY_ID, CLASS_BY_ID, PROJ_TYPES, ProjType, RES, emptyRes, MONSTERS, CONSUMABLES, FORGE_BONUS, UNIT_CART, UNIT_STEWARD, MAT_DROPS, MATERIALS,
} from '../shared/defs';
import { moveCircle, angleDiff, distToRect } from '../shared/physics';
import { TILE_INFO, T } from '../shared/terrain';
import { E, BOOM } from '../shared/protocol';
import type { World } from './world';
import type { Player, Monster, Footman, Building, Source, Projectile, Account } from './types';
import { destroyBuilding, wipeEmpire } from './buildings';
import { cartDestroyed, mods } from './army';
import { relicBonus, monsterRelicDrop } from './relics';
import { bossKilled } from './events';
import { warScore } from './clans';

// ------------------------------------------------------------------ multipliers
export function pvpMult(w: World, attacker: number, victim: number): number {
  if (!attacker || !victim || attacker === victim) return 1;
  const A = w.accounts.get(attacker), V = w.accounts.get(victim);
  if (!A || !V) return 1;
  let m = 1;
  // Underdog Fury: the poorer you are relative to your target, the harder you hit.
  const an = Math.max(500, A.rt.nw), vn = Math.max(500, V.rt.nw);
  if (vn > an) m *= Math.min(2.2, 1 + 0.35 * Math.log2(vn / an));
  // Peasant Revolt: the whole realm hits the tyrant harder.
  if (w.revolt && w.revolt.target === victim) m *= 1.5;
  return m;
}

export function attackMult(w: World, p: Player, kind: 'melee' | 'ranged' | 'ability'): number {
  const c = CLASS_BY_ID[p.acc.cls];
  let m = 1 + 0.01 * (p.acc.level - 1) + relicBonus(p.acc).dmg;
  const md = mods(p.acc);
  const forged = (p.acc.forge[p.acc.weapon] || 0) * FORGE_BONUS + md.weapon;
  if (kind === 'melee') m += c.melee + p.acc.rt.smith * 0.08 + forged;
  else if (kind === 'ranged') m += c.ranged + p.acc.rt.smith * 0.08 + forged;
  else m += c.ability + md.ability;
  if (p.warcryUntil > w.time) m *= 1.15;
  return m;
}

function breakShield(w: World, src: Source) {
  if (src.kind !== 'p') return;
  const a = w.players.get(src.acc);
  if (!a) return;
  if (a.shieldUntil > w.time) {
    a.shieldUntil = 0;
    w.toast(a.id, '🛡️ Your protection shield is gone because you attacked.', 'bad');
  }
  a.cloakUntil = 0;
  a.lastCombat = w.time;
}

// ------------------------------------------------------------------ damage
/** Remember who attacked whom, so defensive soldiers know whom to fight back. */
function provoke(w: World, victim: number, src: Source) {
  if (!src.acc || src.acc === victim) return;
  w.accounts.get(victim)?.rt.foes.set(src.acc, w.time);
}

export function hurtPlayer(w: World, v: Player, amount: number, src: Source): number {
  if (!v.alive || amount <= 0) return 0;
  if (w.isSafe(v.x, v.y)) return 0;
  if (v.shieldUntil > w.time) return 0;
  if (src.acc && w.friendly(src.acc, v.id)) return 0;
  let dmg = amount * pvpMult(w, src.acc, v.id);
  const armor = ARMOR_BY_ID[v.acc.armor];
  let dr = armor.dr + (armor.id !== 'none' ? Math.min(0.15, v.acc.rt.smith * 0.05) : 0);
  const rdr = relicBonus(v.acc).dr;
  if (rdr) dr = 1 - (1 - dr) * (1 - rdr);
  if (v.ironUntil > w.time) dr = 1 - (1 - dr) * 0.45;
  dmg *= 1 - dr;
  if (v.acc.traitorUntil > w.time && src.acc) dmg *= 1.25;
  v.hp -= dmg;
  provoke(w, v.id, src);
  v.lastCombat = w.time;
  if (src.acc) { v.lastHitBy = src.acc; v.lastHitTime = w.time; }
  if (v.recallAt) { v.recallAt = 0; w.toast(v.id, 'Recall interrupted!', 'bad'); }
  if (src.acc && src.kind === 'p') breakShield(w, src);
  w.ev(v.x, v.y - 24, [E.HIT, Math.round(dmg), 0, v.id]);
  if (v.hp <= 0) killPlayer(w, v, src);
  return dmg;
}

export function hurtMonster(w: World, m: Monster, amount: number, src: Source): number {
  if (m.hp <= 0) return 0;
  m.hp -= amount;
  w.ev(m.x, m.y - 20, [E.HIT, Math.round(amount), 1, m.id]);
  if (m.def.boss) {
    let by = src.acc;
    if (src.kind === 'f') by = w.footmen.get(src.id)?.owner || by;
    if (by) { m.dmgBy = m.dmgBy || new Map(); m.dmgBy.set(by, (m.dmgBy.get(by) || 0) + amount); }
  }
  if (src.kind === 'p' && w.players.has(src.acc)) {
    m.targetKind = 'p'; m.target = src.acc;
    const a = w.players.get(src.acc)!;
    a.lastCombat = w.time;
    a.cloakUntil = 0;
  }
  if (m.hp <= 0) killMonster(w, m, src);
  return amount;
}

export function hurtFootman(w: World, f: Footman, amount: number, src: Source): number {
  if (f.hp <= 0) return 0;
  if (src.acc && w.friendly(src.acc, f.owner)) return 0;
  const dmg = amount * pvpMult(w, src.acc, f.owner);
  f.hp -= dmg;
  f.hurtAt = w.time;
  provoke(w, f.owner, src);
  w.ev(f.x, f.y - 20, [E.HIT, Math.round(dmg), 1, f.id]);
  if (src.kind === 'p') { f.targetKind = 'p'; f.target = src.acc; breakShield(w, src); }
  const owner = w.accounts.get(f.owner);
  if (owner && src.acc && f.hp > 0) {
    const who = w.accounts.get(src.acc)?.name || 'Raiders';
    if (f.utype === UNIT_CART && w.time - owner.rt.lastCartAlert > 15) {
      owner.rt.lastCartAlert = w.time;
      w.sendTo(owner.id, { t: 'alert', x: Math.round(f.x), y: Math.round(f.y), kind: 'cart', text: `🛒 ${who} is attacking your caravan!` });
    } else if (f.utype === UNIT_STEWARD && w.time - owner.rt.lastUnitAlert > 10) {
      owner.rt.lastUnitAlert = w.time;
      w.sendTo(owner.id, { t: 'alert', x: Math.round(f.x), y: Math.round(f.y), kind: 'army', text: `🧑‍💼 ${who} is attacking your steward!` });
    } else if (f.utype !== UNIT_CART && w.time - owner.rt.lastUnitAlert > 25) {
      owner.rt.lastUnitAlert = w.time;
      w.sendTo(owner.id, { t: 'alert', x: Math.round(f.x), y: Math.round(f.y), kind: 'army', text: `🪖 ${who} is fighting your soldiers!` });
    }
  }
  if (f.hp <= 0) {
    w.footmen.delete(f.id);
    w.ev(f.x, f.y, [E.DIE, 2, f.id]);
    const killer = w.accounts.get(src.acc);
    if (killer && src.acc !== f.owner) { w.addXp(killer, 15); warScore(w, killer.id, f.owner, 1); }
    if (f.utype === UNIT_CART) cartDestroyed(w, f, src);
    else if (f.utype === UNIT_STEWARD) {
      const nm = w.accounts.get(f.owner)?.stewards?.find(s => s.id === f.mgr)?.name || 'A steward';
      w.toast(f.owner, `☠️ ${nm} the steward was slain! Rehire them at the Steward's Hall.`, 'bad');
      w.awayNote(f.owner, 'steward', `☠️ ${nm} the steward was slain`);
    } else w.awayNote(f.owner, 'unit', '🪖 Soldiers fell in battle');
  }
  return dmg;
}

export function hurtBuilding(w: World, b: Building, amount: number, src: Source): number {
  if (b.hp <= 0 || b.collapseAt) return 0;
  if (src.acc && w.friendly(src.acc, b.owner)) return 0;
  if (src.kind === 'm') return 0;
  const dmg = amount * pvpMult(w, src.acc, b.owner);
  b.hp -= dmg;
  provoke(w, b.owner, src);
  b.lastHit = w.time;
  const [cx, cy] = w.bcenter(b);
  w.ev(cx, cy - 10, [E.HIT, Math.round(dmg), 2, b.id]);
  if (src.kind === 'p') {
    breakShield(w, src);
    const att = w.players.get(src.acc);
    const owner = w.accounts.get(b.owner);
    if (att && owner && att.pillageUntil > w.time) {
      const steal = Math.min(owner.res.gold, Math.round(dmg * 0.6));
      if (steal > 0) {
        owner.res.gold -= steal; att.acc.res.gold += steal;
        w.ev(att.x, att.y - 30, [E.COIN, steal]);
      }
    }
  }
  const owner = w.accounts.get(b.owner);
  if (owner && w.time - owner.rt.lastAlert > 12) {
    owner.rt.lastAlert = w.time;
    const who = src.name || w.accounts.get(src.acc)?.name || 'Someone';
    w.sendTo(owner.id, { t: 'alert', x: Math.round(cx), y: Math.round(cy), kind: 'bld', text: `⚠️ ${who} is attacking your ${b.def.name}!` });
    w.awayNote(owner.id, 'atk:' + who, `⚔️ ${who} attacked your buildings`);
  }
  if (b.hp <= 0) destroyBuilding(w, b, src);
  return dmg;
}

// ------------------------------------------------------------------ deaths
function lootTo(w: World, acc: Account | undefined, loot: Partial<Record<string, number>>, mult: number, x: number, y: number) {
  if (!acc) return;
  let gold = 0;
  for (const k of RES) {
    const v = Math.round((loot[k] || 0) * mult);
    if (v > 0) { acc.res[k] += v; if (k === 'gold') gold = v; }
  }
  if (gold) w.ev(x, y - 30, [E.COIN, gold]);
}

export function killMonster(w: World, m: Monster, src: Source) {
  w.monsters.delete(m.id);
  w.ev(m.x, m.y, [E.DIE, 1, m.id, m.typeIdx]);
  let accId = src.acc;
  if (src.kind === 'f') { const f = w.footmen.get(src.id); if (f) accId = f.owner; }
  const acc = w.accounts.get(accId);
  if (acc) acc.mkills = (acc.mkills || 0) + 1;
  if (m.def.boss) { bossKilled(w, m, acc); return; }
  if (acc && !acc.npc) monsterRelicDrop(w, acc, m);
  if (acc) {
    const incomeMult = 1 + CLASS_BY_ID[acc.cls].income;
    lootTo(w, acc, m.def.loot, m.mult * incomeMult, m.x, m.y);
    for (const [mat, chance] of MAT_DROPS[m.def.id] || []) {
      if (Math.random() < chance * Math.min(2, m.mult)) {
        acc.mats[mat] = (acc.mats[mat] || 0) + 1;
        w.toast(acc.id, `${MATERIALS[mat].icon} You found a ${MATERIALS[mat].name}! (forge material)`, 'good');
      }
    }
    w.addXp(acc, m.def.xp * m.mult);
  }
}

export function killPlayer(w: World, v: Player, src: Source) {
  v.alive = false;
  v.hp = 0;
  v.respawnAt = w.time + RESPAWN_TIME;
  v.recallAt = 0;
  v.acc.deaths++;
  w.ev(v.x, v.y, [E.DIE, 0, v.id]);
  let killerId = src.acc;
  if ((!killerId || killerId === v.id) && w.time - v.lastHitTime < 10) killerId = v.lastHitBy;
  const K = killerId && killerId !== v.id ? w.accounts.get(killerId) : undefined;
  if (K && !K.npc) w.awayNote(v.id, 'slain:' + K.name, `💀 ${K.name} slew your lord`);
  if (K && !K.npc && !w.friendly(K.id, v.id)) {
    warScore(w, K.id, v.id, 5);
    // The victim keeps their empire but loses 75% of the goods they hold; 20% goes to the killer.
    const loot = emptyRes();
    for (const k of RES) {
      const held = v.acc.res[k];
      const amt = Math.floor(held * KILL_LOOT);
      v.acc.res[k] = Math.max(0, held - Math.floor(held * DEATH_LOSS));
      K.res[k] += amt; loot[k] = amt;
    }
    const bldGold = 0;
    const bounty = Math.floor(v.acc.bounty + v.acc.rt.royalBounty);
    K.res.gold += bldGold + bounty;
    v.acc.bounty = 0;
    K.kills++;
    w.addXp(K, 40 + v.acc.level * 12);
    const totalGold = loot.gold + bldGold + bounty;
    const kp = w.players.get(K.id);
    if (kp) w.ev(kp.x, kp.y - 30, [E.COIN, totalGold]);
    if (w.crownId === v.id && v.acc.rt.nw > 3000) {
      if (!K.titles.includes('Kingslayer')) K.titles.push('Kingslayer');
      K.res.crystal += 60;
      K.rt.infoVer++;
      w.system(`👑💀 ${K.name} has slain the crowned ${v.acc.name} and earned the title KINGSLAYER!`);
    }
    if (w.revolt && w.revolt.target === v.id) {
      w.system(`🔥 The tyrant ${v.acc.name} has fallen to ${K.name}! The Peasant Revolt is victorious.`);
      w.revolt = null;
      w.revoltReadyAt = w.time + 1200;
    }
    w.system(`⚔️ ${K.name} slew ${v.acc.name} and plundered ${totalGold} gold${bounty ? ` (incl. ${bounty} bounty)` : ''}.`);
    w.toast(v.id, `💀 Slain by ${K.name}. You lost ${Math.round(DEATH_LOSS * 100)}% of the goods you held (${Math.round(KILL_LOOT * 100)}% went to them). Your empire still stands.`, 'bad');
    w.toast(K.id, `🏆 You slew ${v.acc.name}! +${totalGold} gold and 20% of their goods.`, 'good');
  } else {
    const lost = Math.floor(v.acc.res.gold * 0.1);
    v.acc.res.gold -= lost;
    w.toast(v.id, `💀 You were slain${lost ? ` and dropped ${lost} gold` : ''}. Your empire is safe.`, 'bad');
  }
}

export function respawn(w: World, p: Player) {
  const [x, y] = w.townSpawnPoint();
  p.x = x; p.y = y;
  p.alive = true;
  p.maxHp = w.maxHp(p.acc);
  p.hp = p.maxHp;
  p.shieldUntil = w.time + SPAWN_SHIELD;
  p.hasteUntil = p.slowUntil = p.ironUntil = p.cloakUntil = p.warcryUntil = p.eagleUntil = p.pillageUntil = p.healUntil = 0;
  p.recallAt = 0;
  p.inputQ.length = 0;
  w.ev(x, y, [E.TELEPORT]);
}

// ------------------------------------------------------------------ attacks
export function spawnProjectile(w: World, x: number, y: number, angle: number, speed: number, range: number, type: ProjType,
  dmg: number, src: Source, opts: Partial<Projectile> = {}): Projectile {
  const pr: Projectile = {
    id: w.id(), type, typeIdx: PROJ_TYPES.indexOf(type), x, y,
    vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: range / speed, dmg, bld: 1, splash: 0, src,
    lob: false, siege: false, hitMonsters: true, ...opts,
  };
  w.projectiles.set(pr.id, pr);
  w.ev(x, y, [E.SHOOT, pr.typeIdx]);
  return pr;
}

export function lob(w: World, x: number, y: number, tx: number, ty: number, speed: number, type: ProjType, dmg: number,
  splash: number, src: Source, opts: Partial<Projectile> = {}) {
  const d = Math.max(1, Math.hypot(tx - x, ty - y));
  const a = Math.atan2(ty - y, tx - x);
  return spawnProjectile(w, x, y, a, speed, d, type, dmg, src, { lob: true, splash, ...opts });
}

export function playerAttack(w: World, p: Player) {
  const wd = WEAPON_BY_ID[p.acc.weapon] || WEAPON_BY_ID.sword;
  if (w.isSafe(p.x, p.y)) return;
  p.attackReady = w.time + wd.rate;
  p.swingT = w.time;
  p.cloakUntil = 0;
  p.lastCombat = w.time;
  const mult = attackMult(w, p, wd.kind);
  const src: Source = { kind: 'p', acc: p.id, id: p.id, weapon: true };
  if (wd.kind === 'melee') {
    w.ev(p.x, p.y, [E.SWING, 0, p.id, Math.round(p.angle * 100), 0]);
    const dealt = meleeStrike(w, p.x, p.y, p.angle, wd.range, wd.arc || 1.6, wd.dmg * mult, wd.bld, src, p.id, true);
    const steal = (wd.lifesteal || 0) + relicBonus(p.acc).steal;
    if (steal && dealt > 0 && p.hp < p.maxHp) {
      const heal = Math.min(p.maxHp - p.hp, dealt * steal);
      p.hp += heal;
      if (heal >= 4) w.ev(p.x, p.y, [E.HEALFX, p.id]);
    }
  } else {
    const ox = p.x + Math.cos(p.angle) * 18, oy = p.y + Math.sin(p.angle) * 18;
    spawnProjectile(w, ox, oy, p.angle, wd.speed || 600, wd.range, wd.proj || 'arrow', wd.dmg * mult, src,
      { splash: wd.splash || 0, bld: wd.bld, chain: wd.chain || 0 });
  }
}

/** Generic melee arc used by players, monsters and footmen. */
export function meleeStrike(w: World, x: number, y: number, angle: number, range: number, arc: number, dmg: number,
  bldMult: number, src: Source, selfId: number, hitBuildings: boolean, singleTarget = false) {
  const half = arc / 2;
  const inArc = (tx: number, ty: number, tr: number) => {
    const d = Math.hypot(tx - x, ty - y);
    if (d > range + tr) return false;
    if (d < tr + 6) return true;
    return Math.abs(angleDiff(Math.atan2(ty - y, tx - x), angle)) <= half;
  };
  let hits = 0, dealt = 0;
  if (src.kind !== 'm') {
    for (const m of w.mHash.query(x, y, range + 30)) {
      if (inArc(m.x, m.y, m.def.r)) { dealt += hurtMonster(w, m, dmg, src); hits++; if (singleTarget) return dealt; }
    }
  }
  for (const v of w.pHash.query(x, y, range + 20)) {
    if (v.id === selfId || (src.acc && w.friendly(src.acc, v.id))) continue;
    if (inArc(v.x, v.y, PLAYER_RADIUS)) { dealt += hurtPlayer(w, v, dmg, src); hits++; if (singleTarget) return dealt; }
  }
  for (const f of w.fHash.query(x, y, range + 20)) {
    if (f.id === selfId || (src.acc && w.friendly(src.acc, f.owner))) continue;
    if (inArc(f.x, f.y, 13)) { dealt += hurtFootman(w, f, dmg, src); hits++; if (singleTarget) return dealt; }
  }
  if (hitBuildings && src.kind !== 'm' && (!singleTarget || hits === 0)) {
    let best: Building | null = null, bestD = Infinity;
    for (const b of w.buildingsInRect(x - range, y - range, x + range, y + range)) {
      if (src.acc && w.friendly(src.acc, b.owner)) continue;
      const rx = b.tx * TILE, ry = b.ty * TILE, rw = b.def.w * TILE, rh = b.def.h * TILE;
      const d = distToRect(x, y, rx, ry, rw, rh);
      if (d > range) continue;
      const cx = Math.max(rx, Math.min(x, rx + rw)), cy = Math.max(ry, Math.min(y, ry + rh));
      if (d > 4 && Math.abs(angleDiff(Math.atan2(cy - y, cx - x), angle)) > half) continue;
      if (d < bestD) { bestD = d; best = b; }
    }
    if (best) hurtBuilding(w, best, dmg * bldMult, src);
  }
  return dealt;
}

export function explode(w: World, x: number, y: number, r: number, dmg: number, bldMult: number, src: Source,
  style: number, siege = false, slow = 0) {
  w.ev(x, y, [E.BOOM, Math.round(r), style]);
  if (!siege) {
    const fall = (d: number) => 1 - 0.45 * Math.min(1, d / r);
    for (const v of w.pHash.query(x, y, r + PLAYER_RADIUS)) {
      if (src.acc && w.friendly(src.acc, v.id)) continue;
      if (src.kind === 'x' && v.id === src.acc) continue;
      hurtPlayer(w, v, dmg * fall(Math.hypot(v.x - x, v.y - y)), src);
      if (slow && v.alive) v.slowUntil = w.time + slow;
    }
    if (src.kind !== 'm') {
      for (const m of w.mHash.query(x, y, r + 20)) {
        hurtMonster(w, m, dmg * fall(Math.hypot(m.x - x, m.y - y)), src);
        if (slow) m.slowUntil = w.time + slow;
      }
    }
    for (const f of w.fHash.query(x, y, r + 13)) {
      if (src.acc && w.friendly(src.acc, f.owner)) continue;
      hurtFootman(w, f, dmg * fall(Math.hypot(f.x - x, f.y - y)), src);
      if (slow) f.slowUntil = w.time + slow;
    }
  }
  if (bldMult > 0 && src.kind !== 'm') {
    for (const b of w.buildingsInRect(x - r, y - r, x + r, y + r)) {
      if (src.acc && w.friendly(src.acc, b.owner)) continue;
      const d = distToRect(x, y, b.tx * TILE, b.ty * TILE, b.def.w * TILE, b.def.h * TILE);
      if (d <= r) hurtBuilding(w, b, dmg * bldMult * (1 - 0.4 * d / r), src);
    }
  }
}

const BOOM_STYLE: Partial<Record<ProjType, number>> = {
  fireball: BOOM.FIRE, cannon: BOOM.CANNON, boulder: BOOM.BOULDER, bomb: BOOM.BOMB, meteor: BOOM.METEOR, magic: BOOM.MAGIC,
};

function projectileImpact(w: World, pr: Projectile) {
  if (pr.splash > 0) {
    explode(w, pr.x, pr.y, pr.splash, pr.dmg, pr.bld, pr.src, BOOM_STYLE[pr.type] ?? BOOM.FIRE, pr.siege, pr.slow || 0);
  }
}

/** Stormbow: lightning leaps from the struck target to nearby enemies. */
function chainArc(w: World, pr: Projectile, firstId: number, x: number, y: number) {
  const hit = new Set<number>([firstId]);
  const pts = [Math.round(x), Math.round(y)];
  let d = pr.dmg * 0.6;
  for (let n = 0; n < (pr.chain || 0); n++) {
    let best: { x: number; y: number; hurt: () => void; id: number } | null = null, bestD = 180;
    const consider = (id: number, ex: number, ey: number, hurt: () => void) => {
      if (hit.has(id)) return;
      const dd = Math.hypot(ex - x, ey - y);
      if (dd < bestD) { bestD = dd; best = { x: ex, y: ey, hurt, id }; }
    };
    const dmg = d;
    for (const m of w.mHash.query(x, y, 180)) consider(m.id, m.x, m.y, () => hurtMonster(w, m, dmg, pr.src));
    for (const v of w.pHash.query(x, y, 180)) {
      if (v.id === pr.src.acc || (pr.src.acc && w.friendly(pr.src.acc, v.id)) || v.shieldUntil > w.time) continue;
      consider(v.id, v.x, v.y, () => hurtPlayer(w, v, dmg, pr.src));
    }
    for (const f of w.fHash.query(x, y, 180)) {
      if (pr.src.acc && w.friendly(pr.src.acc, f.owner)) continue;
      consider(f.id, f.x, f.y, () => hurtFootman(w, f, dmg, pr.src));
    }
    if (!best) break;
    const b = best as { x: number; y: number; hurt: () => void; id: number };
    hit.add(b.id);
    b.hurt();
    x = b.x; y = b.y;
    pts.push(Math.round(x), Math.round(y));
    d *= 0.8;
  }
  if (pts.length > 2) w.ev(pts[0], pts[1], [E.LIGHTNING, ...pts]);
}

export function updateProjectiles(w: World) {
  for (const pr of w.projectiles.values()) {
    const steps = 2;
    let done = false;
    for (let s = 0; s < steps && !done; s++) {
      pr.x += pr.vx * DT / steps;
      pr.y += pr.vy * DT / steps;
      pr.life -= DT / steps;
      if (pr.lob) {
        if (pr.life <= 0) { projectileImpact(w, pr); done = true; }
        continue;
      }
      // terrain: mountains stop missiles
      const tt = w.terrain.tile(Math.floor(pr.x / TILE), Math.floor(pr.y / TILE));
      if (tt === T.MOUNTAIN || tt === T.SNOW) { if (pr.splash) projectileImpact(w, pr); done = true; break; }
      if (w.isSafe(pr.x, pr.y)) { done = true; break; }
      // entities
      let hit = false;
      if (pr.src.kind !== 'm') {
        for (const m of w.mHash.query(pr.x, pr.y, 40)) {
          if (Math.hypot(m.x - pr.x, m.y - pr.y) < m.def.r + 5) {
            if (pr.splash) projectileImpact(w, pr); else { hurtMonster(w, m, pr.dmg, pr.src); if (pr.chain) chainArc(w, pr, m.id, m.x, m.y); }
            hit = true; break;
          }
        }
      }
      if (!hit) for (const v of w.pHash.query(pr.x, pr.y, 30)) {
        if (v.id === pr.src.acc || (pr.src.acc && w.friendly(pr.src.acc, v.id))) continue;
        if (v.shieldUntil > w.time) continue;
        if (Math.hypot(v.x - pr.x, v.y - pr.y) < PLAYER_RADIUS + 5) {
          if (pr.splash) projectileImpact(w, pr); else { hurtPlayer(w, v, pr.dmg, pr.src); if (pr.chain) chainArc(w, pr, v.id, v.x, v.y); }
          hit = true; break;
        }
      }
      if (!hit) for (const f of w.fHash.query(pr.x, pr.y, 30)) {
        if (pr.src.acc && w.friendly(pr.src.acc, f.owner)) continue;
        if (Math.hypot(f.x - pr.x, f.y - pr.y) < 18) {
          if (pr.splash) projectileImpact(w, pr); else { hurtFootman(w, f, pr.dmg, pr.src); if (pr.chain) chainArc(w, pr, f.id, f.x, f.y); }
          hit = true; break;
        }
      }
      if (!hit && pr.src.kind !== 'm') {
        const b = w.buildingAtTile(Math.floor(pr.x / TILE), Math.floor(pr.y / TILE));
        if (b && !(pr.src.acc && w.friendly(pr.src.acc, b.owner)) && !(pr.src.kind === 'b' && pr.src.id === b.id)) {
          if (pr.splash) projectileImpact(w, pr); else hurtBuilding(w, b, pr.dmg * pr.bld, pr.src);
          hit = true;
        }
      }
      if (hit) done = true;
      else if (pr.life <= 0) { if (pr.splash) projectileImpact(w, pr); done = true; }
    }
    if (done) w.projectiles.delete(pr.id);
  }
}

// ------------------------------------------------------------------ players
export function updatePlayers(w: World) {
  const t = w.time;
  for (const p of w.players.values()) {
    if (!p.conn && !p.bot && p.removeAt && t >= p.removeAt) { w.removePlayer(p); continue; }
    if (!p.alive) {
      p.inputQ.length = 0;
      if (t >= p.respawnAt) respawn(w, p);
      continue;
    }
    // inputs that arrived bunched up (an uneven connection) are caught up two per tick rather than
    // thrown away, so the server never drifts from what the player's screen predicted
    let steps = 1;
    if (!p.bot) {
      if (p.inputQ.length > 12) p.inputQ.splice(0, p.inputQ.length - 4);   // hopelessly behind (a long stall)
      steps = p.inputQ.length > 2 ? 2 : 1;
    }
    for (let st = 0; st < steps; st++) {
      let go = true;
      if (!p.bot) {
        const inp = p.inputQ.shift();
        // a connected player moves only by the inputs that arrived: a late one is caught up later,
        // so guessing ahead now would move them twice
        if (!inp && p.conn) go = false;
        if (inp) {
          [p.mx, p.my] = keysToVector(inp.k);
          p.angle = inp.a;
          p.firing = inp.f;
          p.lastSeq = inp.s;
        } else if (!p.conn) {
          p.mx = p.my = 0; p.firing = false;
        }
      }
      if (go && (p.mx || p.my)) {
        const sp = w.speed(p) * DT;
        [p.x, p.y] = moveCircle(p.x, p.y, PLAYER_RADIUS, p.mx * sp, p.my * sp, w.blockFor(p.id));
        const lim = (w.R - 2) * TILE;
        const d = Math.hypot(p.x, p.y);
        if (d > lim) { p.x *= lim / d; p.y *= lim / d; }
      }
    }
    if (p.healUntil > t) p.hp = Math.min(p.maxHp, p.hp + p.healRate * DT);
    const regen = relicBonus(p.acc).regen;
    if (regen && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + regen * DT);
    if (p.recallAt && t >= p.recallAt) {
      p.recallAt = 0;
      const keep = p.acc.rt.keep;
      let x: number, y: number;
      if (keep) { x = (keep.tx + 1.5) * TILE; y = (keep.ty + 3.8) * TILE; }
      else [x, y] = w.townSpawnPoint();
      w.ev(p.x, p.y, [E.TELEPORT]);
      p.x = x; p.y = y;
      w.ev(x, y, [E.TELEPORT]);
    }
    if (p.firing && t >= p.attackReady && !p.recallAt) playerAttack(w, p);
    if (t - p.lastCombat > 8 && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.012 * DT);
    if (w.isSafe(p.x, p.y) && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.05 * DT);
  }
}

export function usePotion(w: World, p: Player) {
  if (!p.alive || p.acc.potions <= 0 || p.hp >= p.maxHp) return;
  if ((p.cds['potion'] || 0) > w.time) return;
  p.acc.potions--;
  p.cds['potion'] = w.time + 2;
  p.healUntil = w.time + 1.5;
  p.healRate = CONSUMABLES.potion.heal / 1.5;
  w.ev(p.x, p.y, [E.HEALFX, p.id]);
}

export function throwBomb(w: World, p: Player, x: number, y: number) {
  if (!p.alive || p.acc.bombs <= 0 || w.isSafe(p.x, p.y)) return;
  if ((p.cds['bomb'] || 0) > w.time) return;
  const d = Math.hypot(x - p.x, y - p.y), max = CONSUMABLES.bomb.range;
  if (d > max) { x = p.x + (x - p.x) * max / d; y = p.y + (y - p.y) * max / d; }
  p.acc.bombs--;
  p.cds['bomb'] = w.time + 1.5;
  p.cloakUntil = 0;
  lob(w, p.x, p.y, x, y, 520, 'bomb', CONSUMABLES.bomb.dmg * attackMult(w, p, 'ability'), CONSUMABLES.bomb.r,
    { kind: 'p', acc: p.id, id: p.id }, { bld: CONSUMABLES.bomb.bld });
}

export function monsterIdxName(i: number) { return MONSTERS[i]?.name; }
export { TILE_INFO };
