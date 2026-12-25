import { test } from 'node:test';
import assert from 'node:assert';
import { World } from '../src/server/world';
import { validatePlacement, placeBuilding } from '../src/server/buildings';
import { forgeWeapon, buy } from '../src/server/shop';
import { economyTick } from '../src/server/economy';
import { Auth, hashPass, checkPass, validEmail, passError } from '../src/server/auth';
import { BUILDING_BY_ID, outpostRadius, keepRadius, WEAPON_BY_ID } from '../src/shared/defs';
import { TILE } from '../src/shared/constants';
import type { Account } from '../src/server/types';

function rich(acc: Account) { for (const k of Object.keys(acc.res) as (keyof typeof acc.res)[]) acc.res[k] = 1e6; acc.level = 20; }

/** Find a spot where `type` may be placed for `acc`, scanning outward from (cx, cy). */
function site(w: World, acc: Account, type: string, cx: number, cy: number, rMin: number, rMax: number): [number, number] | null {
  const def = BUILDING_BY_ID[type];
  for (let r = rMin; r <= rMax; r++)
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      const tx = Math.round(cx + Math.cos(a) * r), ty = Math.round(cy + Math.sin(a) * r);
      if (!validatePlacement(w, acc, def, tx, ty)) return [tx, ty];
    }
  return null;
}

function setup() {
  const w = new World(1337);
  for (let i = 0; i < 40; i++) w.createAccount('filler' + i, 'x', 'x', '', 'knight', '');  // grow the world
  const acc = w.createAccount('Tester', 'x', 'x', '', 'builder', '');
  rich(acc);
  const ks = site(w, acc, 'keep', 0, 0, 20, 120)!;
  assert.ok(ks, 'found a keep site');
  assert.strictEqual(placeBuilding(w, acc, 'keep', ks[0], ks[1]), null);
  rich(acc);
  for (const b of w.buildings.values()) b.buildEnd = 0;
  // the tester counts as logged in (empires only produce while their lord is online)
  const online = w.online.bind(w);
  w.online = (id: number) => id === acc.id || online(id);
  return { w, acc, keep: acc.rt.keep! };
}

test('outposts extend territory beyond the keep', () => {
  const { w, acc, keep } = setup();
  const [kx, ky] = [keep.tx + 1.5, keep.ty + 1.5];
  const R = keepRadius(1);
  // a tile just outside the keep's land
  let probe: [number, number] | null = null;
  for (let i = 0; i < 64 && !probe; i++) {
    const a = (i / 64) * Math.PI * 2;
    const tx = Math.floor(kx + Math.cos(a) * (R + 4)), ty = Math.floor(ky + Math.sin(a) * (R + 4));
    if (w.terrain.buildable(tx, ty)) probe = [tx, ty];
  }
  assert.ok(probe);
  assert.ok(!w.inTerritoryOf(probe![0], probe![1], acc.id), 'probe starts outside territory');
  const os = site(w, acc, 'outpost', kx, ky, R - 3, R - 1);
  assert.ok(os, 'found an outpost site near the border');
  assert.strictEqual(placeBuilding(w, acc, 'outpost', os![0], os![1]), null);
  const op = [...w.claims].find(b => b.type === 'outpost')!;
  const [ox, oy, orr] = w.claimOf(op);
  assert.strictEqual(orr, outpostRadius(1));
  assert.ok(Math.hypot(ox - kx, oy - ky) + orr > R + 2, 'outpost reaches beyond the keep radius');
  // outposts may not be placed outside own territory
  // outposts can be planted far outside your land; other buildings can't
  const far = site(w, acc, 'outpost', kx, ky, 45, 90);
  assert.ok(far, 'outpost far outside territory is allowed');
  assert.ok(validatePlacement(w, acc, BUILDING_BY_ID.farm, far![0], far![1]), 'a farm out there is not');
  // cap: keep level 1 allows 2
  placeBuilding(w, acc, 'outpost', ...(site(w, acc, 'outpost', kx, ky, 2, R - 1) || [0, 0]) as [number, number]);
  rich(acc);
  const third = site(w, acc, 'outpost', kx, ky, 2, R + 6);
  assert.strictEqual(third, null, 'third outpost blocked at keep level 1');
  // destroying the outpost removes its claim
  w.removeBuilding(op);
  assert.ok(![...w.claims].includes(op));
});

