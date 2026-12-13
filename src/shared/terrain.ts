import { fbm, valueNoise, smoothstep, hash2 } from './noise';
import { CHUNK, SAFE_RADIUS_TILES } from './constants';

export const T = {
  DEEP: 0, WATER: 1, SAND: 2, GRASS: 3, PLAINS: 4, FOREST: 5, HILLS: 6, MOUNTAIN: 7, SNOW: 8, ROAD: 9,
} as const;
export const DEP = { NONE: 0, GOLD: 1, IRON: 2, CRYSTAL: 3 } as const;

export interface TileInfo {
  name: string; walk: boolean; build: boolean; speed: number; color: [number, number, number];
}
export const TILE_INFO: TileInfo[] = [
  { name: 'Deep Water', walk: false, build: false, speed: 0, color: [28, 70, 122] },
  { name: 'Shallows', walk: true, build: false, speed: 0.5, color: [52, 118, 168] },
  { name: 'Sand', walk: true, build: true, speed: 0.92, color: [222, 201, 140] },
  { name: 'Grassland', walk: true, build: true, speed: 1, color: [104, 160, 72] },
  { name: 'Plains', walk: true, build: true, speed: 1, color: [164, 168, 86] },
  { name: 'Forest', walk: true, build: true, speed: 0.82, color: [62, 118, 56] },
  { name: 'Hills', walk: true, build: true, speed: 0.88, color: [134, 126, 104] },
  { name: 'Mountain', walk: true, build: false, speed: 0.75, color: [110, 104, 100] },
  { name: 'Snowpeak', walk: true, build: false, speed: 0.7, color: [236, 240, 246] },
  { name: 'Royal Road', walk: true, build: false, speed: 1.12, color: [168, 156, 136] },
];
export const DEP_NAMES = ['', 'Gold Vein', 'Iron Ore', 'Crystal'];

