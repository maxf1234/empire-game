// Procedural terrain rendering. Each 16x16-tile chunk is painted per-pixel into an
// offscreen canvas. Elevation and moisture are bilinearly interpolated between tile
// centers so coastlines and biome borders are smooth curves that still match the
// gameplay tiles exactly at tile centers.
import { TILE, CHUNK, SAFE_RADIUS_TILES } from '../../shared/constants';
import { elevation, moisture, T, DEP, isTownRoad, genTile } from '../../shared/terrain';
import { hash2, rng } from '../../shared/noise';
import type { GameState } from '../state';

const CPX = CHUNK * TILE; // chunk size in pixels
const G = CHUNK + 2;      // grid with 1-tile border

export interface TreeObj { x: number; y: number; kind: number; s: number }
interface ChunkEntry { canvas: HTMLCanvasElement; trees: TreeObj[]; used: number; R: number }

function makeTileNoise(size: number, cells: number, seed: number): Float32Array {
  const r = rng(seed);
  const grid = new Float32Array(cells * cells).map(() => r() * 2 - 1);
  const out = new Float32Array(size * size);
  const s = size / cells;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const gx = x / s, gy = y / s;
    const x0 = Math.floor(gx), y0 = Math.floor(gy);
    const fx = gx - x0, fy = gy - y0;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = grid[(y0 % cells) * cells + (x0 % cells)], b = grid[(y0 % cells) * cells + ((x0 + 1) % cells)];
    const c = grid[((y0 + 1) % cells) * cells + (x0 % cells)], d = grid[((y0 + 1) % cells) * cells + ((x0 + 1) % cells)];
    out[y * size + x] = (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  }
  return out;
}

export class TerrainRenderer {
  cache = new Map<number, ChunkEntry>();
  frame = 0;
  private detail: Float32Array;
  private fine: Float32Array;
  private macro: Float32Array;
  private pending = new Set<number>();

  constructor(private st: GameState) {
    const a = makeTileNoise(128, 16, 11), b = makeTileNoise(128, 64, 22);
    this.detail = new Float32Array(128 * 128).map((_, i) => a[i] * 0.65 + b[i] * 0.35);
    this.fine = makeTileNoise(64, 32, 33);
    this.macro = makeTileNoise(128, 4, 44);
  }

  key(cx: number, cy: number) { return (cx + 4096) * 8192 + (cy + 4096); }

  clear() { this.cache.clear(); }