test('forge crafts blacksmith weapons and tempers them', () => {
  const { w, acc, keep } = setup();
  w.spawnPlayer(acc, null as any);
  const p = w.players.get(acc.id)!;
  p.x = (keep.tx + 1.5) * TILE; p.y = (keep.ty + 4.5) * TILE;
  assert.match(forgeWeapon(w, acc, 'craft', 'crossbow')!, /Blacksmith/);
  assert.match(buy(w, acc, 'weapon', 'crossbow')!, /forged/);
  keep.level = 4;
  const bs = site(w, acc, 'blacksmith', keep.tx + 1.5, keep.ty + 1.5, 3, 12)!;
  assert.strictEqual(placeBuilding(w, acc, 'blacksmith', bs[0], bs[1]), null);
  rich(acc);
  const b = [...w.buildings.values()].find(x => x.type === 'blacksmith')!;
  b.buildEnd = 0; b.level = 2;
  economyTick(w);
  assert.strictEqual(acc.rt.smith, 2);
  assert.strictEqual(forgeWeapon(w, acc, 'craft', 'crossbow'), null);
  assert.ok(acc.weapons.includes('crossbow'));
  assert.match(forgeWeapon(w, acc, 'craft', 'runeblade')!, /level 3 Blacksmith/);
  assert.strictEqual(forgeWeapon(w, acc, 'temper', 'crossbow'), null);
  assert.strictEqual(forgeWeapon(w, acc, 'temper', 'crossbow'), null);
  assert.match(forgeWeapon(w, acc, 'temper', 'crossbow')!, /level 3 Blacksmith/);
  assert.strictEqual(acc.forge.crossbow, 2);
  assert.ok(WEAPON_BY_ID.stormbow.chain === 2);
});

test('account helpers', async () => {
  assert.ok(validEmail('lord@castle.org'));
  assert.ok(!validEmail('nope@'));
  assert.ok(!validEmail('a b@c.de'));
  assert.ok(passError('short'));
  assert.ok(!passError('a-decent-pass'));
  const w = new World(1);
  const acc = w.createAccount('Lord', '', 'salt1', '', 'knight', '');
  acc.passHash = await hashPass('correct horse', 'salt1');
  assert.ok(await checkPass(acc, 'correct horse'));
  assert.ok(!(await checkPass(acc, 'wrong horse')));
  const auth = new Auth(w);
  w.setEmail(acc, 'lord@castle.org', false);
  assert.ok(auth.emailTaken('lord@castle.org'));
  assert.strictEqual(w.byEmail.get('lord@castle.org'), acc);
  // verify flow with a known code
  const reg = await auth.startRegistration('1.2.3.4', 'new@castle.org', 'Newbie', 'h', 's', 'knight', '#ffffff');
  assert.strictEqual(reg, null);
  assert.strictEqual(auth.verifyRegistration('new@castle.org', '000000x'), 'Wrong code');
});