// ---------------------------------------------------------------- regions
/** The realm is split into regions (Voronoi cells), each with a resource specialty. Crystal lands are rare. */
export const REGION_CELL = 44;
export interface RegionType { id: string; name: string; icon: string; desc: string; prod: Partial<Record<string, number>> }
export const REGION_TYPES: RegionType[] = [
  { id: 'fertile', name: 'Fertile Vale', icon: '🌾', desc: 'Farms +60%', prod: { food: 1.6 } },
  { id: 'timber', name: 'Old Forest', icon: '🌲', desc: 'Lumber +50%', prod: { wood: 1.5 } },
  { id: 'stone', name: 'Stonelands', icon: '🪨', desc: 'Quarries +50%', prod: { stone: 1.5 } },
  { id: 'iron', name: 'Iron Hills', icon: '⛓️', desc: 'Rich iron ore, mines +30%', prod: { iron: 1.3 } },
  { id: 'gold', name: 'Golden Reach', icon: '🪙', desc: 'Rich gold veins, mines +20%', prod: { gold: 1.2 } },
  { id: 'crystal', name: 'Crystal Wastes', icon: '💎', desc: 'The ONLY source of crystal, +30%', prod: { crystal: 1.3 } },
];
const NAME_A = ['Ash', 'Bryn', 'Cold', 'Dun', 'Elder', 'Fen', 'Gal', 'Hart', 'Isen', 'Kel', 'Lor', 'Mor', 'North', 'Oak', 'Raven', 'Silver', 'Thorn', 'Umber', 'Wolf', 'Wyr', 'Black', 'Briar', 'Glen', 'Hollow'];
const NAME_B = ['mere', 'ford', 'wick', 'holm', 'moor', 'dale', 'reach', 'marsh', 'crest', 'fall', 'gate', 'wood', 'shire', 'barrow', 'field', 'haven', 'stead', 'vale'];
export interface Region { cx: number; cy: number; sx: number; sy: number; type: number; name: string }
function regionType(cx: number, cy: number, seed: number): number {
  const u = hash2(cx, cy, seed + 4242);
  return u < 0.24 ? 0 : u < 0.46 ? 1 : u < 0.64 ? 2 : u < 0.8 ? 3 : u < 0.93 ? 4 : 5;
}
export function regionSeed(cx: number, cy: number, seed: number): [number, number] {
  return [(cx + 0.15 + 0.7 * hash2(cx, cy, seed + 4100)) * REGION_CELL, (cy + 0.15 + 0.7 * hash2(cx, cy, seed + 4200)) * REGION_CELL];
}
export function regionName(cx: number, cy: number, seed: number): string {
  const a = NAME_A[Math.floor(hash2(cx, cy, seed + 4300) * NAME_A.length)];
  const b = NAME_B[Math.floor(hash2(cx, cy, seed + 4400) * NAME_B.length)];
  return a + b;
}
/** Region cell (cx, cy) whose seed is nearest to the tile. */
export function regionCellAt(tx: number, ty: number, seed: number): [number, number] {
  // jitter borders a little so they look natural
  const jx = tx + (valueNoise(tx / 9, ty / 9, seed + 4500) - 0.5) * 14;
  const jy = ty + (valueNoise(tx / 9, ty / 9, seed + 4600) - 0.5) * 14;
  const gx = Math.floor(jx / REGION_CELL), gy = Math.floor(jy / REGION_CELL);
  let best = Infinity, bx = gx, by = gy;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const [sx, sy] = regionSeed(gx + dx, gy + dy, seed);
      const d = (sx - jx) * (sx - jx) + (sy - jy) * (sy - jy);
      if (d < best) { best = d; bx = gx + dx; by = gy + dy; }
    }
  return [bx, by];
}
export function regionTypeAt(tx: number, ty: number, seed: number): number {
  const [cx, cy] = regionCellAt(tx, ty, seed);
  return regionType(cx, cy, seed);
}
export function regionAt(tx: number, ty: number, seed: number): Region {
  const [cx, cy] = regionCellAt(tx, ty, seed);
  const [sx, sy] = regionSeed(cx, cy, seed);
  return { cx, cy, sx, sy, type: regionType(cx, cy, seed), name: regionName(cx, cy, seed) };
}
/** All regions whose seed lies within radius R (tiles) of the centre. */
export function listRegions(seed: number, R: number): Region[] {
  const out: Region[] = [];
  const n = Math.ceil(R / REGION_CELL) + 1;
  for (let cy = -n; cy <= n; cy++)
    for (let cx = -n; cx <= n; cx++) {
      const [sx, sy] = regionSeed(cx, cy, seed);
      if (Math.hypot(sx, sy) < R * 0.92) out.push({ cx, cy, sx, sy, type: regionType(cx, cy, seed), name: regionName(cx, cy, seed) });
    }
  return out;
}

export function elevation(x: number, y: number, seed: number, R: number): number {
  const d = Math.hypot(x, y);
  let e = fbm(x / 46, y / 46, seed, 5);
  e = (e - 0.5) * 1.45 + 0.5;
  const ridge = 1 - Math.abs(fbm(x / 110, y / 110, seed + 500, 3) - 0.5) * 2;
  e += (ridge - 0.55) * 0.28;
  const S = SAFE_RADIUS_TILES;
  if (d < S + 14) {
    const k = smoothstep(S + 14, S - 1, d);
    e = e * (1 - k) + 0.5 * k;
  }
  const coast = valueNoise(x / 37, y / 37, seed + 900);
  const edge = R * (0.9 + 0.18 * (coast - 0.5));
  e -= smoothstep(edge * 0.86, edge, d) * 0.75;
  if (d > R) e = Math.min(e, 0.12);
  return e;
}

export function moisture(x: number, y: number, seed: number): number {
  return (fbm(x / 58, y / 58, seed + 333, 4) - 0.5) * 1.5 + 0.56;
}

export function isTownRoad(tx: number, ty: number): boolean {
  const d = Math.hypot(tx + 0.5, ty + 0.5);
  if (d < 4.2) return true;
  if (d < SAFE_RADIUS_TILES - 0.5 && (Math.abs(tx + 0.5) < 1.6 || Math.abs(ty + 0.5) < 1.6)) return true;
  if (Math.abs(d - 8.5) < 0.75) return true;
  return false;
}

