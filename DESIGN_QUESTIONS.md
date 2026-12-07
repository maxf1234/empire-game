# Empire Game — Design Questionnaire

Answer as many as you like. Each question has my **recommended default in [brackets]**.
You can reply "defaults except 7, 23, 41" and just answer those.

---

## A. Platform & Tech (1–15)

1. Where should it run? Browser, desktop download, mobile, or all? **[Browser — no install, easiest to share]**
2. 2D or 3D? **[2D top-down — far better looking result for the effort, scales to huge maps]**
3. Art style: pixel art, clean vector/cartoon, painterly, low-poly? **[Stylized cartoon with lighting, particles, shadows]**
4. Camera: top-down, isometric (angled), or side view? **[Top-down with slight tilt feel]**
5. Real-time action or tick-based (turns every X seconds)? **[Real-time]**
6. Server language: Node.js/TypeScript, Go, Rust, Python? **[TypeScript everywhere — shared code client+server]**
7. Rendering library: PixiJS (2D WebGL), Phaser, Three.js, raw Canvas? **[PixiJS]**
8. Where will you host the server? (VPS, Fly.io, Render, your own PC, don't know yet) **[Don't know yet → I'll make it run locally + Docker]**
9. Database for persistence: PostgreSQL, SQLite, Redis, none? **[SQLite to start, Postgres-ready]**
10. Should the world persist forever or reset in "seasons" (e.g. every 2 weeks)? **[Seasons of ~2 weeks + permanent account stats]**
11. Target players per server: 10, 50, 200, 1000+? **[~100 per world shard]**
12. Mobile/touch controls needed in v1? **[No, keyboard + mouse first]**
13. Gamepad support? **[No]**
14. Sound & music in v1? **[Yes, simple SFX + ambient music]**
15. Do you want automated tests and a CI pipeline? **[Yes, for game logic]**

## B. Accounts & Players (16–25)

16. Login: guest-only (pick a name), email/password, Google/Discord OAuth? **[Guest name + optional password to reclaim]**
17. Can one person have multiple characters? **[One per world]**
18. Character customization: none, colors only, full (body, hats, outfits)? **[Color + a few cosmetic parts]**
19. Character classes (e.g. Warrior / Engineer / Merchant / Mage)? **[Yes, 4 classes with different bonuses]**
20. Can players change class later? **[Yes, for a cost]**
21. Player levels / XP? **[Yes, XP from fighting & building, unlocks tech]**
22. Usernames shown above heads? **[Yes]**
23. Chat: global, proximity, clans, private messages, none? **[Global + proximity + clan]**
24. Chat moderation / profanity filter? **[Basic filter]**
25. Leaderboards: richest, most kills, biggest empire? **[All three]**

## C. The Map & World (26–40)

26. How big is "huge"? (e.g. takes 1 min / 5 min / 20 min to walk across) **[~5 min across]**
27. Hand-designed map or procedurally generated? **[Procedural with seed, new each season]**
28. Biomes (grass, desert, snow, swamp, volcanic)? **[Yes, 5 biomes with different resources]**
29. Terrain obstacles: rivers, mountains, forests that block movement? **[Yes]**
30. Can terrain be modified (cut trees, dig)? **[No — keep it simple]**
31. Day/night cycle? **[Yes, cosmetic + night gives stealth bonus]**
32. Weather (rain, storms, fog)? **[Cosmetic rain/fog in v1]**
33. Neutral zones / safe zones where no PvP is allowed? **[Yes — spawn town is safe]**
34. Center of the map more valuable (riskier, richer)? **[Yes — richer center, safer edges]**
35. Resource nodes (gold mines, oil, crystals) you can claim? **[Yes]**
36. NPC monsters / wildlife to fight? **[Yes, light PvE for early income]**
37. Bosses / world events (meteor drops, treasure caravans)? **[Yes, periodic world events]**
38. Fog of war — can you see everyone everywhere, or only near you? **[See nearby only; minimap shows your stuff + allies]**
39. Fast travel (teleporters, mounts, vehicles)? **[Mounts/vehicles purchasable + teleporter building]**
40. Can players own land/territory (plots), or build anywhere? **[Territory: buildings project a zone; can't build in enemy zone]**

## D. Economy (41–60)

41. Name of the main currency? **[Gold]**
42. How many currencies/resources? (only money vs money + power + materials) **[Gold, Power, plus 2 materials: Stone & Crystal]**
43. Base passive income rate when you start? **[e.g. 1 gold/sec]**
44. Does income continue while offline? **[Yes, at reduced rate, capped]**
45. If offline, is your character still in the world (vulnerable)? **[No — character leaves, but buildings stay & can be attacked]**
46. Money storage limit (need vault buildings to store more)? **[Yes — encourages building/protection]**
47. Can you lose stored money if your vault is destroyed? **[Yes, partial loot drops]**
48. Bank / safe storage that can't be stolen (with fee)? **[Yes, small % fee]**
49. Player-to-player trading? **[Yes]**
50. Marketplace / auction house? **[Global market in safe town]**
51. Can you give money to other players / clan treasury? **[Yes]**
52. Upkeep costs (buildings cost money to maintain)? **[Yes, small — prevents infinite sprawl]**
53. Inflation control (money sinks)? **[Yes: upkeep, repairs, taxes, consumables]**
54. Interest/investment mechanics? **[Maybe later]**
55. Real money / microtransactions? **[No — never pay-to-win; maybe cosmetics later]**
56. Daily rewards / login bonuses? **[Small daily bonus]**
57. Quests / missions for money? **[Simple daily missions]**
58. Power: is it a separate resource that buildings consume? **[Yes — buildings need power to run; power plants are juicy targets]**
59. Can power be transmitted (lines/pylons that can be cut)? **[Yes — pylons, sabotage is fun]**
60. Should richer players earn slower (catch-up mechanics)? **[Yes, diminishing returns]**

## E. Buildings (61–80)

61. Grid-based placement or free placement? **[Grid (tiles)]**
62. Building categories you want: economy, power, defense, military, utility, special? **[All of those]**
63. Money building examples: Mine, Bank, Factory, Market Stall. More ideas? **[I'll design ~8]**
64. Power: Generator, Solar, Wind, Reactor (explodes if destroyed!)? **[Yes, ~4 tiers]**
65. Defense: walls, gates, turrets, traps, shields? **[Yes]**
66. Turrets auto-attack enemies? **[Yes]**
67. Can you build units/minions (soldiers, drones) from barracks? **[Yes, small number of AI minions]**
68. Building upgrade levels (Lv1→Lv5)? **[Yes, 5 levels]**
69. Construction time or instant? **[Short build time — vulnerable while building]**
70. Can buildings be repaired? **[Yes, costs gold]**
71. Building HP/armor? **[Yes, varies]**
72. Max buildings per player? **[Soft cap via upkeep + power]**
73. Can allies build next to / inside your territory? **[Clan members yes]**
74. Can you relocate buildings? **[Yes, costs money]**
75. Headquarters / main base building required? **[Yes — HQ; if destroyed, territory collapses]**
76. Decorative buildings? **[Some, later]**
77. Shared clan buildings (clan castle)? **[Yes]**
78. Building visibility — do enemies see your buildings on the map from far? **[Only when in view range]**
79. Hidden / camouflaged buildings? **[Yes as an ability or upgrade]**
80. Destroyed building leaves rubble/loot? **[Yes, ruins + loot drop]**

## F. Combat (81–100)

81. Combat style: click-to-attack (MOBA-like), WASD + aim with mouse (shooter-like), or auto-battle? **[WASD + mouse aim]**
82. Melee, ranged, or both? **[Both]**
83. Weapons purchasable/upgradable? **[Yes, tiered weapons]**
84. Armor? **[Yes]**
85. Health regen? **[Slow out of combat]**
86. On death: you said killer gets % of wealth + ALL your buildings destroyed. Confirm full wipe? **[Suggest: killer takes 20% gold; buildings take heavy damage / HQ destroyed rather than full wipe — full wipe may make people quit]**
87. What % of wealth does the killer get? **[20%]**
88. Respawn: instant, timer, or lose character? **[10s respawn at spawn town]**
89. Spawn protection (newbie shield for first X minutes/hours)? **[Yes — 30 min, broken if you attack]**
90. Level-gap protection (strong players can't farm tiny ones)? **[Yes, reduced reward for killing much weaker players]**
91. Bounty system for players who kill too much? **[Yes — bounty on top killers]**
92. Friendly fire in clans? **[No]**
93. Can you attack buildings while the owner is offline? **[Yes but buildings get a shield/defense bonus while offline]**
94. Raid timers / war declarations, or attack anytime? **[Anytime]**
95. Siege weapons (catapult, bombs) for buildings? **[Yes]**
96. Hit feedback: screen shake, damage numbers, knockback? **[Yes, all]**
97. Anti-cheat: server-authoritative everything? **[Yes, absolutely]**
98. Max combat range / projectile speeds feel: fast & twitchy or slow & tactical? **[Medium]**
99. Stealth / invisibility? **[As an ability]**
100. Revenge mechanic (bonus for killing the person who killed you)? **[Yes]**

## G. Abilities (101–112)

101. How do you get abilities — buy, level unlock, class, items? **[Buy from shop + class-specific ones]**
102. How many ability slots? **[4 (Q, E, R, F)]**
103. Cooldowns, mana/energy, or both? **[Cooldowns + gold cost for big ones]**
104. Self-help ability ideas: speed boost, heal, shield, teleport, income boost. More? **[I'll design ~12]**
105. Harm-others ideas: EMP (shuts down power), sabotage income, freeze, missile strike, spy/reveal, steal gold. More? **[I'll design ~12]**
106. Global abilities that hit anywhere on the map (nuke)? **[One ultra-expensive one, with warning]**
107. Abilities that affect buildings vs only players? **[Both]**
108. Consumable items (potions, grenades, traps)? **[Yes]**
109. Can abilities be countered (e.g. anti-missile defense)? **[Yes — counterplay for each]**
110. Area-of-effect visuals (big explosions)? **[Yes]**
111. Passive skill tree? **[Small one per class]**
112. Ultimate ability per class? **[Yes]**

## H. Social & Game Theory (113–125)

113. Clans/alliances? **[Yes]**
114. Max clan size? **[8]**
115. Clan wars / diplomacy (truce, alliance, war)? **[Yes — formal status between clans]**
116. Betrayal allowed (leave clan and attack)? **[Yes with a cooldown — great drama]**
117. Shared vision with allies? **[Yes]**
118. Contracts/hits: pay gold to put a bounty on someone? **[Yes]**
119. Taxes: a "king" who controls the center can tax everyone? **[Yes — King of the Hill throne in center]**
120. Mercenaries: hire other players? **[Through bounties/contracts]**
121. Spectating? **[Later]**
122. Win condition per season: richest, most territory, hold the throne? **[Most net worth at end + titles for categories]**
123. Season rewards (cosmetics, titles, badges)? **[Yes]**
124. What should stop the top player from snowballing forever? **[Bounties, upkeep, diminishing returns, being visible on map when #1]**
125. What should a weak player be able to do to matter? **[Sabotage, stealth, alliances, cheap harassment abilities]**

## I. Feel, Scope & You (126–140)

126. Name of the game? **[Working title: "Empire"]**
127. Theme/setting: medieval, modern, sci-fi, steampunk, fantasy? **[Sci-fi/steampunk mix — fits "power" buildings]**
128. Tone: serious, gritty, or cute/funny? **[Fun & colorful]**
129. Any games you love that should inspire the feel (just for vibe, not copying)? **[—]**
130. Bots/AI players to fill the world when few people are online? **[Yes — essential for testing too]**
131. Tutorial / onboarding? **[Short interactive tutorial]**
132. UI: minimal or lots of panels? **[Clean HUD + build menu + shop panel]**
133. Language(s)? **[English]**
134. Do you know how to code? Will you be editing it yourself? **[—]**
135. How will you test with friends — share a link? **[Yes, hosted URL]**
136. Timeline: want something playable quickly, then expand? **[Yes — playable core first, then layer features]**
137. Priority order — rank: graphics, combat, economy, building, social? **[Core loop (economy+building) → combat → graphics polish → social]**
138. Anything you definitely DON'T want? **[—]**
139. Do you want admin tools (ban, give money, reset world)? **[Yes, admin console]**
140. Should I just start building the core with my defaults while you answer? **[Yes]**
