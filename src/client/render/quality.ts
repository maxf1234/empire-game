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
  private acc = 0; private frames = 0; private goodFor = 0; private raised = 0; private raisedAt = -1e9; private cost = 0; private since = performance.now();
  /** frames per second over the last second (shown on screen) */
  fps = 60;
  /** the browser draws without the graphics card (hardware acceleration off or unavailable) */
  software = false;
  private fAcc = 0; private fN = 0;

  constructor() {
    try { const m = localStorage.getItem('gfx') as GfxMode | null; if (m && ORDER.includes(m)) this.mode = m; } catch { /* storage blocked */ }
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.software = this.softwareRendering();
    // drawing without a graphics card: start Auto straight at Low
    this.level = this.mode === 'auto' ? (this.software ? 0 : touch ? 1 : 2) : LEVEL[this.mode];
  }

  /** Start judging speed afresh (e.g. on entering the realm, while the map is still loading). */
  warmup() { this.since = performance.now(); this.acc = 0; this.frames = 0; this.cost = 0; }

  /** Next mode in the cycle Auto → High → Medium → Low. */
  cycle(): GfxMode {
    this.set(ORDER[(ORDER.indexOf(this.mode) + 1) % ORDER.length]);
    return this.mode;
  }

  set(m: GfxMode) {
    this.mode = m;
    try { localStorage.setItem('gfx', m); } catch { /* storage blocked */ }
    this.goodFor = 0; this.acc = 0; this.frames = 0; this.cost = 0; this.raised = 0; this.since = performance.now();
    if (m !== 'auto') this.apply(LEVEL[m]);
  }

  private apply(l: number) {
    if (l === this.level) return;
    this.level = l;
    this.onChange?.();
  }

  /**
   * Feed each drawn frame: seconds since the previous drawn frame, and how long drawing took (ms).
   * In Auto, drops a level below ~40 fps; from Low (capped at 30 fps) it judges by the drawing time instead.
   */
  frame(dt: number, cost: number) {
    if (dt > 0.5) return;   // ignore hitches from a hidden tab
    this.fAcc += dt; this.fN++;
    if (this.fAcc >= 1) { this.fps = this.fN / this.fAcc; this.fAcc = 0; this.fN = 0; }
    if (this.mode !== 'auto') return;
    if (performance.now() - this.since < 6000) return;   // the first seconds load the map: don't judge them
    this.acc += dt; this.frames++; this.cost += cost;
    if (this.acc < 2) return;
    const fps = this.frames / this.acc, avgCost = this.cost / this.frames;
    this.acc = 0; this.frames = 0; this.cost = 0;
    if (this.level > 0 && fps < 40) {
      // a level we just tried again was too slow after all: stay below it from now on
      if (performance.now() - this.raisedAt < 8000) this.raised = 99;
      this.apply(this.level - 1); this.goodFor = 0; return;
    }
    // plenty of headroom for a long while: try one step back up (at most twice, so it never flickers)
    const good = this.level === 0 ? avgCost < 8 : fps > 57;
    this.goodFor = good ? this.goodFor + 2 : 0;
    if (this.goodFor >= 20 && this.level < 2 && this.raised < 2) { this.raised++; this.raisedAt = performance.now(); this.goodFor = 0; this.apply(this.level + 1); }
  }

  /** On Low, draw at most 30 frames a second, so a weak device keeps time to read the server's updates. */
  private lastDraw = 0;
  shouldDraw(now: number): boolean {
    if (this.level > 0) { this.lastDraw = now; return true; }
    if (now - this.lastDraw < 1000 / 30 - 3) return false;
    this.lastDraw = now;
    return true;
  }

  /** Is the browser drawing without the graphics card (hardware acceleration off or blocked)? */
  softwareRendering(): boolean {
    try {
      const gl = document.createElement('canvas').getContext('webgl');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const r = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /swiftshader|llvmpipe|software|microsoft basic render/i.test(r);
    } catch { return false; }
  }

  /** Canvas pixels per CSS pixel. */
  pixelRatio(): number {
    const dpr = window.devicePixelRatio || 1;
    return this.level === 2 ? Math.min(dpr, 1.5) : this.level === 1 ? 1 : 0.7;
  }
}

export const gfx = new Quality();
