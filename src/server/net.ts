import type { WebSocketServer, WebSocket } from 'ws';
import { randomBytes } from 'crypto';
import type { IncomingMessage } from 'http';
import {
  TILE, VIEW_HALF_W, VIEW_HALF_H, BUILDING_SNAPSHOT_EVERY, ME_EVERY, xpForLevel,
  F_SHIELD, F_CLOAK, F_IRONSKIN, F_HASTE, F_SLOW, F_CROWN, F_TRAITOR, F_DEAD, F_RECALL, F_WARCRY, F_BOUNTY,
  F_REVOLT_TARGET, F_PILLAGE, BF_CONSTRUCTING, BF_DISABLED, BF_UNPOWERED, BF_BLACKOUT, BF_COLLAPSING, BF_CUTOFF, BF_STOCK, BF_UNSTAFFED, MAX_LEVEL, STYLE_IDS,
} from '../shared/constants';
import {
  WEAPON_INDEX, ARMOR_INDEX, BUILDING_INDEX, CLASS_BY_ID, ARMOR_BY_ID, RES, keepRadius, upgradeTime, UNIT_CART,
} from '../shared/defs';
import type { PlayerInfo } from '../shared/protocol';
import type { World } from './world';
import type { Conn, Account, Player } from './types';
import { placeBuilding, upgradeBuilding, repairBuilding, demolishBuilding } from './buildings';
import { useAbility } from './abilities';
import { usePotion, throwBomb } from './combat';
import { buy, equip, switchWeapon, trade, placeBounty, give, forgeWeapon } from './shop';
import { clanOp, clanInfo } from './clans';
import { stewardOp, stewardInfo } from './stewards';
import { trainUnit, armyOrder, armyStance, formSquad, armyGroups, parseSel, chooseTech, armySize, soldiersOf } from './army';
import { pactOp, diplomacyInfo, offerOp } from './diplomacy';
import { relicOp, relicBonus } from './relics';
import { questInfo } from './quests';
import { eventMarkers, startEvent, EVENT_KINDS } from './events';
import { spawnCastle } from './castles';

import {
  Auth, BAD_WORDS, REQUIRE_VERIFY, hashPass, checkPass, newToken, normEmail, validEmail, nameError, passError,
  loginLimiter, accountLimiter, registerLimiter, verifyGoogle, googleTickets,
} from './auth';
import { mailEnabled } from './mailer';

const TRUST_PROXY = process.env.TRUST_PROXY === '1';

export class Net {
  conns = new Set<Conn>();
  byAcc = new Map<number, Conn>();
  adminPass = process.env.ADMIN_PASS || '';
  auth: Auth;

  /** Set by the server: wipes the world (keepAccounts: logins survive). */
  onReset: ((keepAccounts: boolean) => void) | null = null;
  private resetTimer: NodeJS.Timeout | null = null;

  constructor(public w: World, wss: WebSocketServer) {
    this.auth = new Auth(w);
    setInterval(() => this.auth.prune(), 60_000).unref();
    wss.on('connection', (ws, req) => this.onConnect(ws, req));
    this.bindWorld(w);
  }

  /** Point the network layer at a (new) world. Everyone connected is sent back to the login screen. */
  swapWorld(nw: World, text: string) {
    for (const c of this.conns) { this.send(c, { t: 'kicked', text }); c.acc = null; c.ws.close(); }
    this.byAcc.clear();
    this.w = nw;
    this.auth.w = nw;
    this.bindWorld(nw);
  }

  private bindWorld(w: World) {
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

  onConnect(ws: WebSocket, req: IncomingMessage) {
    const fwd = TRUST_PROXY ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
    const ip = fwd || req.socket.remoteAddress || '?';
    const c: Conn = { ws, acc: null, knownInfo: new Map(), lastR: 0, alive: true, msgBudget: 80, ip, busy: false };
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
      if (this.byAcc.get(c.acc.id) === c) {
        this.byAcc.delete(c.acc.id);
        // start the "while you were away" log
        c.acc.awayAt = Date.now(); c.acc.awayRes = { ...c.acc.res }; c.acc.awayLog = [];
      }
      const p = this.w.players.get(c.acc.id);
      if (p && p.conn === c) {
        p.conn = null;
        p.mx = p.my = 0; p.firing = false;
        // combat-logging is not an escape: characters linger while in combat
        p.removeAt = this.w.time + (this.w.time - p.lastCombat < 15 ? 30 : 3);
      }
    }
  }

