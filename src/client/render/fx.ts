// Particles, floating text, screen shake, transient light sources and decals.
export interface Particle {
  x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number;
  size: number; grow: number; color: string; kind: 0 | 1 | 2 | 3; // 0 dot, 1 glow (additive), 2 smoke, 3 debris
  drag: number; grav: number;
}
export interface FloatText { x: number; y: number; text: string; color: string; life: number; max: number; size: number; vy: number }
export interface Light { x: number; y: number; r: number; life: number; max: number; color: string; intensity: number }
export interface Ring { x: number; y: number; r0: number; r1: number; life: number; max: number; color: string; width: number }
export interface Bolt { pts: number[]; life: number; max: number }
export interface Warn { x: number; y: number; r: number; life: number; max: number }

export class FX {
  parts: Particle[] = [];
  texts: FloatText[] = [];
  lights: Light[] = [];
  rings: Ring[] = [];
  bolts: Bolt[] = [];
  warns: Warn[] = [];
  scorch: { x: number; y: number; r: number; life: number }[] = [];
  shake = 0;

  spawn(p: Partial<Particle> & { x: number; y: number }) {
    if (this.parts.length > 2500) return;
    this.parts.push({ z: 0, vx: 0, vy: 0, vz: 0, life: 1, max: 1, size: 3, grow: 0, color: '#fff', kind: 0, drag: 0.98, grav: 0, ...p } as Particle);
  }

