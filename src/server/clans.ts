import { MAX_CLAN, CLAN_COST, TRAITOR_TIME } from '../shared/constants';
import { RES, RES_INFO, ResName, emptyRes } from '../shared/defs';
import type { World } from './world';
import type { Account, Clan, ClanWar } from './types';

const WAR_PREP = 60, WAR_TIME = 1800;

function bankLog(clan: Clan, text: string) {
  clan.log = clan.log || [];
  clan.log.unshift(text);
  if (clan.log.length > 20) clan.log.length = 20;
}

export function warOf(w: World, tag: string | null): ClanWar | undefined {
  return tag ? w.wars.find(x => x.a === tag || x.b === tag) : undefined;
}

/** Points in a clan war for hurting the enemy clan. */
export function warScore(w: World, attacker: number, victim: number, pts: number) {
  const A = w.accounts.get(attacker), V = w.accounts.get(victim);
  if (!A?.clan || !V?.clan || A.clan === V.clan) return;
  const war = w.wars.find(x => (x.a === A.clan && x.b === V.clan) || (x.b === A.clan && x.a === V.clan));
  if (!war || w.time < war.start) return;
  if (war.a === A.clan) war.sa += pts; else war.sb += pts;
}

export function warTick(w: World) {
  for (const war of [...w.wars]) {
    const A = w.clans.get(war.a), B = w.clans.get(war.b);
    if (!A || !B) { w.wars = w.wars.filter(x => x !== war); continue; }
    if (w.time < war.end) continue;
    w.wars = w.wars.filter(x => x !== war);
    if (war.sa === war.sb) { w.system(`⚔️ The war between [${A.tag}] and [${B.tag}] ended in a draw (${war.sa}–${war.sb}).`); continue; }
    const [win, lose] = war.sa > war.sb ? [A, B] : [B, A];
    const lb = lose.bank || (lose.bank = emptyRes()), wb = win.bank || (win.bank = emptyRes());
    for (const k of RES) { const take = Math.floor(lb[k] * 0.2); lb[k] -= take; wb[k] += take; }
    wb.gold += 1000;
    bankLog(win, `🏆 Won the war against [${lose.tag}]: 20% of their treasury + 1000 gold from the Crown`);
    bankLog(lose, `💀 Lost the war against [${win.tag}]: they took 20% of the treasury`);
    for (const id of win.members) { const a = w.accounts.get(id); if (a) w.addXp(a, 250); }
    w.system(`🏆 [${win.tag}] ${win.name} WON the clan war against [${lose.tag}] ${lose.name} (${Math.max(war.sa, war.sb)}–${Math.min(war.sa, war.sb)})! They seize 20% of the loser's treasury.`);
  }
}

