import type { WebSocketServer, WebSocket } from 'ws';
import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';
import {
  TILE, VIEW_HALF_W, VIEW_HALF_H, BUILDING_SNAPSHOT_EVERY, ME_EVERY, xpForLevel,
  F_SHIELD, F_CLOAK, F_IRONSKIN, F_HASTE, F_SLOW, F_CROWN, F_TRAITOR, F_DEAD, F_RECALL, F_WARCRY, F_BOUNTY,
  F_REVOLT_TARGET, F_PILLAGE, BF_CONSTRUCTING, BF_DISABLED, BF_UNPOWERED, BF_BLACKOUT, BF_COLLAPSING, MAX_LEVEL,
} from '../shared/constants';
import {
  WEAPON_INDEX, ARMOR_INDEX, BUILDING_INDEX, CLASS_BY_ID, ARMOR_BY_ID, RES, keepRadius,
} from '../shared/defs';
import type { PlayerInfo } from '../shared/protocol';
import type { World } from './world';
import type { Conn, Account, Player } from './types';
import { placeBuilding, upgradeBuilding, repairBuilding, demolishBuilding } from './buildings';
import { useAbility } from './abilities';
import { usePotion, throwBomb } from './combat';
import { buy, equip, switchWeapon, trade, placeBounty, give } from './shop';
import { clanOp, clanInfo } from './clans';

const BAD_WORDS = /\b(fuck|shit|cunt|nigg\w*|fag\w*|retard\w*)\b/gi;

function hashPass(pass: string, salt: string): string {
  return scryptSync(pass, salt, 32).toString('hex');
}

export class Net {
  conns = new Set<Conn>();
  byAcc = new Map<number, Conn>();
  adminPass = process.env.ADMIN_PASS || '';

  constructor(public w: World, wss: WebSocketServer) {
    wss.on('connection', ws => this.onConnect(ws));
    w.sendTo = (id, msg) => { const c = this.byAcc.get(id); if (c) this.send(c, msg); };
    w.broadcast = msg => { const s = JSON.stringify(msg); for (const c of this.conns) if (c.acc) c.ws.send(s); };
    w.sendClan = (tag, msg) => {
      const clan = w.clans.get(tag);
      if (!clan) return;
      const s = JSON.stringify(msg);
      for (const id of clan.members) this.byAcc.get(id)?.ws.send(s);
    };
  }