test('army selection, squads, orders and stances', async () => {
  const { spawnUnit, armyOrder, armyStance, formSquad, armyGroups, selectUnits, updateUnits } = await import('../src/server/army');
  const { w, acc, keep } = setup();
  keep.level = 3;
  const kd = BUILDING_BY_ID.barracks;
  const bs = site(w, acc, 'barracks', keep.tx + 1, keep.ty + 1, 3, 9)!;
  assert.strictEqual(placeBuilding(w, acc, 'barracks', bs[0], bs[1]), null);
  const brk = [...w.buildings.values()].find(b => b.type === 'barracks')!;
  brk.buildEnd = 0;
  void kd;
  for (let i = 0; i < 4; i++) spawnUnit(w, acc, brk, 0);   // spearmen
  for (let i = 0; i < 3; i++) spawnUnit(w, acc, brk, 1);   // archers
  const [cx, cy] = w.bcenter(brk);
  // pick 2 spearmen + all archers, put them in squad 2
  assert.strictEqual(selectUnits(w, acc, { n: { 0: 2 } }, cx, cy).length, 5);
  assert.strictEqual(formSquad(w, acc, 2, { n: { 0: 2 } }), null);
  const g = armyGroups(w, acc);
  assert.deepStrictEqual(g.map(r => [r[0], r[1], r[2]]), [[0, 2, 0], [2, 2, 3]]);
  // squad 2 spreads out; reserve holds
  const tx = cx + 300, ty = cy + 200;
  assert.strictEqual(armyOrder(w, acc, 'spread', tx, ty, { sq: 2 }), null);
  const sq2 = [...w.footmen.values()].filter(f => f.squad === 2);
  assert.ok(sq2.every(f => f.order === 'spread'));
  assert.strictEqual(new Set(sq2.map(f => `${Math.round(f.ox)},${Math.round(f.oy)}`)).size, sq2.length, 'each soldier gets its own spot');
  assert.ok([...w.footmen.values()].filter(f => f.squad === 0).every(f => f.order === 'guard'));
  assert.strictEqual(armyOrder(w, acc, 'move', 0, 0, { sq: 0 }), 'Armies may not enter the Royal Town');
  assert.strictEqual(armyOrder(w, acc, 'escort', NaN, NaN, { sq: 0 }), null);
  assert.strictEqual(armyOrder(w, acc, 'scout', NaN, NaN, { sq: 0, n: { 0: 1 } }), null);
  assert.strictEqual(armyOrder(w, acc, 'wander', tx, ty, { sq: 3 }), 'No soldiers match that selection');
  assert.strictEqual(armyStance(w, acc, 'passive', { sq: 2 }), null);
  assert.ok(sq2.every(f => f.stance === 'passive'));
  // run the AI a while: nothing crashes and spread soldiers head for their spots
  for (let i = 0; i < 200; i++) { w.time += 0.05; w.tick++; updateUnits(w); }
  const dist = sq2.map(f => Math.hypot(f.x - f.ox, f.y - f.oy));
  assert.ok(dist.every(d => d < 60), `spread soldiers reached their spots (${dist.map(Math.round)})`);
});

test('the keep trickles in resources the empire does not produce', () => {
  const { w, acc } = setup();
  for (const k of Object.keys(acc.res) as (keyof typeof acc.res)[]) acc.res[k] = 0;
  economyTick(w);
  assert.ok(acc.rt.income.crystal > 0, 'crystal trickles in without a crystal mine');
  assert.ok(acc.rt.income.iron > 0, 'iron trickles in without a mine');
  const before = acc.res.crystal;
  economyTick(w);
  assert.ok(acc.res.crystal > before);
});

test('an offline empire produces nothing and pays nothing', () => {
  const { w, acc } = setup();
  for (const k of Object.keys(acc.res) as (keyof typeof acc.res)[]) acc.res[k] = 100;
  economyTick(w);
  assert.ok(acc.res.crystal > 100, 'online: the keep trickles crystal in');
  w.online = () => false;
  const before = { ...acc.res };
  for (let i = 0; i < 50; i++) { w.time += 1; economyTick(w); }
  for (const k of Object.keys(acc.res) as (keyof typeof acc.res)[]) assert.strictEqual(acc.res[k], before[k], `${k} unchanged while offline`);
});

test('caravans run only from outposts to the keep', async () => {
  const { updateUnits, outpostHub } = await import('../src/server/army');
  const { UNIT_CART } = await import('../src/shared/defs');
  const { w, acc, keep } = setup();
  const [kx, ky] = [keep.tx + 1.5, keep.ty + 1.5];
  // a farm on the keep's land delivers directly
  const home = site(w, acc, 'farm', kx, ky, 3, 8)!;
  assert.strictEqual(placeBuilding(w, acc, 'farm', home[0], home[1]), null);
  const fHome = [...w.buildings.values()].find(b => b.type === 'farm')!;
  assert.strictEqual(outpostHub(w, acc, fHome), null);
  // a distant outpost with a farm on its land
  const os = site(w, acc, 'outpost', kx, ky, 30, 70)!;
  assert.strictEqual(placeBuilding(w, acc, 'outpost', os[0], os[1]), null);
  const op = [...w.buildings.values()].find(b => b.type === 'outpost')!;
  rich(acc);
  const fs = site(w, acc, 'farm', os[0] + 1, os[1] + 1, 2, 5)!;
  assert.ok(fs, 'farm site on outpost land');
  assert.strictEqual(placeBuilding(w, acc, 'farm', fs[0], fs[1]), null);
  for (const b of w.buildings.values()) { b.buildEnd = 0; b.hp = b.maxHp; }
  const fFar = [...w.buildings.values()].find(b => b.type === 'farm' && b !== fHome)!;
  assert.strictEqual(outpostHub(w, acc, fFar), op, 'the outpost collects for the farm on its land');
  // produce until the outpost ships a cart, then drive it home
  let cart;
  for (let i = 0; i < 2000 && !cart; i++) {
    w.time += 1; economyTick(w);
    cart = [...w.footmen.values()].find(f => f.utype === UNIT_CART);
  }
  assert.ok(cart, 'a caravan left the outpost');
  const [ocx, ocy] = w.bcenter(op);
  assert.ok(Math.hypot(cart!.x - ocx, cart!.y - ocy) < 80, 'it starts at the outpost');
  assert.strictEqual(cart!.dest, keep.id, 'and heads for the keep');
  acc.res.food = 0;
  const food0 = acc.res.food;
  for (let i = 0; i < 40000 && w.footmen.has(cart!.id); i++) { w.time += 0.05; updateUnits(w); }
  assert.ok(!w.footmen.has(cart!.id), 'the caravan arrived');
  assert.ok(acc.res.food > food0, 'and delivered its goods');
});

