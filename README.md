# EMPIRE — a persistent medieval multiplayer realm

A browser-based, 2D top-down multiplayer game for about 100 players per server. Everyone shares one persistent world that runs 24/7 and grows as more lords join. Start with a trickle of gold. Found a **Keep**, build an economy, power it, defend it, and raid your rivals. Kill a lord and you take **20%** of their wealth, and their entire empire burns.

## Running it

```bash
npm install
npm run build
npm start            # http://localhost:3000
```

Environment variables:

| var | default | meaning |
|---|---|---|
| `PORT` | 3000 | HTTP + WebSocket port (WS path `/ws`) |
| `BOTS` | 10 | number of AI lords that keep the world alive |
| `SAVE_FILE` | `data/world.json` | world save file (saved every 60s and on shutdown) |
| `ADMIN_PASS` | – | enables the `/admin <pass>` chat command |

Other scripts: `npm run typecheck` and `npm test`. The test is a headless 8-minute world simulation with bots, plus a save/load round-trip.

## Architecture

* **Server** (`src/server`) runs an authoritative 20 Hz simulation in Node and talks to clients over `ws`.
  * Spatial hashing for collision and queries.
  * Interest-managed JSON snapshots.
  * Persistence through an atomic JSON save.
  * Accounts use name + password hashed with scrypt; a session token is kept in `localStorage`.
* **Client** (`src/client`) is a Canvas2D renderer bundled with esbuild.
  * Client-side prediction with server reconciliation; other entities are interpolated with a 100 ms buffer.
  * Procedural terrain with hillshading and smooth coastlines, procedurally painted building sprites, and particle effects.
  * Dynamic day/night lighting.
  * Synthesized sound effects and music. No asset files are used.
* **Shared** (`src/shared`) holds the deterministic terrain noise, physics, and all game definitions, so client and server agree on everything.

## Game design summary

### Economy and buildings

* **Resources:** gold, wood, stone, food, iron, crystal and ⚡power.
* **Buildings:** 21 types across economy, power, defense, military and utility.
  * Most buildings consume power. If demand exceeds supply, every consumer in your empire slows down proportionally, so windmills, watermills and mana shrines are prime raid targets.
  * Placement rules reward geography: lumber mills near forest, quarries near hills, mines on ore veins, watermills by water.

### Combat and progression

* **Combat:** 7 weapons, 5 armors, 13 abilities, potions and fire bombs.
  * Monsters get stronger toward the world's edge.
  * Barracks train footmen, and towers defend territory automatically.
* **Death:**
  * Killed by a player: you lose 20% of your resources, 20% of your empire's value goes to the killer as gold, and all your buildings are destroyed.
  * Killed by a monster: you lose 10% of your gold.
  * After respawning you get a 5-minute shield, which breaks if you attack.
* **Clans:** up to 5 members. Betrayal is allowed, but leaving marks you a *Traitor* for 10 minutes (+25% damage taken).

### Keeping the leaders in check

* **Crown of Envy:** the #1 lord's location is shown on everyone's minimap.
* **Royal Bounties:** the top 3 lords always carry bounties worth 5%, 3% and 2% of their net worth.
* **Underdog Fury:** poorer attackers deal up to 2.2× damage to richer lords, scaled by the logarithm of the wealth gap.
* **Peasant Revolt:** when #1 is more than 2.5× richer than #2, a 10-minute revolt starts. The leader takes +50% damage and earns −25% income, and all their buildings are revealed.
* **Diminishing returns:**
  * Upkeep grows superlinearly with building count.
  * Income is damped as net worth grows.
* **Kingslayer:** a title for whoever kills the reigning crown.
* **Plunder:** destroying a building pays its attacker 20% of the building's value. Destroying a Keep collapses the owner's whole empire.
