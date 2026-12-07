// Uniform-grid spatial hash for moving entities; rebuilt each tick.
export class SpatialHash<T extends { x: number; y: number }> {
  private cells = new Map<number, T[]>();
  constructor(private size = 128) {}
  private key(cx: number, cy: number) { return (cx + 32768) * 65536 + (cy + 32768); }
  clear() { this.cells.clear(); }
  insert(e: T) {
    const k = this.key(Math.floor(e.x / this.size), Math.floor(e.y / this.size));
    let c = this.cells.get(k);
    if (!c) { c = []; this.cells.set(k, c); }
    c.push(e);
  }
  queryRect(x0: number, y0: number, x1: number, y1: number, out: T[] = []): T[] {
    const cx0 = Math.floor(x0 / this.size), cx1 = Math.floor(x1 / this.size);
    const cy0 = Math.floor(y0 / this.size), cy1 = Math.floor(y1 / this.size);
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) {
        const c = this.cells.get(this.key(cx, cy));
        if (!c) continue;
        for (const e of c) if (e.x >= x0 && e.x <= x1 && e.y >= y0 && e.y <= y1) out.push(e);
      }
    return out;
  }
  query(x: number, y: number, r: number, out: T[] = []): T[] {
    const res = this.queryRect(x - r, y - r, x + r, y + r, out);
    const r2 = r * r;
    let w = 0;
    for (let i = 0; i < res.length; i++) {
      const e = res[i];
      const dx = e.x - x, dy = e.y - y;
      if (dx * dx + dy * dy <= r2) res[w++] = e;
    }
    res.length = w;
    return res;
  }
}