test('tutorial quests advance and pay out', async () => {
  const { w, acc } = setup();
  const { questTick, questInfo } = await import('../src/server/quests');
  acc.res.gold = 0; acc.level = 1;
  questTick(w, acc);                       // keep exists → quest 0 done
  assert.ok((acc.quest || 0) >= 1, 'first quest completes once a keep stands');
  assert.ok(acc.res.gold >= 100, 'quest reward paid');
  const info = questInfo(w, acc)!;
  assert.strictEqual(info.text, 'Build a Farm');
  const vet = w.createAccount('Veteran', 'x', 'x', '', 'knight', ''); vet.level = 12;
  questTick(w, vet);
  assert.strictEqual(questInfo(w, vet), null, 'veterans skip the tutorial');
});

test('relics drop, equip and change stats', async () => {
  const { w, acc } = setup();
  const { rollRelic, grantRelic, relicOp, relicBonus } = await import('../src/server/relics');
  const r = rollRelic(w, 0, 3);
  assert.strictEqual(r.rar, 3);
  assert.strictEqual(r.aff.length, 4, 'legendary relics have four bonuses');
  r.aff = [['hp', 50], ['dmg', 0.1]];
  grantRelic(w, acc, r);
  const before = w.maxHp(acc);
  assert.strictEqual(relicOp(w, acc, 'equip', r.id), null);
  assert.strictEqual(w.maxHp(acc), before + 50);
  assert.ok(Math.abs(relicBonus(acc).dmg - 0.1) < 1e-9);
  const gold = acc.res.gold;
  assert.strictEqual(relicOp(w, acc, 'salvage', r.id), null);
  assert.ok(acc.res.gold > gold, 'salvage pays');
  assert.strictEqual(w.maxHp(acc), before);
});

test('goblin strongholds rise, defend and fall with a reward', async () => {
  const { w, acc } = setup();
  const { spawnCastle, goblinHalls, castleTick } = await import('../src/server/castles');
  const { destroyBuilding } = await import('../src/server/buildings');
  const hall = spawnCastle(w, 2)!;
  assert.ok(hall, 'a stronghold found room');
  const g = w.accounts.get(hall.owner)!;
  assert.ok(g.npc, 'owned by the goblin horde');
  const towers = [...g.rt.bids].map(id => w.buildings.get(id)!).filter(b => b.def.turret && b.type !== 'goblinhall');
  assert.ok(towers.length >= 4, 'has towers');
  castleTick(w);
  assert.ok([...w.monsters.values()].some(m => m.castle === hall.id), 'garrison spawns');
  // nobody can build on goblin land
  assert.ok(w.inHostileTerritory(hall.tx, hall.ty, acc.id));
  economyTick(w);
  const { rankingTick } = await import('../src/server/economy');
  rankingTick(w);
  assert.ok(!w.leaderboard.some(e => e.id === g.id), 'goblins are not on the leaderboard');
  const gold = acc.res.gold = 0;
  destroyBuilding(w, hall, { kind: 'p', acc: acc.id, id: acc.id });
  assert.ok(acc.res.gold > gold + 500, 'hoard paid');
  assert.ok((acc.tributeUntil || 0) > w.time, 'tribute granted');
  assert.ok((acc.relics || []).length >= 1, 'relic granted');
  assert.ok(!goblinHalls(w).includes(hall));
  assert.ok(![...w.monsters.values()].some(m => m.castle === hall.id), 'garrison gone');
});

