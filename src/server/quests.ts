// The guided first ten minutes: a short chain of quests with small rewards.
import { QUESTS, RES, costString } from '../shared/defs';
import type { World } from './world';
import type { Account } from './types';
import { countType } from './buildings';
import { armySize } from './army';

/** Progress counters, one per quest. `rel` counts only what happened after the quest began. */
const COUNTERS: { f: (w: World, a: Account) => number; rel?: boolean }[] = [
  { f: (w, a) => (a.rt.keep ? 1 : 0) },
  { f: (w, a) => countType(w, a, 'farm') },
  { f: (w, a) => countType(w, a, 'lumbermill') },
  { f: (w, a) => countType(w, a, 'windmill') + countType(w, a, 'watermill') },
  { f: (w, a) => countType(w, a, 'house') },
  { f: (w, a) => countType(w, a, 'quarry') },
  { f: (w, a) => a.mkills || 0, rel: true },
  { f: (w, a) => a.rt.keep?.level || 0 },
  { f: (w, a) => countType(w, a, 'barracks') },
  { f: (w, a) => armySize(w, a).units },
  { f: (w, a) => countType(w, a, 'outpost') },
];

function progress(w: World, acc: Account): number {
  const q = acc.quest ?? 0;
  const c = COUNTERS[q];
  if (!c) return 0;
  return c.f(w, acc) - (c.rel ? acc.qBase || 0 : 0);
}

function begin(w: World, acc: Account) {
  const c = COUNTERS[acc.quest!];
  acc.qBase = c?.rel ? c.f(w, acc) : 0;
}

export function questTick(w: World, acc: Account) {
  if (acc.npc) return;
  if (acc.quest === undefined) {
    // lords from before the tutorial existed skip it
    acc.quest = acc.level >= 8 || (acc.rt.keep?.level || 0) >= 3 ? QUESTS.length : 0;
    if (acc.quest < QUESTS.length) begin(w, acc);
  }
  let guard = 0;
  while (acc.quest < QUESTS.length && guard++ < 3) {
    const q = QUESTS[acc.quest];
    if (progress(w, acc) < q.goal) break;
    for (const k of RES) if (q.reward[k]) acc.res[k] += q.reward[k]!;
    w.addXp(acc, q.xp);
    acc.quest++;
    const next = QUESTS[acc.quest];
    w.toast(acc.id, `✅ Quest complete: ${q.text}! Reward ${costString(q.reward)}${next ? ` — next: ${next.text}` : ' — you have learned the ways of the realm!'}`, 'good');
    w.sendTo(acc.id, { t: 'quest', done: q.text });
    if (next) begin(w, acc);
  }
}

export function questInfo(w: World, acc: Account) {
  const i = acc.quest ?? 0;
  const q = QUESTS[i];
  if (!q || acc.bot) return null;
  return { i, n: QUESTS.length, text: q.text, hint: q.hint, cur: Math.max(0, Math.min(q.goal, progress(w, acc))), goal: q.goal, reward: costString(q.reward) };
}
