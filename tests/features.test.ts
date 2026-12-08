import { test } from 'node:test';
import assert from 'node:assert';
import { World } from '../src/server/world';
import { validatePlacement, placeBuilding } from '../src/server/buildings';
import { forgeWeapon, buy } from '../src/server/shop';
import { economyTick, offlineCatchup } from '../src/server/economy';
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

test('a sleeping server pays out offline production on wake-up, capped by storage', () => {
  const { w, acc } = setup();
  for (const k of Object.keys(acc.res) as (keyof typeof acc.res)[]) acc.res[k] = 0;
  economyTick(w);
  const before = acc.res.crystal;
  assert.strictEqual(offlineCatchup(w, 30), 0, 'short gaps are ignored');
  assert.strictEqual(offlineCatchup(w, 3600), 3600);
  assert.ok(acc.res.crystal > before, 'crystal accumulated while asleep');
  offlineCatchup(w, 1e9);
  for (const k of Object.keys(acc.res) as (keyof typeof acc.res)[]) assert.ok(acc.res[k] <= acc.rt.caps[k] + 1e-6, `${k} stays within storage`);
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