  send(c: Conn, msg: unknown) {
    if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg));
  }

  onConnect(ws: WebSocket) {
    const c: Conn = { ws, acc: null, knownInfo: new Map(), lastR: 0, alive: true, msgBudget: 80 };
    this.conns.add(c);
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const s = data.toString();
      if (s.length > 4096) return;
      if (--c.msgBudget < 0) return;
      let msg: any;
      try { msg = JSON.parse(s); } catch { return; }
      if (!msg || typeof msg.t !== 'string') return;
      try { this.handle(c, msg); } catch (e) { console.error('handler error', e); }
    });
    ws.on('close', () => this.onClose(c));
    ws.on('error', () => {});
  }

  onClose(c: Conn) {
    this.conns.delete(c);
    if (c.acc) {
      if (this.byAcc.get(c.acc.id) === c) this.byAcc.delete(c.acc.id);
      const p = this.w.players.get(c.acc.id);
      if (p && p.conn === c) {
        p.conn = null;
        p.mx = p.my = 0; p.firing = false;
        // combat-logging is not an escape: characters linger while in combat
        p.removeAt = this.w.time + (this.w.time - p.lastCombat < 15 ? 30 : 3);
      }
    }
  }

  refillBudgets() { for (const c of this.conns) c.msgBudget = Math.min(80, c.msgBudget + 4); }

  err(c: Conn, text: string | null) { if (text) this.send(c, { t: 'toast', text, kind: 'bad' }); }

  login(c: Conn, msg: any) {
    const w = this.w;
    let acc: Account | undefined;
    if (typeof msg.token === 'string' && msg.token.length > 10) {
      acc = w.byToken.get(msg.token);
      if (acc && typeof msg.name === 'string' && acc.nameLower !== msg.name.toLowerCase().trim()) acc = undefined;
    }
    if (!acc) {
      const name = String(msg.name || '').trim().replace(/\s+/g, ' ');
      const pass = String(msg.pass || '');
      if (!/^[A-Za-z0-9_ ]{3,16}$/.test(name)) return this.send(c, { t: 'loginErr', text: 'Name must be 3-16 letters, numbers, spaces or _' });
      if (pass.length < 3 || pass.length > 64) return this.send(c, { t: 'loginErr', text: 'Password must be at least 3 characters' });
      if (BAD_WORDS.test(name)) { BAD_WORDS.lastIndex = 0; return this.send(c, { t: 'loginErr', text: 'Please choose another name' }); }
      BAD_WORDS.lastIndex = 0;
      acc = w.byName.get(name.toLowerCase());
      if (acc) {
        if (acc.bot) return this.send(c, { t: 'loginErr', text: 'That name belongs to an AI lord' });
        const h = hashPass(pass, acc.salt);
        if (!timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(acc.passHash, 'hex')))
          return this.send(c, { t: 'loginErr', text: 'Wrong password for that name' });
      } else {
        const salt = randomBytes(16).toString('hex');
        acc = w.createAccount(name, hashPass(pass, salt), salt, '', String(msg.cls || 'knight'), String(msg.color || ''));
        w.system(`🎺 ${acc.name} has arrived in the realm!`);
      }
      if (!acc.token) { acc.token = randomBytes(24).toString('hex'); w.byToken.set(acc.token, acc); }
    }
    const old = this.byAcc.get(acc.id);
    if (old && old !== c) { this.send(old, { t: 'kicked', text: 'Logged in from another window' }); old.acc = null; old.ws.close(); }
    c.acc = acc;
    this.byAcc.set(acc.id, c);
    const p = w.spawnPlayer(acc, c);
    c.lastR = w.R;
    this.send(c, {
      t: 'welcome', id: acc.id, seed: w.seed, R: w.R, token: acc.token, name: acc.name, time: w.time,
      x: p.x, y: p.y, isNew: acc.rt.bids.size === 0 && acc.kills === 0 && acc.xp < 20,
    });
    this.sendMe(c);
    this.sendLeaderboard(c);
    this.sendMinimap(c);
  }

  handle(c: Conn, msg: any) {
    const w = this.w;
    if (msg.t === 'login') return this.login(c, msg);
    if (msg.t === 'ping') return this.send(c, { t: 'pong', c: msg.c, tm: w.time });
    const acc = c.acc;
    if (!acc) return;
    const p = w.players.get(acc.id);
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
    switch (msg.t) {
      case 'in': {
        if (!p) return;
        const s = num(msg.s), k = num(msg.k) | 0, a = num(msg.a);
        if (Number.isNaN(s) || Number.isNaN(a)) return;
        p.inputQ.push({ s, k: k & 15, a, f: !!msg.f });
        return;
      }
      case 'build': {
        const x = num(msg.x) | 0, y = num(msg.y) | 0;
        const err = placeBuilding(w, acc, String(msg.b), x, y);
        if (err) this.err(c, err);
        return;
      }
      case 'upgrade': return this.err(c, upgradeBuilding(w, acc, num(msg.id)));
      case 'repair': return this.err(c, repairBuilding(w, acc, num(msg.id)));
      case 'demolish': return this.err(c, demolishBuilding(w, acc, num(msg.id)));
      case 'buy': {
        const e = buy(w, acc, String(msg.kind), msg.id ? String(msg.id) : undefined, num(msg.n) || 1);
        if (e) this.err(c, e); else this.send(c, { t: 'toast', text: 'Purchased!', kind: 'good' });
        this.sendMe(c);
        return;
      }
      case 'equip': this.err(c, equip(acc, num(msg.slot), String(msg.id || ''))); this.sendMe(c); return;
      case 'weapon': switchWeapon(w, acc, String(msg.id)); this.sendMe(c); return;
      case 'ab': if (p) this.err(c, useAbility(w, p, num(msg.slot) | 0, num(msg.x), num(msg.y))); return;
      case 'use':
        if (!p) return;
        if (msg.item === 'potion') usePotion(w, p);
        else if (msg.item === 'bomb') { const x = num(msg.x), y = num(msg.y); if (!Number.isNaN(x + y)) throwBomb(w, p, x, y); }
        return;
      case 'chat': return this.chat(c, acc, msg);
      case 'clan': this.err(c, clanOp(w, acc, String(msg.op), msg.name, msg.tag)); this.sendMe(c); return;
      case 'trade': this.err(c, trade(w, acc, String(msg.res), num(msg.amount), msg.dir === 'buy' ? 'buy' : 'sell')); this.sendMe(c); return;
      case 'bounty': return this.err(c, placeBounty(w, acc, String(msg.name), num(msg.amount)));
      case 'give': return this.err(c, give(w, acc, String(msg.name), String(msg.res), num(msg.amount)));
    }
  }

  chat(c: Conn, acc: Account, msg: any) {
    const w = this.w;
    let text = String(msg.text || '').slice(0, 200).trim();
    if (!text) return;
    if (w.time < acc.rt.chatReady) return this.err(c, 'Slow down!');
    acc.rt.chatReady = w.time + 0.6;
    if (text.startsWith('/')) return this.command(c, acc, text);
    text = text.replace(BAD_WORDS, m => '*'.repeat(m.length));
    const out = { t: 'chat', ch: msg.ch === 'clan' ? 'clan' : 'all', from: acc.name, color: acc.color, clan: acc.clan, text };
    if (out.ch === 'clan') {
      if (!acc.clan) return this.err(c, 'You are not in a clan');
      w.sendClan(acc.clan, out);
    } else w.broadcast(out);
  }

  command(c: Conn, acc: Account, text: string) {
    const w = this.w;
    const parts = text.slice(1).split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const reply = (t: string) => this.send(c, { t: 'chat', ch: 'sys', from: '', text: t });
    switch (cmd) {
      case 'help':
        return reply('Commands: /give <name> <resource> <amount>, /bounty <name> <gold>, /who, /w <name> <message>');
      case 'give': return this.err(c, give(w, acc, parts[1], parts[2], Number(parts[3])));
      case 'bounty': return this.err(c, placeBounty(w, acc, parts[1], Number(parts[2])));
      case 'who': return reply(`Online: ${[...this.byAcc.keys()].map(id => w.accounts.get(id)?.name).join(', ')}`);
      case 'w': case 'whisper': {
        const target = w.byName.get(String(parts[1] || '').toLowerCase());
        const body = parts.slice(2).join(' ').replace(BAD_WORDS, m => '*'.repeat(m.length));
        if (!target || !body) return reply('Usage: /w <name> <message>');
        const m = { t: 'chat', ch: 'whisper', from: acc.name, color: acc.color, to: target.name, text: body };
        w.sendTo(target.id, m); this.send(c, m);
        return;
      }
      case 'admin': {
        if (!this.adminPass || parts[1] !== this.adminPass) return reply('Denied.');
        const sub = parts[2];
        if (sub === 'give') {
          const t = w.byName.get(String(parts[3] || '').toLowerCase());
          if (t && (RES as readonly string[]).includes(parts[4])) { (t.res as any)[parts[4]] += Number(parts[5]) || 0; return reply('Done.'); }
        }
        if (sub === 'xp') { const t = w.byName.get(String(parts[3] || '').toLowerCase()); if (t) { w.addXp(t, Number(parts[4]) || 0); return reply('Done.'); } }
        if (sub === 'say') { w.system(`📜 ${parts.slice(3).join(' ')}`); return; }
        return reply('admin: give <name> <res> <amt> | xp <name> <amt> | say <text>');
      }
    }
    reply('Unknown command. Try /help');
  }

  // ------------------------------------------------------------------ outgoing state
  playerInfo(a: Account): PlayerInfo {
    const title = this.w.crownId === a.id ? 'Crowned' : a.titles[a.titles.length - 1];
    return { id: a.id, name: a.name, color: a.color, cls: a.cls, clan: a.clan, armor: ARMOR_INDEX[a.armor], level: a.level, bot: a.bot || undefined, title };
  }

  flags(p: Player): number {
    const w = this.w, t = w.time;
    let f = 0;
    if (p.shieldUntil > t) f |= F_SHIELD;
    if (p.cloakUntil > t) f |= F_CLOAK;
    if (p.ironUntil > t) f |= F_IRONSKIN;
    if (p.hasteUntil > t) f |= F_HASTE;
    if (p.slowUntil > t) f |= F_SLOW;
    if (w.crownId === p.id) f |= F_CROWN;
    if (p.acc.traitorUntil > t) f |= F_TRAITOR;
    if (!p.alive) f |= F_DEAD;
    if (p.recallAt) f |= F_RECALL;
    if (p.warcryUntil > t) f |= F_WARCRY;
    if (p.acc.bounty + p.acc.rt.royalBounty > 0) f |= F_BOUNTY;
    if (w.revolt && w.revolt.target === p.id) f |= F_REVOLT_TARGET;
    if (p.pillageUntil > t) f |= F_PILLAGE;
    return f;
  }

  snapshot(c: Conn) {
    const w = this.w, t = w.time, acc = c.acc!;
    const me = w.players.get(acc.id);
    if (!me) return;
    const ext = me.eagleUntil > t ? 1.35 : 1;
    const hw = VIEW_HALF_W * ext, hh = VIEW_HALF_H * ext;
    const x0 = me.x - hw, x1 = me.x + hw, y0 = me.y - hh, y1 = me.y + hh;
    const infos: PlayerInfo[] = [];
    const need = (id: number) => {
      const a = w.accounts.get(id);
      if (!a) return;
      if (c.knownInfo.get(id) !== a.rt.infoVer) { c.knownInfo.set(id, a.rt.infoVer); infos.push(this.playerInfo(a)); }
    };
    const ps: number[][] = [];
    const visible = w.pHash.queryRect(x0, y0, x1, y1);
    if (!me.alive) visible.push(me);
    for (const q of visible) {
      if (q.id !== acc.id && q.cloakUntil > t && !w.friendly(acc.id, q.id) && me.eagleUntil <= t && Math.hypot(q.x - me.x, q.y - me.y) > 90) continue;
      need(q.id);
      ps.push([q.id, Math.round(q.x), Math.round(q.y), Math.round(q.angle * 100), Math.ceil(q.hp), q.maxHp, this.flags(q),
        WEAPON_INDEX[q.acc.weapon] ?? 0, Math.min(999, Math.round((t - q.swingT) * 100))]);
    }
    const ms: number[][] = [];
    for (const m of w.mHash.queryRect(x0, y0, x1, y1))
      ms.push([m.id, m.typeIdx, Math.round(m.x), Math.round(m.y), Math.round(m.angle * 100), Math.ceil(m.hp / m.maxHp * 100),
        (m.slowUntil > t ? 1 : 0) | (m.targetKind ? 2 : 0), Math.min(999, Math.round((t - m.swingT) * 100))]);
    const fs: number[][] = [];
    for (const f of w.fHash.queryRect(x0, y0, x1, y1)) {
      need(f.owner);
      fs.push([f.id, Math.round(f.x), Math.round(f.y), Math.round(f.angle * 100), Math.ceil(f.hp / f.maxHp * 100), f.owner,
        Math.min(999, Math.round((t - f.swingT) * 100))]);
    }
    const prs: number[][] = [];
    for (const pr of w.projectiles.values()) {
      if (pr.x < x0 - 200 || pr.x > x1 + 200 || pr.y < y0 - 200 || pr.y > y1 + 200) continue;
      prs.push([pr.id, pr.typeIdx, Math.round(pr.x), Math.round(pr.y), Math.round(pr.vx), Math.round(pr.vy), pr.lob ? Math.round(pr.life * 100) : -1]);
    }
    const evs: (number | string)[][] = [];
    for (const e of w.events) {
      if (e.to !== undefined) { if (e.to === acc.id) evs.push(e.d); continue; }
      if (e.x >= x0 - 300 && e.x <= x1 + 300 && e.y >= y0 - 300 && e.y <= y1 + 300) evs.push([...e.d, Math.round(e.x), Math.round(e.y)]);
    }
    const msg: any = { t: 's', tk: w.tick, tm: +t.toFixed(3), ack: me.lastSeq, p: ps, m: ms, f: fs, pr: prs, e: evs };
    if (w.tick % BUILDING_SNAPSHOT_EVERY === 0) {
      const bs: number[][] = [];
      for (const b of w.buildingsInRect(x0 - 200, y0 - 200, x1 + 200, y1 + 200)) {
        need(b.owner);
        let fl = 0;
        if (b.buildEnd) fl |= BF_CONSTRUCTING;
        if (b.disabledUntil > t) fl |= BF_DISABLED;
        const o = w.accounts.get(b.owner);
        if (o && b.def.power < 0 && o.rt.eff < 0.99) fl |= BF_UNPOWERED;
        if (o && o.rt.blackoutUntil > t) fl |= BF_BLACKOUT;
        if (b.collapseAt) fl |= BF_COLLAPSING;
        const prog = b.buildEnd ? Math.round(100 * (1 - (b.buildEnd - t) / (b.level === 1 ? b.def.buildTime : 3 + b.level * 1.5))) : 100;
        bs.push([b.id, BUILDING_INDEX[b.type], b.tx, b.ty, b.owner, b.level, Math.max(0, Math.ceil(b.hp / b.maxHp * 100)), fl, prog]);
      }
      msg.b = bs;
    }
    if (infos.length) msg.i = infos;
    if (c.lastR !== w.R) { c.lastR = w.R; msg.R = w.R; }
    c.ws.send(JSON.stringify(msg));
  }

  sendMe(c: Conn) {
    const w = this.w, t = w.time, acc = c.acc!;
    const p = w.players.get(acc.id);
    const rt = acc.rt;
    const cds: Record<string, number> = {};
    if (p) for (const k in p.cds) if (p.cds[k] > t) cds[k] = +(p.cds[k] - t).toFixed(1);
    const counts: Record<string, number> = {};
    for (const id of rt.bids) { const b = w.buildings.get(id); if (b) counts[b.type] = (counts[b.type] || 0) + 1; }
    const keep = rt.keep;
    const cls = CLASS_BY_ID[acc.cls], arm = ARMOR_BY_ID[acc.armor];
    let spd = 1 + cls.speed + arm.speed;
    if (p) {
      if (p.hasteUntil > t) spd *= 1.3;
      if (p.slowUntil > t) spd *= 0.5;
      if (p.recallAt) spd *= 0.35;
    }
    const round = (r: Record<string, number>) => Object.fromEntries(RES.map(k => [k, Math.floor(r[k] * 100) / 100]));
    this.send(c, {
      t: 'me', res: round(acc.res as any), caps: round(rt.caps as any), inc: round(rt.income as any), upk: +rt.upkeep.toFixed(2),
      pow: [Math.round(rt.powerProd), Math.round(rt.powerCons)], eff: +rt.eff.toFixed(2),
      xp: acc.xp, lvl: acc.level, xpCur: xpForLevel(acc.level), xpNext: acc.level >= MAX_LEVEL ? acc.xp : xpForLevel(acc.level + 1),
      weapons: acc.weapons, weapon: acc.weapon, armor: acc.armor, abilities: acc.abilities, slots: acc.slots, cds,
      potions: acc.potions, bombs: acc.bombs, shield: p ? Math.max(0, Math.round(p.shieldUntil - t)) : 0,
      keep: keep ? { id: keep.id, tx: keep.tx, ty: keep.ty, level: keep.level, r: keepRadius(keep.level) } : null,
      nw: Math.round(rt.nw), rank: rt.rank, bounty: Math.round(acc.bounty), royal: rt.royalBounty, cls: acc.cls,
      kills: acc.kills, deaths: acc.deaths, dead: p && !p.alive ? Math.max(0, +(p.respawnAt - t).toFixed(1)) : 0,
      spd: +spd.toFixed(3), recall: p && p.recallAt ? +(p.recallAt - t).toFixed(1) : 0,
      blackout: rt.blackoutUntil > t ? Math.round(rt.blackoutUntil - t) : 0, counts, nb: rt.bids.size,
      traitor: acc.traitorUntil > t ? Math.round(acc.traitorUntil - t) : 0, footmen: rt.footmen, smith: rt.smith,
      hp: p ? Math.ceil(p.hp) : 0, maxHp: p ? p.maxHp : 0, titles: acc.titles,
      dayTime: t, ...clanInfo(w, acc),
    });
  }

  sendLeaderboard(c: Conn) {
    const w = this.w;
    const r = w.revolt ? { target: w.revolt.target, name: w.accounts.get(w.revolt.target)?.name, left: Math.round(w.revolt.until - w.time) } : null;
    this.send(c, { t: 'lb', top: w.leaderboard, crown: w.crownId, revolt: r, players: this.byAcc.size, accounts: w.accounts.size });
  }

  sendMinimap(c: Conn) {
    const w = this.w, acc = c.acc!;
    const keeps: number[][] = [];
    for (const k of w.keeps) {
      keeps.push([Math.round((k.tx + 1.5) * TILE), Math.round((k.ty + 1.5) * TILE), keepRadius(k.level), k.owner]);
    }
    const mine: number[][] = [];
    for (const id of acc.rt.bids) { const b = w.buildings.get(id); if (b) mine.push([b.tx, b.ty, b.def.w, b.def.h]); }
    const allies: number[][] = [];
    if (acc.clan) for (const id of w.clans.get(acc.clan)?.members || []) {
      const p = w.players.get(id);
      if (p && id !== acc.id && p.alive) allies.push([Math.round(p.x), Math.round(p.y), id]);
    }
    let crown: number[] | null = null;
    const cp = w.players.get(w.crownId);
    if (cp && cp.alive && cp.id !== acc.id) crown = [Math.round(cp.x), Math.round(cp.y)];
    const intel: number[][] = [];
    const towers = [...acc.rt.bids].map(id => w.buildings.get(id)).filter(b => b && b.type === 'watchtower' && !b.buildEnd);
    for (const b of towers) {
      const [cx, cy] = w.bcenter(b!);
      for (const q of w.pHash.query(cx, cy, b!.def.vision! * (1 + 0.15 * (b!.level - 1)))) {
        if (!w.friendly(acc.id, q.id) && q.cloakUntil <= w.time) intel.push([Math.round(q.x), Math.round(q.y)]);
      }
    }
    let tyrant: number[][] | null = null;
    if (w.revolt) {
      const ta = w.accounts.get(w.revolt.target);
      if (ta) {
        tyrant = [];
        for (const id of ta.rt.bids) { const b = w.buildings.get(id); if (b) tyrant.push([b.tx, b.ty, b.def.w, b.def.h]); }
        const tp = w.players.get(ta.id);
        if (tp && tp.alive) tyrant.push([Math.round(tp.x), Math.round(tp.y), -1, -1]);
      }
    }
    // owner infos for keeps
    const infos: PlayerInfo[] = [];
    for (const k of w.keeps) {
      const a = w.accounts.get(k.owner);
      if (a && c.knownInfo.get(a.id) !== a.rt.infoVer) { c.knownInfo.set(a.id, a.rt.infoVer); infos.push(this.playerInfo(a)); }
    }
    this.send(c, { t: 'mini', keeps, mine, allies, crown, intel, tyrant, R: w.R, i: infos });
  }

  flush() {
    const w = this.w;
    for (const c of this.conns) {
      if (!c.acc || c.ws.readyState !== 1) continue;
      if (c.ws.bufferedAmount > 2_000_000) continue; // slow client: skip frames rather than balloon memory
      this.snapshot(c);
      if (w.tick % ME_EVERY === 0) this.sendMe(c);
      if (w.tick % 40 === 0) { this.sendLeaderboard(c); this.sendMinimap(c); }
    }
  }
}
