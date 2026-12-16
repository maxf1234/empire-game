import { DT } from '../shared/constants';
import type { World } from './world';
import { updatePlayers, updateProjectiles } from './combat';
import { updateBuildings } from './buildings';
import { updateMonsters, spawnTick } from './monsters';
import { updateUnits } from './army';
import { updateStewards } from './stewards';
import { economyTick, rankingTick } from './economy';
import { updateBots } from './bots';
import { diplomacyTick, offersTick } from './diplomacy';
import { eventTick } from './events';
import { castleTick } from './castles';
import { warTick } from './clans';

/** Advance the world by one fixed tick. */
export function step(w: World) {
  w.tick++;
  w.time += DT;
  w.events = [];
  w.rebuildHashes();
  updateBots(w);
  updatePlayers(w);
  updateMonsters(w);
  updateUnits(w);
  updateStewards(w);
  updateProjectiles(w);
  updateBuildings(w);
  if (w.tick % 20 === 0) { economyTick(w); spawnTick(w); eventTick(w); castleTick(w); offersTick(w); }
  if (w.tick % 40 === 0 || w.tick === 1) { rankingTick(w); diplomacyTick(w); warTick(w); w.updateRadius(); }
}