  /** Draw all chunks overlapping the view. Generates a few missing chunks per frame. */
  draw(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, trees: TreeObj[]) {
    this.frame++;
    const cx0 = Math.floor(x0 / CPX), cx1 = Math.floor(x1 / CPX);
    const cy0 = Math.floor(y0 / CPX), cy1 = Math.floor(y1 / CPX);
    const budgetEnd = performance.now() + 9;
    const ccx = (cx0 + cx1) / 2, ccy = (cy0 + cy1) / 2;
    const order: [number, number][] = [];
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) order.push([cx, cy]);
    order.sort((a, b) => Math.hypot(a[0] - ccx, a[1] - ccy) - Math.hypot(b[0] - ccx, b[1] - ccy));
    let built = 0;
    for (const [cx, cy] of order) {
      const k = this.key(cx, cy);
      let e = this.cache.get(k);
      if (e && e.R !== this.st.R) { this.cache.delete(k); e = undefined; }
      if (!e && (built === 0 || performance.now() < budgetEnd)) {
        e = this.build(cx, cy);
        this.cache.set(k, e);
        built++;
      }
      if (e) {
        e.used = this.frame;
        ctx.drawImage(e.canvas, cx * CPX, cy * CPX);
        for (const t of e.trees) if (t.x > x0 - 80 && t.x < x1 + 80 && t.y > y0 - 40 && t.y < y1 + 160) trees.push(t);
      } else {
        ctx.fillStyle = '#2a4a6a';
        ctx.fillRect(cx * CPX, cy * CPX, CPX, CPX);
      }
    }
    if (this.cache.size > 90) {
      const arr = [...this.cache.entries()].sort((a, b) => a[1].used - b[1].used);
      for (let i = 0; i < arr.length - 70; i++) this.cache.delete(arr[i][0]);
    }
  }

  build(cx: number, cy: number): ChunkEntry {
    const st = this.st, seed = st.seed, R = st.R;
    const canvas = document.createElement('canvas');
    canvas.width = CPX; canvas.height = CPX;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(CPX, CPX);
    const data = img.data;
    const tx0 = cx * CHUNK, ty0 = cy * CHUNK;
    const E = new Float32Array(G * G), M = new Float32Array(G * G);
    const town = new Uint8Array(G * G);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const tx = tx0 + i - 1, ty = ty0 + j - 1;
      E[j * G + i] = elevation(tx, ty, seed, R);
      M[j * G + i] = moisture(tx, ty, seed);
      const d = Math.hypot(tx, ty);
      if (d < SAFE_RADIUS_TILES) town[j * G + i] = isTownRoad(tx, ty) ? 2 : 1;
    }
    const det = this.detail, fine = this.fine, macro = this.macro;
    const ox = cx * CPX, oy = cy * CPX;
    for (let py = 0; py < CPX; py++) {
      const wy = oy + py;
      const gv = py / TILE + 0.5;
      const j0 = Math.floor(gv), fy = gv - j0;
      for (let px = 0; px < CPX; px++) {
        const wx = ox + px;
        const gu = px / TILE + 0.5;
        const i0 = Math.floor(gu), fx = gu - i0;
        const a = j0 * G + i0;
        const e00 = E[a], e10 = E[a + 1], e01 = E[a + G], e11 = E[a + G + 1];
        const dn = det[((wy >> 1) & 127) * 128 + ((wx >> 1) & 127)];
        const fn = fine[(wy & 63) * 64 + (wx & 63)];
        const mn = macro[((wy >> 3) & 127) * 128 + ((wx >> 3) & 127)];
        let e = (e00 * (1 - fx) + e10 * fx) * (1 - fy) + (e01 * (1 - fx) + e11 * fx) * fy;
        const m = (M[a] * (1 - fx) + M[a + 1] * fx) * (1 - fy) + (M[a + G] * (1 - fx) + M[a + G + 1] * fx) * fy;
        const ex = (e10 - e00) * (1 - fy) + (e11 - e01) * fy;
        const ey = (e01 - e00) * (1 - fx) + (e11 - e10) * fx;
        e += dn * 0.006;
        let r: number, g: number, b: number;
        const tw = town[(Math.floor(py / TILE) + 1) * G + Math.floor(px / TILE) + 1];
        let shade = 1 - (ex + ey) * 5.5;
        if (tw === 2) {
          // cobblestone
          const row = Math.floor(wy / 9);
          const bx = (wx + (row & 1) * 5) % 11, by = wy % 9;
          const grout = bx === 0 || by === 0;
          const h = hash2(Math.floor((wx + (row & 1) * 5) / 11), row, 7) * 0.18;
          r = 168 + h * 120; g = 158 + h * 110; b = 140 + h * 90;
          if (grout) { r *= 0.62; g *= 0.62; b *= 0.62; }
          shade = 1;
        } else if (tw === 1) {
          r = 96 + mn * 10; g = 158 + mn * 12; b = 70;
          shade = 1;
        } else if (e < 0.345) {
          const depth = Math.min(1, Math.max(0, (0.345 - e) / 0.22));
          r = 74 - depth * 52; g = 156 - depth * 98; b = 192 - depth * 80;
          const wave = Math.sin((wx * 0.05 + wy * 0.08) + fn * 3) * 0.5 + 0.5;
          r += wave * 6; g += wave * 8; b += wave * 10;
          if (e > 0.333) { const k = (e - 0.333) / 0.012; r += (205 - r) * k * 0.6; g += (232 - g) * k * 0.6; b += (236 - b) * k * 0.6; }
          shade = 1;
        } else if (e < 0.375) {
          r = 226; g = 206; b = 150;
          r += fn * 10; g += fn * 9; b += fn * 6;
          shade = 1 - (ex + ey) * 2;
        } else if (e < 0.665) {
          const mm = m + dn * 0.03;
          if (mm > 0.6) { r = 54; g = 108; b = 48; }
          else if (mm < 0.37) { r = 176; g = 170; b = 92; }
          else {
            const k = (mm - 0.37) / 0.23;
            r = 150 - 58 * k; g = 172 - 16 * k; b = 82 - 18 * k;
          }
          // soft blend near borders
          if (mm > 0.57 && mm <= 0.6) { const k = (mm - 0.57) / 0.03; r += (54 - r) * k * 0.5; g += (108 - g) * k * 0.5; b += (48 - b) * k * 0.5; }
          if (e < 0.39) { const k = 1 - (e - 0.375) / 0.015; r += (215 - r) * k * 0.5; g += (198 - g) * k * 0.5; b += (140 - b) * k * 0.5; }
          if (e > 0.645) { const k = (e - 0.645) / 0.02; r += (138 - r) * k * 0.6; g += (128 - g) * k * 0.6; b += (100 - b) * k * 0.6; }
          r += mn * 12 + fn * 6; g += mn * 14 + fn * 7; b += mn * 6;
        } else if (e < 0.75) {
          r = 140; g = 128; b = 102;
          r += fn * 14 + mn * 10; g += fn * 12 + mn * 8; b += fn * 10;
          shade = 1 - (ex + ey) * 9;
        } else if (e < 0.86) {
          r = 112; g = 106; b = 104;
          const crack = Math.abs(fn) < 0.04 ? 0.8 : 1;
          r = (r + dn * 22) * crack; g = (g + dn * 20) * crack; b = (b + dn * 20) * crack;
          shade = 1 - (ex + ey) * 12;
          if (e > 0.835) { const k = (e - 0.835) / 0.025; r += (230 - r) * k; g += (236 - g) * k; b += (244 - b) * k; }
        } else {
          r = 234 + fn * 10; g = 240 + fn * 8; b = 248;
          shade = 1 - (ex + ey) * 10;
        }
        shade = Math.max(0.55, Math.min(1.35, shade));
        const o = (py * CPX + px) * 4;
        data[o] = r * shade; data[o + 1] = g * shade; data[o + 2] = b * shade; data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const trees = this.decorate(ctx, tx0, ty0);
    return { canvas, trees, used: this.frame, R };
  }

  decorate(ctx: CanvasRenderingContext2D, tx0: number, ty0: number): TreeObj[] {
    const st = this.st, seed = st.seed;
    const trees: TreeObj[] = [];
    for (let j = 0; j < CHUNK; j++) for (let i = 0; i < CHUNK; i++) {
      const tx = tx0 + i, ty = ty0 + j;
      const raw = st.terrain.raw(tx, ty);
      const t = raw & 15, dep = raw >> 4;
      const lx = i * TILE, ly = j * TILE;
      const h = hash2(tx, ty, seed + 5);
      const h2 = hash2(tx, ty, seed + 6);
      const wx = tx * TILE, wy = ty * TILE;
      if (t === T.GRASS || t === T.PLAINS) {
        // grass tufts
        ctx.strokeStyle = t === T.GRASS ? 'rgba(40,90,30,0.45)' : 'rgba(110,100,40,0.45)';
        ctx.lineWidth = 1;
        for (let k = 0; k < 3; k++) {
          const gx = lx + hash2(tx * 3 + k, ty, seed) * 28 + 2, gy = ly + hash2(tx, ty * 3 + k, seed) * 28 + 2;
          ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx - 2, gy - 5); ctx.moveTo(gx + 1, gy); ctx.lineTo(gx + 2, gy - 6);
          ctx.moveTo(gx + 3, gy); ctx.lineTo(gx + 5, gy - 4); ctx.stroke();
        }
        if (h < 0.07) {
          const cols = ['#f4e04d', '#ffffff', '#e86b9a', '#9b7bff', '#ff8c42'];
          ctx.fillStyle = cols[Math.floor(h2 * cols.length)];
          for (let k = 0; k < 5; k++) {
            const fx = lx + 6 + hash2(tx + k, ty, seed + 9) * 20, fy = ly + 6 + hash2(tx, ty + k, seed + 9) * 20;
            ctx.beginPath(); ctx.arc(fx, fy, 1.6, 0, Math.PI * 2); ctx.fill();
          }
        }
        if (h > 0.965 && Math.hypot(tx, ty) > SAFE_RADIUS_TILES + 1) trees.push({ x: wx + 8 + h2 * 16, y: wy + 14 + h * 12, kind: h2 < 0.5 ? 0 : 1, s: 0.8 + h2 * 0.4 });
      } else if (t === T.FOREST) {
        const n = h < 0.55 ? 1 : 2;
        for (let k = 0; k < n; k++) {
          const hx = hash2(tx * 7 + k, ty, seed + 11), hy = hash2(tx, ty * 7 + k, seed + 12);
          const m = moisture(tx, ty, seed);
          const kind = m > 0.72 ? 2 + (hx > 0.5 ? 1 : 0) : (hx > 0.6 ? 2 : hy > 0.5 ? 0 : 1);
          trees.push({ x: wx + 4 + hx * 24, y: wy + 10 + hy * 20, kind, s: 0.85 + hash2(tx + k, ty, seed + 13) * 0.4 });
        }
        if (h2 < 0.3) {
          ctx.fillStyle = 'rgba(30,60,25,0.5)';
          ctx.beginPath(); ctx.ellipse(lx + 16, ly + 16, 10, 6, h * 3, 0, Math.PI * 2); ctx.fill();
        }
      } else if (t === T.HILLS) {
        for (let k = 0; k < 2; k++) {
          const px = lx + hash2(tx + k * 13, ty, seed + 21) * 26 + 3, py = ly + hash2(tx, ty + k * 13, seed + 21) * 26 + 3;
          const s = 2 + hash2(tx, ty, seed + 22 + k) * 3;
          ctx.fillStyle = 'rgba(70,62,52,0.55)';
          ctx.beginPath(); ctx.ellipse(px + 1, py + 1, s + 1, s * 0.7, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(178,168,150,0.9)';
          ctx.beginPath(); ctx.ellipse(px, py, s, s * 0.7, 0, 0, Math.PI * 2); ctx.fill();
        }
        if (h < 0.08) trees.push({ x: wx + 16, y: wy + 20, kind: 2, s: 0.75 });
      } else if (t === T.MOUNTAIN) {
        if (h < 0.45) {
          const s = 6 + h2 * 7;
          const px = lx + 16 + (h - 0.2) * 20, py = ly + 18;
          ctx.fillStyle = 'rgba(40,36,34,0.45)';
          ctx.beginPath(); ctx.ellipse(px + 3, py + 3, s, s * 0.6, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#8a8480';
          ctx.beginPath(); ctx.moveTo(px - s, py + s * 0.4); ctx.lineTo(px - s * 0.3, py - s * 0.8); ctx.lineTo(px + s * 0.6, py - s * 0.5);
          ctx.lineTo(px + s, py + s * 0.4); ctx.closePath(); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.18)';
          ctx.beginPath(); ctx.moveTo(px - s * 0.3, py - s * 0.8); ctx.lineTo(px + s * 0.6, py - s * 0.5); ctx.lineTo(px, py); ctx.closePath(); ctx.fill();
        }
      } else if (t === T.WATER && h < 0.04) {
        // lily pads
        ctx.fillStyle = 'rgba(70,140,60,0.85)';
        ctx.beginPath(); ctx.arc(lx + 10 + h2 * 12, ly + 12 + h * 100, 3.5, 0.3, Math.PI * 2 - 0.3); ctx.lineTo(lx + 10 + h2 * 12, ly + 12 + h * 100); ctx.fill();
      } else if (t === T.SAND && h < 0.05) {
        ctx.fillStyle = 'rgba(160,140,100,0.6)';
        ctx.beginPath(); ctx.arc(lx + 16, ly + 16, 2, 0, Math.PI * 2); ctx.fill();
      }
      if (dep) this.drawDeposit(ctx, dep, lx, ly, tx, ty);
    }
    return trees;
  }

  drawDeposit(ctx: CanvasRenderingContext2D, dep: number, lx: number, ly: number, tx: number, ty: number) {
    const seed = this.st.seed;
    if (dep === DEP.GOLD) {
      ctx.fillStyle = 'rgba(120,90,20,0.35)';
      ctx.beginPath(); ctx.ellipse(lx + 16, ly + 18, 13, 8, 0, 0, Math.PI * 2); ctx.fill();
      for (let k = 0; k < 5; k++) {
        const x = lx + 6 + hash2(tx + k, ty, seed + 31) * 20, y = ly + 8 + hash2(tx, ty + k, seed + 31) * 16;
        const s = 2 + hash2(tx + k, ty + k, seed + 32) * 2.5;
        ctx.fillStyle = '#b8860b';
        ctx.beginPath(); ctx.arc(x + 0.6, y + 0.6, s, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffd34d';
        ctx.beginPath(); ctx.arc(x, y, s * 0.8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff6c0';
        ctx.fillRect(x - 0.5, y - 1, 1.2, 1.2);
      }
    } else if (dep === DEP.IRON) {
      for (let k = 0; k < 4; k++) {
        const x = lx + 6 + hash2(tx + k, ty, seed + 41) * 20, y = ly + 8 + hash2(tx, ty + k, seed + 41) * 16;
        const s = 3 + hash2(tx + k, ty + k, seed + 42) * 3;
        ctx.fillStyle = '#4a3a34';
        ctx.beginPath(); ctx.ellipse(x, y, s, s * 0.75, 0.4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#a0522d';
        ctx.beginPath(); ctx.ellipse(x - 1, y - 1, s * 0.5, s * 0.35, 0.4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#9aa4b0';
        ctx.fillRect(x + 1, y - 1, 1.5, 1.5);
      }
    } else if (dep === DEP.CRYSTAL) {
      ctx.fillStyle = 'rgba(150,100,255,0.22)';
      ctx.beginPath(); ctx.arc(lx + 16, ly + 18, 14, 0, Math.PI * 2); ctx.fill();
      for (let k = 0; k < 3; k++) {
        const x = lx + 9 + hash2(tx + k, ty, seed + 51) * 14, y = ly + 22 + hash2(tx, ty + k, seed + 51) * 6;
        const hgt = 8 + hash2(tx + k, ty + k, seed + 52) * 8, wdt = 3 + k;
        const lean = (hash2(tx, ty, seed + 53 + k) - 0.5) * 6;
        ctx.fillStyle = '#7b4fd6';
        ctx.beginPath(); ctx.moveTo(x - wdt, y); ctx.lineTo(x + lean, y - hgt); ctx.lineTo(x + wdt, y); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#c9a8ff';
        ctx.beginPath(); ctx.moveTo(x - wdt * 0.2, y); ctx.lineTo(x + lean, y - hgt); ctx.lineTo(x + wdt, y); ctx.closePath(); ctx.fill();
      }
    }
  }
}

/** Low-res whole-world image for the minimap. */
export function renderMinimapTerrain(st: GameState, size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const R = st.R;
  const cols: Record<number, number[]> = {
    [T.DEEP]: [26, 58, 100], [T.WATER]: [60, 130, 175], [T.SAND]: [220, 200, 145], [T.GRASS]: [98, 152, 70],
    [T.PLAINS]: [170, 166, 92], [T.FOREST]: [48, 98, 44], [T.HILLS]: [138, 126, 102], [T.MOUNTAIN]: [108, 102, 100],
    [T.SNOW]: [235, 240, 248], [T.ROAD]: [190, 170, 130],
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const tx = Math.floor((x / size - 0.5) * 2 * R), ty = Math.floor((y / size - 0.5) * 2 * R);
    const raw = genTile(tx, ty, st.seed, R);
    let col = cols[raw & 15] || [0, 0, 0];
    if (raw >> 4 === DEP.GOLD) col = [240, 200, 60];
    else if (raw >> 4 === DEP.CRYSTAL) col = [170, 120, 255];
    const o = (y * size + x) * 4;
    img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
