// Atmosphere: sun-cast shadows, cloud shadows, weather (rain, storms, lightning),
// god rays, time-of-day colour grading and water sparkles. Everything is derived from
// server time, so every player sees the same sun and the same storms.
import { gfx } from './quality';
import { DAY_LENGTH } from '../../shared/constants';
import { valueNoise, hash2, smoothstep } from '../../shared/noise';

export interface Sun {
  /** shadow offset per pixel of height (screen x / y) */
  sx: number; sy: number;
  /** 0..1 opacity of cast shadows */
  alpha: number;
  /** 0 sunrise .. 0.5 noon .. 1 sunset; -1 at night */
  k: number;
  /** how low the sun is (0 noon .. 1 horizon) */
  low: number;
}

/** The day phase p is 0..1 (see nightAmount): the sun is up roughly from p = 0.95 to p = 0.56. */
export function sunAt(t: number): Sun {
  const p = ((t % DAY_LENGTH) + DAY_LENGTH) % DAY_LENGTH / DAY_LENGTH;
  const RISE = 0.94, SPAN = 0.62;
  let k = (p - RISE + 1) % 1 / SPAN;
  if (k > 1) {
    // moonlight: faint, short shadows from a moon crossing the night sky
    const m = ((p - (RISE + SPAN - 1)) / (1 - SPAN)) % 1;
    const a = Math.PI * m;
    return { sx: -Math.cos(a) * 0.5, sy: -0.22, alpha: 0.1 * Math.sin(a), k: -1, low: 1 - Math.sin(a) };
  }
  const a = Math.PI * k;
  const elev = Math.sin(a);                      // 0 at the horizon, 1 at noon
  const len = 0.35 + 1.25 * (1 - elev);          // long shadows when the sun is low
  const fade = smoothstep(0, 0.06, k) * smoothstep(1, 0.94, k);
  return { sx: -Math.cos(a) * len, sy: -0.28 * len - 0.08, alpha: 0.34 * fade, k, low: 1 - elev };
}

/** Weather shared by everyone: 0 = clear, 1 = heavy storm. About a fifth of the time it rains. */
export function rainAt(t: number): number {
  const n = valueNoise(t / 420, 3.7, 9001) * 0.7 + valueNoise(t / 130, 8.1, 9002) * 0.3;
  return smoothstep(0.6, 0.78, n);
}

const silCache = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
/** A black silhouette of a sprite, used to cast its shadow. */
export function silhouette(spr: HTMLCanvasElement): HTMLCanvasElement {
  let s = silCache.get(spr);
  if (s) return s;
  s = document.createElement('canvas');
  s.width = spr.width; s.height = spr.height;
  const c = s.getContext('2d')!;
  c.drawImage(spr, 0, 0);
  c.globalCompositeOperation = 'source-in';
  c.fillStyle = '#000';
  c.fillRect(0, 0, s.width, s.height);
  silCache.set(spr, s);
  return s;
}

interface Drop { x: number; y: number; l: number; v: number }

export class Atmosphere {
  sun: Sun = sunAt(0);
  rain = 0;
  /** shadows are painted opaque here at half resolution, then laid over the ground at sun.alpha */
  shadow: HTMLCanvasElement;
  sctx: CanvasRenderingContext2D;
  private darkCloud: HTMLCanvasElement | null = null;
  private drops: Drop[] = [];
  private flash = 0;
  private bolt: { pts: number[]; life: number } | null = null;
  private nextStrike = 0;
  private W = 0; private H = 0;

  constructor() {
    this.shadow = document.createElement('canvas');
    this.sctx = this.shadow.getContext('2d')!;
  }

  resize(W: number, H: number) {
    this.W = W; this.H = H;
    this.shadow.width = Math.ceil(W / 2);
    this.shadow.height = Math.ceil(H / 2);
  }