test('world events start and bosses share their loot', async () => {
  const { w, acc } = setup();
  const { startEvent } = await import('../src/server/events');
  const { hurtMonster } = await import('../src/server/combat');
  const other = w.createAccount('Helper', 'x', 'x', '', 'knight', '');
  const ev = startEvent(w, 'convoy')!;
  assert.ok(ev && w.wevents.length === 1);
  const m = w.monsters.get(ev.mid)!;
  assert.ok(m.def.boss && m.persist);
  acc.res.gold = 0; other.res.gold = 0;
  hurtMonster(w, m, m.hp * 0.7, { kind: 'p', acc: acc.id, id: acc.id });
  hurtMonster(w, m, m.hp + 1, { kind: 'p', acc: other.id, id: other.id });
  assert.ok(!w.monsters.has(m.id));
  assert.ok(acc.res.gold > other.res.gold && other.res.gold > 0, 'loot shared by damage');
  assert.strictEqual(w.wevents.length, 0, 'event over');
  assert.ok(![...w.monsters.values()].some(x => x.event === ev.id), 'guards leave');
});

test('clan treasury, wars and ally trading', async () => {
  const { w, acc } = setup();
  const { clanOp, warScore, warTick } = await import('../src/server/clans');
  const { offerOp } = await import('../src/server/diplomacy');
  const b = w.createAccount('Mate', 'x', 'x', '', 'knight', ''); rich(b);
  const e = w.createAccount('Foe', 'x', 'x', '', 'knight', ''); rich(e);
  assert.strictEqual(clanOp(w, acc, 'create', 'Lions', 'LION'), null);
  assert.strictEqual(clanOp(w, acc, 'invite', 'Mate'), null);
  assert.strictEqual(clanOp(w, b, 'accept', '', 'LION'), null);
  assert.strictEqual(clanOp(w, e, 'create', 'Wolves', 'WOLF'), null);
  assert.strictEqual(clanOp(w, b, 'deposit', '', '', { res: 'wood', amount: 500 }), null);
  assert.strictEqual(w.clans.get('LION')!.bank!.wood, 500);
  assert.ok(clanOp(w, b, 'withdraw', '', '', { res: 'wood', amount: 10 }), 'only the leader withdraws');
  assert.strictEqual(clanOp(w, acc, 'withdraw', 'Mate', '', { res: 'wood', amount: 100 }), null);
  // trade between clanmates, with escrow
  const w0 = acc.res.wood, s0 = b.res.stone;
  assert.strictEqual(offerOp(w, acc, { op: 'make', to: 'Mate', give: { wood: 50 }, want: { stone: 20 } }), null);
  assert.strictEqual(acc.res.wood, w0 - 50, 'escrowed');
  const o = [...w.offers.values()][0];
  assert.strictEqual(offerOp(w, b, { op: 'accept', id: o.id }), null);
  assert.strictEqual(b.res.stone, s0 - 20);
  assert.ok(offerOp(w, acc, { op: 'make', to: 'Foe', give: { wood: 1 } }), 'no trading with non-allies');
  // war
  e.res.gold = 0;
  assert.strictEqual(clanOp(w, acc, 'war', '', 'WOLF'), null);
  w.time += 61;
  warScore(w, acc.id, e.id, 5);
  w.clans.get('WOLF')!.bank = { gold: 1000, wood: 0, stone: 0, food: 0, iron: 0, crystal: 0 };
  w.time += 1800;
  warTick(w);
  assert.strictEqual(w.wars.length, 0);
  assert.ok(w.clans.get('LION')!.bank!.gold >= 1200, 'winner takes 20% plus the prize');
});

