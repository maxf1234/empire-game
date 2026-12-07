import { MAX_CLAN, CLAN_COST, TRAITOR_TIME } from '../shared/constants';
import type { World } from './world';
import type { Account } from './types';

export function clanOp(w: World, acc: Account, op: string, name?: string, tag?: string): string | null {
  switch (op) {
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
      if (!target) return 'No such player';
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
  return {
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
