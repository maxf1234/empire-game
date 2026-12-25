// Procedurally painted sprites. Static parts are cached into offscreen canvases.
import { TILE } from '../../shared/constants';

// ------------------------------------------------------------------ color utils
export function hexToRgb(h: string): [number, number, number] {
  if (!h.startsWith('#')) { const m = h.match(/[\d.]+/g) || ['0', '0', '0']; return [+m[0], +m[1], +m[2]]; }
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgb(r: number, g: number, b: number, a = 1) {
  return a >= 1 ? `rgb(${r | 0},${g | 0},${b | 0})` : `rgba(${r | 0},${g | 0},${b | 0},${a})`;
}
export function shade(h: string, amt: number): string {
  const [r, g, b] = hexToRgb(h);
  if (amt >= 0) return rgb(r + (255 - r) * amt, g + (255 - g) * amt, b + (255 - b) * amt);
  return rgb(r * (1 + amt), g * (1 + amt), b * (1 + amt));
}
export function mix(a: string, b: string, t: number): string {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgb(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}
function toHex(c: string): string {
  if (c.startsWith('#')) return c;
  const m = c.match(/\d+/g)!;
  return '#' + m.slice(0, 3).map(v => (+v).toString(16).padStart(2, '0')).join('');
}

let STONE = '#a29d92', STONE_D = '#736e66', WOOD = '#8b5a2b', WOOD_D = '#5a3a1c', ROOF = '#9c4a32';
/** The civilisation style being painted (see STYLES): palettes and shapes switch with it. */
let ST = 'medieval';
const PALETTES: Record<string, [string, string, string, string, string]> = {
  medieval: ['#a29d92', '#736e66', '#8b5a2b', '#5a3a1c', '#9c4a32'],
  egyptian: ['#dcc491', '#b0915c', '#cfae78', '#7a5a32', '#2f6fb0'],
  modern: ['#c3c7cc', '#6e757c', '#e2ddd3', '#454b52', '#3d4248'],
  eastern: ['#c2bbad', '#6f6a62', '#a8322a', '#3a2418', '#3b4b5c'],
};
function useStyle(s: string | undefined) {
  ST = s && PALETTES[s] ? s : 'medieval';
  [STONE, STONE_D, WOOD, WOOD_D, ROOF] = PALETTES[ST];
}

// ------------------------------------------------------------------ primitives
function shadowEllipse(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, a = 0.28) {
  ctx.fillStyle = `rgba(0,0,0,${a})`;
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
}

function bricks(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, col: string) {
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.strokeStyle = shade(col, -0.25);
  ctx.lineWidth = 1;
  if (ST === 'modern') {
    // concrete panels and glazing bands
    ctx.strokeStyle = shade(col, -0.18);
    for (let yy = y + 10; yy < y + h; yy += 12) { ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); ctx.stroke(); }
    for (let xx = x + 12; xx < x + w; xx += 12) { ctx.beginPath(); ctx.moveTo(xx, y); ctx.lineTo(xx, y + h); ctx.stroke(); }
    ctx.restore(); return;
  }
  const bh = ST === 'egyptian' ? 8 : 6, bw = ST === 'egyptian' ? 16 : 10;
  for (let r = 0, yy = y; yy < y + h; r++, yy += bh) {
    ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); ctx.stroke();
    for (let xx = x + (r % 2 ? bw / 2 : 0); xx < x + w; xx += bw) { ctx.beginPath(); ctx.moveTo(xx, yy); ctx.lineTo(xx, yy + bh); ctx.stroke(); }
  }
  ctx.restore();
}

function planks(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, col: string, vertical = true) {
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.strokeStyle = shade(col, -0.3);
  ctx.lineWidth = 1;
  if (ST === 'modern') { vertical = false; ctx.strokeStyle = shade(col, -0.12); }
  if (ST === 'egyptian') { ctx.restore(); bricks(ctx, x, y, w, h, col); return; }
  if (vertical) for (let xx = x + 4; xx < x + w; xx += 5) { ctx.beginPath(); ctx.moveTo(xx, y); ctx.lineTo(xx, y + h); ctx.stroke(); }
  else for (let yy = y + 4; yy < y + h; yy += 5) { ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); ctx.stroke(); }
  ctx.restore();
}

/** A 3/4-view block: footprint (x,y,w,d) raised by hgt. */
function block(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, d: number, hgt: number, top: string, front: string, tex: 'brick' | 'plank' | 'none' = 'brick') {
  ctx.fillStyle = front;
  ctx.fillRect(x, y + d - hgt, w, hgt);
  if (tex === 'brick') bricks(ctx, x, y + d - hgt, w, hgt, front);
  else if (tex === 'plank') planks(ctx, x, y + d - hgt, w, hgt, front);
  // side shading
  const g = ctx.createLinearGradient(x, 0, x + w, 0);
  g.addColorStop(0, 'rgba(255,255,255,0.08)'); g.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = g; ctx.fillRect(x, y + d - hgt, w, hgt);
  ctx.fillStyle = top;
  ctx.fillRect(x, y - hgt, w, d);
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y - hgt + 0.5, w - 1, d + hgt - 1);
  ctx.beginPath(); ctx.moveTo(x, y + d - hgt + 0.5); ctx.lineTo(x + w, y + d - hgt + 0.5); ctx.stroke();
}

function gableRoof(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, d: number, hgt: number, col: string, overhang = 3) {
  if (ST === 'egyptian' || ST === 'modern') return flatRoof(ctx, x, y, w, d, hgt, col);
  if (ST === 'eastern') return curvedRoof(ctx, x, y, w, d, hgt, col, overhang);
  const top = y - hgt - overhang, bot = y + d - hgt + overhang;
  const mid = top + (bot - top) * 0.45;
  const x0 = x - overhang, x1 = x + w + overhang;
  ctx.fillStyle = shade(col, 0.12);
  ctx.beginPath(); ctx.moveTo(x0, top + 4); ctx.lineTo(x1, top + 4); ctx.lineTo(x1, mid); ctx.lineTo(x0, mid); ctx.closePath(); ctx.fill();
  ctx.fillStyle = shade(col, -0.12);
  ctx.beginPath(); ctx.moveTo(x0, mid); ctx.lineTo(x1, mid); ctx.lineTo(x1, bot); ctx.lineTo(x0, bot); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = shade(col, -0.35); ctx.lineWidth = 1;
  for (let yy = top + 8; yy < bot; yy += 4) { ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.stroke(); }
  ctx.strokeStyle = shade(col, 0.35); ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x0, mid); ctx.lineTo(x1, mid); ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 1;
  ctx.strokeRect(x0 + 0.5, top + 4.5, x1 - x0 - 1, bot - top - 5);
}

/** Egyptian / modern: a flat roof. Egyptian gets a painted cornice, modern a parapet with plant on top. */
function flatRoof(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, d: number, hgt: number, col: string) {
  const ty = y - hgt;
  if (ST === 'egyptian') {
    ctx.fillStyle = '#eadbb2'; ctx.fillRect(x - 1, ty - 3, w + 2, d + 3);
    cornice(ctx, x - 2, y + d - hgt - 5, w + 4, col);
  } else {
    ctx.fillStyle = '#5d636b'; ctx.fillRect(x - 1, ty - 3, w + 2, d + 3);
    ctx.fillStyle = '#7b828a'; ctx.fillRect(x - 1, ty - 3, w + 2, 2); ctx.fillRect(x - 1, y + d - hgt - 2, w + 2, 2);
    // rooftop plant: an AC box and a strip of solar panels
    if (w > 22) {
      ctx.fillStyle = '#9aa1a8'; ctx.fillRect(x + 4, ty + 1, 7, 5); ctx.fillStyle = '#4a4f55'; ctx.beginPath(); ctx.arc(x + 7.5, ty + 3.5, 1.8, 0, 6.3); ctx.fill();
      ctx.fillStyle = '#23355a';
      for (let xx = x + 14; xx < x + w - 6; xx += 7) ctx.fillRect(xx, ty + 1, 6, Math.min(8, d - 2));
      ctx.fillStyle = mix(col, '#ffffff', 0.2); ctx.fillRect(x + 2, y + d - hgt - 5, Math.min(14, w - 4), 2);
    }
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(x - 0.5, ty - 2.5, w + 1, d + 2);
}

/** The painted Egyptian cavetto cornice: bands of lapis, gold and the owner's colour. */
function cornice(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, col: string) {
  ctx.fillStyle = '#c9a227'; ctx.fillRect(x, y, w, 5);
  for (let xx = x + 1, i = 0; xx < x + w - 1; xx += 3, i++) { ctx.fillStyle = i % 3 === 0 ? '#2f6fb0' : i % 3 === 1 ? '#f2e6c4' : col; ctx.fillRect(xx, y + 1, 2, 3); }
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x, y + 5, w, 1);
}

/** Eastern: a tiled roof whose eaves sweep upward at the corners. */
function curvedRoof(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, d: number, hgt: number, col: string, overhang = 3) {
  const o = overhang + 3;
  const top = y - hgt - overhang - 6, bot = y + d - hgt + overhang;
  const x0 = x - o, x1 = x + w + o;
  const roof = new Path2D();
  roof.moveTo(x0 - 4, bot - 8);
  roof.quadraticCurveTo(x0 + 4, bot - 1, x0 + 10, bot);
  roof.lineTo(x1 - 10, bot);
  roof.quadraticCurveTo(x1 - 4, bot - 1, x1 + 4, bot - 8);
  roof.quadraticCurveTo(x1 - 6, bot - 10, x + w - 4, top + 6);
  roof.lineTo(x + 4, top + 6);
  roof.quadraticCurveTo(x0 + 6, bot - 10, x0 - 4, bot - 8);
  roof.closePath();
  ctx.fillStyle = shade(col, -0.18); ctx.fill(roof);
  ctx.save(); ctx.clip(roof);
  ctx.strokeStyle = shade(col, -0.4); ctx.lineWidth = 1;
  for (let xx = x0; xx < x1; xx += 4) { ctx.beginPath(); ctx.moveTo(xx, top); ctx.lineTo(xx, bot); ctx.stroke(); }
  const g = ctx.createLinearGradient(0, top, 0, bot);
  g.addColorStop(0, 'rgba(255,255,255,0.18)'); g.addColorStop(1, 'rgba(0,0,0,0.2)');
  ctx.fillStyle = g; ctx.fillRect(x0 - 4, top, x1 - x0 + 8, bot - top);
  ctx.restore();
  ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 1; ctx.stroke(roof);
  // ridge with upturned ends
  ctx.strokeStyle = '#2a2a30'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(x + 3, top + 6.5); ctx.lineTo(x + w - 3, top + 6.5); ctx.stroke();
  ctx.fillStyle = '#c9a227'; ctx.fillRect(x + 1, top + 3, 3, 4); ctx.fillRect(x + w - 4, top + 3, 3, 4);
}

function crenellate(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, d: number, col: string) {
  if (ST === 'egyptian') {
    ctx.fillStyle = shade(col, 0.12); ctx.fillRect(x, y, w, d);
    cornice(ctx, x - 1, y + d - 3, w + 2, '#a8322a');
    return;
  }
  if (ST === 'modern') {
    ctx.fillStyle = '#5d636b'; ctx.fillRect(x + 1, y + 1, w - 2, d - 2);
    ctx.strokeStyle = '#d0d4d8'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y - 2.5, w - 1, d + 1);
    for (let xx = x + 3; xx < x + w; xx += 6) { ctx.beginPath(); ctx.moveTo(xx, y + d - 2); ctx.lineTo(xx, y + d + 1); ctx.stroke(); }
    return;
  }
  if (ST === 'eastern') {
    ctx.fillStyle = shade(col, -0.15); ctx.fillRect(x + 2, y + 2, w - 4, d - 4);
    ctx.fillStyle = '#3b4b5c'; ctx.fillRect(x - 2, y - 2, w + 4, 3); ctx.fillRect(x - 2, y + d - 2, w + 4, 3);
    ctx.fillStyle = '#f3efe6'; ctx.fillRect(x, y + d + 1, w, 2);
    return;
  }
  ctx.fillStyle = shade(col, -0.15);
  ctx.fillRect(x + 3, y + 3, w - 6, d - 6);
  ctx.fillStyle = shade(col, 0.1);
  for (let xx = x; xx < x + w - 2; xx += 7) { ctx.fillRect(xx, y - 3, 4, 4); ctx.fillRect(xx, y + d - 3, 4, 4); }
  for (let yy = y + 4; yy < y + d - 4; yy += 7) { ctx.fillRect(x - 1, yy, 4, 4); ctx.fillRect(x + w - 3, yy, 4, 4); }
}

function cylinder(ctx: CanvasRenderingContext2D, cx: number, baseY: number, r: number, hgt: number, col: string, tex = true) {
  const ry = r * 0.45;
  const g = ctx.createLinearGradient(cx - r, 0, cx + r, 0);
  g.addColorStop(0, shade(col, 0.15)); g.addColorStop(0.45, col); g.addColorStop(1, shade(col, -0.35));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(cx - r, baseY - hgt); ctx.lineTo(cx - r, baseY);
  ctx.ellipse(cx, baseY, r, ry, 0, Math.PI, 0, true);
  ctx.lineTo(cx + r, baseY - hgt); ctx.closePath(); ctx.fill();
  if (tex) {
    ctx.save(); ctx.clip();
    ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = 1;
    for (let yy = baseY - hgt + 6; yy < baseY + ry; yy += 6) { ctx.beginPath(); ctx.ellipse(cx, yy, r, ry, 0, 0, Math.PI); ctx.stroke(); }
    ctx.restore();
  }
  ctx.fillStyle = shade(col, 0.08);
  ctx.beginPath(); ctx.ellipse(cx, baseY - hgt, r, ry, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1; ctx.stroke();
}

function cone(ctx: CanvasRenderingContext2D, cx: number, y: number, r: number, hgt: number, col: string) {
  if (ST === 'egyptian') { pyramidion(ctx, cx, y, r + 2, hgt * 0.75); return; }
  if (ST === 'modern') {
    ctx.fillStyle = '#5d636b'; ctx.beginPath(); ctx.ellipse(cx, y, r, r * 0.45, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#d0d4d8'; ctx.lineWidth = 1; ctx.stroke();
    ctx.strokeStyle = '#9aa1a8'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx, y); ctx.lineTo(cx, y - hgt * 0.8); ctx.stroke();
    ctx.fillStyle = '#ff4a3a'; ctx.beginPath(); ctx.arc(cx, y - hgt * 0.8, 1.8, 0, 6.3); ctx.fill();
    return;
  }
  if (ST === 'eastern') {
    // a two-tier pagoda cap
    for (let i = 0; i < 2; i++) {
      const rr = (r + 5) * (1 - i * 0.35), yy = y - i * hgt * 0.42;
      ctx.fillStyle = i ? shade(col, -0.05) : shade(col, -0.2);
      ctx.beginPath(); ctx.moveTo(cx - rr - 3, yy - 3); ctx.quadraticCurveTo(cx - rr + 2, yy + 3, cx - rr * 0.5, yy + 2);
      ctx.lineTo(cx + rr * 0.5, yy + 2); ctx.quadraticCurveTo(cx + rr - 2, yy + 3, cx + rr + 3, yy - 3);
      ctx.lineTo(cx + rr * 0.35, yy - hgt * 0.32); ctx.lineTo(cx - rr * 0.35, yy - hgt * 0.32); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 1; ctx.stroke();
      if (i === 0) { ctx.fillStyle = WOOD; ctx.fillRect(cx - rr * 0.35, yy - hgt * 0.42, rr * 0.7, hgt * 0.1); }
    }
    ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx, y - hgt * 0.72); ctx.lineTo(cx, y - hgt); ctx.stroke();
    return;
  }
  const g = ctx.createLinearGradient(cx - r, 0, cx + r, 0);
  g.addColorStop(0, shade(col, 0.25)); g.addColorStop(0.5, col); g.addColorStop(1, shade(col, -0.35));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(cx - r - 2, y); ctx.ellipse(cx, y, r + 2, (r + 2) * 0.45, 0, Math.PI, 0, true); ctx.lineTo(cx, y - hgt); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1; ctx.stroke();
}