  /** server load for the ping readout: [average, worst] tick ms over the last ~5 s */
  load: [number, number] = [0, 0];
  private ldSum = 0; private ldMax = 0; private ldN = 0;
  noteTick(ms: number) {
    this.ldSum += ms; this.ldN++; if (ms > this.ldMax) this.ldMax = ms;
    if (this.ldN >= 100) { this.load = [+(this.ldSum / this.ldN).toFixed(1), +this.ldMax.toFixed(1)]; this.ldSum = 0; this.ldN = 0; this.ldMax = 0; }
  }

  refillBudgets() { for (const c of this.conns) c.msgBudget = Math.min(80, c.msgBudget + 4); }

  err(c: Conn, text: string | null) { if (text) this.send(c, { t: 'toast', text, kind: 'bad' }); }

  // ------------------------------------------------------------------ accounts
  async authMsg(c: Conn, msg: any) {
    if (c.busy) return;
    c.busy = true;
    try { await this.authStep(c, msg); }
    catch (e) { console.error('auth error', e); this.send(c, { t: 'loginErr', text: 'Something went wrong. Please try again.' }); }
    finally { c.busy = false; }
  }

  async authStep(c: Conn, msg: any) {
    const w = this.w, auth = this.auth;
    const fail = (text: string) => this.send(c, { t: 'loginErr', text });
    if (msg.t !== 'login' || !msg.token) {
      if (!loginLimiter.hit(c.ip)) return fail('Too many attempts. Wait a minute and try again.');
    }
    switch (msg.t) {
      case 'login': {
        if (typeof msg.token === 'string' && msg.token.length > 10) {
          const acc = w.byToken.get(msg.token);
          if (!acc || acc.bot) return this.send(c, { t: 'loginErr', text: '', expired: true });
          return this.enter(c, acc);
        }
        const id = String(msg.id || '').trim();
        const pass = String(msg.pass || '');
        if (!id || !pass) return fail('Enter your email (or lord name) and password');
        const acc = id.includes('@') ? w.byEmail.get(normEmail(id)) : w.byName.get(id.toLowerCase().replace(/\s+/g, ' '));
        if (!acc || acc.bot || acc.npc) {
          await hashPass(pass, 'timing-equalizer');   // don't reveal which accounts exist through timing
          return fail('No lord found with those details');
        }
        if (!accountLimiter.hit('a' + acc.id)) return fail('Too many failed attempts on this account. Try again in 10 minutes, or reset your password.');
        if (!(await checkPass(acc, pass))) return fail('Wrong password');
        if (!acc.token) w.setToken(acc, newToken());
        return this.enter(c, acc);
      }
      case 'register': {
        const email = normEmail(msg.email);
        const name = String(msg.name || '').trim().replace(/\s+/g, ' ');
        const pass = String(msg.pass || '');
        if (!validEmail(email)) return fail('Please enter a valid email address');
        const ne = nameError(name); if (ne) return fail(ne);
        const pe = passError(pass); if (pe) return fail(pe);
        if (w.byName.has(name.toLowerCase()) || [...auth.pendingRegs.values()].some(r => r.name.toLowerCase() === name.toLowerCase() && r.email !== email))
          return fail('That lord name is already taken');
        if (w.byEmail.has(email)) return fail('An account with that email already exists. Sign in or reset your password.');
        if (!registerLimiter.hit(c.ip)) return fail('Too many new accounts from your network. Try again later.');
        const salt = randomBytes(16).toString('hex');
        const passHash = await hashPass(pass, salt);
        const cls = String(msg.cls || 'knight'), color = String(msg.color || '');
        if (REQUIRE_VERIFY) {
          const err = await auth.startRegistration(c.ip, email, name, passHash, salt, cls, color);
          if (err && auth.lastMailDown) {
            // the mail server is unreachable: don't lock players out — let them in and let them verify later
            this.createAndEnter(c, email, false, name, passHash, salt, cls, color);
            return this.send(c, { t: 'toast', text: "We couldn't send your email code right now — verify your email later from 👤 Account.", kind: 'info' });
          }
          if (err) return fail(err);
          return this.send(c, { t: 'authStep', step: 'verify', email, text: `We sent a 6-digit code to ${email}. Enter it to found your dynasty.` });
        }
        return this.createAndEnter(c, email, false, name, passHash, salt, cls, color);
      }
      case 'verify': {
        const email = normEmail(msg.email);
        const r = auth.verifyRegistration(email, msg.code);
        if (typeof r === 'string') return fail(r);
        if (w.byName.has(r.name.toLowerCase())) return fail('That lord name was just taken. Please sign up with another.');
        if (w.byEmail.has(email)) return fail('That email is already registered');
        return this.createAndEnter(c, email, true, r.name, r.passHash, r.salt, r.cls, r.color);
      }
      case 'resend': {
        const err = await auth.resendRegistration(c.ip, normEmail(msg.email));
        return err ? fail(err) : this.send(c, { t: 'authInfo', text: 'A new code is on its way.' });
      }
      case 'forgot': {
        const email = normEmail(msg.email);
        if (!validEmail(email)) return fail('Please enter a valid email address');
        const acc = w.byEmail.get(email);
        if (acc && !acc.bot) await auth.startReset(c.ip, acc);
        // same answer whether or not the account exists
        return this.send(c, { t: 'authStep', step: 'reset', email, text: `If a lord is registered to ${email}, a reset code is on its way.` });
      }
      case 'google': {
        const g = await verifyGoogle(String(msg.credential || ''));
        if (!g) return fail('Google sign-in failed. Please try again.');
        let acc = [...w.accounts.values()].find(a => a.googleSub === g.sub);
        if (!acc) {
          acc = w.byEmail.get(g.email);
          // link to the existing lord with that email — only if they proved they own it, so nobody can pre-claim someone's address
          if (acc && !acc.bot && acc.emailVerified) acc.googleSub = g.sub;
          else acc = undefined;
        }
        if (acc) { if (!acc.token) w.setToken(acc, newToken()); return this.enter(c, acc); }
        const ticket = newToken();
        googleTickets.set(ticket, { ...g, expires: Date.now() + 15 * 60_000 });
        const suggest = g.name.replace(/[^A-Za-z0-9_ ]/g, '').slice(0, 16);
        return this.send(c, { t: 'authStep', step: 'googleName', email: g.email, ticket, suggest, text: `Signed in as ${g.email}. Choose your lord's name.` });
      }
      case 'googleFinish': {
        const tk = googleTickets.get(String(msg.ticket || ''));
        if (!tk || tk.expires < Date.now()) return fail('That sign-in expired. Please use Google again.');
        const name = String(msg.name || '').trim().replace(/\s+/g, ' ');
        const ne = nameError(name); if (ne) return fail(ne);
        if (w.byName.has(name.toLowerCase())) return fail('That lord name is already taken');
        const prior = w.byEmail.get(tk.email);
        if (prior && prior.emailVerified) return fail('An account with that email already exists');
        if (prior) w.setEmail(prior, '', false);   // an unverified claim on this address loses it to the verified Google owner
        googleTickets.delete(String(msg.ticket));
        const acc = w.createAccount(name, '', randomBytes(16).toString('hex'), '', String(msg.cls || 'knight'), String(msg.color || ''));
        acc.googleSub = tk.sub;
        w.setEmail(acc, tk.email, true);
        w.setToken(acc, newToken());
        w.system(`🎺 ${acc.name} has arrived in the realm!`);
        return this.enter(c, acc);
      }
      case 'reset': {
        const email = normEmail(msg.email);
        const acc = w.byEmail.get(email);
        const pass = String(msg.pass || '');
        const pe = passError(pass); if (pe) return fail(pe);
        if (!acc || acc.bot) return fail('Wrong code');
        const err = auth.checkReset(acc, msg.code);
        if (err) return fail(err);
        acc.salt = randomBytes(16).toString('hex');
        acc.passHash = await hashPass(pass, acc.salt);
        acc.emailVerified = true;                  // they proved they own the inbox
        w.setToken(acc, newToken());              // log out every other session
        const other = this.byAcc.get(acc.id);
        if (other && other !== c) { this.send(other, { t: 'kicked', text: 'Your password was changed.' }); other.acc = null; other.ws.close(); }
        return this.enter(c, acc);
      }
    }
  }