test('lords walk through buildings but not walls', () => {
  const { w, acc, keep } = setup();
  const foe = w.createAccount('Foe', 'x', 'x', '', 'knight', '');
  const mine = w.blockFor(acc.id), theirs = w.blockFor(foe.id);
  assert.strictEqual(mine(keep.tx + 1, keep.ty + 1), false, 'own keep is passable');
  assert.strictEqual(theirs(keep.tx + 1, keep.ty + 1), false, 'other buildings are passable too');
  rich(acc);
  const ws = site(w, acc, 'wall', keep.tx, keep.ty, 3, 12)!;
  assert.strictEqual(placeBuilding(w, acc, 'wall', ws[0], ws[1]), null);
  assert.strictEqual(mine(ws[0], ws[1]), true, 'walls block their owner');
  assert.strictEqual(theirs(ws[0], ws[1]), true, 'walls block others');
  const gs = site(w, acc, 'gate', keep.tx, keep.ty, 3, 12)!;
  assert.strictEqual(placeBuilding(w, acc, 'gate', gs[0], gs[1]), null);
  assert.strictEqual(mine(gs[0], gs[1]), false, 'own gate opens');
  assert.strictEqual(theirs(gs[0], gs[1]), true, 'enemy gate stays shut');
});

test('soldiers heal very slowly in the field and fast at home', async () => {
  const { spawnUnit, updateUnits, armyOrder } = await import('../src/server/army');
  const { hurtFootman } = await import('../src/server/combat');
  const { w, acc, keep } = setup();
  keep.level = 3;
  const bs = site(w, acc, 'barracks', keep.tx + 1, keep.ty + 1, 3, 9)!;
  assert.strictEqual(placeBuilding(w, acc, 'barracks', bs[0], bs[1]), null);
  const brk = [...w.buildings.values()].find(b => b.type === 'barracks')!;
  brk.buildEnd = 0;
  spawnUnit(w, acc, brk, 0);
  const f = [...w.footmen.values()].find(u => u.owner === acc.id)!;
  const step = (secs: number) => { for (let i = 0; i < secs * 20; i++) { w.time += 0.05; w.tick++; updateUnits(w); } };
  // out in the field, far from home
  const [kx, ky] = w.bcenter(keep);
  armyOrder(w, acc, 'hold', kx + 700, ky, {}, true);
  f.x = kx + 700; f.y = ky;
  hurtFootman(w, f, f.maxHp * 0.6, { kind: 'm', acc: 0, id: 1 });
  const hurt = f.hp;
  step(25);
  assert.ok(Math.abs(f.hp - hurt) < 0.01, 'no field healing in the first 30 s');
  step(15);
  assert.ok(f.hp > hurt && f.hp < hurt + f.maxHp * 0.05, `field healing is a trickle (${hurt.toFixed(0)} -> ${f.hp.toFixed(0)})`);
  // send them home to heal: they walk back, heal fast, then return to their post
  assert.strictEqual(armyOrder(w, acc, 'heal', NaN, NaN, {}, true), null);
  assert.strictEqual(f.order, 'heal');
  step(40);
  assert.strictEqual(f.hp, f.maxHp, 'fully healed at home');
  assert.strictEqual(f.order, 'hold', 'back to the previous order');
  assert.ok(Math.abs(f.ox - (kx + 700)) < 1, 'same post as before');
});

test('the realm starts large and grows with each citizen', async () => {
  const { worldRadiusTiles } = await import('../src/shared/constants');
  assert.ok(worldRadiusTiles(0) >= 500, 'big from the start');
  assert.ok(worldRadiusTiles(10) > worldRadiusTiles(0) && worldRadiusTiles(11) >= worldRadiusTiles(10), 'grows with players');
});