  burst(x: number, y: number, n: number, color: string, speed: number, opts: Partial<Particle> = {}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.3 + Math.random() * 0.7);
      const life = (opts.max || 0.6) * (0.6 + Math.random() * 0.6);
      this.spawn({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.7, vz: (opts.vz ?? 0) * (0.5 + Math.random()), color, life, max: life, ...opts, });
    }
  }

  text(x: number, y: number, text: string, color: string, size = 14) {
    this.texts.push({ x: x + (Math.random() - 0.5) * 14, y, text, color, life: 1.1, max: 1.1, size, vy: -38 });
  }

  light(x: number, y: number, r: number, life: number, color = '255,180,80', intensity = 1) {
    this.lights.push({ x, y, r, life, max: life, color, intensity });
  }

  ring(x: number, y: number, r0: number, r1: number, life: number, color: string, width = 3) {
    this.rings.push({ x, y, r0, r1, life, max: life, color, width });
  }

  explosion(x: number, y: number, r: number, style: number) {
    const palettes = [
      ['#fff2a0', '#ffb030', '#ff5010'], ['#ffe0a0', '#ff9030', '#606060'], ['#fff', '#ffb040', '#ff3000'],
      ['#e0f8ff', '#80d8ff', '#40a0ff'], ['#fff2a0', '#ff8020', '#404040'], ['#f8e8ff', '#c080ff', '#7030ff'],
      ['#f0e0ff', '#b080ff', '#6040ff'], ['#d8d0c0', '#a09080', '#605850'],
    ];
    const pal = palettes[style] || palettes[0];
    const big = r / 70;
    this.burst(x, y, Math.min(60, 14 + r / 3), pal[0], r * 3.2, { kind: 1, size: 5 * big + 3, grow: -4, max: 0.45 });
    this.burst(x, y, Math.min(50, 10 + r / 4), pal[1], r * 2.4, { kind: 1, size: 7 * big + 2, grow: -6, max: 0.7 });
    if (style !== 3) this.burst(x, y, Math.min(40, 8 + r / 5), 'rgba(60,55,50,0.6)', r * 1.2, { kind: 2, size: 10 * big + 6, grow: 20, max: 1.6, drag: 0.94, grav: -12 });
    if (style === 1 || style === 2 || style === 4 || style === 7) this.burst(x, y, 12, '#3a3028', r * 3, { kind: 3, size: 3, vz: 160, grav: 420, max: 1.1 });
    if (style === 3) this.burst(x, y, 30, '#e8faff', r * 2.5, { kind: 0, size: 2.5, max: 0.9 });
    const lc = style === 3 ? '140,210,255' : style === 5 || style === 6 ? '190,130,255' : '255,170,70';
    this.light(x, y, r * 3.2, 0.5, lc, 1.4);
    this.ring(x, y, r * 0.2, r * 1.1, 0.35, style === 3 ? 'rgba(200,240,255,0.8)' : 'rgba(255,220,160,0.7)', 4);
    if (style !== 3 && style !== 6) this.scorch.push({ x, y, r: r * 0.6, life: 25 });
    this.shake = Math.min(18, this.shake + r / 12);
  }

  update(dt: number) {
    const ps = this.parts;
    let w = 0;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= p.drag; p.vy *= p.drag;
      p.z += p.vz * dt; p.vz -= p.grav * dt;
      if (p.z < 0 && p.grav > 0) { p.z = 0; p.vz *= -0.3; p.vx *= 0.6; p.vy *= 0.6; }
      p.size = Math.max(0.3, p.size + p.grow * dt);
      ps[w++] = p;
    }
    ps.length = w;
    this.texts = this.texts.filter(t => { t.life -= dt; t.y += t.vy * dt; t.vy *= 0.96; return t.life > 0; });
    this.lights = this.lights.filter(l => (l.life -= dt) > 0);
    this.rings = this.rings.filter(r => (r.life -= dt) > 0);
    this.bolts = this.bolts.filter(b => (b.life -= dt) > 0);
    this.warns = this.warns.filter(b => (b.life -= dt) > 0);
    this.scorch = this.scorch.filter(s => (s.life -= dt) > 0);
    this.shake *= Math.pow(0.02, dt);
    if (this.shake < 0.1) this.shake = 0;
  }

  drawGround(ctx: CanvasRenderingContext2D) {
    for (const s of this.scorch) {
      const a = Math.min(1, s.life / 5) * 0.35;
      const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r);
      g.addColorStop(0, `rgba(20,15,10,${a})`); g.addColorStop(1, 'rgba(20,15,10,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(s.x, s.y, s.r, s.r * 0.75, 0, 0, Math.PI * 2); ctx.fill();
    }
    for (const w of this.warns) {
      const k = 1 - w.life / w.max;
      const pulse = 0.5 + 0.5 * Math.sin(k * 30);
      ctx.strokeStyle = `rgba(255,60,30,${0.5 + pulse * 0.4})`;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(w.x, w.y, w.r, w.r * 0.8, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = `rgba(255,60,30,${0.12 + k * 0.2})`;
      ctx.beginPath(); ctx.ellipse(w.x, w.y, w.r * k, w.r * 0.8 * k, 0, 0, Math.PI * 2); ctx.fill();
    }
  }

  draw(ctx: CanvasRenderingContext2D) {
    for (const r of this.rings) {
      const k = 1 - r.life / r.max;
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = 1 - k;
      ctx.lineWidth = r.width * (1 - k * 0.5);
      ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r0 + (r.r1 - r.r0) * k, (r.r0 + (r.r1 - r.r0) * k) * 0.8, 0, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // smoke & debris (normal blending)
    for (const p of this.parts) {
      if (p.kind === 1) continue;
      const a = Math.min(1, p.life / p.max * 1.5);
      ctx.globalAlpha = p.kind === 2 ? a * 0.55 : a;
      ctx.fillStyle = p.color;
      if (p.kind === 3) ctx.fillRect(p.x - p.size / 2, p.y - p.z - p.size / 2, p.size, p.size);
      else { ctx.beginPath(); ctx.arc(p.x, p.y - p.z, p.size, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
    // glowing particles (additive)
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.parts) {
      if (p.kind !== 1) continue;
      const a = Math.min(1, p.life / p.max * 1.4);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y - p.z, p.size, 0, Math.PI * 2); ctx.fill();
    }
    for (const b of this.bolts) {
      const a = b.life / b.max;
      for (const [w, c] of [[7, `rgba(140,100,255,${a * 0.5})`], [2.5, `rgba(240,230,255,${a})`]] as [number, string][]) {
        ctx.strokeStyle = c; ctx.lineWidth = w;
        ctx.beginPath();
        for (let i = 0; i + 3 < b.pts.length; i += 2) {
          const x0 = b.pts[i], y0 = b.pts[i + 1], x1 = b.pts[i + 2], y1 = b.pts[i + 3];
          ctx.moveTo(x0, y0);
          const segs = 6;
          for (let s = 1; s <= segs; s++) {
            const k = s / segs;
            const j = s === segs ? 0 : (Math.random() - 0.5) * 18;
            ctx.lineTo(x0 + (x1 - x0) * k + j, y0 + (y1 - y0) * k + j);
          }
        }
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  drawTexts(ctx: CanvasRenderingContext2D) {
    ctx.textAlign = 'center';
    for (const t of this.texts) {
      const k = t.life / t.max;
      ctx.globalAlpha = Math.min(1, k * 2);
      const s = t.size * (k > 0.85 ? 1 + (k - 0.85) * 3 : 1);
      ctx.font = `bold ${s}px Georgia, serif`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }
}

export const fx = new FX();