  async acctOp(c: Conn, acc: Account, msg: any) {
    const w = this.w, auth = this.auth;
    const ok = (text: string) => { this.send(c, { t: 'toast', text, kind: 'good' }); this.sendAccount(c, acc); };
    switch (String(msg.op)) {
      case 'info': return this.sendAccount(c, acc);
      case 'changePass': {
        if (!loginLimiter.hit(c.ip)) return this.err(c, 'Too many attempts. Wait a minute.');
        if (acc.passHash && !(await checkPass(acc, String(msg.old || '')))) return this.err(c, 'Current password is wrong');
        const pass = String(msg.pass || '');
        const pe = passError(pass); if (pe) return this.err(c, pe);
        acc.salt = randomBytes(16).toString('hex');
        acc.passHash = await hashPass(pass, acc.salt);
        w.setToken(acc, newToken());
        this.send(c, { t: 'token', token: acc.token });
        return ok('Password changed. Other sessions were signed out.');
      }
      case 'setEmail': {
        const email = normEmail(msg.email);
        if (!validEmail(email)) return this.err(c, 'Please enter a valid email address');
        if (email === acc.email && acc.emailVerified) return this.err(c, 'That is already your email');
        if (w.byEmail.has(email) && w.byEmail.get(email) !== acc) return this.err(c, 'That email is already used by another lord');
        if (!REQUIRE_VERIFY && !acc.email) { w.setEmail(acc, email, false); return ok('Email saved.'); }
        const err = await auth.startEmailChange(c.ip, acc, email);
        if (err) return this.err(c, err);
        this.send(c, { t: 'acctStep', step: 'confirmEmail', email });
        return this.send(c, { t: 'toast', text: `Code sent to ${email}`, kind: 'info' });
      }
      case 'confirmEmail': {
        const err = auth.confirmEmailChange(acc, msg.code);
        return err ? this.err(c, err) : ok('Email confirmed ✓');
      }
      case 'logout': {
        if (msg.all) w.setToken(acc, newToken());
        this.send(c, { t: 'kicked', text: '', logout: true });
        return;
      }
    }
  }

