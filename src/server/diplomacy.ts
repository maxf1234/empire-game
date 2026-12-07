// Peace pacts between lords. Allies-by-treaty cannot harm each other; breaking a pact
// is allowed (betrayal is part of the game) but war only begins after a warning period.
import type { World } from './world';
import type { Account } from './types';

export const PACT_BREAK_DELAY = 120;  // seconds of warning before a broken pact allows fighting
const PACT_MIN_AGE = 60;               // a pact must stand this long before it can be broken

export function pactOp(w: World, acc: Account, op: string, target: unknown): string | null {
  const other = typeof target === 'number' ? w.accounts.get(target) : w.byName.get(String(target || '').toLowerCase().trim());
  if (!other || other.id === acc.id) return 'No such lord';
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
  return { pacts, offers };
}
