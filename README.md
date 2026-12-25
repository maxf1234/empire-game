# EMPIRE — a persistent medieval multiplayer realm

A browser-based, 2D top-down multiplayer game for about 100 players per server. Everyone shares one persistent world that runs 24/7 and grows as more lords join. Start with a trickle of gold. Found a **Keep**, build an economy, power it, defend it, and raid your rivals. Kill a lord and you take **20%** of their wealth, and their entire empire burns.

## Running it

```bash
npm install
npm run build
npm start            # http://localhost:3000
```

Environment variables. For local runs, copy `.env.example` to `.env` and fill it in; `npm start` reads it, and `.env` is git-ignored. On a host, set them in its dashboard instead.

| var | default | meaning |
|---|---|---|
| `PORT` | 3000 | HTTP + WebSocket port (WS path `/ws`) |
| `BOTS` | 10 | number of AI lords that keep the world alive |
| `SAVE_FILE` | `data/world.json` | world save file (saved every 60s and on shutdown) |
| `ADMIN_PASS` | – | enables the `/admin <pass>` chat command |
| `SMTP_URL` | – | e.g. `smtps://user:pass@smtp.example.com:465`. Without it, emails (codes) are printed to the server log instead |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` | – | send email through the Gmail API over HTTPS. Use these on hosts that block SMTP, such as Railway below the Pro plan (see below) |
| `RESEND_API_KEY` | – | send email through Resend's HTTPS API instead of SMTP. Use it when your host blocks outgoing SMTP ports; it overrides `SMTP_URL` |
| `MAIL_FROM` | `Empire <no-reply@localhost>` | sender address for emails |
| `PUBLIC_URL` | – | your game's URL, linked in emails |
| `REQUIRE_EMAIL_VERIFY` | `1` if `SMTP_URL` set | require a 6-digit email code before a new account can play |
| `TRUST_PROXY` | – | set to `1` behind a reverse proxy (Caddy, Fly, Render) so rate limits use the real client IP |
| `ECONOMY_SPEED` | 0.5 | global pace of production and upkeep (0.5 = everything takes twice as long) |
| `BOT_PACE` | 0.4 | how fast AI lords grow: their income and XP are multiplied by this (1 = same as players). They still fight just as well. |
| `EVENT_MINUTES` | 11 | average minutes between world events (dragon, convoy, fallen star). Events only start while real players are online |
| `CASTLES` | 3 | how many goblin strongholds stand in the world at once (0 turns them off) |
| `GOOGLE_CLIENT_ID` | – | enables "Sign in with Google" (see below) |

Other scripts: `npm run typecheck` and `npm test`. The test is a headless 8-minute world simulation with bots, plus a save/load round-trip.

## Sleeping when nobody plays

On Railway, enable **Settings → Serverless** (App Sleeping) to let the server sleep after about 10 minutes with no one connected. The next visitor wakes it; loading takes a few seconds longer that time.

The world is paused while the server sleeps. On wake-up, every empire receives what it would have produced meanwhile, capped at 12 hours and at its storage.

An open game tab, even one sitting on the login screen, keeps the server awake.

## Admin commands

Set `ADMIN_PASS`, then type these in the in-game chat. The game handles them as commands and doesn't post them to chat.

* `/admin <pass> reset world confirm`: new map. Every building, army, item and resource is wiped. Players keep their login (email, password, Google) and start over.
* `/admin <pass> reset all confirm`: also deletes every account.
* `/admin <pass> reset cancel`: stops a pending reset.

Without `confirm`, the reset command only explains what it would do. With `confirm`, everyone online gets a 30-second warning first. The current save is backed up as `world.json.bak-<date>` next to it, so you can restore it by renaming the backup to `world.json` while the server is stopped.

Other commands are `/admin <pass> give <name> <resource> <amount>`, `xp <name> <amount>` and `say <text>`.

To try the new content: `/admin <pass> event dragon` (or `convoy`, `meteor`) starts a world event now, and `/admin <pass> castle 3` raises a goblin stronghold of level 1 to 3.

## Accounts

Players sign up with **email + lord name + password** (8+ characters, hashed with scrypt). With `SMTP_URL` configured, new accounts confirm their email with a 6-digit code. Players can reset a forgotten password by email, and can change their email or password, or sign out everywhere, from the 👤 Account panel. Logins, sign-ups and outgoing emails are rate-limited. Emails are never shown to other players.

For transactional email, any SMTP provider works (Resend, Postmark, Amazon SES, Mailgun, Brevo...).

**Gmail on hosts that block SMTP (e.g. Railway).** If the log shows `SMTP check FAILED: Connection timeout`, your host blocks email ports. Send through the Gmail API instead:

1. In Google Cloud Console (the same project as Google sign-in is fine), go to *APIs & Services → Library* and enable the **Gmail API**.
2. In *OAuth consent screen*, set the app up and **publish it ("In production")**. While it is in Testing mode, Google expires the token after 7 days.
3. In *Credentials*, choose *Create credentials → OAuth client ID → Web application*. Add `https://developers.google.com/oauthplayground` as an *Authorized redirect URI*. Note the client ID and secret.
4. Open https://developers.google.com/oauthplayground.
   1. Click ⚙️ and tick *Use your own OAuth credentials*, then paste the ID and secret.
   2. In *Input your own scopes*, enter `https://www.googleapis.com/auth/gmail.send`, then click *Authorize APIs*.
   3. Sign in with the Gmail account that should send the mail. Continue past the "unverified app" warning; it is your own app.
   4. Click *Exchange authorization code for tokens* and copy the **refresh token**.