  sendAccount(c: Conn, acc: Account) {
    this.send(c, {
      t: 'account', name: acc.name, email: acc.email, verified: acc.emailVerified, created: acc.created,
      mail: REQUIRE_VERIFY, google: !!acc.googleSub, hasPass: !!acc.passHash, pending: this.auth.emailChange.get(acc.id)?.email || null,
    });
  }

  createAndEnter(c: Conn, email: string, verified: boolean, name: string, passHash: string, salt: string, cls: string, color: string) {
    const w = this.w;
    if (w.byName.has(name.toLowerCase())) return this.send(c, { t: 'loginErr', text: 'That lord name is already taken' });
    const acc = w.createAccount(name, passHash, salt, '', cls, color);
    w.setEmail(acc, email, verified);
    w.setToken(acc, newToken());
    w.system(`🎺 ${acc.name} has arrived in the realm!`);
    this.enter(c, acc);
  }

  enter(c: Conn, acc: Account) {
    const w = this.w;
    if (c.ws.readyState !== 1) return;
    const old = this.byAcc.get(acc.id);
    if (old && old !== c) { this.send(old, { t: 'kicked', text: 'Logged in from another window' }); old.acc = null; old.ws.close(); }
    c.acc = acc;
    this.byAcc.set(acc.id, c);
    const p = w.spawnPlayer(acc, c);
    c.lastR = w.R;
    this.send(c, {
      t: 'welcome', id: acc.id, seed: w.seed, R: w.R, token: acc.token, name: acc.name, time: w.time,
      x: p.x, y: p.y, isNew: acc.rt.bids.size === 0 && acc.kills === 0 && acc.xp < 20,
      needsEmail: !acc.email || (REQUIRE_VERIFY && !acc.emailVerified),
    });
    this.sendMe(c);
    this.sendLeaderboard(c);
    this.sendMinimap(c);
    this.sendAway(c, acc);
  }