/** A small gold-capped pyramid: Egyptian tower tops, obelisk tips. */
function pyramidion(ctx: CanvasRenderingContext2D, cx: number, y: number, r: number, hgt: number) {
  ctx.fillStyle = '#e6cf98';
  ctx.beginPath(); ctx.moveTo(cx - r, y); ctx.lineTo(cx, y - hgt); ctx.lineTo(cx + r * 0.2, y + r * 0.2); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#b8955a';
  ctx.beginPath(); ctx.moveTo(cx + r, y); ctx.lineTo(cx, y - hgt); ctx.lineTo(cx + r * 0.2, y + r * 0.2); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath(); ctx.moveTo(cx - r * 0.3, y - hgt * 0.7); ctx.lineTo(cx, y - hgt); ctx.lineTo(cx + r * 0.3, y - hgt * 0.7); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(cx - r, y); ctx.lineTo(cx, y - hgt); ctx.lineTo(cx + r, y); ctx.stroke();
}

function towerCrenels(ctx: CanvasRenderingContext2D, cx: number, y: number, r: number, col: string) {
  if (ST === 'egyptian') {
    ctx.fillStyle = shade(col, 0.1); ctx.beginPath(); ctx.ellipse(cx, y, r, r * 0.45, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.ellipse(cx, y, r - 1, (r - 1) * 0.45, 0, 0, Math.PI); ctx.stroke();
    ctx.strokeStyle = '#2f6fb0'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(cx, y + 2, r - 1, (r - 1) * 0.45, 0, 0.3, Math.PI - 0.3); ctx.stroke();
    return;
  }
  if (ST === 'modern') {
    ctx.fillStyle = '#5d636b'; ctx.beginPath(); ctx.ellipse(cx, y, r, r * 0.45, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#d0d4d8'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(cx, y - 3, r - 1, (r - 1) * 0.45, 0, 0, Math.PI * 2); ctx.stroke();
    for (let a = 0.2; a < Math.PI; a += 0.5) { const px = cx + Math.cos(a) * (r - 1), py = y + Math.sin(a) * (r - 1) * 0.45; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py - 3); ctx.stroke(); }
    return;
  }
  if (ST === 'eastern') { cone(ctx, cx, y, r - 2, r + 4, ROOF); return; }
  ctx.fillStyle = shade(col, -0.3);
  ctx.beginPath(); ctx.ellipse(cx, y, r - 3, (r - 3) * 0.45, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = shade(col, 0.12);
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 5) {
    const px = cx + Math.cos(a) * (r - 1.5), py = y + Math.sin(a) * (r - 1.5) * 0.45;
    ctx.fillRect(px - 2, py - 4, 4, 5);
  }
}

function windowLit(ctx: CanvasRenderingContext2D, x: number, y: number, w = 4, h = 6) {
  if (ST === 'modern') {
    ctx.fillStyle = '#2a3440'; ctx.fillRect(x - 2, y - 1, w + 4, h + 2);
    ctx.fillStyle = '#8fc6e8'; ctx.fillRect(x - 1, y, w + 2, h);
    ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.beginPath(); ctx.moveTo(x - 1, y + h * 0.6); ctx.lineTo(x + w * 0.6, y); ctx.lineTo(x + w, y); ctx.lineTo(x - 1, y + h); ctx.closePath(); ctx.fill();
    return;
  }
  if (ST === 'eastern') {
    ctx.fillStyle = '#3a2418'; ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = '#f6e3b0'; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#3a2418'; ctx.fillRect(x + w / 2 - 0.4, y, 0.8, h); ctx.fillRect(x, y + h / 2 - 0.4, w, 0.8);
    return;
  }
  if (ST === 'egyptian') {
    ctx.fillStyle = '#7a5a32'; ctx.fillRect(x - 1, y - 2, w + 2, h + 2);
    ctx.fillStyle = '#f5c35c'; ctx.fillRect(x, y, w, h - 1);
    return;
  }
  ctx.fillStyle = '#2b1d12'; ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
  ctx.fillStyle = '#f5c35c'; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.fillRect(x, y, w / 2, h / 2);
}

function door(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  if (ST === 'egyptian') {
    ctx.fillStyle = '#2a1a0e'; ctx.fillRect(x, y + 1, w, h - 1);
    ctx.fillStyle = '#c9a227'; ctx.fillRect(x - 2, y - 1, w + 4, 3);
    ctx.fillStyle = '#2f6fb0'; ctx.fillRect(x - 1, y, w + 2, 1);
    return;
  }
  if (ST === 'modern') {
    ctx.fillStyle = '#2a3440'; ctx.fillRect(x - 1, y, w + 2, h);
    ctx.fillStyle = '#6fa8cc'; ctx.fillRect(x, y + 1, w / 2 - 0.5, h - 1); ctx.fillRect(x + w / 2 + 0.5, y + 1, w / 2 - 0.5, h - 1);
    ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.fillRect(x + 1, y + 2, 1.5, h - 3);
    return;
  }
  if (ST === 'eastern') {
    ctx.fillStyle = '#2a1a10'; ctx.fillRect(x, y + 1, w, h - 1);
    ctx.fillStyle = '#c0392b'; ctx.fillRect(x - 2, y + 1, 2, h - 1); ctx.fillRect(x + w, y + 1, 2, h - 1); ctx.fillRect(x - 3, y - 1, w + 6, 2.5);
    return;
  }
  ctx.fillStyle = '#3a2412';
  ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x, y + w / 2); ctx.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0); ctx.lineTo(x + w, y + h); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#6b4423'; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = '#c9a227'; ctx.fillRect(x + w * 0.7, y + h * 0.6, 1.5, 1.5);
}

export function banner(ctx: CanvasRenderingContext2D, x: number, y: number, col: string, t = 0, len = 12) {
  ctx.strokeStyle = '#3b2a1a'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - len - 8); ctx.stroke();
  const wave = Math.sin(t * 4 + x) * 2;
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.moveTo(x, y - len - 8); ctx.quadraticCurveTo(x + 6, y - len - 8 + wave, x + 12, y - len - 6 + wave);
  ctx.lineTo(x + 12, y - len + 1 + wave); ctx.quadraticCurveTo(x + 6, y - len + wave, x, y - len - 1); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 0.8; ctx.stroke();
}

function moundPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, seed: number) {
  ctx.beginPath();
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const k = 0.85 + 0.15 * Math.sin(seed + i * 2.3);
    const x = cx + Math.cos(a) * rx * k, y = cy + Math.sin(a) * ry * k - (Math.sin(a) < 0 ? ry * 0.4 : 0);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function levelPips(ctx: CanvasRenderingContext2D, x: number, y: number, level: number) {
  for (let i = 0; i < level; i++) {
    const px = x - i * 6;
    ctx.fillStyle = '#3b2a0a';
    ctx.beginPath(); ctx.moveTo(px, y - 3.5); ctx.lineTo(px + 3.5, y); ctx.lineTo(px, y + 3.5); ctx.lineTo(px - 3.5, y); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffd34d';
    ctx.beginPath(); ctx.moveTo(px, y - 2.5); ctx.lineTo(px + 2.5, y); ctx.lineTo(px, y + 2.5); ctx.lineTo(px - 2.5, y); ctx.closePath(); ctx.fill();
  }
}

// ------------------------------------------------------------------ building sprites
export const SPRITE_PAD = 10;
export const SPRITE_TOP = 84;

type Painter = (ctx: CanvasRenderingContext2D, W: number, H: number, lvl: number, col: string) => void;

const P: Record<string, Painter> = {
  keep(ctx, W, H, lvl, col) {
    const roof = mix(col, ROOF, 0.25);
    const stone = lvl >= 4 ? '#b8b2a6' : STONE;
    shadowEllipse(ctx, W / 2 + 6, H - 6, W / 2 + 6, 14, 0.3);
    ctx.fillStyle = '#7d776c'; ctx.fillRect(2, 8, W - 4, H - 10);
    bricks(ctx, 2, 8, W - 4, H - 10, '#8a847a');
    const th = 44 + lvl * 7, kh = 34 + lvl * 6;
    // curtain walls
    block(ctx, 8, 10, W - 16, 10, 18, shade(stone, 0.1), stone);
    crenellate(ctx, 8, -8, W - 16, 10, stone);
    // back towers
    const tr = 12 + lvl;
    for (const [tx, ty] of [[12, 16], [W - 12, 16]] as [number, number][]) {
      cylinder(ctx, tx, ty, tr, th, stone);
      if (lvl >= 2) cone(ctx, tx, ty - th, tr, 22 + lvl * 2, roof); else towerCrenels(ctx, tx, ty - th, tr, stone);
    }
    // main keep block
    block(ctx, 22, 30, W - 44, 40, kh, shade(stone, 0.12), stone);
    crenellate(ctx, 22, 30 - kh, W - 44, 40, stone);
    windowLit(ctx, 32, 70 - kh + 10); windowLit(ctx, W - 36, 70 - kh + 10);
    if (lvl >= 3) { windowLit(ctx, W / 2 - 2, 70 - kh + 8, 4, 8); }
    door(ctx, W / 2 - 7, 70 - 18, 14, 18);
    banner(ctx, W / 2, 30 - kh + 16, col, 0, 16);
    // side walls
    block(ctx, 6, 22, 8, H - 34, 16, shade(stone, 0.1), stone);
    block(ctx, W - 14, 22, 8, H - 34, 16, shade(stone, 0.1), stone);
    // front towers
    for (const [tx, ty] of [[12, H - 8], [W - 12, H - 8]] as [number, number][]) {
      cylinder(ctx, tx, ty, tr, th - 8, stone);
      if (lvl >= 2) cone(ctx, tx, ty - th + 8, tr, 22 + lvl * 2, roof); else towerCrenels(ctx, tx, ty - th + 8, tr, stone);
      windowLit(ctx, tx - 2, ty - th / 2, 3, 6);
    }
    // front gatehouse wall
    block(ctx, 22, H - 16, W - 44, 8, 16, shade(stone, 0.1), stone);
    door(ctx, W / 2 - 8, H - 8 - 16 + 2, 16, 14);
    ctx.fillStyle = col; ctx.fillRect(W / 2 - 14, H - 24 - 4, 6, 10); ctx.fillRect(W / 2 + 8, H - 24 - 4, 6, 10);
    if (lvl >= 4) {
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 1.5;
      ctx.strokeRect(22.5, 30 - kh + 0.5, W - 45, 40);
    }
    levelPips(ctx, W - 6, H - 4, lvl);
  },
  farm(ctx, W, H, lvl, col) {
    ctx.fillStyle = '#6b4a2b'; ctx.fillRect(2, 2, W - 4, H - 4);
    for (let y = 6; y < H - 6; y += 6) {
      ctx.fillStyle = '#5a3d22'; ctx.fillRect(4, y, W - 8, 2);
      ctx.fillStyle = (y / 6) % 3 === 0 ? '#d8b84a' : '#6fae3e';
      for (let x = 6; x < W - 6; x += 4) { ctx.beginPath(); ctx.arc(x, y - 1, 1.6, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.strokeStyle = '#8b6a43'; ctx.lineWidth = 1.5; ctx.strokeRect(2, 2, W - 4, H - 4);
    for (let x = 2; x <= W - 2; x += 8) { ctx.fillStyle = '#5a3a1c'; ctx.fillRect(x - 1, 0, 2, 5); ctx.fillRect(x - 1, H - 5, 2, 5); }
    // barn
    block(ctx, 4, 4, 24, 16, 14, '#a04030', '#a0522d', 'plank');
    gableRoof(ctx, 4, 4, 24, 16, 14, mix(col, '#a33b2b', 0.6));
    door(ctx, 12, 20 - 9, 7, 9);
    // haystack
    ctx.fillStyle = '#e0c060'; ctx.beginPath(); ctx.ellipse(W - 12, 14, 7, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c9a43a'; ctx.beginPath(); ctx.ellipse(W - 12, 15, 7, 3, 0, 0, Math.PI); ctx.fill();
    levelPips(ctx, W - 6, H - 5, lvl);
  },
  lumbermill(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 4, H - 8, W / 2, 10);
    ctx.fillStyle = '#7a6a4a'; ctx.fillRect(2, H / 2, W - 4, H / 2 - 2);
    block(ctx, 6, 14, 34, 24, 20, WOOD, WOOD, 'plank');
    gableRoof(ctx, 6, 14, 34, 24, 20, mix(col, '#6b4a2b', 0.55));
    windowLit(ctx, 12, 38 - 14); door(ctx, 26, 38 - 12, 8, 12);
    // log pile
    for (let r = 0; r < 3; r++) for (let i = 0; i < 4 - r; i++) {
      const x = 44 + i * 5 + r * 2.5, y = H - 10 - r * 5;
      ctx.fillStyle = '#7a4a22'; ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#d8aa6a'; ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2); ctx.fill();
    }
    // saw
    ctx.fillStyle = '#5a3a1c'; ctx.fillRect(12, H - 12, 22, 5);
    ctx.fillStyle = '#c0c6cc'; ctx.beginPath(); ctx.arc(23, H - 12, 6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#70767c'; ctx.stroke();
    levelPips(ctx, W - 6, H - 3, lvl);
  },
  quarry(ctx, W, H, lvl) {
    ctx.fillStyle = '#5e5850';
    moundPath(ctx, W / 2, H / 2 + 6, W / 2 - 2, H / 2 - 8, 3); ctx.fill();
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = shade('#7a746a', -0.15 * i);
      ctx.beginPath(); ctx.ellipse(W / 2, H / 2 + 8, W / 2 - 8 - i * 7, H / 2 - 14 - i * 5, 0, 0, Math.PI * 2); ctx.fill();
    }
    for (const [x, y] of [[10, 12], [16, 10], [13, 6], [W - 14, H - 10]] as [number, number][]) block(ctx, x - 4, y, 8, 6, 5, '#c8c2b6', '#a29d92', 'none');
    // crane
    ctx.strokeStyle = WOOD_D; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(W - 14, 26); ctx.lineTo(W - 14, -18); ctx.lineTo(W / 2 - 2, -10); ctx.stroke();
    ctx.lineWidth = 1; ctx.strokeStyle = '#333';
    ctx.beginPath(); ctx.moveTo(W / 2 - 2, -10); ctx.lineTo(W / 2 - 2, 14); ctx.stroke();
    ctx.fillStyle = '#b8b2a6'; ctx.fillRect(W / 2 - 6, 14, 8, 6);
    levelPips(ctx, W - 6, H - 3, lvl);
  },
  goldmine(ctx, W, H, lvl) { mine(ctx, W, H, lvl, '#ffd34d', '#8a6a2a'); },
  ironmine(ctx, W, H, lvl) { mine(ctx, W, H, lvl, '#9aa4b0', '#6a3a2a'); },
  crystalmine(ctx, W, H, lvl) { mine(ctx, W, H, lvl, '#c9a8ff', '#4a3a6a', true); },
  market(ctx, W, H, lvl, col) {
    ctx.fillStyle = '#b8a888'; ctx.fillRect(2, 2, W - 4, H - 4);
    bricks(ctx, 2, 2, W - 4, H - 4, '#b0a080');
    const stall = (x: number, y: number, c: string) => {
      ctx.fillStyle = WOOD_D; ctx.fillRect(x, y, 2, 14); ctx.fillRect(x + 20, y, 2, 14);
      ctx.fillStyle = WOOD; ctx.fillRect(x, y + 8, 22, 6);
      for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? '#f5f0e0' : c; ctx.fillRect(x - 2 + i * 6.5, y - 8, 6.5, 10); }
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x - 2, y + 1, 26, 2);
      ctx.fillStyle = ['#e04040', '#f0c040', '#60b040'][Math.floor(x) % 3]; ctx.beginPath(); ctx.arc(x + 6, y + 8, 2, 0, 6.3); ctx.arc(x + 12, y + 8, 2, 0, 6.3); ctx.fill();
    };
    stall(6, 10, col); stall(W - 30, 10, mix(col, '#e0a020', 0.5)); stall(W / 2 - 11, H - 24, shade(col, -0.2));
    for (const [x, y] of [[8, H - 10], [W - 12, H - 12]] as [number, number][]) {
      ctx.fillStyle = '#7a4a22'; ctx.beginPath(); ctx.ellipse(x, y, 5, 6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#3a2a1a'; ctx.beginPath(); ctx.moveTo(x - 5, y - 2); ctx.lineTo(x + 5, y - 2); ctx.stroke();
    }
    levelPips(ctx, W - 6, H - 3, lvl);
  },
  windmill(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 8, H - 12, 22, 9);
    cylinder(ctx, W / 2, H - 14, 15, 46 + lvl * 3, '#d8ccb0');
    cone(ctx, W / 2, H - 14 - 46 - lvl * 3, 15, 20, mix(col, ROOF, 0.4));
    door(ctx, W / 2 - 4, H - 14 - 10, 8, 11);
    windowLit(ctx, W / 2 - 2, H - 14 - 32, 4, 6);
    levelPips(ctx, W - 4, H - 3, lvl);
  },
  watermill(ctx, W, H, lvl, col) {
    ctx.fillStyle = '#3a7ab0'; ctx.fillRect(W - 18, 0, 14, H);
    ctx.fillStyle = 'rgba(255,255,255,0.3)'; for (let y = 4; y < H; y += 8) ctx.fillRect(W - 16, y, 10, 1.5);
    block(ctx, 4, 14, 36, 30, 22, STONE, STONE);
    gableRoof(ctx, 4, 14, 36, 30, 22, mix(col, ROOF, 0.45));
    windowLit(ctx, 10, 44 - 16); door(ctx, 24, 44 - 13, 8, 13);
    levelPips(ctx, W - 22, H - 3, lvl);
  },
  manashrine(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 4, H / 2 + 14, W / 2 - 2, H / 2 - 14, 0.25);
    ctx.fillStyle = '#8a8496'; ctx.beginPath(); ctx.ellipse(W / 2, H / 2 + 6, W / 2 - 4, H / 2 - 16, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#a49eb0'; ctx.beginPath(); ctx.ellipse(W / 2, H / 2 + 2, W / 2 - 10, H / 2 - 20, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#b28cff'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(W / 2, H / 2 + 2, W / 2 - 18, H / 2 - 26, 0, 0, Math.PI * 2); ctx.stroke();
    const n = 6;
    const pillars: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      pillars.push([W / 2 + Math.cos(a) * (W / 2 - 14), H / 2 + 2 + Math.sin(a) * (H / 2 - 22)]);
    }
    pillars.sort((a, b) => a[1] - b[1]);
    for (const [x, y] of pillars) { cylinder(ctx, x, y, 5, 26 + lvl * 3, '#cfc8dc'); ctx.fillStyle = '#c9a8ff'; ctx.beginPath(); ctx.arc(x, y - 28 - lvl * 3, 3, 0, Math.PI * 2); ctx.fill(); }
    levelPips(ctx, W - 6, H - 4, lvl);
  },
  stewardhall(ctx, W, H, lvl, col) {
    // a timbered manor with a ledger-office wing and its lord's banner
    shadowEllipse(ctx, W / 2 + 6, H - 6, W / 2, 11);
    block(ctx, 6, 22, W - 12, H - 30, 26, '#e6dcc4', '#d8ccb0', 'none');
    // timber frame
    ctx.fillStyle = '#5a3a1c';
    const fy = H - 8 - 26;
    for (let x = 6; x <= W - 8; x += 12) ctx.fillRect(x, fy, 3, 26);
    ctx.fillRect(6, fy, W - 12, 3); ctx.fillRect(6, fy + 12, W - 12, 2);
    gableRoof(ctx, 4, 22, W - 8, H - 30, 26, mix(col, '#5a2a1a', 0.55));
    // windows lit with candlelight
    ctx.fillStyle = '#ffd77a';
    for (const x of [14, W - 22]) { ctx.fillRect(x, fy + 5, 7, 5); ctx.fillStyle = '#5a3a1c'; ctx.fillRect(x + 3, fy + 5, 1, 5); ctx.fillStyle = '#ffd77a'; }
    door(ctx, W / 2 - 6, H - 8 - 15, 12, 15);
    // banner pole
    ctx.fillStyle = '#6b4423'; ctx.fillRect(W - 12, 2, 2, 26);
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(W - 10, 3); ctx.lineTo(W - 1, 7); ctx.lineTo(W - 10, 11); ctx.closePath(); ctx.fill();
    // scroll sign over the door
    ctx.fillStyle = '#f3e6c0'; ctx.fillRect(W / 2 - 9, H - 8 - 21, 18, 5);
    ctx.fillStyle = '#8a6a3a'; ctx.fillRect(W / 2 - 10, H - 8 - 22, 2, 7); ctx.fillRect(W / 2 + 8, H - 8 - 22, 2, 7);
    levelPips(ctx, W - 6, H - 2, lvl);
  },
  treasury(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 6, H - 6, W / 2, 10);
    block(ctx, 4, 16, W - 8, H - 22, 26, '#d0c8b4', '#c0b8a0');
    // dome
    const g = ctx.createRadialGradient(W / 2 - 6, 16 - 30, 2, W / 2, 16 - 20, 22);
    g.addColorStop(0, '#fff2a8'); g.addColorStop(0.5, '#e0b030'); g.addColorStop(1, '#8a6410');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(W / 2, 16 - 12, 20, 22, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#8a6410'; ctx.fillRect(W / 2 - 1, 16 - 40, 2, 8);
    // columns
    for (let x = 8; x < W - 8; x += 9) { ctx.fillStyle = '#ece6d6'; ctx.fillRect(x, H - 6 - 24, 4, 24); ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.fillRect(x + 3, H - 6 - 24, 1, 24); }
    door(ctx, W / 2 - 6, H - 6 - 15, 12, 15);
    ctx.fillStyle = col; ctx.fillRect(W / 2 - 10, H - 6 - 26, 20, 3);
    levelPips(ctx, W - 6, H - 2, lvl);
  },
  blacksmith(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 4, H - 8, W / 2, 10);
    block(ctx, 4, 12, 38, 28, 20, STONE_D, STONE);
    gableRoof(ctx, 4, 12, 38, 28, 20, mix(col, '#4a4040', 0.5));
    cylinder(ctx, 34, 14, 5, 30, '#6e6a63');
    ctx.fillStyle = '#ff7a20'; ctx.fillRect(10, 40 - 12, 10, 8);
    ctx.fillStyle = '#ffd060'; ctx.fillRect(12, 40 - 10, 6, 4);
    // anvil
    ctx.fillStyle = '#333'; ctx.fillRect(W - 18, H - 16, 12, 4); ctx.fillRect(W - 15, H - 12, 6, 6);
    ctx.fillStyle = '#555'; ctx.fillRect(W - 18, H - 17, 12, 1.5);
    levelPips(ctx, W - 6, H - 3, lvl);
  },
  temple(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 6, H - 8, W / 2, 12);
    ctx.fillStyle = '#d8d2c4'; ctx.fillRect(6, H - 16, W - 12, 10);
    ctx.fillStyle = '#c4bcac'; ctx.fillRect(10, H - 22, W - 20, 6);
    block(ctx, 12, 24, W - 24, H - 46, 34, '#f2eee4', '#e8e2d4', 'none');
    for (let x = 16; x < W - 16; x += 10) {
      ctx.fillStyle = '#fbf8f0'; ctx.fillRect(x, H - 22 - 32, 5, 32);
      ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fillRect(x + 4, H - 22 - 32, 1, 32);
    }
    ctx.fillStyle = '#eae4d6';
    ctx.beginPath(); ctx.moveTo(10, 24 - 34 + 4); ctx.lineTo(W / 2, 24 - 34 - 14); ctx.lineTo(W - 10, 24 - 34 + 4); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#b8b0a0'; ctx.stroke();
    const g = ctx.createRadialGradient(W / 2 - 6, -30, 2, W / 2, -18, 24);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.6, '#d8d0c0'); g.addColorStop(1, '#a8a090');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(W / 2, -8, 18, 20, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#ffd34d'; ctx.fillRect(W / 2 - 1, -36, 2, 10); ctx.fillRect(W / 2 - 4, -33, 8, 2);
    door(ctx, W / 2 - 6, H - 22 - 16, 12, 16);
    ctx.fillStyle = col; ctx.fillRect(W / 2 - 14, H - 22 - 34, 28, 3);
    levelPips(ctx, W - 6, H - 3, lvl);
  },
  watchtower(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 10, H - 4, 16, 6);
    ctx.strokeStyle = WOOD_D; ctx.lineWidth = 3;
    const top = -48 - lvl * 4;
    for (const x of [6, W - 6]) { ctx.beginPath(); ctx.moveTo(x, H - 2); ctx.lineTo(x + (x < W / 2 ? 3 : -3), top + 10); ctx.stroke(); }
    ctx.lineWidth = 1.5;
    for (let y = H - 10; y > top + 14; y -= 14) { ctx.beginPath(); ctx.moveTo(6, y); ctx.lineTo(W - 6, y - 8); ctx.moveTo(W - 6, y); ctx.lineTo(6, y - 8); ctx.stroke(); }
    block(ctx, 2, top + 6, W - 4, 12, 6, '#9a6a3a', WOOD, 'plank');
    ctx.fillStyle = mix(col, ROOF, 0.4);
    ctx.beginPath(); ctx.moveTo(0, top - 2); ctx.lineTo(W / 2, top - 16); ctx.lineTo(W, top - 2); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = WOOD_D; ctx.lineWidth = 1; ctx.stroke();
    banner(ctx, W / 2, top - 14, col, 0, 6);
  },
  barracks(ctx, W, H, lvl, col) {
    ctx.fillStyle = '#9a8a6a'; ctx.fillRect(2, H / 2 + 4, W - 4, H / 2 - 6);
    block(ctx, 6, 10, W - 12, 34, 24, STONE, STONE);
    gableRoof(ctx, 6, 10, W - 12, 34, 24, mix(col, ROOF, 0.35));
    for (let x = 14; x < W - 14; x += 14) windowLit(ctx, x, 44 - 16);
    door(ctx, W / 2 - 6, 44 - 14, 12, 14);
    // training dummies
    for (const x of [16, 34, W - 34, W - 16]) {
      const y = H - 12;
      ctx.fillStyle = WOOD_D; ctx.fillRect(x - 1, y - 14, 2, 14); ctx.fillRect(x - 6, y - 11, 12, 2);
      ctx.fillStyle = '#d8b860'; ctx.beginPath(); ctx.arc(x, y - 16, 3.5, 0, Math.PI * 2); ctx.fill();
    }
    // weapon rack
    ctx.strokeStyle = '#c0c6cc'; ctx.lineWidth = 1.5;
    for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(W / 2 - 8 + i * 5, H - 4); ctx.lineTo(W / 2 - 8 + i * 5, H - 22); ctx.stroke(); }
    levelPips(ctx, W - 6, H - 3, lvl);
  },
  outpost(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 8, H - 8, 30, 11);
    // palisade ring
    ctx.fillStyle = WOOD_D; ctx.fillRect(3, H - 22, W - 6, 16);
    for (let x = 4; x < W - 3; x += 5) {
      ctx.fillStyle = x % 10 < 5 ? WOOD : shade(WOOD, -0.15);
      ctx.beginPath(); ctx.moveTo(x, H - 6); ctx.lineTo(x, H - 24); ctx.lineTo(x + 2.5, H - 28); ctx.lineTo(x + 5, H - 24); ctx.lineTo(x + 5, H - 6); ctx.closePath(); ctx.fill();
    }
    // stone tower
    const h = 46 + lvl * 6;
    block(ctx, W / 2 - 13, H - 30, 26, 14, h, shade(STONE, 0.1), STONE);
    crenellate(ctx, W / 2 - 13, H - 30 - h, 26, 14, STONE);
    windowLit(ctx, W / 2 - 2, H - 30 - h * 0.55, 4, 7);
    ctx.fillStyle = col; ctx.fillRect(W / 2 - 13, H - 30 - h + 16, 26, 4);
    // great banner of claim
    ctx.strokeStyle = '#3b2a1a'; ctx.lineWidth = 2;
    const top = H - 30 - h - 34 - lvl * 3;
    ctx.beginPath(); ctx.moveTo(W / 2, H - 30 - h + 2); ctx.lineTo(W / 2, top); ctx.stroke();
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.moveTo(W / 2, top + 2); ctx.lineTo(W / 2 + 22, top + 4); ctx.lineTo(W / 2 + 16, top + 11); ctx.lineTo(W / 2 + 22, top + 18); ctx.lineTo(W / 2, top + 18); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 0.8; ctx.stroke();
    ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.arc(W / 2, top, 2.5, 0, Math.PI * 2); ctx.fill();
    levelPips(ctx, W - 4, H - 3, lvl);
  },
  archertower(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 10, H - 10, 26, 10);
    const h = 52 + lvl * 5;
    cylinder(ctx, W / 2, H - 14, 19, h, STONE);
    towerCrenels(ctx, W / 2, H - 14 - h, 20, STONE);
    for (let i = 0; i < 2; i++) { ctx.fillStyle = '#1e1610'; ctx.fillRect(W / 2 - 1.5, H - 14 - h * 0.35 - i * 18, 3, 9); }
    ctx.fillStyle = col; ctx.fillRect(W / 2 - 10, H - 14 - h + 6, 20, 4);
    levelPips(ctx, W - 4, H - 3, lvl);
  },
  cannontower(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 10, H - 10, 28, 11);
    const h = 34 + lvl * 4;
    cylinder(ctx, W / 2, H - 12, 25, h, STONE_D);
    towerCrenels(ctx, W / 2, H - 12 - h, 26, STONE_D);
    ctx.fillStyle = '#222'; ctx.save(); ctx.translate(W / 2, H - 12 - h); ctx.rotate(0.45);
    ctx.fillRect(-4, -4, 22, 8); ctx.fillStyle = '#444'; ctx.fillRect(14, -5, 5, 10); ctx.restore();
    ctx.fillStyle = '#3a3a3a'; ctx.beginPath(); ctx.arc(W / 2, H - 12 - h, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = col; ctx.fillRect(W / 2 - 14, H - 12 - h + 8, 28, 4);
    levelPips(ctx, W - 4, H - 3, lvl);
  },
  magetower(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 12, H - 10, 22, 8);
    const h = 66 + lvl * 5;
    cylinder(ctx, W / 2, H - 14, 14, h, '#8a84a0');
    for (let i = 0; i < 3; i++) windowLit(ctx, W / 2 - 2, H - 14 - 16 - i * 18, 4, 7);
    cone(ctx, W / 2, H - 14 - h, 15, 30, mix(col, '#5a2a9a', 0.55));
    levelPips(ctx, W - 4, H - 3, lvl);
  },
  trebuchet(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 6, H - 14, W / 2 - 6, 12);
    ctx.fillStyle = WOOD_D;
    ctx.fillRect(10, H - 24, W - 20, 6); ctx.fillRect(10, H - 44, 6, 26); ctx.fillRect(W - 16, H - 44, 6, 26);
    ctx.fillStyle = '#6a4220'; for (const x of [14, W - 22]) ctx.fillRect(x, H - 18, 8, 8);
    ctx.strokeStyle = WOOD_D; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(24, H - 22); ctx.lineTo(W / 2, -10); ctx.lineTo(W - 24, H - 22); ctx.stroke();
    ctx.lineWidth = 3; ctx.strokeStyle = '#7a4a22';
    ctx.beginPath(); ctx.moveTo(W / 2 - 34, -34); ctx.lineTo(W / 2 + 22, 6); ctx.stroke();
    ctx.fillStyle = '#555'; ctx.fillRect(W / 2 + 16, 4, 14, 14);
    ctx.fillStyle = col; ctx.fillRect(W / 2 + 18, 8, 10, 4);
    levelPips(ctx, W - 6, H - 3, lvl);
  },
  house(ctx, W, H, lvl, col) {
    // two cottages and a garden plot; more homes crowd in as it grows
    shadowEllipse(ctx, W / 2 + 6, H - 6, W / 2, 8);
    ctx.fillStyle = '#7a9a4a'; ctx.fillRect(3, H - 14, W - 6, 10);
    ctx.fillStyle = '#5f7f38'; for (let x = 6; x < W - 6; x += 5) ctx.fillRect(x, H - 12, 2, 6);
    const walls = ST === 'medieval' ? '#d8ccb0' : ST === 'eastern' ? '#f3efe6' : shade(WOOD, 0.08);
    if (lvl >= 3) { block(ctx, 20, 10, 22, 14, 12, shade(walls, 0.1), walls, 'none'); gableRoof(ctx, 20, 10, 22, 14, 12, mix(col, ROOF, 0.7)); windowLit(ctx, 29, 24 - 9, 4, 5); }
    block(ctx, 4, 26, 26, 20, 16, shade(walls, 0.08), walls, ST === 'medieval' ? 'plank' : 'none');
    gableRoof(ctx, 4, 26, 26, 20, 16, mix(col, ROOF, 0.55));
    door(ctx, 13, 46 - 10, 7, 10); windowLit(ctx, 23, 46 - 11, 4, 5);
    block(ctx, 32, 32, 26, 18, 14, shade(walls, 0.02), shade(walls, -0.06), ST === 'medieval' ? 'plank' : 'none');
    gableRoof(ctx, 32, 32, 26, 18, 14, mix(col, ROOF, 0.4));
    door(ctx, 36, 50 - 9, 6, 9); windowLit(ctx, 47, 50 - 10, 4, 5);
    levelPips(ctx, W - 4, H - 3, lvl);
  },
  warehouse(ctx, W, H, lvl, col) {
    shadowEllipse(ctx, W / 2 + 6, H - 6, W / 2, 9);
    block(ctx, 4, 18, W - 8, 34, 24, shade(WOOD, 0.1), WOOD, 'plank');
    gableRoof(ctx, 4, 18, W - 8, 34, 24, mix(col, ROOF, 0.35));
    ctx.fillStyle = shade(WOOD_D, -0.1); ctx.fillRect(W / 2 - 9, 52 - 18, 18, 18);
    ctx.strokeStyle = shade(WOOD, 0.2); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(W / 2 - 9, 52 - 18); ctx.lineTo(W / 2 + 9, 52); ctx.moveTo(W / 2 + 9, 52 - 18); ctx.lineTo(W / 2 - 9, 52); ctx.stroke();
    // crates and sacks out front
    for (const [x, y] of [[4, H - 6], [11, H - 4], [W - 12, H - 5]] as [number, number][]) block(ctx, x, y - 4, 7, 5, 6, '#c8a060', '#a07840', 'plank');
    ctx.fillStyle = '#d8c490'; ctx.beginPath(); ctx.ellipse(W - 20, H - 4, 4, 3, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = col; ctx.fillRect(W / 2 - 10, 52 - 22, 20, 2);
    levelPips(ctx, W - 4, H - 3, lvl);
  },
  wall(ctx, W, H, lvl) {
    block(ctx, 0, 4, W, H - 4, 22 + lvl * 2, shade(STONE, 0.15), STONE);
  },
  goblinhall(ctx, W, H, lvl, col) {
    const wood = '#5a3d22', dark = '#3a2614', stone = '#6f6a5e';
    shadowEllipse(ctx, W / 2 + 6, H - 6, W / 2 + 8, 16, 0.35);
    // muddy yard
    ctx.fillStyle = '#5b4a30'; ctx.beginPath(); ctx.ellipse(W / 2, H / 2 + 6, W / 2 - 2, H / 2 - 6, 0, 0, Math.PI * 2); ctx.fill();
    // back palisade
    for (let x = 4; x < W - 4; x += 6) {
      const h = 22 + (x * 7 % 5);
      ctx.fillStyle = x % 12 ? wood : shade(wood, -0.15); ctx.fillRect(x, 18 - h, 5, h);
      ctx.beginPath(); ctx.moveTo(x, 18 - h); ctx.lineTo(x + 2.5, 12 - h); ctx.lineTo(x + 5, 18 - h); ctx.fill();
    }
    // the great hall: crooked stone base, timber walls, spiky roof
    block(ctx, 16, 36, W - 32, 46, 30 + lvl * 4, shade(stone, 0.1), stone);
    block(ctx, 20, 30, W - 40, 40, 22 + lvl * 4, shade(wood, 0.1), wood, 'plank');
    const rh = 44 + lvl * 6, rx = 14, rw = W - 28, ry = 30 - 22 - lvl * 4;
    ctx.fillStyle = '#4a3020';
    ctx.beginPath(); ctx.moveTo(rx, ry + 8); ctx.lineTo(rx + rw / 2, ry - rh + 26); ctx.lineTo(rx + rw, ry + 8); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#2a1a0c'; ctx.lineWidth = 1;
    for (let i = 1; i < 8; i++) { ctx.beginPath(); ctx.moveTo(rx + rw * i / 8, ry + 8); ctx.lineTo(rx + rw / 2, ry - rh + 26); ctx.stroke(); }
    // horns on the ridge
    ctx.fillStyle = '#e8dcc0';
    ctx.beginPath(); ctx.moveTo(rx + rw / 2 - 4, ry - rh + 28); ctx.quadraticCurveTo(rx + rw / 2 - 18, ry - rh + 18, rx + rw / 2 - 14, ry - rh + 6); ctx.quadraticCurveTo(rx + rw / 2 - 10, ry - rh + 18, rx + rw / 2, ry - rh + 26); ctx.fill();
    ctx.beginPath(); ctx.moveTo(rx + rw / 2 + 4, ry - rh + 28); ctx.quadraticCurveTo(rx + rw / 2 + 18, ry - rh + 18, rx + rw / 2 + 14, ry - rh + 6); ctx.quadraticCurveTo(rx + rw / 2 + 10, ry - rh + 18, rx + rw / 2, ry - rh + 26); ctx.fill();
    // skull over the door, glowing windows
    door(ctx, W / 2 - 9, 70 - 22, 18, 22);
    ctx.fillStyle = '#efe6cf'; ctx.beginPath(); ctx.arc(W / 2, 70 - 30, 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1a1008'; ctx.fillRect(W / 2 - 3.5, 70 - 32, 2.5, 2.5); ctx.fillRect(W / 2 + 1, 70 - 32, 2.5, 2.5);
    ctx.fillStyle = '#ff7a20'; ctx.fillRect(28, 52, 5, 6); ctx.fillRect(W - 33, 52, 5, 6);
    // front palisade with gate gap and spikes
    for (let x = 2; x < W - 2; x += 6) {
      if (Math.abs(x + 2.5 - W / 2) < 14) continue;
      const h = 18 + (x * 3 % 4);
      ctx.fillStyle = x % 12 ? wood : dark; ctx.fillRect(x, H - 2 - h, 5, h);
      ctx.beginPath(); ctx.moveTo(x, H - 2 - h); ctx.lineTo(x + 2.5, H - 8 - h); ctx.lineTo(x + 5, H - 2 - h); ctx.fill();
    }
    // war banners
    banner(ctx, 10, 20, '#8a1c1c', 0, 22); banner(ctx, W - 22, 20, '#8a1c1c', 0, 22);
    ctx.fillStyle = col; ctx.globalAlpha = 0.4; ctx.fillRect(W / 2 - 14, H - 12, 28, 3); ctx.globalAlpha = 1;
    levelPips(ctx, W - 6, H - 4, lvl);
  },
  gate(ctx, W, H, lvl, col) {
    block(ctx, 0, 4, W, H - 4, 24 + lvl * 2, shade(STONE, 0.15), STONE);
    ctx.fillStyle = '#5a3a1c';
    ctx.beginPath(); ctx.moveTo(6, H); ctx.lineTo(6, H - 14); ctx.arc(W / 2, H - 14, W / 2 - 6, Math.PI, 0); ctx.lineTo(W - 6, H); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#2a1a0a'; ctx.lineWidth = 1;
    for (let x = 9; x < W - 6; x += 4) { ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x, H - 22); ctx.stroke(); }
    ctx.fillStyle = col; ctx.fillRect(W / 2 - 4, H - 4 - 26 - lvl * 2 + 6, 8, 6);
  },
};