5. Set `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` and `GMAIL_REFRESH_TOKEN`, plus `MAIL_FROM=Empire <that-address@gmail.com>`, and remove `SMTP_URL`. On startup, the log should say `[mail] Gmail API ready`.

If email ever can't be sent, new players are let in without the code and can verify their email later from the 👤 Account panel.

**Sign in with Google.** Set it up like this:

1. In Google Cloud Console, go to *APIs & Services → Credentials*.
2. Choose *Create credentials → OAuth client ID → Web application*.
3. Under *Authorized JavaScript origins*, add your site's origin (for example `https://empire.example.com`, plus `http://localhost:8080` for local testing).
4. Set `GOOGLE_CLIENT_ID` to the client ID it gives you.

The button then appears on the sign-in and sign-up screens. The server verifies each Google ID token (audience, issuer, expiry and verified email). First-time Google users pick a lord name. A Google login is linked to an existing lord only if that lord's email was already verified.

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

### The world

* **Size:** the realm starts about 505 tiles from the Royal Town to the coast and grows a little with every new account (new land rises along the coast; nothing already built moves).
* **Terrain:** everything but deep water can be crossed. Lords slow down on rough ground: forests 82%, hills 88%, mountains 75%, snowy peaks 70%, shallows 50%.
* **Buildings don't block lords or soldiers;** walls do, and gates only open for their owner and allies.

### Economy and buildings

* **Resources:** gold, wood, stone, food, iron, crystal and ⚡power.
* **Buildings:** 21 types across economy, power, defense, military and utility.
  * Most buildings consume power. If demand exceeds supply, every consumer in your empire slows down proportionally, so windmills, watermills and mana shrines are prime raid targets.
  * Placement rules reward geography: lumber mills near forest, quarries near hills, mines on ore veins, watermills by water.

* **Population:** every building employs 👷 workers, and every soldier needs a bed.
  * Houses (and the Keep) provide housing.
  * Understaffed empires produce less and generate less power.
* **Regions:** the map is split into named regions: Fertile Vale, Old Forest, Stonelands, Iron Hills, Golden Reach and Crystal Wastes.
  * Each region boosts one kind of production.
  * Crystal exists *only* in the rare Crystal Wastes.
* **Keep trickle:** the Keep slowly gathers any resource your empire doesn't produce at all, so nobody is locked out of crystal or iron. The rate scales with Keep level. Wood, stone and food come at about 0.15/s, iron at 0.06/s and crystal at 0.02/s, before `ECONOMY_SPEED`.
* **Caravans:** buildings on your Keep's own land deliver directly. Goods produced on an outpost's land are gathered at that outpost 📦 and sent to the Keep by cart. Anyone who destroys a cart takes its cargo, so escort them.
* **Build times** are measured in minutes and grow with level.
* **Steward's Hall 🧑‍💼 (Keep level 3, one per player):** hires stewards, managers who run your base for you.
  * The first steward is free. The hall holds one steward per hall level, so each upgrade allows one more (300 gold for the second, 600 for the third, and so on).
  * Each steward has a **focus** (Balanced, Resources, Secure, Expand or Upgrade) that picks which buildings it prefers, an **ordered job list** (repair, build, upgrade, train soldiers) that you can reorder or trim, and a **reserve** (0–75% of storage) it never spends below.
  * Stewards walk to a building and must stand next to it to work. They flee to the Keep when hit and can be killed. A slain steward can be rehired for 200 gold with the same settings.