  /** What happened while they were gone. */
  sendAway(c: Conn, acc: Account) {
    const at = acc.awayAt;
    acc.awayAt = 0;
    if (!at || !acc.awayRes) return;
    const secs = Math.round((Date.now() - at) / 1000);
    const gain: Record<string, number> = {};
    for (const k of RES) gain[k] = Math.round(acc.res[k] - (acc.awayRes[k] || 0));
    const log = (acc.awayLog || []).map(([, text, n]) => (n > 1 ? `${text} (×${n})` : text));
    acc.awayLog = []; acc.awayRes = undefined;
    if (secs < 90) return;
    this.send(c, { t: 'away', secs, gain, log });
  }

  handle(c: Conn, msg: any) {
    const w = this.w;
    if (['login', 'register', 'verify', 'resend', 'forgot', 'reset', 'google', 'googleFinish'].includes(msg.t)) {
      if (c.acc) return;
      void this.authMsg(c, msg);
      return;
    }
    if (msg.t === 'ping') return this.send(c, { t: 'pong', c: msg.c, tm: w.time, ld: this.load });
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
      case 'upgrade': {
        const e = upgradeBuilding(w, acc, num(msg.id));
        if (e) return this.err(c, e);
        const b = w.buildings.get(num(msg.id));
        if (b && b.type !== 'keep') this.send(c, { t: 'toast', text: `🔨 Upgrading ${b.def.name} to level ${b.level}`, kind: 'good' });
        return;
      }
      case 'repair': return this.err(c, repairBuilding(w, acc, num(msg.id)));
      case 'demolish': return this.err(c, demolishBuilding(w, acc, num(msg.id)));
      case 'buy': {
        const e = buy(w, acc, String(msg.kind), msg.id ? String(msg.id) : undefined, num(msg.n) || 1);
        if (e) this.err(c, e); else this.send(c, { t: 'toast', text: 'Purchased!', kind: 'good' });
        this.sendMe(c);
        return;
      }
      case 'train': this.err(c, trainUnit(w, acc, num(msg.b), String(msg.u))); this.sendMe(c); return;
      case 'army': {
        const sel = parseSel(msg.sel);
        if (msg.s) this.err(c, armyStance(w, acc, msg.s, sel));
        else if (msg.squad !== undefined) this.err(c, formSquad(w, acc, num(msg.squad), sel));
        else this.err(c, armyOrder(w, acc, msg.o, num(msg.x), num(msg.y), sel));
        this.sendMe(c);
        return;
      }
      case 'steward': this.err(c, stewardOp(w, acc, String(msg.op), msg)); this.sendMe(c); return;
      case 'tech': this.err(c, chooseTech(w, acc, String(msg.id))); this.sendMe(c); return;
      case 'pact': this.err(c, pactOp(w, acc, String(msg.op), msg.id ?? msg.name)); this.sendMe(c); return;
      case 'forge': this.err(c, forgeWeapon(w, acc, String(msg.op), String(msg.id))); this.sendMe(c); return;
      case 'equip': this.err(c, equip(acc, num(msg.slot), String(msg.id || ''))); this.sendMe(c); return;
      case 'style': {
        const id = String(msg.id);
        if (!STYLE_IDS.includes(id)) return this.err(c, 'Unknown style');
        acc.style = id; acc.rt.infoVer++; this.sendMe(c); return;
      }
      case 'weapon': switchWeapon(w, acc, String(msg.id)); this.sendMe(c); return;
      case 'ab': if (p) this.err(c, useAbility(w, p, num(msg.slot) | 0, num(msg.x), num(msg.y))); return;
      case 'use':
        if (!p) return;
        if (msg.item === 'potion') usePotion(w, p);
        else if (msg.item === 'bomb') { const x = num(msg.x), y = num(msg.y); if (!Number.isNaN(x + y)) throwBomb(w, p, x, y); }
        return;
      case 'chat': return this.chat(c, acc, msg);
      case 'clan': this.err(c, clanOp(w, acc, String(msg.op), msg.name, msg.tag, { res: msg.res, amount: msg.amount })); this.sendMe(c); return;
      case 'relic': this.err(c, relicOp(w, acc, String(msg.op), num(msg.id))); this.sendMe(c); return;
      case 'offer': this.err(c, offerOp(w, acc, msg)); this.sendMe(c); return;
      case 'look': {
        const x = num(msg.x), y = num(msg.y), lim = w.R * TILE;
        if (Number.isNaN(x + y)) return;
        c.look = { x: Math.max(-lim, Math.min(lim, x)), y: Math.max(-lim, Math.min(lim, y)), until: w.time + 4 };
        return;
      }
      case 'mark': {
        const x = num(msg.x), y = num(msg.y);
        if (Number.isNaN(x + y) || w.time < acc.rt.markReady) return;
        acc.rt.markReady = w.time + 2;
        const to = new Set<number>([acc.id]);
        if (acc.clan) for (const id of w.clans.get(acc.clan)?.members || []) to.add(id);
        for (const pc of w.pacts.values()) { if (pc.a === acc.id) to.add(pc.b); else if (pc.b === acc.id) to.add(pc.a); }
        const m = { t: 'alert', kind: 'ping', x: Math.round(x), y: Math.round(y), text: `📍 ${acc.name} marked a spot on the map`, from: acc.name };
        for (const id of to) w.sendTo(id, m);
        return;
      }
      case 'trade': this.err(c, trade(w, acc, String(msg.res), num(msg.amount), msg.dir === 'buy' ? 'buy' : 'sell')); this.sendMe(c); return;
      case 'bounty': return this.err(c, placeBounty(w, acc, String(msg.name), num(msg.amount)));
      case 'give': return this.err(c, give(w, acc, String(msg.name), String(msg.res), num(msg.amount)));
      case 'acct': {
        if (c.busy) return;
        c.busy = true;
        this.acctOp(c, acc, msg).catch(e => console.error('acct error', e)).finally(() => { c.busy = false; });
        return;
      }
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
        if (sub === 'event') {
          const k = parts[3] as typeof EVENT_KINDS[number];
          if (!EVENT_KINDS.includes(k)) return reply(`admin event ${EVENT_KINDS.join('|')}`);
          return reply(startEvent(w, k) ? 'Event started.' : 'Could not find a spot.');
        }
        if (sub === 'castle') return reply(spawnCastle(w, Number(parts[3]) || undefined) ? 'Stronghold raised.' : 'No room for a stronghold.');
        if (sub === 'reset') {
          const mode = parts[3];
          if (mode === 'cancel') {
            if (!this.resetTimer) return reply('No reset is scheduled.');
            clearTimeout(this.resetTimer); this.resetTimer = null;
            w.system('✅ The reset of the realm was called off.');
            return;
          }
          if (mode !== 'world' && mode !== 'all') {
            return reply('admin reset world — new map; everyone keeps their login but starts over | reset all — also deletes every account | add "confirm" to do it | reset cancel');
          }
          if (parts[4] !== 'confirm') {
            return reply(mode === 'world'
              ? `This wipes the map, every building, army, item and resource. Players keep their login and start fresh. Type: /admin <pass> reset world confirm`
              : `This deletes EVERYTHING including all ${[...w.accounts.values()].filter(a => !a.bot).length} accounts — everyone must sign up again. Type: /admin <pass> reset all confirm`);
          }
          if (this.resetTimer) return reply('A reset is already scheduled. /admin <pass> reset cancel to stop it.');
          const keep = mode === 'world';
          w.system(`⚠️ The admin is RESETTING THE REALM in 30 seconds${keep ? ' — your account stays, everything else starts over' : ' — all accounts will be deleted'}.`);
          for (const s of [20, 10, 5]) setTimeout(() => { if (this.resetTimer) this.w.system(`⚠️ Realm reset in ${s}s…`); }, (30 - s) * 1000);
          this.resetTimer = setTimeout(() => { this.resetTimer = null; this.onReset?.(keep); }, 30_000);
          console.log(`[admin] ${acc.name} scheduled a reset (${mode})`);
          return reply('Reset scheduled in 30s. A backup of the current save is kept next to it.');
        }
        return reply('admin: give <name> <res> <amt> | xp <name> <amt> | say <text> | event dragon|convoy|meteor | castle [1-3] | reset world|all [confirm] | reset cancel');
      }
    }
    reply('Unknown command. Try /help');
  }

  // ------------------------------------------------------------------ outgoing state
  playerInfo(a: Account): PlayerInfo {
    const title = this.w.crownId === a.id ? 'Crowned' : a.titles[a.titles.length - 1];
    return { id: a.id, name: a.name, color: a.color, cls: a.cls, clan: a.clan, armor: ARMOR_INDEX[a.armor], level: a.level, bot: a.bot || undefined, title, style: a.style && a.style !== 'medieval' ? a.style : undefined };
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
    // while the camera peeks at an alert or event, send that area instead (fog of war still applies)
    const peek = c.look && c.look.until > t ? c.look : null;
    if (c.look && !peek) c.look = undefined;
    const cx = peek ? peek.x : me.x, cy = peek ? peek.y : me.y;
    const x0 = cx - hw, x1 = cx + hw, y0 = cy - hh, y1 = cy + hh;
    const infos: PlayerInfo[] = [];
    const need = (id: number) => {
      const a = w.accounts.get(id);
      if (!a) return;
      if (c.knownInfo.get(id) !== a.rt.infoVer) { c.knownInfo.set(id, a.rt.infoVer); infos.push(this.playerInfo(a)); }
    };
    const ps: number[][] = [];
    const visible = w.pHash.queryRect(x0, y0, x1, y1);
    if (!me.alive || (peek && !visible.includes(me))) visible.push(me);
    const vis = w.visionOf(acc.id);
    const fogged = (owner: number, x: number, y: number) => !w.friendly(acc.id, owner) && !w.canSee(acc.id, x, y, vis);
    for (const q of visible) {
      if (q.id !== acc.id && q.cloakUntil > t && !w.friendly(acc.id, q.id) && me.eagleUntil <= t && Math.hypot(q.x - me.x, q.y - me.y) > 90) continue;
      if (q.id !== acc.id && fogged(q.id, q.x, q.y) && w.crownId !== q.id) continue;
      need(q.id);
      ps.push([q.id, Math.round(q.x), Math.round(q.y), Math.round(q.angle * 100), Math.ceil(q.hp), q.maxHp, this.flags(q),
        (WEAPON_INDEX[q.acc.weapon] ?? 0) | ((q.acc.forge[q.acc.weapon] || 0) << 4), Math.min(999, Math.round((t - q.swingT) * 100))]);
    }
    const ms: number[][] = [];
    for (const m of w.mHash.queryRect(x0, y0, x1, y1))
      ms.push([m.id, m.typeIdx, Math.round(m.x), Math.round(m.y), Math.round(m.angle * 100), Math.ceil(m.hp / m.maxHp * 100),
        (m.slowUntil > t ? 1 : 0) | (m.targetKind ? 2 : 0), Math.min(999, Math.round((t - m.swingT) * 100))]);
    const fs: number[][] = [];
    for (const f of w.fHash.queryRect(x0, y0, x1, y1)) {
      if (fogged(f.owner, f.x, f.y)) continue;
      need(f.owner);
      fs.push([f.id, Math.round(f.x), Math.round(f.y), Math.round(f.angle * 100), Math.ceil(f.hp / f.maxHp * 100), f.owner,
        Math.min(999, Math.round((t - f.swingT) * 100)), f.utype]);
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
        if (peek && b.owner !== w.goblinId && fogged(b.owner, (b.tx + b.def.w / 2) * TILE, (b.ty + b.def.h / 2) * TILE)) continue;
        need(b.owner);
        let fl = 0;
        if (b.buildEnd) fl |= BF_CONSTRUCTING;
        if (b.disabledUntil > t) fl |= BF_DISABLED;
        const o = w.accounts.get(b.owner);
        if (o && b.def.power < 0 && o.rt.eff < 0.99) fl |= BF_UNPOWERED;
        if (o && o.rt.blackoutUntil > t) fl |= BF_BLACKOUT;
        if (b.collapseAt) fl |= BF_COLLAPSING;
        if (b.stock && b.owner === acc.id) fl |= BF_STOCK;
        if (o && b.def.workers && o.rt.staff < 0.7) fl |= BF_UNSTAFFED;
        const prog = b.buildEnd ? Math.round(100 * (1 - (b.buildEnd - t) / (b.level === 1 ? b.def.buildTime : upgradeTime(b.def, b.level)))) : 100;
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
    let spd = (1 + cls.speed + arm.speed) * (1 + relicBonus(acc).spd);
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
      weapons: acc.weapons, weapon: acc.weapon, forge: acc.forge, armor: acc.armor, abilities: acc.abilities, slots: acc.slots, cds,
      potions: acc.potions, bombs: acc.bombs, shield: p ? Math.max(0, Math.round(p.shieldUntil - t)) : 0,
      keep: keep ? { id: keep.id, tx: keep.tx, ty: keep.ty, level: keep.level, r: keepRadius(keep.level) } : null,
      nw: Math.round(rt.nw), rank: rt.rank, bounty: Math.round(acc.bounty), royal: rt.royalBounty, cls: acc.cls,
      kills: acc.kills, deaths: acc.deaths, dead: p && !p.alive ? Math.max(0, +(p.respawnAt - t).toFixed(1)) : 0,
      spd: +spd.toFixed(3), recall: p && p.recallAt ? +(p.recallAt - t).toFixed(1) : 0,
      blackout: rt.blackoutUntil > t ? Math.round(rt.blackoutUntil - t) : 0, counts, nb: rt.bids.size,
      traitor: acc.traitorUntil > t ? Math.round(acc.traitorUntil - t) : 0, footmen: rt.footmen, smith: rt.smith,
      hp: p ? Math.ceil(p.hp) : 0, maxHp: p ? p.maxHp : 0, titles: acc.titles,
      dayTime: t, ...clanInfo(w, acc),
      pop: [rt.popUnits, rt.popWork, rt.pop, +rt.staff.toFixed(2)], mats: acc.mats, techs: acc.techs,
      army: { ...armySize(w, acc), order: soldiersOf(w, acc.id)[0]?.order || 'guard', groups: armyGroups(w, acc) },
      stewards: stewardInfo(w, acc),
      barracks: [...rt.bids].map(id => w.buildings.get(id)).filter(b => b && b.type === 'barracks')
        .map(b => ({ id: b!.id, q: b!.queue || [], left: b!.queue?.length ? Math.max(0, Math.round((b!.trainEnd || 0) - t)) : 0 })),
      diplo: diplomacyInfo(w, acc),
      vis: rt.vis,
      caravans: [...w.footmen.values()].filter(f => f.owner === acc.id && f.utype === UNIT_CART).length,
      quest: questInfo(w, acc), relics: acc.relics || [], relicEq: acc.relicEq || [],
      tribute: Math.max(0, Math.round((acc.tributeUntil || 0) - t)),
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
    for (const k of w.claims) {
      const [cx, cy, r] = w.claimOf(k);
      keeps.push([Math.round(cx * TILE), Math.round(cy * TILE), r, k.owner, k.type === 'keep' ? 0 : k.type === 'goblinhall' ? 2 : 1, k.type === 'goblinhall' ? k.level : 0]);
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
    this.send(c, { t: 'mini', keeps, mine, allies, crown, intel, tyrant, R: w.R, i: infos, ev: eventMarkers(w) });
  }

  flush() {
    const w = this.w;
    for (const c of this.conns) {
      if (!c.acc || c.ws.readyState !== 1) continue;
      // a slow or stalled connection: skip world updates until its queue drains, so delays can't pile up
      if (c.ws.bufferedAmount > 64_000) continue;
      this.snapshot(c);
      if (w.tick % ME_EVERY === 0) this.sendMe(c);
      if (w.tick % 40 === 0) { this.sendLeaderboard(c); this.sendMinimap(c); }
    }
  }
}