test("stewards from the Steward's Hall walk to work, follow priorities and can be killed", async () => {
  const { updateStewards, stewardOp, stewardInfo } = await import('../src/server/stewards');
  const { updateUnits } = await import('../src/server/army');
  const { hurtFootman } = await import('../src/server/combat');
  const { UNIT_STEWARD } = await import('../src/shared/defs');
  const { w, acc, keep } = setup();
  keep.level = 2;
  assert.ok(validatePlacement(w, acc, BUILDING_BY_ID.stewardhall, keep.tx + 5, keep.ty), 'locked below Keep level 3');
  keep.level = 3;
  const hs = site(w, acc, 'stewardhall', keep.tx + 1, keep.ty + 1, 3, 10)!;
  assert.strictEqual(placeBuilding(w, acc, 'stewardhall', hs[0], hs[1]), null);
  const step = (secs: number) => {
    for (let i = 0; i < secs * 20; i++) {
      w.time += 0.05; w.tick++;
      w.rebuildHashes();
      updateUnits(w); updateStewards(w);
      if (w.tick % 20 === 0) economyTick(w);
    }
  };
  step(1);
  assert.strictEqual(acc.stewards?.length || 0, 0, 'no steward until the hall is finished');
  for (const b of w.buildings.values()) b.buildEnd = 0;
  step(1);
  assert.strictEqual(acc.stewards!.length, 1, 'the first steward comes free with the hall');
  const rec = acc.stewards![0];
  const f = w.footmen.get(rec.fid)!;
  assert.strictEqual(f.utype, UNIT_STEWARD);
  // a second steward needs a bigger hall
  assert.ok(stewardOp(w, acc, 'hire', {}), 'level 1 hall holds one steward');
  // only build, with a resources focus and no reserve
  assert.strictEqual(stewardOp(w, acc, 'set', { id: rec.id, focus: 'resources', jobs: ['build', 'bogus'], reserve: 0 }), null);
  assert.deepStrictEqual(rec.jobs, ['build']);
  assert.ok(stewardOp(w, acc, 'set', { id: rec.id, reserve: 0.33 }), 'reserve must be one of the choices');
  rich(acc);
  const before = acc.rt.bids.size;
  const seen = new Set(acc.rt.bids);
  let far = 0;
  for (let s = 0; s < 40 * 20; s++) {
    step(0.05);
    for (const id of acc.rt.bids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const b = w.buildings.get(id)!, u = w.footmen.get(rec.fid)!;
      const [cx, cy] = w.bcenter(b);
      if (Math.hypot(cx - u.x, cy - u.y) > 3 * TILE) far++;
    }
  }
  assert.ok(acc.rt.bids.size > before, `the steward built something (${before} -> ${acc.rt.bids.size})`);
  assert.strictEqual(far, 0, 'it only builds where it stands');
  assert.ok(stewardInfo(w, acc).log.some(l => l.includes('built')), 'its work shows in the log');
  // offline, stewards rest and spend nothing
  const online = w.online;
  w.online = () => false;
  const resOff = { ...acc.res }, nOff = acc.rt.bids.size;
  step(20);
  assert.strictEqual(acc.rt.bids.size, nOff, 'no building while the lord is away');
  assert.deepStrictEqual(acc.res, resOff, 'nothing spent while the lord is away');
  assert.ok(stewardInfo(w, acc).list[0].status.includes('Resting'));
  w.online = online;
  // the steward must walk to the site: it is never more than a few tiles from where it worked
  // killed: the record stays and can be rehired
  hurtFootman(w, w.footmen.get(rec.fid)!, 9999, { kind: 'm', acc: 0, id: 1 });
  step(0.1);
  assert.strictEqual(rec.fid, 0, 'slain');
  assert.strictEqual(stewardInfo(w, acc).list[0].status, 'Slain');
  assert.strictEqual(stewardOp(w, acc, 'rehire', { id: rec.id }), null);
  assert.ok(rec.fid && w.footmen.has(rec.fid), 'back at work');
  assert.strictEqual(rec.focus, 'resources', 'keeps its orders');
  // stewards are not soldiers
  const { soldiersOf } = await import('../src/server/army');
  assert.ok(!soldiersOf(w, acc.id).some(u => u.utype === UNIT_STEWARD));
});

test('travelling soldiers glide round walls and shores instead of snagging', async () => {
  const { moveCircle, steerAround } = await import('../src/shared/physics');
  type Det = ReturnType<typeof steerAround>[2];
  const shapes: [string, (x: number, y: number) => boolean, [number, number], [number, number]][] = [
    ['long wall', (x, y) => x === 10 && y >= -12 && y <= 12, [5, 0], [16, 0]],
    ['L corner', (x, y) => (x === 10 && y >= -8 && y <= 2) || (y === 2 && x >= 4 && x <= 10), [7, -2], [15, 6]],
    ['U-shaped bay', (x, y) => (x === 12 && y >= -6 && y <= 6) || ((y === -6 || y === 6) && x >= 4 && x <= 12), [9, 0.5], [18, 0]],
    ['staircase shore', (x, y) => x + y >= 10 && x + y <= 11 && x > -5 && x < 20, [2, 2], [12, 12]],
  ];
  for (const [name, blk, s, g] of shapes) {
    let x = (s[0] + 0.5) * TILE, y = (s[1] + 0.5) * TILE;
    const gx = (g[0] + 0.5) * TILE, gy = (g[1] + 0.5) * TILE;
    let det: Det, t = 0, ok = false;
    for (let i = 0; i < 1200 && !ok; i++) {
      t += 0.05;
      const d = Math.hypot(gx - x, gy - y);
      if (d < 8) { ok = true; break; }
      let mx: number, my: number;
      [mx, my, det] = steerAround(x, y, gx, gy, blk, det, t);
      const st = Math.min(150 * 0.05, d);
      [x, y] = moveCircle(x, y, 12, mx * st, my * st, blk);
    }
    assert.ok(ok, `got round the ${name}`);
  }
});

