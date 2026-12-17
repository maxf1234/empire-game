// Graphics quality: High, Medium or Low, or Auto, which steps down when the frame rate drops.
export type GfxMode = 'auto' | 'high' | 'medium' | 'low';
export const GFX_LABEL: Record<GfxMode, string> = { auto: 'Auto', high: 'High', medium: 'Medium', low: 'Low' };
const ORDER: GfxMode[] = ['auto', 'high', 'medium', 'low'];
const LEVEL: Record<Exclude<GfxMode, 'auto'>, number> = { low: 0, medium: 1, high: 2 };

class Quality {
  mode: GfxMode = 'auto';
  /** 2 = high, 1 = medium, 0 = low */
  level = 2;
  /** called when the level changes (the renderer resizes its canvases) */
  onChange: (() => void) | null = null;
  private acc = 0; private frames = 0; private goodFor = 0; private raised = 0; private raisedAt = -1e9;
  /** frames per second over the last second (shown on screen) */
  fps = 60;
  private fAcc = 0; private fN = 0;

  constructor() {
    try { const m = localStorage.getItem('gfx') as GfxMode | null; if (m && ORDER.includes(m)) this.mode = m; } catch { /* storage blocked */ }
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.level = this.mode === 'auto' ? (touch ? 1 : 2) : LEVEL[this.mode];
  }

  /** Next mode in the cycle Auto → High → Medium → Low. */
  cycle(): GfxMode {
    this.set(ORDER[(ORDER.indexOf(this.mode) + 1) % ORDER.length]);
    return this.mode;
  }

  set(m: GfxMode) {
    this.mode = m;
    try { localStorage.setItem('gfx', m); } catch { /* storage blocked */ }
    this.goodFor = 0; this.acc = 0; this.frames = 0; this.raised = 0;
    if (m !== 'auto') this.apply(LEVEL[m]);
  }

  private apply(l: number) {
    if (l === this.level) return;
    this.level = l;
    this.onChange?.();
  }

  /** Feed one frame's duration (seconds). In Auto, drops a level when the game runs below ~40 fps. */
  frame(dt: number) {
    if (dt > 0.5) return;   // ignore hitches from a hidden tab
    this.fAcc += dt; this.fN++;
    if (this.fAcc >= 1) { this.fps = this.fN / this.fAcc; this.fAcc = 0; this.fN = 0; }
    if (this.mode !== 'auto') return;   // ignore hitches from a hidden tab
    this.acc += dt; this.frames++;
    if (this.acc < 2) return;
    const fps = this.frames / this.acc;
    this.acc = 0; this.frames = 0;
    if (fps < 40 && this.level > 0) {
      // a level we just tried again was too slow after all: stay below it from now on
      if (performance.now() - this.raisedAt < 8000) this.raised = 99;
      this.apply(this.level - 1); this.goodFor = 0; return;
    }
    // smooth for a long while: try one step back up (at most twice, so it never flickers between levels)
    this.goodFor = fps > 57 ? this.goodFor + 2 : 0;
    if (this.goodFor >= 20 && this.level < 2 && this.raised < 2) { this.raised++; this.raisedAt = performance.now(); this.goodFor = 0; this.apply(this.level + 1); }
  }

  /** Canvas pixels per CSS pixel. */
  pixelRatio(): number {
    const dpr = window.devicePixelRatio || 1;
    return this.level === 2 ? Math.min(dpr, 1.5) : this.level === 1 ? 1 : 0.7;
  }
}

export const gfx = new Quality();
