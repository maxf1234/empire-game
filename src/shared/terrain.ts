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
  { name: 'Mountain', walk: false, build: false, speed: 0, color: [110, 104, 100] },
  { name: 'Snowpeak', walk: false, build: false, speed: 0, color: [236, 240, 246] },
  { name: 'Royal Road', walk: true, build: false, speed: 1.12, color: [168, 156, 136] },
];
export const DEP_NAMES = ['', 'Gold Vein', 'Iron Ore', 'Crystal'];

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
  const rel = d / Math.max(R, 1);
  if (t === T.HILLS) {
    if (valueNoise(tx / 5, ty / 5, seed + 77) > 0.76 && hash2(tx, ty, seed + 1) > 0.3) dep = DEP.IRON;
    else if (e > 0.715 && valueNoise(tx / 6, ty / 6, seed + 99) > 0.74 && hash2(tx, ty, seed + 2) > 0.35) dep = DEP.CRYSTAL;
  } else if (t === T.GRASS || t === T.PLAINS || t === T.SAND) {
    const thr = 0.79 + 0.08 * rel; // gold is richer toward the heart of the realm
    if (valueNoise(tx / 4.5, ty / 4.5, seed + 55) > thr && hash2(tx, ty, seed + 3) > 0.4) dep = DEP.GOLD;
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