/** Returns tile type in the low nibble and deposit in the high nibble. */
export function genTile(tx: number, ty: number, seed: number, R: number): number {
  const d = Math.hypot(tx, ty);
  if (d < SAFE_RADIUS_TILES) return isTownRoad(tx, ty) ? T.ROAD : T.GRASS;
  const e = elevation(tx, ty, seed, R);
  let t: number;
  if (e < 0.29) t = T.DEEP;
  else if (e < 0.345) t = T.WATER;
  else if (e < 0.375) t = T.SAND;
  else if (e < 0.665) {
    const m = moisture(tx, ty, seed);
    t = m > 0.6 ? T.FOREST : m < 0.37 ? T.PLAINS : T.GRASS;
  } else if (e < 0.75) t = T.HILLS;
  else if (e < 0.86) t = T.MOUNTAIN;
  else t = T.SNOW;

  let dep = 0;
  if (t === T.DEEP || t === T.WATER || t === T.MOUNTAIN || t === T.SNOW) return t;
  const rel = d / Math.max(R, 1);
  const reg = regionTypeAt(tx, ty, seed);
  if (t === T.HILLS) {
    const ironThr = reg === 3 ? 0.62 : 0.85;
    if (valueNoise(tx / 5, ty / 5, seed + 77) > ironThr && hash2(tx, ty, seed + 1) > 0.3) dep = DEP.IRON;
    else if (reg === 5 && valueNoise(tx / 6, ty / 6, seed + 99) > 0.6 && hash2(tx, ty, seed + 2) > 0.3) dep = DEP.CRYSTAL;
  } else if (t === T.GRASS || t === T.PLAINS || t === T.SAND) {
    const thr = reg === 4 ? 0.7 : 0.86 + 0.05 * rel; // gold veins cluster in the Golden Reaches
    if (valueNoise(tx / 4.5, ty / 4.5, seed + 55) > thr && hash2(tx, ty, seed + 3) > 0.4) dep = DEP.GOLD;
    else if (reg === 5 && valueNoise(tx / 6, ty / 6, seed + 99) > 0.8 && hash2(tx, ty, seed + 2) > 0.45) dep = DEP.CRYSTAL;
    else if (reg === 3 && valueNoise(tx / 5, ty / 5, seed + 77) > 0.83 && hash2(tx, ty, seed + 1) > 0.4) dep = DEP.IRON;
  }
  return t | (dep << 4);
}

export class TerrainMap {
  private chunks = new Map<number, Uint8Array>();
  constructor(public seed: number, public R: number) {}

  setRadius(R: number) {
    if (R === this.R) return;
    this.R = R;
    this.chunks.clear();
  }

  private chunkKey(cx: number, cy: number) { return (cx + 4096) * 8192 + (cy + 4096); }

  raw(tx: number, ty: number): number {
    const cx = Math.floor(tx / CHUNK), cy = Math.floor(ty / CHUNK);
    const key = this.chunkKey(cx, cy);
    let c = this.chunks.get(key);
    if (!c) {
      c = new Uint8Array(CHUNK * CHUNK);
      const ox = cx * CHUNK, oy = cy * CHUNK;
      for (let j = 0; j < CHUNK; j++)
        for (let i = 0; i < CHUNK; i++) c[j * CHUNK + i] = genTile(ox + i, oy + j, this.seed, this.R);
      this.chunks.set(key, c);
    }
    return c[(ty - cy * CHUNK) * CHUNK + (tx - cx * CHUNK)];
  }
  tile(tx: number, ty: number): number { return this.raw(tx, ty) & 15; }
  deposit(tx: number, ty: number): number { return this.raw(tx, ty) >> 4; }
  walkable(tx: number, ty: number): boolean { return TILE_INFO[this.tile(tx, ty)].walk; }
  buildable(tx: number, ty: number): boolean {
    if (Math.hypot(tx + 0.5, ty + 0.5) < SAFE_RADIUS_TILES + 2) return false;
    return TILE_INFO[this.tile(tx, ty)].build;
  }
  countAround(cx: number, cy: number, w: number, h: number, radius: number, pred: (raw: number) => boolean): number {
    let n = 0;
    for (let y = cy - radius; y < cy + h + radius; y++)
      for (let x = cx - radius; x < cx + w + radius; x++)
        if (pred(this.raw(x, y))) n++;
    return n;
  }
}