/** A tapered obelisk with a gilded tip and a band in the owner's colour. */
function obelisk(ctx: CanvasRenderingContext2D, x: number, baseY: number, r: number, h: number, col: string) {
  shadowEllipse(ctx, x + 3, baseY, r + 3, 3, 0.25);
  const tr = r * 0.6, top = baseY - h;
  ctx.fillStyle = '#e8d3a0';
  ctx.beginPath(); ctx.moveTo(x - r, baseY); ctx.lineTo(x, baseY); ctx.lineTo(x, top); ctx.lineTo(x - tr, top); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#b8955a';
  ctx.beginPath(); ctx.moveTo(x, baseY); ctx.lineTo(x + r, baseY); ctx.lineTo(x + tr, top); ctx.lineTo(x, top); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(90,60,20,0.55)';
  for (let yy = top + 6; yy < baseY - 6; yy += 5) ctx.fillRect(x - tr * 0.6, yy, tr * 0.5, 1.5);
  ctx.fillStyle = col; ctx.fillRect(x - r * 0.85, baseY - h * 0.25, r * 1.7, 2.5);
  pyramidion(ctx, x, top, tr, tr * 1.8);
}

const STYLE_P: Record<string, Record<string, Painter>> = {
  egyptian: {
    keep(ctx, W, H, lvl, col) {
      shadowEllipse(ctx, W / 2 + 8, H - 8, W / 2 + 6, 14, 0.3);
      ctx.fillStyle = '#cdb27a'; ctx.fillRect(2, 8, W - 4, H - 10);
      bricks(ctx, 2, 8, W - 4, H - 10, '#c6a96f');
      const ph = 48 + lvl * 9, L = 12, R = W - 12, B = H - 12, T = 20, ax = W / 2, ay = (T + B) / 2 - ph;
      const face = (pts: number[][], c: string) => { ctx.fillStyle = c; ctx.beginPath(); pts.forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)); ctx.closePath(); ctx.fill(); };
      face([[L, T], [L, B], [ax, ay]], '#d4b87e');
      face([[R, B], [R, T], [ax, ay]], '#a8874f');
      face([[L, B], [R, B], [ax, ay]], '#ecd6a2');
      // stone courses on the sunlit face
      ctx.save(); ctx.beginPath(); ctx.moveTo(L, B); ctx.lineTo(R, B); ctx.lineTo(ax, ay); ctx.closePath(); ctx.clip();
      ctx.strokeStyle = 'rgba(120,90,40,0.35)'; ctx.lineWidth = 1;
      for (let yy = B - 6; yy > ay; yy -= 6) { ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W, yy); ctx.stroke(); }
      ctx.fillStyle = col; ctx.globalAlpha = 0.85; ctx.fillRect(0, ay + (B - ay) * 0.62, W, 3); ctx.globalAlpha = 1;
      ctx.restore();
      // the gilded capstone
      const k = 0.18;
      face([[ax + (L - ax) * k, ay + (B - ay) * k], [ax + (R - ax) * k, ay + (B - ay) * k], [ax, ay]], '#ffd34d');
      face([[ax + (R - ax) * k, ay + (B - ay) * k], [ax + (R - ax) * k, ay + (T - ay) * k], [ax, ay]], '#c9a227');
      ctx.strokeStyle = lvl >= 4 ? '#ffd34d' : 'rgba(0,0,0,0.3)'; ctx.lineWidth = lvl >= 4 ? 1.5 : 1;
      ctx.beginPath(); ctx.moveTo(L, B); ctx.lineTo(ax, ay); ctx.lineTo(R, B); ctx.moveTo(ax, ay); ctx.lineTo(R, T); ctx.stroke();
      door(ctx, ax - 7, B - 16, 14, 15);
      // avenue of obelisks and the lord's standards
      obelisk(ctx, 7, H - 4, 4, 36 + lvl * 4, col); obelisk(ctx, W - 7, H - 4, 4, 36 + lvl * 4, col);
      banner(ctx, ax - 16, H - 4, col, 0, 10); banner(ctx, ax + 16, H - 4, col, 0, 10);
      levelPips(ctx, W - 14, H - 3, lvl);
    },
    temple(ctx, W, H, lvl, col) {
      shadowEllipse(ctx, W / 2 + 6, H - 8, W / 2, 12);
      ctx.fillStyle = '#d8c38f'; ctx.fillRect(4, H - 14, W - 8, 10);
      ctx.fillStyle = '#c4ad78'; ctx.fillRect(8, H - 18, W - 16, 5);
      // a low columned hall behind the gateway
      block(ctx, 18, 12, W - 36, 30, 22, '#eadbb2', '#dcc491', 'none');
      for (let x = 21; x < W - 22; x += 8) {
        ctx.fillStyle = '#f2e6c4'; ctx.fillRect(x, 42 - 22, 4, 22);
        ctx.fillStyle = '#5fa06a'; ctx.beginPath(); ctx.ellipse(x + 2, 42 - 22, 3.8, 2.2, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#2f6fb0'; ctx.fillRect(x, 42 - 9, 4, 1.5); ctx.fillStyle = col; ctx.fillRect(x, 42 - 6, 4, 1.5);
      }
      flatRoof(ctx, 18, 12, W - 36, 30, 22, col);
      // the pylon gateway
      const ph = 46 + lvl * 3, pb = H - 16;
      for (const [x0, x1] of [[8, 38], [W - 38, W - 8]]) {
        ctx.fillStyle = '#e4cf9c';
        ctx.beginPath(); ctx.moveTo(x0, pb); ctx.lineTo(x1, pb); ctx.lineTo(x1 - 3, pb - ph); ctx.lineTo(x0 + 3, pb - ph); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fillRect((x0 + x1) / 2, pb - ph, (x1 - x0) / 2 - 3, ph);
        cornice(ctx, x0 + 1, pb - ph - 3, x1 - x0 - 2, col);
        ctx.fillStyle = 'rgba(90,60,20,0.5)';
        for (let yy = pb - ph + 10; yy < pb - 8; yy += 7) ctx.fillRect(x0 + 8, yy, x1 - x0 - 16, 1.5);
        banner(ctx, x0 + 5, pb - ph + 6, col, 0, 8);
      }
      door(ctx, W / 2 - 7, pb - 20, 14, 20);
      obelisk(ctx, 5, H - 5, 3.5, 34 + lvl * 3, col); obelisk(ctx, W - 5, H - 5, 3.5, 34 + lvl * 3, col);
      // the winged sun over the gate
      ctx.fillStyle = '#2f6fb0';
      ctx.beginPath(); ctx.moveTo(W / 2, pb - 28); ctx.quadraticCurveTo(W / 2 - 14, pb - 34, W / 2 - 18, pb - 28); ctx.quadraticCurveTo(W / 2 - 10, pb - 26, W / 2, pb - 26); ctx.fill();
      ctx.beginPath(); ctx.moveTo(W / 2, pb - 28); ctx.quadraticCurveTo(W / 2 + 14, pb - 34, W / 2 + 18, pb - 28); ctx.quadraticCurveTo(W / 2 + 10, pb - 26, W / 2, pb - 26); ctx.fill();
      ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.arc(W / 2, pb - 30, 4, 0, Math.PI * 2); ctx.fill();
      levelPips(ctx, W - 6, H - 3, lvl);
    },
    archertower(ctx, W, H, lvl, col) {
      shadowEllipse(ctx, W / 2 + 10, H - 10, 24, 9);
      block(ctx, W / 2 - 16, H - 26, 32, 16, 8, '#e6d3a6', '#d2b984');
      cornice(ctx, W / 2 - 17, H - 21, 34, col);
      obelisk(ctx, W / 2, H - 18, 10, 56 + lvl * 5, col);
      ctx.fillStyle = '#1e1610'; ctx.fillRect(W / 2 - 1.5, H - 18 - 24 - lvl * 2, 3, 8);
      levelPips(ctx, W - 4, H - 3, lvl);
    },
  },
  modern: {
    keep(ctx, W, H, lvl, col) {
      shadowEllipse(ctx, W / 2 + 8, H - 6, W / 2 + 6, 14, 0.3);
      ctx.fillStyle = '#9aa0a6'; ctx.fillRect(2, 8, W - 4, H - 10);
      ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 1;
      for (let x = 10; x < W; x += 12) { ctx.beginPath(); ctx.moveTo(x, 8); ctx.lineTo(x, H - 2); ctx.stroke(); }
      // podium
      block(ctx, 8, 40, W - 16, 40, 18, '#5d636b', '#c3c7cc');
      for (let x = 14; x < W - 16; x += 11) if (Math.abs(x - W / 2) > 10) windowLit(ctx, x, 66, 5, 6);
      door(ctx, W / 2 - 7, 80 - 14, 14, 14);
      // glass tower
      const th = 58 + lvl * 9, tx = 26, tw = W - 52, ty = 24, td = 34, fy = ty + td - th;
      const g = ctx.createLinearGradient(tx, fy, tx + tw, ty + td);
      g.addColorStop(0, '#9cc8e6'); g.addColorStop(0.5, '#4f7fa6'); g.addColorStop(1, '#2a4562');
      ctx.fillStyle = g; ctx.fillRect(tx, fy, tw, th);
      ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 1;
      for (let x = tx + 5; x < tx + tw; x += 5) { ctx.beginPath(); ctx.moveTo(x, fy); ctx.lineTo(x, ty + td); ctx.stroke(); }
      for (let y = fy + 6; y < ty + td; y += 6) { ctx.beginPath(); ctx.moveTo(tx, y); ctx.lineTo(tx + tw, y); ctx.stroke(); }
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.beginPath(); ctx.moveTo(tx, fy + th * 0.55); ctx.lineTo(tx + tw * 0.55, fy); ctx.lineTo(tx + tw * 0.75, fy); ctx.lineTo(tx, fy + th * 0.8); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(tx + tw - 6, fy, 6, th);
      ctx.fillStyle = col; ctx.fillRect(tx, fy, tw, 4);
      // roof and helipad
      ctx.fillStyle = '#4a5058'; ctx.fillRect(tx, ty - th, tw, td);
      ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.strokeRect(tx + 0.5, ty - th + 0.5, tw - 1, td + th - 1);
      if (lvl >= 3) {
        ctx.strokeStyle = '#e8e8e8'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.ellipse(W / 2, ty - th + td / 2, 10, 8, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#e8e8e8'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('H', W / 2, ty - th + td / 2 + 0.5);
      }
      if (lvl >= 4) {
        ctx.strokeStyle = '#c0c6cc'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(tx + 6, ty - th + 4); ctx.lineTo(tx + 6, ty - th - 16); ctx.stroke();
        ctx.fillStyle = '#ff4a3a'; ctx.beginPath(); ctx.arc(tx + 6, ty - th - 16, 1.8, 0, 6.3); ctx.fill();
      }
      for (const fx of [14, 22, W - 22, W - 14]) banner(ctx, fx, H - 4, col, 0, 12);
      levelPips(ctx, W - 6, H - 3, lvl);
    },
    windmill(ctx, W, H, lvl, col) {
      shadowEllipse(ctx, W / 2 + 6, H - 10, 14, 5);
      ctx.fillStyle = '#9aa0a6'; ctx.beginPath(); ctx.ellipse(W / 2, H - 12, 10, 4.5, 0, 0, Math.PI * 2); ctx.fill();
      const hub = H - 14 - 46 - lvl * 3 + 4;
      ctx.fillStyle = '#f2f4f6';
      ctx.beginPath(); ctx.moveTo(W / 2 - 3.5, H - 12); ctx.lineTo(W / 2 + 3.5, H - 12); ctx.lineTo(W / 2 + 1.5, hub); ctx.lineTo(W / 2 - 1.5, hub); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.fillRect(W / 2 + 0.5, hub, 2.5, H - 12 - hub);
      ctx.fillStyle = col; ctx.fillRect(W / 2 - 3, H - 24, 6, 2);
      ctx.fillStyle = '#e2e6ea'; ctx.fillRect(W / 2 - 7, hub - 3, 12, 6);
      ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 1; ctx.strokeRect(W / 2 - 6.5, hub - 2.5, 11, 5);
      levelPips(ctx, W - 4, H - 3, lvl);
    },
    temple(ctx, W, H, lvl, col) {
      shadowEllipse(ctx, W / 2 + 6, H - 8, W / 2, 12);
      ctx.fillStyle = '#9aa0a6'; ctx.fillRect(4, H - 16, W - 8, 12);
      block(ctx, 10, 18, W - 20, H - 34, 36, '#d8dde2', '#f1f3f5', 'none');
      for (let r = 0; r < 2; r++) for (let x = 16; x < W - 18; x += 10) if (r === 0 || Math.abs(x - W / 2) > 12) windowLit(ctx, x, H - 16 - 34 + 4 + r * 12, 6, 6);
      // the healing cross sign
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(W / 2, H - 16 - 28, 9, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#e03b3b'; ctx.fillRect(W / 2 - 2.5, H - 16 - 35, 5, 14); ctx.fillRect(W / 2 - 7, H - 16 - 30.5, 14, 5);
      // entrance canopy
      ctx.fillStyle = mix(col, '#ffffff', 0.3); ctx.fillRect(W / 2 - 14, H - 16 - 13, 28, 3);
      door(ctx, W / 2 - 7, H - 16 - 10, 14, 10);
      flatRoof(ctx, 10, 18, W - 20, H - 34, 36, col);
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(W / 2 + 12, 18 - 36 + 18, 8, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('H', W / 2 + 12, 18 - 36 + 18.5);
      levelPips(ctx, W - 6, H - 3, lvl);
    },
  },
  eastern: {
    keep(ctx, W, H, lvl, col) {
      shadowEllipse(ctx, W / 2 + 8, H - 6, W / 2 + 4, 14, 0.3);
      // the battered stone base
      ctx.fillStyle = '#a49d90'; ctx.fillRect(14, H - 52, W - 28, 24);
      ctx.save();
      ctx.beginPath(); ctx.moveTo(6, H - 6); ctx.lineTo(W - 6, H - 6); ctx.lineTo(W - 14, H - 30); ctx.lineTo(14, H - 30); ctx.closePath(); ctx.clip();
      ctx.fillStyle = '#8f897e'; ctx.fillRect(6, H - 30, W - 12, 24);
      bricks(ctx, 6, H - 30, W - 12, 24, '#8f897e');
      ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.fillRect(W / 2, H - 30, W / 2, 24);
      ctx.restore();
      const tiers = lvl >= 4 ? 4 : lvl >= 2 ? 3 : 2;
      let x = 18, w = W - 36, d = 22, by = H - 32;
      for (let i = 0; i < tiers; i++) {
        const hg = i === 0 ? 20 : 14;
        block(ctx, x, by - d, w, d, hg, '#e8e2d6', '#f3efe6', 'none');
        ctx.fillStyle = '#3a2418'; ctx.fillRect(x, by - hg, w, 2); ctx.fillRect(x, by - 2, w, 2);
        for (let xx = x + 5; xx < x + w - 6; xx += 9) if (i > 0 || Math.abs(xx + 2 - W / 2) > 8) windowLit(ctx, xx, by - hg + 5, 4, 5);
        if (i === 0) door(ctx, W / 2 - 6, by - 14, 12, 13);
        if (i === tiers - 1) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(W / 2, by - hg / 2, 3.5, 0, Math.PI * 2); ctx.fill(); }
        curvedRoof(ctx, x, by - d, w, d, hg, mix(ROOF, col, 0.18), 3);
        by -= hg + d * 0.4; x += 7; w -= 14; d = Math.max(12, d - 3);
      }
      banner(ctx, 10, H - 6, col, 0, 16); banner(ctx, W - 22, H - 6, col, 0, 16);
      levelPips(ctx, W - 6, H - 3, lvl);
    },
    temple(ctx, W, H, lvl, col) {
      shadowEllipse(ctx, W / 2 + 6, H - 8, W / 2, 12);
      ctx.fillStyle = '#d8d0bc'; ctx.fillRect(4, 10, W - 8, H - 14);
      ctx.strokeStyle = 'rgba(120,110,90,0.35)'; ctx.lineWidth = 1;
      for (let y = 16; y < H - 6; y += 4) { ctx.beginPath(); ctx.moveTo(6, y); ctx.lineTo(W - 6, y); ctx.stroke(); }
      // the pagoda
      const tiers = 3 + (lvl >= 3 ? 1 : 0) + (lvl >= 5 ? 1 : 0);
      let w = 36, d = 20, by = 60;
      for (let i = 0; i < tiers; i++) {
        const x = W / 2 - w / 2, hg = i === 0 ? 14 : 9;
        block(ctx, x, by - d, w, d, hg, shade(WOOD, 0.1), WOOD, 'none');
        if (i === 0) door(ctx, W / 2 - 4, by - 10, 8, 9);
        curvedRoof(ctx, x, by - d, w, d, hg, mix(ROOF, col, 0.15), 2);
        by -= hg + d * 0.32; w -= 6; d = Math.max(10, d - 2);
      }
      ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(W / 2, by - 4); ctx.lineTo(W / 2, by - 20); ctx.stroke();
      for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.ellipse(W / 2, by - 7 - i * 3.5, 3, 1.2, 0, 0, Math.PI * 2); ctx.stroke(); }
      // stone lanterns
      for (const lx of [12, W - 12]) {
        ctx.fillStyle = '#9a948a'; ctx.fillRect(lx - 1.5, H - 20, 3, 10); ctx.fillRect(lx - 4, H - 26, 8, 6);
        ctx.fillStyle = '#f5c35c'; ctx.fillRect(lx - 2, H - 25, 4, 3);
        ctx.fillStyle = '#6f6a62'; ctx.beginPath(); ctx.moveTo(lx - 6, H - 26); ctx.lineTo(lx, H - 31); ctx.lineTo(lx + 6, H - 26); ctx.closePath(); ctx.fill();
      }
      // the torii gate
      const tl = W / 2 - 22, tr = W / 2 + 22, tb = H - 4, tt = H - 42;
      ctx.fillStyle = '#c0392b'; ctx.fillRect(tl - 2, tt + 4, 4, tb - tt - 4); ctx.fillRect(tr - 2, tt + 4, 4, tb - tt - 4);
      ctx.fillRect(tl - 6, tt + 10, tr - tl + 12, 3);
      ctx.fillStyle = '#1e1a1a';
      ctx.beginPath(); ctx.moveTo(tl - 12, tt); ctx.quadraticCurveTo(W / 2, tt + 6, tr + 12, tt); ctx.lineTo(tr + 10, tt + 4); ctx.quadraticCurveTo(W / 2, tt + 9, tl - 10, tt + 4); ctx.closePath(); ctx.fill();
      ctx.fillStyle = col; ctx.fillRect(W / 2 - 3, tt + 5, 6, 5);
      levelPips(ctx, W - 6, H - 3, lvl);
    },
  },
};