export function clanOp(w: World, acc: Account, op: string, name?: string, tag?: string, extra: { res?: unknown; amount?: unknown } = {}): string | null {
  switch (op) {
    case 'deposit': case 'withdraw': {
      const clan = acc.clan ? w.clans.get(acc.clan) : null;
      if (!clan) return 'You are not in a clan';
      const r = String(extra.res || '') as ResName;
      if (!(RES as readonly string[]).includes(r)) return 'Pick a resource';
      const amt = Math.floor(Number(extra.amount));
      if (!(amt > 0 && amt <= 1e7)) return 'Enter an amount';
      const bank = clan.bank || (clan.bank = emptyRes());
      if (op === 'deposit') {
        if (acc.res[r] < amt) return `You don't have ${amt} ${RES_INFO[r].name}`;
        acc.res[r] -= amt; bank[r] += amt;
        bankLog(clan, `${acc.name} deposited ${amt} ${RES_INFO[r].icon}`);
        w.sendClan(clan.tag, { t: 'chat', ch: 'clan', from: '', text: `🏦 ${acc.name} put ${amt} ${RES_INFO[r].icon} in the clan treasury.` });
        return null;
      }
      if (clan.leader !== acc.id) return 'Only the clan leader can take from the treasury';
      const to = name ? w.byName.get(String(name).toLowerCase()) : acc;
      if (!to || to.clan !== clan.tag) return 'They are not in your clan';
      if (bank[r] < amt) return 'The treasury does not have that much';
      bank[r] -= amt; to.res[r] += amt;
      bankLog(clan, `${acc.name} gave ${amt} ${RES_INFO[r].icon} to ${to.name}`);
      if (to !== acc) w.toast(to.id, `🏦 ${acc.name} sent you ${amt} ${RES_INFO[r].name} from the clan treasury.`, 'good');
      return null;
    }
    case 'war': {
      const clan = acc.clan ? w.clans.get(acc.clan) : null;
      if (!clan) return 'You are not in a clan';
      if (clan.leader !== acc.id) return 'Only the clan leader can declare war';
      const foe = w.clans.get(String(tag || '').toUpperCase());
      if (!foe || foe === clan) return 'No such clan';
      if (warOf(w, clan.tag)) return 'Your clan is already at war';
      if (warOf(w, foe.tag)) return `[${foe.tag}] is already at war with someone else`;
      w.wars.push({ a: clan.tag, b: foe.tag, start: w.time + WAR_PREP, end: w.time + WAR_PREP + WAR_TIME, sa: 0, sb: 0 });
      w.system(`⚔️ CLAN WAR! [${clan.tag}] ${clan.name} declared war on [${foe.tag}] ${foe.name}. It starts in 1 minute and lasts 30 minutes — kills, slain soldiers and smashed buildings score points. The winner takes 20% of the loser's treasury!`);
      for (const id of foe.members) w.sendTo(id, { t: 'alert', kind: 'event', x: 0, y: 0, text: `⚔️ [${clan.tag}] declared war on your clan!`, nomap: true });
      return null;
    }
    case 'create': {
      if (acc.clan) return 'Leave your clan first';
      const tg = String(tag || '').toUpperCase().trim();
      const nm = String(name || '').trim().slice(0, 24);
      if (!/^[A-Z0-9]{2,5}$/.test(tg)) return 'Tag must be 2-5 letters/numbers';
      if (nm.length < 3) return 'Clan name too short';
      if (w.clans.has(tg)) return 'That tag is taken';
      if (acc.res.gold < CLAN_COST) return `Founding a clan costs ${CLAN_COST} gold`;
      acc.res.gold -= CLAN_COST;
      w.clans.set(tg, { tag: tg, name: nm, leader: acc.id, members: [acc.id], created: Date.now() });
      acc.clan = tg;
      acc.rt.infoVer++;
      w.system(`🛡️ ${acc.name} founded the clan [${tg}] ${nm}.`);
      return null;
    }
    case 'invite': {
      const clan = acc.clan ? w.clans.get(acc.clan) : null;
      if (!clan) return 'You are not in a clan';
      const target = w.byName.get(String(name || '').toLowerCase());
      if (!target || target.npc) return 'No such player';
      if (target.clan) return `${target.name} is already in a clan`;
      if (clan.members.length >= MAX_CLAN) return `Clans are limited to ${MAX_CLAN} members`;
      target.rt.invites.add(clan.tag);
      w.toast(target.id, `🛡️ ${acc.name} invited you to [${clan.tag}] ${clan.name}. Open the Clan panel (C) to accept.`, 'good');
      return null;
    }
    case 'accept': {
      const tg = String(tag || '');
      const clan = w.clans.get(tg);
      if (!clan || !acc.rt.invites.has(tg)) return 'Invitation not found';
      if (acc.clan) return 'Leave your clan first';
      if (clan.members.length >= MAX_CLAN) return 'That clan is full';
      acc.rt.invites.clear();
      clan.members.push(acc.id);
      acc.clan = tg;
      acc.rt.infoVer++;
      w.sendClan(tg, { t: 'chat', ch: 'clan', from: '', text: `${acc.name} joined the clan!` });
      return null;
    }
    case 'decline':
      acc.rt.invites.delete(String(tag || ''));
      return null;
    case 'leave': {
      const clan = acc.clan ? w.clans.get(acc.clan) : null;
      if (!clan) return 'You are not in a clan';
      removeMember(w, clan.tag, acc.id);
      if (clan.members.length > 0) {
        acc.traitorUntil = w.time + TRAITOR_TIME;
        w.system(`🗡️ ${acc.name} has BETRAYED [${clan.tag}]! They are marked as a traitor and take +25% damage for 10 minutes.`);
      }
      return null;
    }
    case 'kick': {
      const clan = acc.clan ? w.clans.get(acc.clan) : null;
      if (!clan || clan.leader !== acc.id) return 'Only the clan leader can kick';
      const target = w.byName.get(String(name || '').toLowerCase());
      if (!target || target.clan !== clan.tag || target.id === acc.id) return 'Not a member';
      removeMember(w, clan.tag, target.id);
      w.toast(target.id, `You were kicked from [${clan.tag}].`, 'bad');
      return null;
    }
  }
  return 'Unknown clan action';
}

export function removeMember(w: World, tag: string, accId: number) {
  const clan = w.clans.get(tag);
  const acc = w.accounts.get(accId);
  if (!clan || !acc) return;
  clan.members = clan.members.filter(m => m !== accId);
  acc.clan = null;
  acc.rt.infoVer++;
  if (!clan.members.length) { w.clans.delete(tag); return; }
  if (clan.leader === accId) clan.leader = clan.members[0];
  w.sendClan(tag, { t: 'chat', ch: 'clan', from: '', text: `${acc.name} left the clan.` });
}

export function clanInfo(w: World, acc: Account) {
  const clan = acc.clan ? w.clans.get(acc.clan) : null;
  const war = clan ? warOf(w, clan.tag) : undefined;
  const mineA = war && war.a === clan!.tag;
  return {
    clanBank: clan ? clan.bank || emptyRes() : null,
    clanLog: clan ? clan.log || [] : [],
    clanWar: war ? {
      vs: mineA ? war.b : war.a, vsName: w.clans.get(mineA ? war.b : war.a)?.name || '', us: mineA ? war.sa : war.sb, them: mineA ? war.sb : war.sa,
      startIn: Math.max(0, Math.round(war.start - w.time)), left: Math.max(0, Math.round(war.end - w.time)),
    } : null,
    clanList: clan ? [...w.clans.values()].filter(c => c.tag !== clan.tag).map(c => ({ tag: c.tag, name: c.name, n: c.members.length })) : [],
    clan: clan ? {
      tag: clan.tag, name: clan.name, leader: clan.leader,
      members: clan.members.map(id => {
        const a = w.accounts.get(id)!;
        return { id, name: a.name, level: a.level, online: w.players.has(id), nw: Math.round(a.rt.nw) };
      }),
    } : null,
    invites: [...acc.rt.invites].filter(t => w.clans.has(t)).map(t => ({ tag: t, name: w.clans.get(t)!.name })),
  };
}
