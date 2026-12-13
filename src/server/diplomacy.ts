// Peace pacts between lords. Allies-by-treaty cannot harm each other; breaking a pact
// is allowed (betrayal is part of the game) but war only begins after a warning period.
import { RES, ResName, costValue, Cost } from '../shared/defs';
import type { World } from './world';
import type { Account, TradeOffer } from './types';

const OFFER_TTL = 300;

export const PACT_BREAK_DELAY = 120;  // seconds of warning before a broken pact allows fighting
const PACT_MIN_AGE = 60;               // a pact must stand this long before it can be broken

export function pactOp(w: World, acc: Account, op: string, target: unknown): string | null {
  const other = typeof target === 'number' ? w.accounts.get(target) : w.byName.get(String(target || '').toLowerCase().trim());
  if (!other || other.id === acc.id) return 'No such lord';
  if (other.npc) return 'The goblins do not negotiate';
  const key = w.pactKey(acc.id, other.id);
  const pact = w.pacts.get(key);
  switch (op) {
    case 'offer': {
      if (pact) return pact.breakAt ? 'Your pact with them is ending — wait until war begins' : 'You already have a pact';
      if (w.sameClan(acc.id, other.id)) return 'You are in the same clan';
      if (acc.rt.pactOffers.has(other.id)) return pactOp(w, acc, 'accept', other.id);
      other.rt.pactOffers.add(acc.id);
      w.toast(other.id, `🕊️ ${acc.name} offers you a peace pact. Open Diplomacy (L) to accept.`, 'info');
      if (other.bot && Math.random() < (other.rt.nw < acc.rt.nw * 1.5 ? 0.7 : 0.25)) pactOp(w, other, 'accept', acc.id);
      else if (other.bot) { other.rt.pactOffers.delete(acc.id); w.toast(acc.id, `${other.name} refuses your pact.`, 'bad'); }
      else w.toast(acc.id, `🕊️ Peace offered to ${other.name}.`, 'info');
      return null;
    }
    case 'accept': {
      if (!acc.rt.pactOffers.has(other.id)) return 'They have not offered you peace';
      acc.rt.pactOffers.delete(other.id);
      w.pacts.set(key, { a: Math.min(acc.id, other.id), b: Math.max(acc.id, other.id), since: w.time, breakAt: 0 });
      acc.rt.infoVer++; other.rt.infoVer++;
      w.system(`🕊️ ${acc.name} and ${other.name} have sworn a peace pact.`);
      return null;
    }
    case 'decline':
      acc.rt.pactOffers.delete(other.id);
      w.toast(other.id, `${acc.name} declined your peace pact.`, 'bad');
      return null;
    case 'break': {
      if (!pact) return 'You have no pact with them';
      if (pact.breakAt) return 'War is already declared';
      if (w.time - pact.since < PACT_MIN_AGE) return 'A pact must stand at least a minute before it can be broken';
      pact.breakAt = w.time + PACT_BREAK_DELAY;
      w.system(`⚔️ ${acc.name} has declared war on ${other.name}! Their pact ends in ${PACT_BREAK_DELAY / 60} minutes.`);
      w.sendTo(other.id, { t: 'toast', text: `⚔️ ${acc.name} broke your pact! Prepare your defenses — war in 2 minutes.`, kind: 'bad' });
      return null;
    }
  }
  return 'Unknown action';
}

export function diplomacyTick(w: World) {
  for (const [k, p] of w.pacts) {
    const A = w.accounts.get(p.a), B = w.accounts.get(p.b);
    if (!A || !B) { w.pacts.delete(k); continue; }
    if (p.breakAt && w.time >= p.breakAt) {
      w.pacts.delete(k);
      A.rt.infoVer++; B.rt.infoVer++;
      w.system(`⚔️ The pact between ${A.name} and ${B.name} is broken. They are at war!`);
    }
  }
}

export function diplomacyInfo(w: World, acc: Account) {
  const pacts: { id: number; name: string; breakIn: number; since: number }[] = [];
  for (const p of w.pacts.values()) {
    if (p.a !== acc.id && p.b !== acc.id) continue;
    const o = w.accounts.get(p.a === acc.id ? p.b : p.a);
    if (o) pacts.push({ id: o.id, name: o.name, breakIn: p.breakAt ? Math.max(0, Math.round(p.breakAt - w.time)) : 0, since: Math.round(w.time - p.since) });
  }
  const offers = [...acc.rt.pactOffers].map(id => ({ id, name: w.accounts.get(id)?.name || '?' }));
  // allies: clanmates and pact partners — the lords you can trade with
  const allies = new Map<number, string>();
  if (acc.clan) for (const id of w.clans.get(acc.clan)?.members || []) if (id !== acc.id) allies.set(id, w.accounts.get(id)?.name || '?');
  for (const p of pacts) allies.set(p.id, p.name);
  const view = (o: TradeOffer) => ({ id: o.id, from: w.accounts.get(o.from)?.name || '?', to: w.accounts.get(o.to)?.name || '?', give: o.give, want: o.want, left: Math.max(0, Math.round(o.at + OFFER_TTL - w.time)) });
  const tin: ReturnType<typeof view>[] = [], tout: ReturnType<typeof view>[] = [];
  for (const o of w.offers.values()) { if (o.to === acc.id) tin.push(view(o)); else if (o.from === acc.id) tout.push(view(o)); }
  return { pacts, offers, allies: [...allies].map(([id, name]) => ({ id, name, online: w.online(id) })), tradeIn: tin, tradeOut: tout };
}