  update(serverTime: number, dt: number) {
    // debugging aid: window.__sky = { t: <seconds into the day>, rain: 0..1 } previews any time and weather
    const dbg = (globalThis as { __sky?: { t?: number; rain?: number } }).__sky;
    this.sun = sunAt(dbg?.t ?? serverTime);
    this.rain = dbg?.rain ?? rainAt(serverTime);
    this.flash = Math.max(0, this.flash - dt * 2.5);
    if (this.bolt) { this.bolt.life -= dt; if (this.bolt.life <= 0) this.bolt = null; }
    // storms: lightning
    if (this.rain > 0.85 && performance.now() > this.nextStrike) {
      this.nextStrike = performance.now() + 4000 + Math.random() * 9000;
      this.flash = 1;
      const pts: number[] = [];
      let x = this.W * (0.15 + Math.random() * 0.7), y = -10;
      while (y < this.H * (0.35 + Math.random() * 0.3)) { pts.push(x, y); x += (Math.random() - 0.5) * 60; y += 20 + Math.random() * 30; }
      this.bolt = { pts, life: 0.25 };
    }
    // rain drops live in screen space
    const want = Math.floor(this.rain * this.W * this.H / 2600 * (gfx.level === 2 ? 1 : gfx.level === 1 ? 0.6 : 0.3));
    while (this.drops.length < want) this.drops.push(this.newDrop(true));
    if (this.drops.length > want) this.drops.length = want;
    const wind = 120 + this.rain * 160;
    for (const d of this.drops) {
      d.y += d.v * dt; d.x += wind * dt * (d.v / 900);
      if (d.y > this.H + 20 || d.x > this.W + 40) Object.assign(d, this.newDrop(false));
    }
  }

  private newDrop(anywhere: boolean): Drop {
    return { x: Math.random() * (this.W + 200) - 200, y: anywhere ? Math.random() * this.H : -20 - Math.random() * 60, l: 10 + Math.random() * 14, v: 700 + Math.random() * 500 };
  }

