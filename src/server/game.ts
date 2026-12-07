import { DT } from '../shared/constants';
import type { World } from './world';
import { updatePlayers, updateProjectiles } from './combat';
import { updateBuildings } from './buildings';
import { updateMonsters, updateFootmen, spawnTick } from './monsters';
import { economyTick, rankingTick } from './economy';
import { updateBots } from './bots';

/** Advance the world by one fixed tick. */
export function step(w: World) {
  w.tick++;
  w.time += DT;
  w.events = [];
  w.rebuildHashes();
  updateBots(w);
  updatePlayers(w);
  updateMonsters(w);
  updateFootmen(w);
  updateProjectiles(w);
  updateBuildings(w);
  if (w.tick % 20 === 0) { economyTick(w); spawnTick(w); }
  if (w.tick % 40 === 0 || w.tick === 1) { rankingTick(w); w.updateRadius(); }
}