// ------------------------------------------------------------------ trading between allies
function cleanRes(v: unknown): Partial<Record<ResName, number>> {
  const out: Partial<Record<ResName, number>> = {};
  if (!v || typeof v !== 'object') return out;
  for (const k of RES) {
    const n = Math.floor(Number((v as Record<string, unknown>)[k]) || 0);
    if (n > 0 && n <= 1e7) out[k] = n;
  }
  return out;
}
function has(acc: Account, r: Partial<Record<ResName, number>>) { return RES.every(k => acc.res[k] + 1e-6 >= (r[k] || 0)); }
function move(r: Partial<Record<ResName, number>>, from: Account | null, to: Account | null) {
  for (const k of RES) { const n = r[k] || 0; if (!n) continue; if (from) from.res[k] -= n; if (to) to.res[k] += n; }
}
const fmtRes = (r: Partial<Record<ResName, number>>) => RES.filter(k => r[k]).map(k => `${r[k]} ${k}`).join(', ') || 'nothing';

/** Offer goods to a clanmate or pact ally. What you give is held in escrow until they answer. */
export function offerOp(w: World, acc: Account, msg: { op?: unknown; to?: unknown; id?: unknown; give?: unknown; want?: unknown }): string | null {
  const op = String(msg.op || '');
  if (op === 'make') {
    const to = typeof msg.to === 'number' ? w.accounts.get(msg.to) : w.byName.get(String(msg.to || '').toLowerCase());
    if (!to || to.id === acc.id || to.npc) return 'Choose an ally to trade with';
    if (!w.friendly(acc.id, to.id)) return 'You can only trade with clanmates and lords you have a peace pact with';
    const give = cleanRes(msg.give), want = cleanRes(msg.want);
    if (!Object.keys(give).length && !Object.keys(want).length) return 'Put something in the offer';
    if (!has(acc, give)) return 'You do not have what you are offering';
    if ([...w.offers.values()].filter(o => o.from === acc.id).length >= 5) return 'You already have 5 open offers';
    move(give, acc, null);  // escrow
    const o: TradeOffer = { id: w.id(), from: acc.id, to: to.id, give, want, at: w.time };
    w.offers.set(o.id, o);
    if (to.bot) {
      const fair = costValue(give as Cost) >= costValue(want as Cost) * 1.05;
      if (fair && has(to, want)) return offerOp(w, to, { op: 'accept', id: o.id });
      w.offers.delete(o.id); move(give, null, acc);
      return `${to.name} turns down your offer.`;
    }
    w.toast(to.id, `🤝 ${acc.name} offers ${fmtRes(give)} for ${fmtRes(want)}. Open Diplomacy (L) to answer.`, 'info');
    w.toast(acc.id, `🤝 Offer sent to ${to.name}.`, 'info');
    return null;
  }
  const o = w.offers.get(Number(msg.id));
  if (!o) return 'That offer is gone';
  const from = w.accounts.get(o.from), to = w.accounts.get(o.to);
  if (op === 'accept') {
    if (o.to !== acc.id || !from || !to) return 'That offer is not for you';
    if (!has(to, o.want)) return 'You do not have what they ask for';
    w.offers.delete(o.id);
    move(o.want, to, from);
    move(o.give, null, to);
    w.toast(from.id, `🤝 ${to.name} accepted your trade: you got ${fmtRes(o.want)}.`, 'good');
    w.toast(to.id, `🤝 Trade done: you got ${fmtRes(o.give)}.`, 'good');
    return null;
  }
  if (op === 'decline' || op === 'cancel') {
    if (acc.id !== o.to && acc.id !== o.from) return 'Not your offer';
    w.offers.delete(o.id);
    if (from) move(o.give, null, from);
    const other = acc.id === o.from ? to : from;
    if (other) w.toast(other.id, `🤝 ${acc.name} ${op === 'cancel' ? 'withdrew' : 'declined'} the trade.`, 'bad');
    return null;
  }
  return 'Unknown action';
}

export function offersTick(w: World) {
  for (const o of [...w.offers.values()]) {
    const from = w.accounts.get(o.from);
    const gone = !from || !w.accounts.get(o.to) || !w.friendly(o.from, o.to);
    if (!gone && w.time - o.at < OFFER_TTL) continue;
    w.offers.delete(o.id);
    if (from) { move(o.give, null, from); w.toast(from.id, '🤝 A trade offer expired — your goods were returned.', 'info'); }
  }
}