  /** Begin a frame of cast shadows; `set` maps world to the half-resolution shadow canvas. */
  beginShadows(camX: number, camY: number, z: number) {
    const c = this.sctx, s = 0.5 * z;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.shadow.width, this.shadow.height);
    c.setTransform(s, 0, 0, s, (this.W / 2 - camX * z) * 0.5, (this.H / 2 - camY * z) * 0.5);
    c.fillStyle = '#000';
  }

  /** Shadow of a sprite standing on the ground line (baseX, baseY); (ox, oy) is where the sprite's top-left is drawn relative to that point. */
  castSprite(spr: HTMLCanvasElement, baseX: number, baseY: number, ox: number, oy: number, scale = 1, sway = 0) {
    if (this.sun.alpha < 0.01 || gfx.level === 0) return;
    const c = this.sctx;
    c.save();
    c.translate(baseX, baseY);
    // points above the ground line (negative y) slide along the sun direction
    c.transform(scale, 0, -this.sun.sx * scale + sway * scale, -this.sun.sy * scale, 0, 0);
    c.drawImage(silhouette(spr), ox, oy);
    c.restore();
  }

  /** Shadow of a small upright figure (player, soldier, monster) of the given height. */
  castFigure(x: number, y: number, r: number, h: number) {
    if (this.sun.alpha < 0.01 || gfx.level === 0) return;
    const c = this.sctx;
    const dx = this.sun.sx * h * 0.5, dy = this.sun.sy * h * 0.5;
    c.beginPath();
    c.ellipse(x + dx, y + dy, r + Math.abs(this.sun.sx) * h * 0.35, r * 0.55, Math.atan2(dy, dx || 0.001) * 0.25, 0, Math.PI * 2);
    c.fill();
  }

  /** Lay the shadow layer over the ground (screen space). */
  compositeShadows(ctx: CanvasRenderingContext2D) {
    const a = this.sun.alpha * (1 - 0.7 * this.rain);
    if (a < 0.01 || gfx.level === 0) return;
    ctx.globalAlpha = a;
    ctx.drawImage(this.shadow, 0, 0, this.W, this.H);
    ctx.globalAlpha = 1;
  }

  /** Soft shadows of the clouds sliding over the land (world space). */
  drawCloudShadows(ctx: CanvasRenderingContext2D, cloud: HTMLCanvasElement, x0: number, y0: number, x1: number, y1: number, time: number, day: number) {
    if (day < 0.1 || gfx.level < 2) return;
    if (!this.darkCloud) {
      const d = document.createElement('canvas');
      d.width = cloud.width; d.height = cloud.height;
      const c = d.getContext('2d')!;
      c.drawImage(cloud, 0, 0);
      c.globalCompositeOperation = 'source-in';
      c.fillStyle = '#0a1420';
      c.fillRect(0, 0, d.width, d.height);
      this.darkCloud = d;
    }
    const span = 2600, off = time * 14;
    // clouds float high above: their shadows land offset along the sun direction
    const shx = this.sun.k >= 0 ? this.sun.sx * 220 : 0, shy = this.sun.k >= 0 ? this.sun.sy * 220 + 160 : 160;
    ctx.globalAlpha = (0.16 + 0.12 * this.rain) * day;
    for (let i = 0; i < 6; i++) {
      const bx = hash2(i, 1, 99) * span + shx, by = hash2(i, 2, 99) * span + shy;
      const s = 1.2 + hash2(i, 3, 99) * 1.4;
      const gx0 = Math.floor((x0 - bx - off) / span) * span + bx + off;
      const gy0 = Math.floor((y0 - by - off * 0.4) / span) * span + by + off * 0.4;
      for (let gx = gx0 - span; gx < x1 + 100; gx += span)
        for (let gy = gy0 - span; gy < y1 + 100; gy += span)
          if (gx + 420 * s > x0 && gy + 260 * s > y0) ctx.drawImage(this.darkCloud, gx, gy, 420 * s, 260 * s);
    }
    ctx.globalAlpha = 1;
  }

  /** Twinkling sun glints on open water (world space). `isWater(tx, ty)` tests a tile. */
  drawWaterSparkles(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, tile: number, time: number, day: number, isWater: (tx: number, ty: number) => boolean) {
    if (day < 0.3 || gfx.level === 0) return;
    const a = day * (1 - this.rain) * 0.9;
    if (a < 0.05) return;
    const tx0 = Math.floor(x0 / tile), tx1 = Math.ceil(x1 / tile), ty0 = Math.floor(y0 / tile), ty1 = Math.ceil(y1 / tile);
    if ((tx1 - tx0) * (ty1 - ty0) > 6000) return;   // zoomed far out: skip
    ctx.fillStyle = '#ffffff';
    for (let ty = ty0; ty <= ty1; ty++)
      for (let tx = tx0; tx <= tx1; tx++) {
        const h = hash2(tx, ty, 777);
        if (h > 0.22) continue;
        const ph = (time * (0.6 + h * 2) + h * 13) % 1;          // each glint pulses on its own beat
        if (ph > 0.35) continue;
        if (!isWater(tx, ty)) continue;
        const k = Math.sin(ph / 0.35 * Math.PI) * a;
        const x = (tx + hash2(tx, ty, 778)) * tile, y = (ty + hash2(tx, ty, 779)) * tile;
        const s = 1 + 2.2 * k;
        ctx.globalAlpha = k;
        ctx.fillRect(x - s, y - 0.5, s * 2, 1);
        ctx.fillRect(x - 0.5, y - s * 0.6, 1, s * 1.2);
      }
    ctx.globalAlpha = 1;
  }

  /** Colour grading, rain veil, god rays and lightning (screen space, after the world). */
  drawSky(ctx: CanvasRenderingContext2D, time: number, night: number) {
    const W = this.W, H = this.H, s = this.sun, r = this.rain;
    // time-of-day grade: rosy dawn, warm noon, cooler late afternoon
    if (s.k >= 0 && gfx.level > 0) {
      const dawn = smoothstep(0.25, 0, s.k), noon = 1 - Math.abs(s.k - 0.5) * 2;
      ctx.globalCompositeOperation = 'soft-light';
      if (dawn > 0.01) { ctx.fillStyle = `rgba(255,150,170,${0.35 * dawn})`; ctx.fillRect(0, 0, W, H); }
      if (noon > 0.01) { ctx.fillStyle = `rgba(255,230,170,${0.22 * noon * (1 - r)})`; ctx.fillRect(0, 0, W, H); }
    }
    // rain: wash the colours out and darken
    if (r > 0.01 && gfx.level === 0) {
      // cheap version: a plain grey-blue veil
      ctx.fillStyle = `rgba(70,80,100,${0.35 * r})`;
      ctx.fillRect(0, 0, W, H);
    } else if (r > 0.01) {
      if (gfx.level === 2) {
        ctx.globalCompositeOperation = 'saturation';
        ctx.fillStyle = `rgba(128,128,128,${0.45 * r})`;
        ctx.fillRect(0, 0, W, H);
      }
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = `rgba(${Math.round(255 - 110 * r)},${Math.round(255 - 95 * r)},${Math.round(255 - 70 * r)},1)`;
      ctx.fillRect(0, 0, W, H);
    }
    // god rays when the sun is low and the sky is clear
    if (s.k >= 0 && s.low > 0.55 && r < 0.4 && gfx.level === 2) {
      const k = smoothstep(0.55, 0.9, s.low) * (1 - r / 0.4) * (1 - night);
      ctx.globalCompositeOperation = 'screen';
      const ang = Math.atan2(-s.sy, -s.sx);                      // rays come from the sun
      const cx = W / 2 - Math.cos(ang) * W, cy = H / 2 - Math.sin(ang) * H;
      for (let i = 0; i < 7; i++) {
        const spread = (i - 3) * 0.075 + Math.sin(time * 0.13 + i * 1.7) * 0.02;
        const a2 = ang + spread, len = Math.hypot(W, H) * 1.6;
        const wid = 0.018 + hash2(i, 5, 31) * 0.03;
        const g = ctx.createLinearGradient(cx, cy, cx + Math.cos(a2) * len, cy + Math.sin(a2) * len);
        const tint = s.k < 0.5 ? '255,200,150' : '255,170,90';
        const al = k * (0.1 + 0.06 * Math.sin(time * 0.4 + i * 2.1));
        g.addColorStop(0, `rgba(${tint},${al})`); g.addColorStop(0.6, `rgba(${tint},${al * 0.4})`); g.addColorStop(1, `rgba(${tint},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a2 - wid) * len, cy + Math.sin(a2 - wid) * len);
        ctx.lineTo(cx + Math.cos(a2 + wid) * len, cy + Math.sin(a2 + wid) * len);
        ctx.closePath(); ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    // falling rain
    if (this.drops.length) {
      ctx.strokeStyle = `rgba(200,215,240,${0.25 + 0.25 * r})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const slant = (120 + r * 160) / 900;
      for (const d of this.drops) { ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - d.l * slant, d.y - d.l); }
      ctx.stroke();
    }
    // lightning
    if (this.bolt) {
      const p = this.bolt.pts;
      ctx.lineCap = 'round';
      for (const [w, col] of [[6, 'rgba(160,180,255,0.35)'], [2, 'rgba(240,245,255,0.95)']] as [number, string][]) {
        ctx.strokeStyle = col; ctx.lineWidth = w;
        ctx.beginPath(); ctx.moveTo(p[0], p[1]);
        for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
        ctx.stroke();
      }
    }
    if (this.flash > 0.01) {
      ctx.fillStyle = `rgba(220,230,255,${0.45 * this.flash * this.flash})`;
      ctx.fillRect(0, 0, W, H);
    }
  }
}
