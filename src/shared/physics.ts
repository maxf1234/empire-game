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