* **Growing:** upgrade any building (right-click it, or hover it and press **U**). Clicking a building shows its reach on the map: a tower's firing range, a Keep or outpost's land, and where your soldiers heal fast. Hovering a tower shows a faint outline of its range. **Outposts** 🚩 can be planted anywhere on the map that isn't someone else's land, and claim new land around themselves. Each Keep level allows one more.
* **Civilisation styles 🏛️:** a free, cosmetic choice of how a realm looks to everyone, from the 🏛️ button in the side menu. It changes only looks, never stats, and can be switched any time.
  * **Medieval** (default): stone castles, timber halls and knights.
  * **Egyptian:** a pyramid Keep, pylon temples with obelisks, obelisk towers, flat sandstone roofs with painted cornices. The lord appears as a winged god with a gold headdress and a glow; soldiers wear striped headcloths.
  * **Modern:** a glass-tower HQ with a helipad, a hospital for a temple, wind turbines instead of windmills, concrete, glass and solar panels. The lord wears sunglasses and a suit; soldiers wear helmets and camo, stewards hard hats.
  * **Eastern:** a tiered pagoda castle, a pagoda shrine with a torii gate, curved tiled roofs and red lacquer. The lord wears a samurai helmet; soldiers wear conical hats and small back banners.
  * Bots each get one of the styles, so the realm shows a mix.

### Performance

* **Graphics quality (🎨 button):** Auto, High, Medium or Low. Auto starts at High (Medium on phones and tablets) and steps down whenever the game runs below about 40 frames per second. Medium skips cloud shadows, sun rays and some full-screen colour effects and draws at normal resolution; Low also skips cast shadows, glows, dust and splashes and draws at reduced resolution.
* The small line next to Chat shows your frame rate, your ping and the current graphics level. The ping is measured on a background thread, so it is the real network delay even when the device is busy. Low fps means the device can't keep up with the graphics; high ping means a slow or distant connection. Hover it for details, including the server's own load.
* On Low the game draws at most 30 frames a second, leaving a weak device time to keep up with the server.
* If the browser is drawing without the graphics card (hardware acceleration off or unavailable), the game starts at Low, shows "no graphics card" and a tip on how to turn acceleration on.
* Network messages are compressed (about 7 times less data).

### Combat and progression

* **Combat:** 11 weapons, 5 armors, 13 abilities, potions and fire bombs.
  * **The Forge (G):** a Blacksmith forges weapons the shop doesn't sell, including the life-stealing Runeblade and the chain-lightning Stormbow. It also tempers any weapon from +1 up to +5 Legendary (+10% damage per level, with a visible glow). Higher tiers need a higher-level Blacksmith.
  * Monsters get stronger toward the world's edge.
  * Towers defend territory automatically.
* **Armies:** Barracks train Spearmen, Archers, Knights and Battering Rams. Each needs population and food upkeep.
  * **Healing:** in the field, soldiers start healing 30 seconds after their last hit, at 0.3% of their health per second (about 5 minutes for a full heal). Within 4 tiles of their own Keep or a finished Barracks, healing starts 5 seconds after the last hit at 5% per second (about 20 seconds for a full heal).
  * **Getting around:** when soldiers, caravans and stewards are travelling (following you, going home, escorting, heading to heal), they steer round invisible rounded bubbles around deep water, walls and enemy gates, so they glide along shores instead of snagging on corners. When they're chasing an enemy they move straight at it.
  * The **🏥 Heal at base** order (Army panel) sends only the wounded soldiers of a squad to the nearest Keep or Barracks. They don't fight on the way, and once healed they go back to their previous order.
  * The **Army panel (O)** selects a squad and how many of each unit type. You can form up to 5 squads plus a reserve. The selected soldiers closest to the target take the order.
  * Orders:
    * follow
    * guard home
    * attack-move
    * hold a spot
    * escort caravans (escorts split among your carts)
    * scout (wide roaming, extra vision, never fights, reports enemy Keeps)
    * wander an area
    * spread out (each soldier holds its own spot in a growing disc)
  * Stances:
    * aggressive: attacks anyone who comes close
    * defensive: only fights lords who attacked you in the last 30 s, and beasts coming for you
    * passive: never fights
  * Hotkeys **N** / **J** / **P** (follow / attack-move to cursor / guard) apply to the current selection.
