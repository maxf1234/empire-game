import { TILE } from './constants';

export type BlockFn = (tx: number, ty: number) => boolean;

export function circleBlocked(x: number, y: number, r: number, blocked: BlockFn): boolean {
  const x0 = Math.floor((x - r) / TILE), x1 = Math.floor((x + r) / TILE);
  const y0 = Math.floor((y - r) / TILE), y1 = Math.floor((y + r) / TILE);
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      if (!blocked(tx, ty)) continue;
      const cx = Math.max(tx * TILE, Math.min(x, tx * TILE + TILE));
      const cy = Math.max(ty * TILE, Math.min(y, ty * TILE + TILE));
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy < r * r) return true;
    }
  }
  return false;
}

/** Axis-separated movement with sliding. If already stuck, movement is free so nobody gets trapped. */
export function moveCircle(x: number, y: number, r: number, dx: number, dy: number, blocked: BlockFn): [number, number] {
  if (circleBlocked(x, y, r, blocked)) return [x + dx, y + dy];
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 8));
  const sx = dx / steps, sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    const nx = x + sx;
    if (!circleBlocked(nx, y, r, blocked)) x = nx;
    const ny = y + sy;
    if (!circleBlocked(x, ny, r, blocked)) y = ny;
  }
  return [x, y];
}

export function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx, dy = ay - by;
  return dx * dx + dy * dy;
}

/** Distance from point to axis-aligned rect. */
export function distToRect(px: number, py: number, rx: number, ry: number, rw: number, rh: number): number {
  const cx = Math.max(rx, Math.min(px, rx + rw));
  const cy = Math.max(ry, Math.min(py, ry + rh));
  return Math.hypot(px - cx, py - cy);
}

// ------------------------------------------------------------------ smooth obstacle bubbles
// Every blocked tile is wrapped in an invisible round "bubble". Nearby bubbles add up like metaballs,
// so a lake shore or a wall becomes one smooth rounded blob with no corners to snag on.
const BUBBLE_R = 2.2 * TILE;           // how far a tile's influence reaches
const BUBBLE_EDGE = 0.5;               // field strength at the bubble's surface (about 1.2 tiles from a lone tile)
const BUBBLE_TILES = Math.ceil(BUBBLE_R / TILE);

/** The bubble field at (x, y) and its gradient (pointing toward the obstacles). */
export function bubbleField(x: number, y: number, blocked: BlockFn): [number, number, number] {
  const ctx = Math.floor(x / TILE), cty = Math.floor(y / TILE);
  const R2 = BUBBLE_R * BUBBLE_R;
  let F = 0, gx = 0, gy = 0;
  for (let ty = cty - BUBBLE_TILES; ty <= cty + BUBBLE_TILES; ty++) {
    for (let tx = ctx - BUBBLE_TILES; tx <= ctx + BUBBLE_TILES; tx++) {
      const dx = x - (tx + 0.5) * TILE, dy = y - (ty + 0.5) * TILE;
      const d2 = dx * dx + dy * dy;
      if (d2 >= R2 || !blocked(tx, ty)) continue;
      const u = 1 - d2 / R2;            // kernel (1 - d²/R²)²: smooth, and zero at R
      F += u * u;
      const k = 4 * u / R2;             // -d/dp of the kernel, along (p - c)
      gx -= k * dx; gy -= k * dy;
    }
  }
  return [F, gx, gy];
}

/** Wall-following memory for one traveller: which way round it goes, its distance to the goal then, and since when. */
export interface Detour { s: number; d0: number; t0: number }

/**
 * Pick a travel direction toward (gx, gy) that glides around the bubbles instead of pushing into corners.
 * Once it starts going round an obstacle it keeps to that side until it is closer to the goal and the
 * way ahead is clear (so bays and U-shaped shores don't trap it); after 12 s it tries the other side.
 * Returns a unit vector and the (possibly updated) detour memory.
 */
export function steerAround(x: number, y: number, gx: number, gy: number, blocked: BlockFn, det: Detour | undefined, now: number): [number, number, Detour | undefined] {
  let ux = gx - x, uy = gy - y;
  const dist = Math.hypot(ux, uy) || 1;
  ux /= dist; uy /= dist;
  if (dist < 2 * TILE) return [ux, uy, undefined];  // nearly there (maybe right by the water): walk straight in
  const [F, fx, fy] = bubbleField(x, y, blocked);
  if (F < BUBBLE_EDGE * 0.5) return [ux, uy, undefined];
  const gl = Math.hypot(fx, fy);
  if (gl < 1e-9) return [ux, uy, det];
  const nx = -fx / gl, ny = -fy / gl;   // outward normal of the blob
  const into = -(ux * nx + uy * ny);    // > 0 when the goal lies through the obstacle
  if (det) {
    if (into < 0.1 && dist < det.d0 - 4) det = undefined;          // past it and the way is clear
    else if (now - det.t0 > 12) det = { s: -det.s, d0: dist, t0: now }; // stuck going this way: try the other side
  }
  if (!det) {
    if (into <= 0) return [ux, uy, undefined];
    // go round on the side the goal leans toward
    const s = (-ny * ux + nx * uy) >= 0 ? 1 : -1;
    det = { s, d0: dist, t0: now };
  }
  const tx = -ny * det.s, ty = nx * det.s;
  // hug the bubble's surface: push out when inside it, drift in when outside
  const k = Math.max(-0.6, Math.min(0.9, (F - BUBBLE_EDGE) * 1.5));
  let vx = tx + nx * k, vy = ty + ny * k;
  // if the goal is no longer through the obstacle, lean toward it as well
  if (into < 0.3) { vx += ux * 0.5; vy += uy * 0.5; }
  const vl = Math.hypot(vx, vy) || 1;
  return [vx / vl, vy / vl, det];
}