test('bunched-up inputs from a jittery connection are caught up, not lost or doubled', async () => {
  const { updatePlayers } = await import('../src/server/combat');
  const { keysToVector } = await import('../src/shared/constants');
  const w = new World(4242);
  const acc = w.createAccount('Runner', 'x', 'x', '', 'knight', '');
  const p = w.spawnPlayer(acc, {} as never);
  // somewhere open, away from the town, with nothing to bump into
  p.x = 60 * TILE; p.y = 0; w.blockFor = () => () => false; w.speed = () => 100;   // flat, open ground
  const x0 = p.x, sp = w.speed(p) * 0.05;
  // 60 inputs of "right" (k=8 or whichever bit means right): send them in bursts of 1–6 with gaps
  const right = [1, 2, 4, 8].find(k => keysToVector(k)[0] > 0)!;
  let seq = 0, sent = 0;
  for (let tick = 0; tick < 200; tick++) {
    if (sent < 60 && tick % 5 === 0) { const n = Math.min(60 - sent, 1 + (tick % 6)); for (let i = 0; i < n; i++) p.inputQ.push({ s: ++seq, k: right, a: 0, f: false }); sent += n; }
    w.time += 0.05; w.tick++;
    updatePlayers(w);
  }
  assert.strictEqual(p.inputQ.length, 0, 'the queue drained');
  assert.strictEqual(p.lastSeq, 60);
  assert.ok(Math.abs(p.x - (x0 + 60 * sp)) < 1e-6, `moved exactly 60 steps (${((p.x - x0) / sp).toFixed(2)})`);
});

test('a civilisation style is chosen, validated, shown to others, kept across a restart, and bots get one', async () => {
  const { Net } = await import('../src/server/net');
  const { serialize, load } = await import('../src/server/persistence');
  const { ensureBots } = await import('../src/server/bots');
  const { STYLE_IDS } = await import('../src/shared/constants');
  const { writeFileSync, mkdtempSync } = await import('fs');
  const { tmpdir } = await import('os');
  const { join } = await import('path');
  const w = new World(77);
  const net = new Net(w, { on() {} } as any);
  const sent: any[] = [];
  (net as any).send = (_c: unknown, m: unknown) => sent.push(m);
  (net as any).sendMe = () => {};
  const acc = w.createAccount('Ramses', 'x', 'y', 'tok', 'knight', '#d94a4a');
  const c: any = { acc, knownInfo: new Map() };
  assert.strictEqual(net.playerInfo(acc).style, undefined, 'medieval is the default and is not sent');
  const v0 = acc.rt.infoVer;
  net.handle(c, { t: 'style', id: 'egyptian' });
  assert.strictEqual(acc.style, 'egyptian');
  assert.ok(acc.rt.infoVer > v0, 'other players are told about the change');
  assert.strictEqual(net.playerInfo(acc).style, 'egyptian');
  net.handle(c, { t: 'style', id: 'martian' });
  assert.strictEqual(acc.style, 'egyptian', 'unknown styles are refused');
  assert.ok(sent.some(m => m.t === 'toast' && m.kind === 'bad'));
  const dir = mkdtempSync(join(tmpdir(), 'emp-'));
  writeFileSync(join(dir, 'w.json'), serialize(w));
  const w2 = load(join(dir, 'w.json'))!;
  assert.strictEqual(w2.accounts.get(acc.id)!.style, 'egyptian', 'the style survives a restart');
  ensureBots(w, 8);
  const botStyles = new Set([...w.accounts.values()].filter(a => a.bot).map(a => a.style));
  for (const s of botStyles) assert.ok(STYLE_IDS.includes(s!));
  assert.ok(botStyles.size >= 3, 'bots show off a mix of styles');
});