function mine(ctx: CanvasRenderingContext2D, W: number, H: number, lvl: number, ore: string, rock: string, glow = false) {
  shadowEllipse(ctx, W / 2 + 6, H - 8, W / 2, 10);
  ctx.fillStyle = shade(rock, -0.1);
  moundPath(ctx, W / 2, H / 2 + 4, W / 2 - 2, H / 2 - 2, 7); ctx.fill();
  ctx.fillStyle = mix(toHex(rock), '#8a8070', 0.5);
  moundPath(ctx, W / 2 - 3, H / 2, W / 2 - 10, H / 2 - 8, 3); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  moundPath(ctx, W / 2 - 8, H / 2 - 6, W / 3 - 6, H / 4, 5); ctx.fill();
  // entrance
  ctx.fillStyle = '#120c08';
  ctx.beginPath(); ctx.moveTo(W / 2 - 10, H - 10); ctx.lineTo(W / 2 - 10, H - 22); ctx.arc(W / 2, H - 22, 10, Math.PI, 0); ctx.lineTo(W / 2 + 10, H - 10); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = WOOD; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(W / 2 - 11, H - 9); ctx.lineTo(W / 2 - 11, H - 30); ctx.lineTo(W / 2 + 11, H - 30); ctx.lineTo(W / 2 + 11, H - 9); ctx.stroke();
  // rails & cart
  ctx.strokeStyle = '#555'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(W / 2 - 4, H - 10); ctx.lineTo(W / 2 - 8, H); ctx.moveTo(W / 2 + 4, H - 10); ctx.lineTo(W / 2 + 8, H); ctx.stroke();
  ctx.fillStyle = '#5a4030'; ctx.fillRect(W - 22, H - 14, 14, 8);
  ctx.fillStyle = ore;
  for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(W - 19 + i * 3, H - 15, 2.4, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(W - 19, H - 5, 2, 0, 6.3); ctx.arc(W - 11, H - 5, 2, 0, 6.3); ctx.fill();
  // ore sparkles on mound
  for (let i = 0; i < (glow ? 5 : 6); i++) {
    const x = 10 + ((i * 37) % (W - 20)), y = 12 + ((i * 23) % (H / 2));
    if (glow) {
      ctx.fillStyle = ore;
      ctx.beginPath(); ctx.moveTo(x - 3, y + 4); ctx.lineTo(x, y - 7); ctx.lineTo(x + 3, y + 4); ctx.closePath(); ctx.fill();
    } else { ctx.fillStyle = ore; ctx.fillRect(x, y, 2.5, 2.5); }
  }
  levelPips(ctx, W - 6, H - 2, lvl);
}

const spriteCache = new Map<string, HTMLCanvasElement>();

export function buildingSprite(type: string, w: number, h: number, level: number, color: string, style?: string): HTMLCanvasElement {
  const key = `${type}|${level}|${color}|${style || ''}`;
  let c = spriteCache.get(key);
  if (c) return c;
  const W = w * TILE, H = h * TILE;
  c = document.createElement('canvas');
  c.width = W + SPRITE_PAD * 2;
  c.height = H + SPRITE_TOP + SPRITE_PAD;
  const ctx = c.getContext('2d')!;
  ctx.translate(SPRITE_PAD, SPRITE_TOP);
  useStyle(style);
  try { (STYLE_P[ST]?.[type] || P[type] || P.wall)(ctx, W, H, level, color); } finally { useStyle('medieval'); }
  spriteCache.set(key, c);
  if (spriteCache.size > 600) spriteCache.delete(spriteCache.keys().next().value!);
  return c;
}

/** Animated parts drawn every frame on top of the cached sprite. (x,y) = footprint top-left. */
export function buildingDynamic(ctx: CanvasRenderingContext2D, type: string, x: number, y: number, W: number, H: number, level: number, col: string, t: number, active: boolean, style?: string) {
  const spin = active ? t : 0;
  if (type === 'windmill' && style === 'modern') {
    // a three-bladed wind turbine
    const hx = x + W / 2 - 4, hy = y + H - 14 - 46 - level * 3 + 4;
    ctx.save(); ctx.translate(hx, hy); ctx.rotate(spin * 2.2);
    for (let i = 0; i < 3; i++) {
      ctx.rotate(Math.PI * 2 / 3);
      ctx.fillStyle = '#f7f9fa';
      ctx.beginPath(); ctx.moveTo(-1.8, 0); ctx.lineTo(1.8, 0); ctx.lineTo(0.8, 32); ctx.lineTo(-0.4, 32); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 0.6; ctx.stroke();
    }
    ctx.fillStyle = '#d0d4d8'; ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  } else if (type === 'windmill') {
    const hx = x + W / 2, hy = y + H - 14 - 46 - level * 3 + 4;
    ctx.save(); ctx.translate(hx, hy); ctx.rotate(spin * 1.6);
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = '#5a3a1c'; ctx.fillRect(-1.5, 0, 3, 34);
      ctx.fillStyle = 'rgba(240,230,210,0.92)'; ctx.fillRect(1.5, 8, 8, 25);
      ctx.strokeStyle = '#7a5a3a'; ctx.lineWidth = 0.6; ctx.strokeRect(1.5, 8, 8, 25);
    }
    ctx.fillStyle = '#3a2a1a'; ctx.beginPath(); ctx.arc(0, 0, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  } else if (type === 'watermill') {
    const cx = x + W - 11, cy = y + H / 2 + 6;
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(spin * 1.2);
    ctx.strokeStyle = '#5a3a1c'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 8; i++) { ctx.rotate(Math.PI / 4); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 14); ctx.stroke(); ctx.fillStyle = '#7a4a22'; ctx.fillRect(-3, 12, 6, 4); }
    ctx.restore();
  } else if (type === 'manashrine') {
    const cx = x + W / 2, cy = y + H / 2 - 18 - Math.sin(t * 2) * 4;
    const pulse = active ? 0.6 + 0.4 * Math.sin(t * 3) : 0.2;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, 34);
    g.addColorStop(0, `rgba(220,190,255,${0.9 * pulse})`); g.addColorStop(1, 'rgba(140,80,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, 34, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.sin(t) * 0.2);
    ctx.fillStyle = mix(col, '#9b6bff', 0.6);
    ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(8, 0); ctx.lineTo(0, 16); ctx.lineTo(-8, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(8, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
    ctx.restore();
    if (active) {
      ctx.strokeStyle = `rgba(200,160,255,${0.5 * pulse})`; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(x + W / 2, y + H / 2 + 2, W / 2 - 18, (H / 2 - 26), 0, t, t + 4); ctx.stroke();
    }
  } else if (type === 'magetower') {
    const cx = x + W / 2, cy = y + H - 14 - 66 - level * 5 - 36 - Math.sin(t * 2.4) * 2;
    const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, 14);
    g.addColorStop(0, active ? 'rgba(240,220,255,1)' : 'rgba(160,150,170,1)'); g.addColorStop(0.4, active ? 'rgba(170,110,255,0.8)' : 'rgba(110,100,120,0.6)'); g.addColorStop(1, 'rgba(120,60,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, 14, 0, Math.PI * 2); ctx.fill();
  } else if (type === 'keep' || type === 'watchtower') {
    // fluttering banners on the medieval keep's towers
    if (type === 'keep' && (!style || style === 'medieval')) {
      banner(ctx, x + 12, y + 16 - 44 - level * 7 - 22 - level * 2 + 2, col, t, 8);
      banner(ctx, x + W - 12, y + 16 - 44 - level * 7 - 22 - level * 2 + 2, col, t + 1, 8);
    }
  } else if (type === 'blacksmith' && active) {
    const f = 0.5 + 0.5 * Math.sin(t * 13) * Math.sin(t * 7);
    ctx.fillStyle = `rgba(255,160,40,${0.25 + f * 0.35})`;
    ctx.beginPath(); ctx.arc(x + 15, y + 30, 9, 0, Math.PI * 2); ctx.fill();
  } else if (type === 'temple' && active) {
    ctx.fillStyle = `rgba(255,240,180,${0.12 + 0.06 * Math.sin(t * 2)})`;
    ctx.beginPath(); ctx.ellipse(x + W / 2, y + H / 2, W / 2 + 30, H / 2 + 20, 0, 0, Math.PI * 2); ctx.fill();
  }
}

// ------------------------------------------------------------------ trees
const treeSprites: HTMLCanvasElement[] = [];
export function treeSprite(kind: number): HTMLCanvasElement {
  if (treeSprites[kind]) return treeSprites[kind];
  const c = document.createElement('canvas');
  c.width = 72; c.height = 92;
  const ctx = c.getContext('2d')!;
  const bx = 36, by = 82;
  shadowEllipse(ctx, bx + 10, by - 2, 22, 8, 0.3);
  if (kind <= 1) {
    ctx.fillStyle = '#5a3a1c'; ctx.fillRect(bx - 3, by - 22, 6, 22);
    const base = kind === 0 ? '#3f8a3a' : '#4e9a40';
    const blobs: [number, number, number][] = [[0, -38, 18], [-12, -30, 13], [12, -30, 13], [-6, -48, 12], [8, -46, 12], [0, -26, 12]];
    for (const [dx, dy, r] of blobs) { ctx.fillStyle = shade(base, -0.35); ctx.beginPath(); ctx.arc(bx + dx + 2, by + dy + 3, r, 0, Math.PI * 2); ctx.fill(); }
    for (const [dx, dy, r] of blobs) { ctx.fillStyle = base; ctx.beginPath(); ctx.arc(bx + dx, by + dy, r, 0, Math.PI * 2); ctx.fill(); }
    for (const [dx, dy, r] of blobs) { ctx.fillStyle = shade(base, 0.22); ctx.beginPath(); ctx.arc(bx + dx - r * 0.3, by + dy - r * 0.35, r * 0.45, 0, Math.PI * 2); ctx.fill(); }
    if (kind === 1) { ctx.fillStyle = '#d94040'; for (const [dx, dy] of [[-8, -34], [6, -42], [10, -28], [-2, -50]]) { ctx.beginPath(); ctx.arc(bx + dx, by + dy, 2, 0, 6.3); ctx.fill(); } }
  } else {
    ctx.fillStyle = '#4a2e14'; ctx.fillRect(bx - 2.5, by - 14, 5, 14);
    const base = kind === 2 ? '#2f6e3a' : '#255a34';
    for (let i = 0; i < 4; i++) {
      const y = by - 12 - i * 14, w = 22 - i * 4.5;
      ctx.fillStyle = shade(base, -0.25);
      ctx.beginPath(); ctx.moveTo(bx - w, y); ctx.lineTo(bx, y - 22); ctx.lineTo(bx + w, y); ctx.closePath(); ctx.fill();
      ctx.fillStyle = base;
      ctx.beginPath(); ctx.moveTo(bx - w, y - 1); ctx.lineTo(bx, y - 22); ctx.lineTo(bx + w * 0.25, y - 2); ctx.closePath(); ctx.fill();
      if (kind === 3) { ctx.fillStyle = 'rgba(240,248,255,0.8)'; ctx.beginPath(); ctx.moveTo(bx - w * 0.5, y - 10); ctx.lineTo(bx, y - 22); ctx.lineTo(bx + w * 0.3, y - 12); ctx.closePath(); ctx.fill(); }
    }
  }
  treeSprites[kind] = c;
  return c;
}

// ------------------------------------------------------------------ characters
const SKIN = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#7fae4a'];

export interface CharOpts {
  color: string; armor: number; cls: string; weapon: number; swing: number; walk: number; moving: boolean;
  scale?: number; flags?: number; skin?: number; alpha?: number; hood?: string; shieldCol?: string; spear?: boolean;
  forged?: number;
  /** civilisation style (STYLES); lord = this is a player's own hero, not a soldier */
  style?: string; lord?: boolean;
}
const ARMOR_COLS = ['#7a5c3c', '#8b5a2b', '#9aa4ad', '#c9d1d9', '#9f7bff'];
const STYLE_ARMOR: Record<string, string[]> = {
  egyptian: ['#efe4c6', '#e6d7a8', '#d9c27a', '#e3bf45', '#ffd34d'],
  modern: ['#5f6d4c', '#4f5d3e', '#3d444c', '#2c3036', '#1c1f24'],
  eastern: ['#7a3a2a', '#8a2a22', '#a8322a', '#5a1a1a', '#2a2a3a'],
};

/** Egyptian god-lord: a soft golden radiance and spread falcon wings behind the body. */
function godAura(ctx: CanvasRenderingContext2D, col: string, bob: number) {
  const g = ctx.createRadialGradient(0, -6 + bob, 4, 0, -6 + bob, 30);
  g.addColorStop(0, 'rgba(255,220,120,0.45)'); g.addColorStop(1, 'rgba(255,200,80,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, -6 + bob, 30, 0, Math.PI * 2); ctx.fill();
  const flap = Math.sin(bob * 2) * 1.5;
  for (const sx of [-1, 1]) {
    ctx.save(); ctx.scale(sx, 1);
    ctx.fillStyle = '#e3bf45';
    ctx.beginPath(); ctx.moveTo(4, -6 + bob);
    ctx.quadraticCurveTo(18, -22 + bob - flap, 27, -16 + bob - flap);
    ctx.quadraticCurveTo(22, -8 + bob, 25, -2 + bob);
    ctx.quadraticCurveTo(16, -2 + bob, 6, 2 + bob); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#2f6fb0'; ctx.lineWidth = 1.2;
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(8 + i * 2, -4 + bob + i); ctx.lineTo(22 - i, -14 + bob + i * 5 - flap); ctx.stroke(); }
    ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(6, -6 + bob); ctx.quadraticCurveTo(18, -20 + bob - flap, 26, -15 + bob - flap); ctx.stroke();
    ctx.restore();
  }
}

/** Headgear per style. Returns false to fall back to the medieval helmets and hats. */
function styleHead(ctx: CanvasRenderingContext2D, o: CharOpts, hy: number, a: number, facingUp: boolean): boolean {
  const st = o.style;
  if (!st || st === 'medieval') return false;
  if (st === 'egyptian') {
    // the nemes headcloth: gold and lapis for a god, linen and the realm's colour for soldiers
    const c1 = o.lord ? '#e3bf45' : '#f2ead4', c2 = o.lord ? '#2f6fb0' : o.color;
    ctx.fillStyle = c1;
    ctx.beginPath(); ctx.moveTo(-8, hy + 7); ctx.lineTo(-7.5, hy - 2); ctx.arc(0, hy - 2, 7.5, Math.PI, 0); ctx.lineTo(8, hy + 7); ctx.lineTo(5, hy + 7); ctx.lineTo(5, hy); ctx.lineTo(-5, hy); ctx.lineTo(-5, hy + 7); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = c2; ctx.lineWidth = 1.1;
    for (let i = -6; i <= 6; i += 3) { ctx.beginPath(); ctx.moveTo(i, hy - 8.5 + Math.abs(i) * 0.35); ctx.lineTo(i * 1.15, hy + (Math.abs(i) > 4 ? 7 : -1)); ctx.stroke(); }
    if (o.lord) {
      ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.arc(Math.cos(a) * 2, hy - 8, 1.8, 0, Math.PI * 2); ctx.fill(); // the uraeus
      if (facingUp) { ctx.fillStyle = '#c9a227'; ctx.fillRect(-2, hy + 4, 4, 6); }
    }
    return true;
  }
  if (st === 'modern') {
    if (o.lord) {
      ctx.fillStyle = '#1e1a18'; ctx.beginPath(); ctx.arc(0, hy - 2.5, 6.6, Math.PI, 0); ctx.fill(); // short hair
      if (!facingUp) { // sunglasses
        const fx = Math.cos(a) * 2.5;
        ctx.fillStyle = '#0e0e10'; ctx.fillRect(fx - 4.5, hy - 2, 9, 2.6);
        ctx.fillStyle = 'rgba(140,200,255,0.6)'; ctx.fillRect(fx - 3.8, hy - 1.6, 2, 1);
      }
      return true;
    }
    if (o.cls === 'steward') { ctx.fillStyle = '#f2c230'; ctx.beginPath(); ctx.arc(0, hy - 1.5, 7.4, Math.PI, 0); ctx.fill(); ctx.fillRect(-8.5, hy - 2, 17, 2); return true; }
    if (o.cls === 'ranger') { ctx.fillStyle = '#4f5d3e'; ctx.beginPath(); ctx.arc(0, hy - 2, 7, Math.PI, 0); ctx.fill(); ctx.fillRect(-1, hy - 3, 9 * Math.sign(Math.cos(a) || 1), 2); return true; }
    ctx.fillStyle = '#56633f'; ctx.beginPath(); ctx.arc(0, hy - 1, 7.6, Math.PI, 0); ctx.lineTo(7.6, hy + 1); ctx.lineTo(-7.6, hy + 1); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(30,40,20,0.5)'; ctx.fillRect(-4, hy - 5, 2.5, 2); ctx.fillRect(1.5, hy - 6, 3, 2);
    ctx.strokeStyle = '#2a2a2a'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(-6, hy + 1); ctx.lineTo(-4, hy + 5); ctx.moveTo(6, hy + 1); ctx.lineTo(4, hy + 5); ctx.stroke();
    return true;
  }
  if (st === 'eastern') {
    if (o.lord) {
      // kabuto with gilded crescent crest
      ctx.fillStyle = '#2a2a3a'; ctx.beginPath(); ctx.arc(0, hy - 1, 7.6, Math.PI, 0); ctx.lineTo(9, hy + 3); ctx.lineTo(-9, hy + 3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#a8322a'; ctx.fillRect(-9, hy + 1, 18, 2);
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-8, hy - 14); ctx.quadraticCurveTo(0, hy - 2, 8, hy - 14); ctx.stroke();
      return true;
    }
    // the jingasa: a flat conical hat
    ctx.fillStyle = o.cls === 'ranger' || o.cls === 'steward' ? '#d9b866' : '#2a2a30';
    ctx.beginPath(); ctx.moveTo(-11, hy + 0.5); ctx.lineTo(0, hy - 8); ctx.lineTo(11, hy + 0.5); ctx.quadraticCurveTo(0, hy + 2.5, -11, hy + 0.5); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 0.8; ctx.stroke();
    if (o.cls !== 'ranger' && o.cls !== 'steward') { ctx.fillStyle = o.color; ctx.beginPath(); ctx.arc(0, hy - 4, 1.6, 0, Math.PI * 2); ctx.fill(); }
    return true;
  }
  return false;
}

export function drawCharacter(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, o: CharOpts) {
  const s = o.scale || 1;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
  const bob = o.moving ? Math.sin(o.walk * 10) * 1.2 : 0;
  shadowEllipse(ctx, 2, 12, 12, 5, 0.3);
  // legs
  const step = o.moving ? Math.sin(o.walk * 10) * 4 : 0;
  ctx.fillStyle = '#3a2a1e';
  ctx.beginPath(); ctx.ellipse(-4, 9 + step * 0.4, 3, 4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(4, 9 - step * 0.4, 3, 4, 0, 0, Math.PI * 2); ctx.fill();
  const facingUp = Math.sin(a) < -0.3;
  const armorCol = (o.style && STYLE_ARMOR[o.style] || ARMOR_COLS)[o.armor] || ARMOR_COLS[0];
  const god = o.lord && o.style === 'egyptian';
  if (god) godAura(ctx, o.color, bob);
  if (o.style === 'eastern' && o.cls !== 'steward') {
    // sashimono: a little banner in the realm's colour worn on the back
    ctx.strokeStyle = '#3a2418'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-5, 0 + bob); ctx.lineTo(-5, -26 + bob); ctx.stroke();
    ctx.fillStyle = o.color; ctx.fillRect(-5, -26 + bob, 7, 11);
    ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.beginPath(); ctx.arc(-1.5, -20.5 + bob, 1.8, 0, Math.PI * 2); ctx.fill();
  }
  if (facingUp) drawWeapon(ctx, a, o, bob);
  // cape
  if (!facingUp && o.style !== 'modern' && !god) {
    ctx.fillStyle = shade(o.color, -0.2);
    ctx.beginPath(); ctx.moveTo(-9, -6 + bob); ctx.quadraticCurveTo(-11, 6, -7, 9 + bob); ctx.lineTo(7, 9 + bob); ctx.quadraticCurveTo(11, 6, 9, -6 + bob); ctx.closePath(); ctx.fill();
  }
  // torso
  ctx.fillStyle = shade(armorCol, -0.3);
  ctx.beginPath(); ctx.ellipse(0, 1 + bob, 10, 9, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = armorCol;
  ctx.beginPath(); ctx.ellipse(0, 0 + bob, 9, 8, 0, 0, Math.PI * 2); ctx.fill();
  if (o.armor >= 2) { ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.beginPath(); ctx.ellipse(-3, -3 + bob, 4, 3, 0, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = o.color; ctx.fillRect(-8, 2 + bob, 16, 2.5); // team sash
  if (o.style === 'modern' && !o.lord && o.cls !== 'steward') {
    ctx.fillStyle = 'rgba(40,50,25,0.45)';
    ctx.beginPath(); ctx.ellipse(-4, -3 + bob, 2.5, 1.6, 0.4, 0, 6.3); ctx.ellipse(4, -1 + bob, 2, 1.4, -0.3, 0, 6.3); ctx.ellipse(1, 5 + bob, 2.4, 1.3, 0, 0, 6.3); ctx.fill();
  }
  if (god) {
    // the broad gold collar
    ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, -6 + bob, 6.5, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    ctx.strokeStyle = '#2f6fb0'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(0, -6 + bob, 8.5, 0.18 * Math.PI, 0.82 * Math.PI); ctx.stroke();
  }
  if (o.style === 'modern' && o.lord && !facingUp) { ctx.fillStyle = o.color; ctx.beginPath(); ctx.moveTo(-1.5, -6 + bob); ctx.lineTo(1.5, -6 + bob); ctx.lineTo(0.8, 2 + bob); ctx.lineTo(-0.8, 2 + bob); ctx.closePath(); ctx.fill(); }
  if (facingUp && o.style !== 'modern' && !god) {
    ctx.fillStyle = o.color;
    ctx.beginPath(); ctx.moveTo(-9, -6 + bob); ctx.quadraticCurveTo(-11, 8, -7, 11 + bob); ctx.lineTo(7, 11 + bob); ctx.quadraticCurveTo(11, 8, 9, -6 + bob); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.fillRect(-1, -4 + bob, 2, 14);
  }
  // head
  const skin = SKIN[o.skin ?? 0];
  const hy = -11 + bob;
  ctx.fillStyle = shade(skin, -0.25); ctx.beginPath(); ctx.arc(0.5, hy + 0.5, 7, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(0, hy, 6.5, 0, Math.PI * 2); ctx.fill();
  // face direction hint
  if (!facingUp) {
    ctx.fillStyle = '#2a1a10';
    const fx = Math.cos(a) * 2.5;
    ctx.fillRect(fx - 3, hy - 1, 1.6, 1.8); ctx.fillRect(fx + 1.4, hy - 1, 1.6, 1.8);
  }
  // headgear
  if (styleHead(ctx, o, hy, a, facingUp)) { /* drawn by the style */ }
  else if (o.hood) {
    ctx.fillStyle = o.hood;
    ctx.beginPath(); ctx.arc(0, hy - 1, 7.5, Math.PI * 0.9, Math.PI * 2.1); ctx.lineTo(5, hy + 4); ctx.lineTo(-5, hy + 4); ctx.closePath(); ctx.fill();
  } else if (o.cls === 'mage') {
    ctx.fillStyle = shade(o.color, -0.3);
    ctx.beginPath(); ctx.ellipse(0, hy - 4, 9, 3, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-6, hy - 4); ctx.quadraticCurveTo(2, hy - 12, 4, hy - 20); ctx.lineTo(6, hy - 4); ctx.closePath(); ctx.fill();
  } else if (o.armor >= 2) {
    ctx.fillStyle = o.armor >= 4 ? '#b9a0ff' : '#b8c0c8';
    ctx.beginPath(); ctx.arc(0, hy - 1, 7.2, Math.PI, 0); ctx.lineTo(7.2, hy + 1); ctx.lineTo(-7.2, hy + 1); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(-4, hy - 6, 3, 3);
    if (o.armor >= 3) { ctx.fillStyle = o.color; ctx.fillRect(-1, hy - 11, 2, 5); }
  } else if (o.cls === 'ranger') {
    ctx.fillStyle = '#3e5a2c';
    ctx.beginPath(); ctx.arc(0, hy - 1, 7.5, Math.PI * 0.9, Math.PI * 2.1); ctx.lineTo(5, hy + 4); ctx.lineTo(-5, hy + 4); ctx.closePath(); ctx.fill();
  } else {
    ctx.fillStyle = ['#3a2412', '#e8c070', '#8a3a1a', '#1a1a1a'][(o.skin ?? 0) % 4];
    ctx.beginPath(); ctx.arc(0, hy - 2, 6.5, Math.PI, 0); ctx.fill();
  }
  if (o.shieldCol) {
    ctx.fillStyle = o.shieldCol;
    const sx = Math.cos(a - 1.3) * 9, sy = Math.sin(a - 1.3) * 7 + bob;
    ctx.beginPath(); ctx.ellipse(sx, sy, 6, 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ddd'; ctx.lineWidth = 1.2; ctx.stroke();
  }
  if (!facingUp) drawWeapon(ctx, a, o, bob);
  ctx.restore();
}

function drawWeapon(ctx: CanvasRenderingContext2D, a: number, o: CharOpts, bob: number) {
  const w = o.spear ? -1 : o.weapon;
  const melee = w === 0 || w === 3 || w === 6 || w === 7 || w === -1;
  let ang = a;
  let trail = 0;
  const sw = o.swing;
  if (melee && sw >= 0 && sw < 0.28) {
    const k = sw / 0.28;
    const arc = w === -1 ? 0 : 1.9;
    if (w === -1) { ang = a; }
    else { ang = a - arc / 2 + arc * k; trail = 1 - k; }
  }
  const hx = Math.cos(ang) * 10, hy = Math.sin(ang) * 8 + bob + 1;
  ctx.save();
  ctx.translate(hx, hy);
  ctx.rotate(ang);
  if (w === -1) { // spear
    const thrust = sw >= 0 && sw < 0.25 ? Math.sin((sw / 0.25) * Math.PI) * 8 : 0;
    ctx.translate(thrust, 0);
    ctx.strokeStyle = '#6b4423'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(18, 0); ctx.stroke();
    ctx.fillStyle = '#d0d6dc'; ctx.beginPath(); ctx.moveTo(18, -3); ctx.lineTo(26, 0); ctx.lineTo(18, 3); ctx.closePath(); ctx.fill();
  } else if (w === 0) { // sword
    ctx.fillStyle = '#5a3a1c'; ctx.fillRect(-2, -1.5, 5, 3);
    ctx.fillStyle = '#c9a227'; ctx.fillRect(3, -4, 2, 8);
    ctx.fillStyle = '#dfe6ee'; ctx.beginPath(); ctx.moveTo(5, -2); ctx.lineTo(24, -1.2); ctx.lineTo(27, 0); ctx.lineTo(24, 1.2); ctx.lineTo(5, 2); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fillRect(6, -0.5, 17, 0.8);
  } else if (w === 7) { // runeblade
    ctx.fillStyle = '#2a1a30'; ctx.fillRect(-3, -1.8, 6, 3.6);
    ctx.fillStyle = '#7a5cc0'; ctx.fillRect(3, -5, 2.5, 10);
    ctx.fillStyle = '#c8d0ea'; ctx.beginPath(); ctx.moveTo(5.5, -2.6); ctx.lineTo(29, -1.6); ctx.lineTo(33, 0); ctx.lineTo(29, 1.6); ctx.lineTo(5.5, 2.6); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(170,120,255,0.9)';
    for (let i = 0; i < 4; i++) ctx.fillRect(9 + i * 5, -0.8, 2.5, 1.6);
  } else if (w === 3) { // axe
    ctx.strokeStyle = '#6b4423'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(22, 0); ctx.stroke();
    ctx.fillStyle = '#b8c0c8'; ctx.beginPath(); ctx.moveTo(16, -1); ctx.quadraticCurveTo(22, -12, 27, -9); ctx.lineTo(24, 0); ctx.lineTo(27, 9); ctx.quadraticCurveTo(22, 12, 16, 1); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#6a7078'; ctx.lineWidth = 1; ctx.stroke();
  } else if (w === 6) { // warhammer
    ctx.strokeStyle = '#4a3020'; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(24, 0); ctx.stroke();
    ctx.fillStyle = '#707880'; ctx.fillRect(20, -8, 10, 16);
    ctx.fillStyle = '#9aa2aa'; ctx.fillRect(20, -8, 10, 4);
    ctx.fillStyle = '#c9a227'; ctx.fillRect(18, -2, 2, 4);
  } else if (w === 2) { // bow
    const pull = sw >= 0 && sw < 0.3 ? (1 - sw / 0.3) * 5 : 0;
    ctx.strokeStyle = '#7a4a22'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(2, 0, 13, -1.25, 1.25); ctx.stroke();
    ctx.strokeStyle = '#eee'; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(2 + Math.cos(-1.25) * 13, Math.sin(-1.25) * 13); ctx.lineTo(-pull, 0); ctx.lineTo(2 + Math.cos(1.25) * 13, Math.sin(1.25) * 13); ctx.stroke();
  } else if (w === 8) { // stormbow
    const pull = sw >= 0 && sw < 0.3 ? (1 - sw / 0.3) * 5 : 0;
    ctx.strokeStyle = '#2e3a5a'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.arc(2, 0, 14, -1.3, 1.3); ctx.stroke();
    ctx.strokeStyle = '#9ad8ff'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(2, 0, 14, -1.3, 1.3); ctx.stroke();
    ctx.strokeStyle = `rgba(180,230,255,${0.6 + Math.random() * 0.4})`; ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.moveTo(2 + Math.cos(-1.3) * 14, Math.sin(-1.3) * 14); ctx.lineTo(-pull, 0); ctx.lineTo(2 + Math.cos(1.3) * 14, Math.sin(1.3) * 14); ctx.stroke();
  } else if (w === 4) { // crossbow
    ctx.fillStyle = '#5a3a1c'; ctx.fillRect(-2, -2, 20, 4);
    ctx.strokeStyle = '#555'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(10, 0, 11, -1.1, 1.1); ctx.stroke();
    ctx.fillStyle = '#888'; ctx.fillRect(14, -1, 8, 2);
  } else if (w === 1 || w === 5) { // wand / fire staff
    const len = w === 5 ? 26 : 16;
    ctx.strokeStyle = w === 5 ? '#4a2a14' : '#8a6a4a'; ctx.lineWidth = w === 5 ? 3 : 2;
    ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(len, 0); ctx.stroke();
    const glow = sw >= 0 && sw < 0.25 ? 1 : 0.6;
    const col = w === 5 ? `rgba(255,140,40,${glow})` : `rgba(120,220,255,${glow})`;
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(len + 2, 0, w === 5 ? 5 : 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.beginPath(); ctx.arc(len + 1, -1, 1.5, 0, Math.PI * 2); ctx.fill();
  }
  if (o.forged && o.forged >= 2) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = o.forged >= 5 ? 'rgba(255,200,60,0.35)' : o.forged >= 4 ? 'rgba(180,120,255,0.3)' : 'rgba(120,200,255,0.25)';
    ctx.beginPath(); ctx.ellipse(14, 0, 16, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();
  if (trail > 0) {
    ctx.strokeStyle = o.forged && o.forged >= 3 ? `rgba(200,170,255,${trail * 0.7})` : `rgba(255,255,255,${trail * 0.55})`;
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(0, bob, w === 6 ? 30 : 26, a - 0.95, ang); ctx.stroke();
  }
}

// ------------------------------------------------------------------ army units & caravans
export function drawCart(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, walk: number, col: string) {
  ctx.save();
  ctx.translate(x, y);
  shadowEllipse(ctx, 0, 10, 26, 8, 0.3);
  const flip = Math.cos(a) < 0 ? -1 : 1;
  ctx.scale(flip, 1);
  const bob = Math.sin(walk * 8) * 1;
  // ox
  ctx.fillStyle = '#6b4a2b';
  ctx.beginPath(); ctx.ellipse(18, 2 + bob, 11, 7, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(28, -1 + bob, 5, 4.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e8dcc0'; ctx.fillRect(27, -7 + bob, 1.5, 4); ctx.fillRect(30, -7 + bob, 1.5, 4);
  ctx.fillStyle = '#3a2a1a';
  for (const lx of [12, 22]) { const st = Math.sin(walk * 8 + lx) * 2; ctx.fillRect(lx + st, 7, 2.5, 6); ctx.fillRect(lx + 3 - st, 7, 2.5, 6); }
  // shaft
  ctx.strokeStyle = '#5a3a1c'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-2, 2); ctx.lineTo(12, 2); ctx.stroke();
  // cart bed with goods
  ctx.fillStyle = '#8b5a2b'; ctx.fillRect(-22, -6, 22, 11);
  ctx.fillStyle = '#a0703a'; ctx.fillRect(-22, -6, 22, 3);
  ctx.fillStyle = '#c9a26b'; ctx.beginPath(); ctx.ellipse(-15, -8, 6, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#d8b878'; ctx.beginPath(); ctx.ellipse(-7, -9, 5, 4.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = col; ctx.fillRect(-21, -2, 20, 2);
  // wheel
  ctx.strokeStyle = '#3a2412'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(-11, 7, 6, 0, Math.PI * 2); ctx.stroke();
  ctx.save(); ctx.translate(-11, 7); ctx.rotate(walk * 3);
  ctx.beginPath(); ctx.moveTo(-6, 0); ctx.lineTo(6, 0); ctx.moveTo(0, -6); ctx.lineTo(0, 6); ctx.stroke(); ctx.restore();
  ctx.restore();
}

export function drawRam(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, swing: number, col: string) {
  ctx.save();
  ctx.translate(x, y);
  shadowEllipse(ctx, 0, 12, 26, 9, 0.35);
  ctx.rotate(a);
  const thrust = swing >= 0 && swing < 0.4 ? Math.sin(swing / 0.4 * Math.PI) * 10 : 0;
  // frame & roof
  ctx.fillStyle = '#5a3a1c'; ctx.fillRect(-20, -13, 36, 26);
  ctx.fillStyle = '#7a5230'; ctx.fillRect(-18, -11, 32, 22);
  ctx.strokeStyle = '#4a2e16'; ctx.lineWidth = 1;
  for (let i = -16; i < 14; i += 5) { ctx.beginPath(); ctx.moveTo(i, -11); ctx.lineTo(i, 11); ctx.stroke(); }
  ctx.fillStyle = col; ctx.fillRect(-18, -2, 32, 4);
  // ram log
  ctx.fillStyle = '#6b4423'; ctx.fillRect(-10 + thrust, -3.5, 36, 7);
  ctx.fillStyle = '#707880'; ctx.beginPath(); ctx.moveTo(26 + thrust, -6); ctx.lineTo(33 + thrust, 0); ctx.lineTo(26 + thrust, 6); ctx.closePath(); ctx.fill();
  // wheels
  ctx.fillStyle = '#2a1a10';
  for (const [wx, wy] of [[-14, -14], [8, -14], [-14, 14], [8, 14]]) { ctx.beginPath(); ctx.ellipse(wx, wy, 5, 2.5, 0, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}

export function drawKnightRider(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, walk: number, moving: boolean, swing: number, col: string, skin: number, style?: string) {
  ctx.save();
  ctx.translate(x, y);
  shadowEllipse(ctx, 0, 12, 22, 8, 0.32);
  const flip = Math.cos(a) < 0 ? -1 : 1;
  ctx.save();
  ctx.scale(flip, 1);
  const gallop = moving ? Math.sin(walk * 11) : 0;
  // horse
  ctx.fillStyle = '#4a3020';
  for (const [lx, ph] of [[-12, 0], [-6, 1.5], [8, 0.7], [13, 2.2]] as [number, number][]) {
    const st = moving ? Math.sin(walk * 11 + ph) * 3 : 0;
    ctx.fillRect(lx + st, 4, 3, 10);
  }
  ctx.fillStyle = '#6b4a30';
  ctx.beginPath(); ctx.ellipse(0, 2 + gallop, 17, 8, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(12, -2 + gallop); ctx.lineTo(19, -14 + gallop); ctx.lineTo(25, -11 + gallop); ctx.lineTo(18, 2 + gallop); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#2a1a10'; ctx.fillRect(15, -15 + gallop, 4, 9);
  ctx.strokeStyle = '#2a1a10'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-17, 0 + gallop); ctx.quadraticCurveTo(-23, 4, -21, 10); ctx.stroke();
  // caparison in banner colour
  ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(-12, -3 + gallop); ctx.lineTo(10, -3 + gallop); ctx.lineTo(8, 7 + gallop); ctx.lineTo(-10, 7 + gallop); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.restore();
  // rider
  drawCharacter(ctx, x, y - 12, a, { color: col, armor: 3, cls: 'knight', weapon: 0, swing, walk: 0, moving: false, scale: 0.8, skin, shieldCol: col, style });
}

// ------------------------------------------------------------------ monsters
export function drawMonster(ctx: CanvasRenderingContext2D, type: number, x: number, y: number, a: number, walk: number, swing: number, night: number) {
  ctx.save();
  ctx.translate(x, y);
  const bob = Math.sin(walk * 9) * 1.2;
  switch (type) {
    case 0: case 1: { // wolf, boar - quadrupeds drawn rotated
      const boar = type === 1;
      shadowEllipse(ctx, 2, 8, boar ? 16 : 17, 6, 0.3);
      ctx.rotate(a);
      const body = boar ? '#7a4e32' : '#6b6b70';
      const lunge = swing >= 0 && swing < 0.25 ? Math.sin(swing / 0.25 * Math.PI) * 5 : 0;
      ctx.translate(lunge, 0);
      // legs
      ctx.fillStyle = shade(body, -0.35);
      const l = Math.sin(walk * 12) * 3;
      for (const [lx, ly, ph] of [[-7, -6, 1], [-7, 6, -1], [7, -6, -1], [7, 6, 1]] as [number, number, number][]) { ctx.beginPath(); ctx.ellipse(lx + l * ph, ly, 3, 2.5, 0, 0, Math.PI * 2); ctx.fill(); }
      if (!boar) { ctx.strokeStyle = body; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(-12, 0); ctx.quadraticCurveTo(-20, Math.sin(walk * 6) * 4, -22, 2); ctx.stroke(); }
      ctx.fillStyle = body; ctx.beginPath(); ctx.ellipse(0, 0, boar ? 13 : 13, boar ? 10 : 7.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = shade(body, 0.15); ctx.beginPath(); ctx.ellipse(-2, -2, 8, 3.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = body; ctx.beginPath(); ctx.ellipse(13, 0, boar ? 7 : 7, boar ? 6.5 : 5, 0, 0, Math.PI * 2); ctx.fill();
      if (boar) {
        ctx.fillStyle = '#c89878'; ctx.beginPath(); ctx.ellipse(19, 0, 3, 3.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#fff8e0'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(17, -3); ctx.lineTo(21, -6); ctx.moveTo(17, 3); ctx.lineTo(21, 6); ctx.stroke();
      } else {
        ctx.fillStyle = shade(body, -0.2); ctx.beginPath(); ctx.ellipse(19, 0, 4, 2.6, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = body; ctx.beginPath(); ctx.moveTo(10, -4); ctx.lineTo(8, -9); ctx.lineTo(13, -5); ctx.moveTo(10, 4); ctx.lineTo(8, 9); ctx.lineTo(13, 5); ctx.fill();
      }
      const eye = night > 0.3 ? '#ff4040' : '#1a1010';
      ctx.fillStyle = eye; ctx.fillRect(15, -3, 1.8, 1.8); ctx.fillRect(15, 1.5, 1.8, 1.8);
      break;
    }
    case 2: case 3: // bandits
      ctx.restore();
      drawCharacter(ctx, x, y, a, { color: type === 2 ? '#7b2d26' : '#3e5a2c', armor: 1, cls: 'bandit', weapon: type === 2 ? 0 : 2, swing, walk, moving: true, hood: type === 2 ? '#5a1d18' : '#2e4a1e', skin: 2 });
      return;
    case 4: { // troll
      shadowEllipse(ctx, 3, 18, 22, 8, 0.32);
      const sk = '#5e7a5a';
      ctx.fillStyle = shade(sk, -0.3);
      ctx.beginPath(); ctx.ellipse(-8, 14 + Math.sin(walk * 8) * 2, 6, 5, 0, 0, 6.3); ctx.ellipse(8, 14 - Math.sin(walk * 8) * 2, 6, 5, 0, 0, 6.3); ctx.fill();
      ctx.fillStyle = sk; ctx.beginPath(); ctx.ellipse(0, bob, 20, 16, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#7a5a3a'; ctx.fillRect(-16, 4 + bob, 32, 7);
      ctx.fillStyle = shade(sk, 0.15); ctx.beginPath(); ctx.ellipse(-5, -6 + bob, 9, 5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = sk; ctx.beginPath(); ctx.arc(0, -16 + bob, 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = night > 0.3 ? '#ffb030' : '#201010'; ctx.fillRect(-5, -18 + bob, 3, 3); ctx.fillRect(2, -18 + bob, 3, 3);
      ctx.fillStyle = '#fff0d0'; ctx.fillRect(-5, -10 + bob, 2, 4); ctx.fillRect(3, -10 + bob, 2, 4);
      const sw = swing >= 0 && swing < 0.35 ? -1.4 + (swing / 0.35) * 2.6 : 0.4;
      ctx.save(); ctx.translate(Math.cos(a) * 18, Math.sin(a) * 12 + bob); ctx.rotate(a + sw);
      ctx.fillStyle = '#5a3a1c'; ctx.fillRect(0, -3, 30, 6); ctx.beginPath(); ctx.ellipse(30, 0, 8, 7, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      break;
    }
    case 6: // goblin raider
      ctx.restore();
      drawCharacter(ctx, x, y, a, { color: '#4f6b2a', armor: 0, cls: 'bandit', weapon: 3, swing, walk, moving: true, hood: '#3a3a2a', skin: 5, scale: 0.85 });
      return;
    case 7: { // ember dragon
      const flap = Math.sin(walk * 5 + performance.now() / 160);
      ctx.translate(0, -26);
      shadowEllipse(ctx, 6, 58, 46, 14, 0.25);
      ctx.rotate(a);
      const body = '#a3261c', belly = '#e8a040', wing = '#6e1a14';
      for (const side of [-1, 1]) {
        ctx.fillStyle = wing;
        ctx.beginPath(); ctx.moveTo(4, side * 8);
        ctx.quadraticCurveTo(-8, side * (40 + flap * 14), -30, side * (58 + flap * 18));
        ctx.lineTo(-22, side * (30 + flap * 8)); ctx.lineTo(-34, side * (34 + flap * 10)); ctx.lineTo(-20, side * 12); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
      }
      ctx.strokeStyle = body; ctx.lineWidth = 9; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-22, 0); ctx.quadraticCurveTo(-46, Math.sin(walk * 3) * 10, -62, Math.sin(walk * 3 + 1) * 14); ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.fillStyle = body; ctx.beginPath(); ctx.ellipse(-4, 0, 26, 15, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = belly; ctx.beginPath(); ctx.ellipse(-2, 0, 17, 7, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = body; ctx.beginPath(); ctx.ellipse(26, 0, 13, 9, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#2a0a06'; ctx.beginPath(); ctx.moveTo(22, -7); ctx.lineTo(14, -15); ctx.lineTo(24, -9); ctx.moveTo(22, 7); ctx.lineTo(14, 15); ctx.lineTo(24, 9); ctx.fill();
      ctx.fillStyle = '#ffd040'; ctx.fillRect(29, -5, 3, 3); ctx.fillRect(29, 2, 3, 3);
      if (swing >= 0 && swing < 0.5) {
        const g = ctx.createRadialGradient(42, 0, 1, 42, 0, 16);
        g.addColorStop(0, 'rgba(255,240,150,0.95)'); g.addColorStop(1, 'rgba(255,90,20,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(42, 0, 16, 0, Math.PI * 2); ctx.fill();
      }
      break;
    }
    case 8: { // merchant convoy: a big wagon with chests and a lantern
      shadowEllipse(ctx, 2, 16, 30, 9, 0.32);
      ctx.rotate(a);
      ctx.fillStyle = '#6b4a2a'; ctx.fillRect(-24, -14, 48, 28);
      planks(ctx, -24, -14, 48, 28, '#6b4a2a', false);
      ctx.fillStyle = '#d9c9a0'; ctx.beginPath(); ctx.ellipse(-4, 0, 20, 15, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#a89870'; ctx.lineWidth = 1; for (let i = -16; i <= 8; i += 6) { ctx.beginPath(); ctx.moveTo(i, -14); ctx.lineTo(i, 14); ctx.stroke(); }
      ctx.fillStyle = '#d4a017'; ctx.fillRect(14, -8, 9, 7); ctx.fillRect(14, 2, 9, 7);
      ctx.fillStyle = '#7a4a1a'; for (const wy of [-16, 14]) for (const wx of [-16, 14]) { ctx.beginPath(); ctx.ellipse(wx, wy, 6, 2.5, 0, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#8a6a4a'; ctx.beginPath(); ctx.ellipse(34, -6, 9, 4, 0, 0, Math.PI * 2); ctx.ellipse(34, 6, 9, 4, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffe080'; ctx.beginPath(); ctx.arc(24, 0, 2.5, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 9: { // fallen star
      const pulse = 0.6 + 0.4 * Math.sin(performance.now() / 300);
      shadowEllipse(ctx, 0, 14, 28, 9, 0.35);
      ctx.fillStyle = '#3a3346'; moundPath(ctx, 0, 6, 26, 14, 3); ctx.fill();
      const g = ctx.createRadialGradient(0, -6, 2, 0, -6, 34);
      g.addColorStop(0, `rgba(200,240,255,${0.7 * pulse})`); g.addColorStop(1, 'rgba(120,170,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, -6, 34, 0, Math.PI * 2); ctx.fill();
      for (const [cx, cy, h, w2] of [[-10, 0, 24, 6], [2, -4, 34, 8], [12, 2, 20, 5], [-2, 6, 16, 5]] as [number, number, number, number][]) {
        ctx.fillStyle = '#9fd8ff';
        ctx.beginPath(); ctx.moveTo(cx - w2, cy); ctx.lineTo(cx, cy - h); ctx.lineTo(cx + w2, cy); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.beginPath(); ctx.moveTo(cx - w2 * 0.4, cy); ctx.lineTo(cx, cy - h); ctx.lineTo(cx, cy); ctx.closePath(); ctx.fill();
      }
      break;
    }
    case 5: { // golem
      shadowEllipse(ctx, 3, 20, 24, 8, 0.34);
      const rocks: [number, number, number][] = [[0, 0, 16], [-14, -6, 9], [14, -6, 9], [-8, 14, 7], [8, 14, 7], [0, -20, 10]];
      for (const [rx, ry, r] of rocks) {
        const yy = ry + (ry < 10 ? bob : 0);
        ctx.fillStyle = '#4e4660';
        ctx.beginPath();
        for (let i = 0; i < 7; i++) { const aa = i / 7 * Math.PI * 2; const k = 0.8 + 0.2 * Math.sin(i * 3 + rx); ctx.lineTo(rx + Math.cos(aa) * r * k, yy + Math.sin(aa) * r * k); }
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.beginPath(); ctx.arc(rx - r * 0.3, yy - r * 0.3, r * 0.4, 0, 6.3); ctx.fill();
      }
      const pulse = 0.6 + 0.4 * Math.sin(walk * 4);
      const g = ctx.createRadialGradient(0, bob, 1, 0, bob, 12);
      g.addColorStop(0, `rgba(230,200,255,${pulse})`); g.addColorStop(1, 'rgba(150,90,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, bob, 12, 0, 6.3); ctx.fill();
      ctx.fillStyle = '#d8b8ff'; ctx.fillRect(-4, -22 + bob, 3, 3); ctx.fillRect(2, -22 + bob, 3, 3);
      break;
    }
  }
  ctx.restore();
}

// ------------------------------------------------------------------ projectiles
export function drawProjectile(ctx: CanvasRenderingContext2D, type: string, x: number, y: number, a: number, h: number, t: number) {
  ctx.save();
  if (h > 0) {
    shadowEllipse(ctx, x, y, 6, 3, 0.25);
    y -= h;
  }
  ctx.translate(x, y);
  switch (type) {
    case 'arrow': case 'quarrel': {
      ctx.rotate(a);
      const L = type === 'quarrel' ? 12 : 16;
      ctx.strokeStyle = '#6b4423'; ctx.lineWidth = type === 'quarrel' ? 2.5 : 1.6;
      ctx.beginPath(); ctx.moveTo(-L, 0); ctx.lineTo(L * 0.5, 0); ctx.stroke();
      ctx.fillStyle = '#c0c6cc'; ctx.beginPath(); ctx.moveTo(L * 0.5, -3); ctx.lineTo(L * 0.5 + 6, 0); ctx.lineTo(L * 0.5, 3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#e8e0d0'; ctx.beginPath(); ctx.moveTo(-L, 0); ctx.lineTo(-L - 4, -3); ctx.lineTo(-L + 3, 0); ctx.lineTo(-L - 4, 3); ctx.closePath(); ctx.fill();
      break;
    }
    case 'bolt': case 'magic': {
      const col = type === 'bolt' ? [120, 220, 255] : [200, 140, 255];
      const g = ctx.createRadialGradient(0, 0, 1, 0, 0, 11);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, `rgba(${col},0.9)`); g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 11, 0, 6.3); ctx.fill();
      break;
    }
    case 'fireball': case 'meteor': {
      const r = type === 'meteor' ? 22 : 13;
      const g = ctx.createRadialGradient(0, 0, 1, 0, 0, r);
      g.addColorStop(0, 'rgba(255,255,220,1)'); g.addColorStop(0.3, 'rgba(255,200,60,0.95)'); g.addColorStop(0.65, 'rgba(255,90,20,0.7)'); g.addColorStop(1, 'rgba(200,30,0,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r * (0.9 + 0.1 * Math.sin(t * 30)), 0, 6.3); ctx.fill();
      break;
    }
    case 'cannon':
      ctx.fillStyle = '#1a1a1a'; ctx.beginPath(); ctx.arc(0, 0, 5, 0, 6.3); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.beginPath(); ctx.arc(-1.5, -1.5, 1.5, 0, 6.3); ctx.fill();
      break;
    case 'boulder':
      ctx.rotate(t * 6);
      ctx.fillStyle = '#7a746a'; ctx.beginPath();
      for (let i = 0; i < 7; i++) { const aa = i / 7 * 6.28; ctx.lineTo(Math.cos(aa) * 9 * (0.8 + 0.2 * Math.sin(i * 2)), Math.sin(aa) * 9 * (0.8 + 0.2 * Math.sin(i * 2))); }
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.2)'; ctx.beginPath(); ctx.arc(-2, -2, 3, 0, 6.3); ctx.fill();
      break;
    case 'bomb':
      ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(0, 0, 6, 0, 6.3); ctx.fill();
      ctx.strokeStyle = '#8a6a4a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(2, -5); ctx.lineTo(4, -9); ctx.stroke();
      ctx.fillStyle = Math.sin(t * 40) > 0 ? '#ffee80' : '#ff8030'; ctx.beginPath(); ctx.arc(4, -10, 2, 0, 6.3); ctx.fill();
      break;
  }
  ctx.restore();
}

/** A steward: a robed manager with a ledger, a feathered cap and a key ring. */
export function drawSteward(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, walk: number, moving: boolean, swing: number, col: string, skin: number, style?: string) {
  drawCharacter(ctx, x, y, a, { color: shade(col, -0.15), armor: 0, cls: 'steward', weapon: 99, swing: -1, walk, moving, scale: 0.85, skin, hood: undefined, style });
  ctx.save();
  ctx.translate(x, y);
  // feathered cap (other styles give the steward their own headwear)
  if (!style || style === 'medieval') {
  ctx.fillStyle = '#3a2a4a'; ctx.beginPath(); ctx.ellipse(0, -21, 7, 3, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillRect(-5, -26, 10, 5);
  ctx.strokeStyle = '#f0e6c0'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(3, -25); ctx.quadraticCurveTo(9, -32, 11, -28); ctx.stroke();
  }
  // ledger held in front, opened while working
  const work = swing >= 0 && swing < 1.5;
  const lx = Math.cos(a) * 8, ly = Math.sin(a) * 6 + 2;
  ctx.fillStyle = '#6b3a1c'; ctx.fillRect(lx - 4, ly - 3, 8, 6);
  ctx.fillStyle = '#f3e6c0'; ctx.fillRect(lx - 3, ly - 2, work ? 6 : 3, 4);
  ctx.restore();
}
