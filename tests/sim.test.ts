import { test } from 'node:test';
import assert from 'node:assert';
import { World } from '../src/server/world';
import { step } from '../src/server/game';
import { ensureBots } from '../src/server/bots';
import { economyTick, rankingTick } from '../src/server/economy';
import { serialize, load } from '../src/server/persistence';
import { writeFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

test('bots settle, build and the world survives a long simulation', () => {
  const w = new World(424242);
  ensureBots(w, 12);
  economyTick(w); rankingTick(w);
  // with nobody real in the realm, bots stand idle and earn nothing
  const res0 = JSON.stringify([...w.accounts.values()].filter(a => a.bot).map(a => a.res));
  for (let i = 0; i < 20 * 30; i++) step(w);
  assert.strictEqual([...w.keeps].length, 0, 'idle bots found no keeps');
  assert.strictEqual(JSON.stringify([...w.accounts.values()].filter(a => a.bot).map(a => a.res)), res0, 'idle bots earn nothing');
  // a real person logs in: the bots get to work
  w.humansOnline = () => true;
  const ticks = 20 * 60 * 8; // 8 simulated minutes
  for (let i = 0; i < ticks; i++) step(w);
  const keeps = [...w.keeps].length;
  console.log(`keeps=${keeps} buildings=${w.buildings.size} monsters=${w.monsters.size} footmen=${w.footmen.size} top=${w.leaderboard[0]?.name} nw=${w.leaderboard[0]?.nw}`);
  assert.ok(keeps >= 6, 'most bots should have founded a keep');
  assert.ok(w.buildings.size > keeps * 3, 'bots should build economies');
  for (const a of w.accounts.values()) for (const v of Object.values(a.res)) assert.ok(Number.isFinite(v) && v >= 0);
  // persistence round trip
  const dir = mkdtempSync(join(tmpdir(), 'emp-'));
  writeFileSync(join(dir, 'w.json'), serialize(w));
  const w2 = load(join(dir, 'w.json'))!;
  assert.strictEqual(w2.accounts.size, w.accounts.size);
  assert.strictEqual(w2.buildings.size, [...w.buildings.values()].filter(b => !b.collapseAt).length);
});