* **Doctrines (K):** each Keep level from 2 to 5 unlocks a tier. Choose one of Trade, War or Arcane per tier; switching later costs 150%.
* **Diplomacy (L):** peace pacts make two lords allies, with no friendly fire and shared vision.
  * Breaking a pact gives 2 minutes' warning.
* **Fog of war:** you only see what you, your soldiers, your buildings and your allies can see. The server never sends hidden enemies to the client.
* **Death:**
  * Killed by a player: you keep your empire, but drop 75% of the goods you carry, and the killer takes 20%. Destroying someone's *Keep* still collapses their whole empire.
  * Killed by a monster: you lose 10% of your gold.
  * After respawning you get a 5-minute shield, which breaks if you attack.
* **Clans:** up to 5 members. Betrayal is allowed, but leaving marks you a *Traitor* for 10 minutes (+25% damage taken).
  * **Treasury:** anyone deposits, the leader hands goods out. A log shows who did what.
  * **Clan wars:** a leader declares war on another clan. After 1 minute's warning there are 30 minutes of scoring: lord slain 5, Keep 15, building 2, soldier 1. The winner takes 20% of the loser's treasury plus 1000 gold.
  * **Clan chat** is in the clan panel.
* **Ally trading (L):** clanmates and pact partners can send each other trade offers. The offered goods are held until the offer is accepted, declined or expires (5 minutes). Bots accept fair deals.

### Quests, events, strongholds and relics

* **Quests:** new lords follow an 11-step chain (Keep, farm, lumber mill, windmill, houses, quarry, hunt, Keep level 2, barracks, soldiers, outpost), each with a reward. Veteran accounts skip it.
* **While you were away:** after 90 seconds or more offline, the next login shows what happened (attacks, caravans, buildings lost). Your empire produces nothing while you're offline, and upkeep and army food are paused too, so resources only grow while you play. Stewards rest at their hall while you're away, and bots only play (move, build and earn) while at least one real player is online.
* **World events** every `EVENT_MINUTES`:
  * 🐉 **Ember Dragon:** a flying boss that lands near a grown empire and burns buildings.
  * 💰 **Merchant convoy:** a guarded wagon that crosses the realm; rob it before it arrives.
  * ☄️ **Fallen star:** a crystal shard guarded by golems.
  * Everyone who damaged the boss shares its loot by damage dealt (at least 10% each), and may get a relic.
* **☠ Goblin strongholds:** neutral fortresses with towers, walls and a garrison that respawns. Their level (1 to 3) grows with distance from the Royal Town. Destroying the great hall pays a hoard, a relic, XP and the Goblin Tribute (+15% production for 30 minutes) to the attacker and nearby allies. A new one rises elsewhere 10 minutes later.
* **Relics (I):** rings, amulets, idols and more, Common to Legendary, with 1 to 4 random bonuses (damage, health, speed, armor, regeneration, gold, life steal). Wear 3, carry 16, melt the rest for gold.

### Alerts and marks

* Alerts for attacks on your buildings, soldiers and caravans, and for world events, flash on the minimap and point at the spot from the screen edge. **Space** or 👁 jumps the camera there for a few seconds.
* **Alt+click**, middle click or 📍 on the world map marks a spot for your clan and allies.

### Phones and tablets

* Touch controls appear automatically: a move stick, an aim-and-attack stick, ability, potion and bomb buttons, an army bar, pinch zoom, tap to manage a building, hold to mark a spot, and drag-then-✅ to place buildings.
* The layout adapts to upright and sideways phones, and the ☰ button holds every menu.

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
