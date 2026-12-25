import { TILE, DAY_LENGTH, SAFE_RADIUS_TILES, F_SHIELD, F_CLOAK, F_IRONSKIN, F_CROWN, F_TRAITOR, F_DEAD, F_RECALL,
  F_WARCRY, F_BOUNTY, F_REVOLT_TARGET, F_HASTE, F_SLOW, F_PILLAGE,
  BF_CONSTRUCTING, BF_DISABLED, BF_UNPOWERED, BF_BLACKOUT, BF_COLLAPSING, BF_CUTOFF, BF_STOCK, BF_UNSTAFFED } from '../../shared/constants';
import { PROJ_TYPES, BuildingDef, CLASS_BY_ID, MONSTERS, claimRadius, UNIT_CART, turretRange, HEAL_HOME_TILES } from '../../shared/defs';
import { smoothstep, hash2 } from '../../shared/noise';
import type { GameState, CBuilding } from '../state';
import { TerrainRenderer, TreeObj } from './terrain';
import { buildingSprite, buildingDynamic, treeSprite, drawCharacter, drawMonster, drawProjectile, drawCart, drawRam, drawKnightRider, drawSteward, shade, SPRITE_PAD, SPRITE_TOP, hexToRgb } from './sprites';
import { fx } from './fx';
import { gfx } from './quality';
import { Atmosphere } from './atmos';
import { T } from '../../shared/terrain';

export interface Camera { x: number; y: number; zoom: number }
export interface Ghost { def: BuildingDef; tx: number; ty: number; ok: boolean; msg: string; info: string }

export interface ViewState {
  me: { x: number; y: number; a: number; moving: boolean } | null;
  mouseWorld: { x: number; y: number };
  ghost: Ghost | null;
  selected: number;
  hover: number;
  showTerritory: boolean;
  camTarget?: { x: number; y: number } | null;   // look somewhere else for a moment (alerts)
  marks?: { x: number; y: number; kind: string; age: number }[];  // alerts and pings to point at
}

type Drawable = { y: number; draw: () => void };

const TOWN_LAMPS: [number, number][] = [];
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
  TOWN_LAMPS.push([Math.cos(a) * 8.5 * TILE, Math.sin(a) * 8.5 * TILE + 0.5 * TILE]);
}
const TOWN_STALLS: [number, number, string][] = [
  [-5.6 * TILE, -5.6 * TILE, '#c0392b'], [5.6 * TILE, -5.6 * TILE, '#2e86c1'], [-5.6 * TILE, 5.8 * TILE, '#27ae60'], [5.6 * TILE, 5.8 * TILE, '#d4ac0d'],
];

export function nightAmount(t: number): number {
  const p = ((t % DAY_LENGTH) + DAY_LENGTH) % DAY_LENGTH / DAY_LENGTH;
  if (p < 0.5) return 0;
  if (p < 0.62) return smoothstep(0.5, 0.62, p);
  if (p < 0.9) return 1;
  return 1 - smoothstep(0.9, 1, p);
}
export function duskAmount(t: number): number {
  const p = ((t % DAY_LENGTH) + DAY_LENGTH) % DAY_LENGTH / DAY_LENGTH;
  const d1 = 1 - Math.min(1, Math.abs(p - 0.56) / 0.07);
  const d2 = 1 - Math.min(1, Math.abs(p - 0.95) / 0.06);
  return Math.max(0, d1, d2 * 0.7);
}

export class Renderer {
  ctx: CanvasRenderingContext2D;
  terrain: TerrainRenderer;
  cam: Camera = { x: 0, y: 0, zoom: 1 };
  W = 0; H = 0; dpr = 1;
  light: HTMLCanvasElement;
  lctx: CanvasRenderingContext2D;
  cloud: HTMLCanvasElement;
  atmos = new Atmosphere();
  time = 0;
  night = 0;
  private smokeTimer = 0;
  private vignette: HTMLCanvasElement | null = null;

  constructor(public canvas: HTMLCanvasElement, public st: GameState) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.terrain = new TerrainRenderer(st);
    this.light = document.createElement('canvas');
    this.lctx = this.light.getContext('2d')!;
    this.cloud = this.makeCloud();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    gfx.onChange = () => this.resize();
  }

  resize() {
    this.dpr = gfx.pixelRatio();
    this.vignette = null;
    this.W = window.innerWidth; this.H = window.innerHeight;
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = this.W + 'px';
    this.canvas.style.height = this.H + 'px';
    this.light.width = Math.ceil(this.W / 2);
    this.light.height = Math.ceil(this.H / 2);
    this.atmos.resize(this.W, this.H);
  }

  makeCloud(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 420; c.height = 260;
    const ctx = c.getContext('2d')!;
    for (const [x, y, r] of [[150, 130, 110], [250, 120, 100], [320, 150, 80], [90, 150, 70], [210, 170, 90]]) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(0,0,20,0.5)'); g.addColorStop(1, 'rgba(0,0,20,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    return c;
  }

  screenToWorld(sx: number, sy: number) {
    return { x: (sx - this.W / 2) / this.cam.zoom + this.cam.x, y: (sy - this.H / 2) / this.cam.zoom + this.cam.y };
  }
  worldToScreen(wx: number, wy: number) {
    return { x: (wx - this.cam.x) * this.cam.zoom + this.W / 2, y: (wy - this.cam.y) * this.cam.zoom + this.H / 2 };
  }

  render(dt: number, v: ViewState) {
    const st = this.st, ctx = this.ctx;
    this.time += dt;
    const sTime = st.serverNow();
    const skyDbg = (globalThis as { __sky?: { t?: number } }).__sky;
    this.night = nightAmount(skyDbg?.t ?? sTime);
    const rt = st.renderTime();
    fx.update(dt);
    this.atmos.update(sTime, dt);
    st.rebuildOcc();

    // camera follows the player with a little lead toward the cursor
    if (v.me || v.camTarget) {
      const lead = 0.12;
      const tx = v.camTarget ? v.camTarget.x : v.me!.x + (v.mouseWorld.x - v.me!.x) * lead;
      const ty = v.camTarget ? v.camTarget.y : v.me!.y + (v.mouseWorld.y - v.me!.y) * lead;
      const k = 1 - Math.pow(0.0005, dt);
      this.cam.x += (tx - this.cam.x) * k;
      this.cam.y += (ty - this.cam.y) * k;
      if (Math.hypot(tx - this.cam.x, ty - this.cam.y) > 800) { this.cam.x = tx; this.cam.y = ty; }
    }
    const shx = fx.shake ? (Math.random() - 0.5) * fx.shake : 0, shy = fx.shake ? (Math.random() - 0.5) * fx.shake : 0;
    const z = this.cam.zoom;
    const x0 = this.cam.x - this.W / 2 / z, x1 = this.cam.x + this.W / 2 / z;
    const y0 = this.cam.y - this.H / 2 / z, y1 = this.cam.y + this.H / 2 / z;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#1c3a5e';
    ctx.fillRect(0, 0, this.W, this.H);
    ctx.setTransform(z * this.dpr, 0, 0, z * this.dpr, (this.W / 2 - this.cam.x * z + shx) * this.dpr, (this.H / 2 - this.cam.y * z + shy) * this.dpr);
    ctx.imageSmoothingEnabled = true;

    const trees: TreeObj[] = [];
    this.terrain.draw(ctx, x0, y0, x1, y1, trees);
    this.drawTownGround(ctx, x0, y0, x1, y1);
    if (v.showTerritory || v.ghost) this.drawTerritories(ctx);
    fx.drawGround(ctx);
    const day = 1 - this.night;
    const terr = st.terrain;
    this.atmos.drawWaterSparkles(ctx, x0, y0, x1, y1, TILE, this.time, day, (tx, ty) => { const k = terr.tile(tx, ty); return k === T.WATER || k === T.DEEP; });
    this.atmos.drawCloudShadows(ctx, this.cloud, x0, y0, x1, y1, this.time, day);
    const A = this.atmos;
    A.beginShadows(this.cam.x, this.cam.y, z);
    const rain = A.rain;
    if (rain > 0.05 && gfx.level > 0) this.rainSplashes(x0, y0, x1, y1, rain, terr);

    // selection ring under building
    const drawables: Drawable[] = [];
    const occupied = st.occ;
    for (const t of trees) {
      const tx = Math.floor(t.x / TILE), ty = Math.floor(t.y / TILE);
      if (occupied.has(st.tkey(tx, ty))) continue;
      A.castSprite(treeSprite(t.kind), t.x, t.y - 4, -36, -78, t.s, Math.sin(this.time * 1.3 + t.x * 0.05) * 0.02 * (1 + 3 * rain));
      drawables.push({ y: t.y, draw: () => this.drawTree(ctx, t) });
    }
    for (const b of st.buildings.values()) {
      const bx = b.tx * TILE, by = b.ty * TILE;
      if (bx + b.def.w * TILE < x0 - 60 || bx > x1 + 60 || by + b.def.h * TILE < y0 - 20 || by - SPRITE_TOP > y1) continue;
      if (!(b.flags & BF_CONSTRUCTING) || b.level > 1) {
        const info = st.infos.get(b.owner);
        const spr = buildingSprite(b.type, b.def.w, b.def.h, b.level, info?.color || '#888888', info?.style);
        // the shadow pivots on a line a little behind the building's front edge
        const gy = by + b.def.h * TILE * 0.7;
        A.castSprite(spr, bx, gy, -SPRITE_PAD, -SPRITE_TOP - (gy - by));
      }
      drawables.push({ y: by + b.def.h * TILE - 1, draw: () => this.drawBuilding(ctx, b, v) });
    }
    this.addTownDecor(drawables, x0, y0, x1, y1);

    const t = this.time;
    for (const m of st.monsters.values()) {
      const s = m.it.sample(rt);
      const moved = Math.hypot(s.x - m.lastX, s.y - m.lastY);
      m.walk += moved / 45; m.lastX = s.x; m.lastY = s.y; m.x = s.x; m.y = s.y; m.a = s.a;
      const mr = MONSTERS[m.type].r;
      A.castFigure(s.x, s.y + mr * 0.5, mr * 0.8, mr * 2.2);
      if (moved > 0.5) this.dust(s.x, s.y + mr * 0.5, rain);
      drawables.push({ y: s.y, draw: () => {
        drawMonster(ctx, m.type, s.x, s.y, s.a, m.walk, rt - m.swingStart, this.night);
        const md = MONSTERS[m.type];
        if (md.boss) {
          const by = s.y - md.r - (md.fly ? 52 : 22);
          this.hpBar(ctx, s.x, by, 90, m.hp / 100, '#ff5030');
          ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.fillStyle = '#ffd27a';
          ctx.strokeText(md.name, s.x, by - 7); ctx.fillText(md.name, s.x, by - 7);
        } else if (m.hp < 100) this.hpBar(ctx, s.x, s.y - (md.r + 16), 30, m.hp / 100, m.type === 6 ? '#8fd040' : '#e04040');
      } });
    }
    for (const f of st.footmen.values()) {
      const s = f.it.sample(rt);
      const moved = Math.hypot(s.x - f.lastX, s.y - f.lastY);
      f.walk += moved / 45; f.lastX = s.x; f.lastY = s.y; f.x = s.x; f.y = s.y;
      const info = st.infos.get(f.owner);
      const col = info?.color || '#888';
      const bigU = f.utype >= 2;
      A.castFigure(s.x, s.y + 10, bigU ? 14 : 9, bigU ? 40 : 30);
      if (moved > 0.5) this.dust(s.x, s.y + 10, rain);
      drawables.push({ y: s.y, draw: () => {
        const sw = rt - f.swingStart, mv = moved > 0.05, style = info?.style;
        if (f.utype === 4) drawCart(ctx, s.x, s.y, s.a, f.walk, col);
        else if (f.utype === 5) drawSteward(ctx, s.x, s.y, s.a, f.walk, mv, sw, col, f.id % 5, style);
        else if (f.utype === 3) drawRam(ctx, s.x, s.y, s.a, sw, col);
        else if (f.utype === 2) drawKnightRider(ctx, s.x, s.y, s.a, f.walk, mv, sw, col, f.id % 5, style);
        else if (f.utype === 1) drawCharacter(ctx, s.x, s.y, s.a, { color: col, armor: 1, cls: 'ranger', weapon: 2, swing: sw, walk: f.walk, moving: mv, scale: 0.85, skin: f.id % 5, hood: shade(col, -0.35), style });
        else drawCharacter(ctx, s.x, s.y, s.a, { color: col, armor: 2, cls: 'footman', weapon: 0, spear: true, swing: sw, walk: f.walk, moving: mv, scale: 0.85, shieldCol: col, skin: f.id % 5, style });
        const big = f.utype === 2 || f.utype === 3;
        if (f.hp < 100) this.hpBar(ctx, s.x, s.y - (big ? 36 : 26), big ? 32 : 24, f.hp / 100, st.friendly(f.owner, st.myId) ? '#50d050' : '#e04040');
      } });
    }
    for (const p of st.players.values()) {
      let x: number, y: number, a: number;
      const isMe = p.id === st.myId;
      if (isMe && v.me) { x = v.me.x; y = v.me.y; a = v.me.a; }
      else { const s = p.it.sample(rt); x = s.x; y = s.y; a = s.a; }
      const moved = Math.hypot(x - p.lastX, y - p.lastY);
      p.walk += moved / 45; p.moving = isMe ? !!v.me?.moving : moved > 0.05; p.lastX = x; p.lastY = y; p.x = x; p.y = y; p.a = a;
      if (p.flags & F_DEAD) continue;
      if (!(p.flags & F_CLOAK)) A.castFigure(x, y + 10, 10, 34);
      if (p.moving && moved > 0.5) this.dust(x, y + 12, rain);
      drawables.push({ y, draw: () => this.drawPlayer(ctx, p.id, x, y, a, p.flags, p.weapon, rt - p.swingStart, p.walk, p.moving, p.hp, p.maxHp) });
    }
    // lay all cast shadows on the ground at once, so overlaps don't double up
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    A.compositeShadows(ctx);
    ctx.restore();
    drawables.sort((a, b) => a.y - b.y);
    for (const d of drawables) d.draw();

    // projectiles
    for (const p of st.projs.values()) {
      const s = p.it.sample(rt);
      const name = PROJ_TYPES[p.type];
      let h = 0;
      if (p.lob && p.total > 0) {
        const remaining = Math.max(0, p.life - (rt - p.seen));
        const k = 1 - Math.min(1, remaining / p.total);
        h = Math.sin(k * Math.PI) * Math.min(160, p.total * 120);
      }
      drawProjectile(ctx, name, s.x, s.y, s.a, h, t);
      if ((name === 'fireball' || name === 'bolt' || name === 'magic') && Math.random() < 0.7) {
        fx.spawn({ x: s.x, y: s.y - h, vx: (Math.random() - 0.5) * 30, vy: (Math.random() - 0.5) * 30, life: 0.35, max: 0.35, size: name === 'fireball' ? 5 : 3, grow: -8, kind: 1,
          color: name === 'fireball' ? '#ff9030' : name === 'bolt' ? '#70d0ff' : '#b080ff' });
      }
      if (name === 'boulder' || name === 'cannon') {
        if (Math.random() < 0.3) fx.spawn({ x: s.x, y: s.y - h, life: 0.5, max: 0.5, size: 3, grow: 6, kind: 2, color: 'rgba(120,110,100,0.5)' });
      }
    }
    // incoming meteors
    for (const w of fx.warns) {
      const k = 1 - w.life / w.max;
      drawProjectile(ctx, 'meteor', w.x + 260 * (1 - k), w.y - 700 * (1 - k), 0, 0, t);
      if (Math.random() < 0.9) fx.spawn({ x: w.x + 260 * (1 - k), y: w.y - 700 * (1 - k), vx: 40, vy: -60, life: 0.6, max: 0.6, size: 10, grow: -10, kind: 1, color: '#ff7020' });
    }
    fx.draw(ctx);
    this.spawnAmbient(dt, x0, y0, x1, y1);

    if (v.ghost) this.drawGhost(ctx, v.ghost);
    if (gfx.level === 2) this.drawClouds(ctx, x0, y0, x1, y1);
    this.drawLighting(ctx, x0, y0, x1, y1, v, rt);
    this.drawFog(ctx, x0, y0, x1, y1, v);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.atmos.drawSky(ctx, this.time, this.night);

    // overlays in world space but above lighting
    ctx.setTransform(z * this.dpr, 0, 0, z * this.dpr, (this.W / 2 - this.cam.x * z + shx) * this.dpr, (this.H / 2 - this.cam.y * z + shy) * this.dpr);
    this.drawRanges(ctx, v);
    this.drawNameplates(ctx, v);
    this.drawBuildingOverlays(ctx, v);
    fx.drawTexts(ctx);
    this.drawWorldEdge(ctx);
    if (v.marks?.length) this.drawMarksWorld(ctx, v.marks);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (gfx.level > 0) this.drawVignette(ctx);
    if (v.marks?.length) this.drawMarkArrows(ctx, v.marks);
  }

  // ------------------------------------------------------------------ alerts & pings
  markColor(kind: string) {
    return kind === 'ping' ? '#5fd3ff' : kind === 'event' ? '#ffb030' : kind === 'cart' ? '#ffd24a' : '#ff4a3a';
  }
  drawMarksWorld(ctx: CanvasRenderingContext2D, marks: NonNullable<ViewState['marks']>) {
    for (const m of marks) {
      const col = this.markColor(m.kind);
      for (let i = 0; i < 2; i++) {
        const p = ((m.age * 0.9 + i * 0.5) % 1);
        ctx.strokeStyle = col; ctx.globalAlpha = (1 - p) * 0.9; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(m.x, m.y, 14 + p * 70, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      if (m.kind === 'ping') {
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x - 9, m.y - 20); ctx.arc(m.x, m.y - 24, 10, Math.PI * 0.85, Math.PI * 0.15); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(m.x, m.y - 24, 4, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  /** Arrows on the screen edge pointing at alerts that are out of view. */
  drawMarkArrows(ctx: CanvasRenderingContext2D, marks: NonNullable<ViewState['marks']>) {
    const W = this.W, H = this.H, pad = 46;
    for (const m of marks) {
      const s = this.worldToScreen(m.x, m.y);
      if (s.x > 0 && s.x < W && s.y > 0 && s.y < H) continue;
      const dx = s.x - W / 2, dy = s.y - H / 2;
      const k = Math.min((W / 2 - pad) / Math.abs(dx || 1e-6), (H / 2 - pad) / Math.abs(dy || 1e-6));
      const x = W / 2 + dx * k, y = H / 2 + dy * k, a = Math.atan2(dy, dx);
      const pulse = 1 + 0.15 * Math.sin(m.age * 8);
      ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.scale(pulse, pulse);
      ctx.fillStyle = this.markColor(m.kind); ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(18, 0); ctx.lineTo(-10, -12); ctx.lineTo(-4, 0); ctx.lineTo(-10, 12); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
      const dist = Math.round(Math.hypot(m.x - this.cam.x, m.y - this.cam.y) / 32);
      ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.lineWidth = 3;
      const tx = x - Math.cos(a) * 26, ty = y - Math.sin(a) * 26 + 4;
      ctx.strokeText(`${dist}`, tx, ty); ctx.fillText(`${dist}`, tx, ty);
    }
  }

  // ------------------------------------------------------------------ world pieces
  drawTree(ctx: CanvasRenderingContext2D, t: TreeObj) {
    const spr = treeSprite(t.kind);
    const sway = Math.sin(this.time * 1.3 + t.x * 0.05) * 0.02 * (1 + 3 * this.atmos.rain);
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.transform(t.s, 0, sway, t.s, 0, 0);
    ctx.drawImage(spr, -36, -82);
    ctx.restore();
  }

  drawTownGround(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
    const R = SAFE_RADIUS_TILES * TILE;
    if (x0 > R || x1 < -R || y0 > R || y1 < -R) return;
    // safe zone boundary
    ctx.strokeStyle = 'rgba(255,230,150,0.35)';
    ctx.setLineDash([10, 8]);
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    // fountain
    ctx.fillStyle = '#8a8478'; ctx.beginPath(); ctx.ellipse(0, 0, 70, 56, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b8b0a0'; ctx.beginPath(); ctx.ellipse(0, -4, 66, 52, 0, 0, Math.PI * 2); ctx.fill();
    const g = ctx.createRadialGradient(0, -4, 5, 0, -4, 60);
    g.addColorStop(0, '#7fc8f0'); g.addColorStop(1, '#2f78b0');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, -4, 58, 45, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      const k = ((this.time * 0.5 + i / 3) % 1);
      ctx.globalAlpha = 1 - k;
      ctx.beginPath(); ctx.ellipse(0, -4, 12 + k * 44, (12 + k * 44) * 0.78, 0, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // statue in the middle
    ctx.fillStyle = '#9a9488'; ctx.fillRect(-10, -20, 20, 18);
    ctx.fillStyle = '#c9c2b2'; ctx.beginPath(); ctx.ellipse(0, -30, 7, 12, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(0, -46, 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.moveTo(-6, -51); ctx.lineTo(-6, -56); ctx.lineTo(-3, -53); ctx.lineTo(0, -57); ctx.lineTo(3, -53); ctx.lineTo(6, -56); ctx.lineTo(6, -51); ctx.closePath(); ctx.fill();
    // water spray
    if (Math.random() < 0.6) fx.spawn({ x: (Math.random() - 0.5) * 8, y: -40, vx: (Math.random() - 0.5) * 50, vy: (Math.random() - 0.5) * 20, z: 0, vz: 0, grav: 0, life: 0.8, max: 0.8, size: 2, grow: -1, kind: 0, color: 'rgba(200,235,255,0.8)' });
    // flower beds
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4;
      const fx0 = Math.cos(a) * 4.2 * TILE, fy0 = Math.sin(a) * 4.2 * TILE;
      ctx.fillStyle = '#5a3d22'; ctx.beginPath(); ctx.ellipse(fx0, fy0, 26, 16, 0, 0, Math.PI * 2); ctx.fill();
      for (let k = 0; k < 14; k++) {
        ctx.fillStyle = ['#ff6b8b', '#ffd34d', '#fff', '#b07bff'][k % 4];
        ctx.beginPath(); ctx.arc(fx0 + Math.cos(k * 2.4) * 18 * (k / 14), fy0 + Math.sin(k * 2.4) * 11 * (k / 14), 2.5, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  addTownDecor(out: Drawable[], x0: number, y0: number, x1: number, y1: number) {
    const R = SAFE_RADIUS_TILES * TILE;
    if (x0 > R + 100 || x1 < -R - 100 || y0 > R + 100 || y1 < -R - 100) return;
    const ctx = this.ctx;
    for (const [lx, ly] of TOWN_LAMPS) {
      out.push({ y: ly, draw: () => {
        ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(lx + 4, ly, 7, 3, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#2a2a2a'; ctx.fillRect(lx - 1.5, ly - 40, 3, 40);
        ctx.fillRect(lx - 5, ly - 2, 10, 3);
        ctx.fillStyle = '#3a3a3a'; ctx.fillRect(lx - 5, ly - 50, 10, 10);
        ctx.fillStyle = `rgba(255,${200 + this.night * 40},120,${0.5 + this.night * 0.5})`; ctx.fillRect(lx - 3.5, ly - 48.5, 7, 7);
      } });
    }
    for (const [sx, sy, c] of TOWN_STALLS) {
      out.push({ y: sy + 12, draw: () => {
        ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(sx - 18, sy + 8, 40, 6);
        ctx.fillStyle = '#5a3a1c'; ctx.fillRect(sx - 18, sy - 10, 3, 22); ctx.fillRect(sx + 15, sy - 10, 3, 22);
        ctx.fillStyle = '#8b5a2b'; ctx.fillRect(sx - 18, sy + 2, 36, 9);
        for (let i = 0; i < 5; i++) { ctx.fillStyle = i % 2 ? '#f5f0e0' : c; ctx.fillRect(sx - 21 + i * 8.4, sy - 22, 8.4, 13); }
        ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.fillRect(sx - 21, sy - 10, 42, 2);
        ctx.fillStyle = '#e04040'; ctx.beginPath(); ctx.arc(sx - 8, sy + 2, 3, 0, 6.3); ctx.fill();
        ctx.fillStyle = '#f0c040'; ctx.beginPath(); ctx.arc(sx, sy + 1, 3, 0, 6.3); ctx.fill();
        ctx.fillStyle = '#60b040'; ctx.beginPath(); ctx.arc(sx + 8, sy + 2, 3, 0, 6.3); ctx.fill();
      } });
    }
    // royal banners at the four gates
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      const dx = Math.cos(a), dy = Math.sin(a);
      for (const off of [-1, 1]) {
        const X = dx * (R - 14) - dy * off * 56 + 16, Y = dy * (R - 14) + dx * off * 56 + 16;
        out.push({ y: Y, draw: () => {
          ctx.fillStyle = '#3a2a1a'; ctx.fillRect(X - 2, Y - 60, 4, 62);
          ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.arc(X, Y - 62, 3.5, 0, 6.3); ctx.fill();
          const wave = Math.sin(this.time * 3 + X) * 3;
          ctx.fillStyle = '#7a1020';
          ctx.beginPath(); ctx.moveTo(X + 2, Y - 56); ctx.lineTo(X + 20, Y - 56 + wave * 0.3); ctx.lineTo(X + 20, Y - 22 + wave); ctx.lineTo(X + 11, Y - 28 + wave); ctx.lineTo(X + 2, Y - 22); ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.arc(X + 11, Y - 44 + wave * 0.5, 4, 0, 6.3); ctx.fill();
        } });
      }
    }
  }

  drawTerritories(ctx: CanvasRenderingContext2D) {
    const st = this.st;
    if (!st.mini) return;
    for (const [x, y, r, owner] of st.mini.keeps) {
      const info = st.infos.get(owner);
      const mine = owner === st.myId;
      const friendly = st.friendly(owner, st.myId);
      const col = info?.color || '#fff';
      const [cr, cg, cb] = hexToRgb(col);
      ctx.fillStyle = `rgba(${cr},${cg},${cb},${mine ? 0.08 : 0.06})`;
      ctx.beginPath(); ctx.arc(x, y, r * TILE, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = mine ? 'rgba(255,255,255,0.7)' : friendly ? 'rgba(120,255,120,0.6)' : `rgba(${cr},${cg},${cb},0.7)`;
      ctx.lineWidth = 3;
      ctx.setLineDash(mine ? [] : [14, 8]);
      ctx.beginPath(); ctx.arc(x, y, r * TILE, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  drawBuilding(ctx: CanvasRenderingContext2D, b: CBuilding, v: ViewState) {
    const st = this.st;
    const info = st.infos.get(b.owner);
    const col = info?.color || '#888888';
    const W = b.def.w * TILE, H = b.def.h * TILE;
    let x = b.tx * TILE, y = b.ty * TILE;
    const constructing = !!(b.flags & BF_CONSTRUCTING);
    const collapsing = !!(b.flags & BF_COLLAPSING);
    if (collapsing) { x += (Math.random() - 0.5) * 4; y += Math.random() * 3; }
    if (v.selected === b.id || v.hover === b.id) {
      ctx.strokeStyle = v.selected === b.id ? 'rgba(255,230,120,0.9)' : 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(x + W / 2, y + H - 6, W / 2 + 8, H / 4 + 6, 0, 0, Math.PI * 2); ctx.stroke();
    }
    const spr = buildingSprite(b.type, b.def.w, b.def.h, b.level, col, info?.style);
    if (constructing && b.level === 1) {
      const k = Math.max(0.05, b.prog / 100);
      ctx.globalAlpha = 0.35 + 0.4 * k;
      // reveal from the bottom up
      const sh = spr.height * k;
      ctx.drawImage(spr, 0, spr.height - sh, spr.width, sh, x - SPRITE_PAD, y - SPRITE_TOP + spr.height - sh, spr.width, sh);
      ctx.globalAlpha = 1;
      // scaffolding
      ctx.strokeStyle = '#8b6a43'; ctx.lineWidth = 1.5;
      const top = y + H - Math.max(24, sh - 20);
      for (let sx = x + 2; sx <= x + W - 2; sx += Math.max(12, W / 4)) { ctx.beginPath(); ctx.moveTo(sx, y + H); ctx.lineTo(sx, top); ctx.stroke(); }
      for (let sy = y + H - 8; sy > top; sy -= 12) { ctx.beginPath(); ctx.moveTo(x + 2, sy); ctx.lineTo(x + W - 2, sy); ctx.stroke(); }
      if (Math.random() < 0.08) fx.spawn({ x: x + Math.random() * W, y: y + H - 4, vx: (Math.random() - 0.5) * 20, vy: -10, life: 0.8, max: 0.8, size: 3, grow: 6, kind: 2, color: 'rgba(200,180,150,0.6)' });
    } else {
      if (collapsing) ctx.globalAlpha = 0.85;
      ctx.drawImage(spr, x - SPRITE_PAD, y - SPRITE_TOP);
      ctx.globalAlpha = 1;
    }
    const active = !constructing && !(b.flags & (BF_DISABLED | BF_BLACKOUT)) && !((b.flags & BF_UNPOWERED) && b.def.power < 0);
    buildingDynamic(ctx, b.type, x, y, W, H, b.level, col, this.time, active, info?.style);
    if (b.flags & BF_DISABLED) {
      ctx.fillStyle = 'rgba(20,20,30,0.35)'; ctx.fillRect(x, y - 20, W, H + 20);
      if (Math.random() < 0.15) fx.spawn({ x: x + Math.random() * W, y: y + Math.random() * H - 20, vx: 0, vy: -20, life: 0.4, max: 0.4, size: 1.5, kind: 1, color: '#80c0ff' });
    }
  }

  drawPlayer(ctx: CanvasRenderingContext2D, id: number, x: number, y: number, a: number, flags: number, weapon: number, swing: number, walk: number, moving: boolean, hp: number, maxHp: number) {
    const st = this.st;
    const info = st.infos.get(id);
    const col = info?.color || '#ffffff';
    const isMe = id === st.myId;
    const friendly = st.friendly(id, st.myId);
    let alpha = 1;
    if (flags & F_CLOAK) alpha = isMe || friendly ? 0.4 : 0.15;
    if (flags & F_RECALL) {
      const k = (this.time * 2) % 1;
      ctx.strokeStyle = `rgba(120,200,255,${1 - k})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(x, y + 8, 10 + k * 20, (10 + k * 20) * 0.5, 0, 0, Math.PI * 2); ctx.stroke();
      if (Math.random() < 0.5) fx.spawn({ x: x + (Math.random() - 0.5) * 30, y: y + 8, vy: -50, life: 0.6, max: 0.6, size: 2, kind: 1, color: '#80d0ff' });
    }
    if (flags & F_WARCRY && Math.random() < 0.2) fx.spawn({ x: x + (Math.random() - 0.5) * 20, y: y - 5, vy: -40, life: 0.5, max: 0.5, size: 2, kind: 1, color: '#ffb030' });
    if (flags & F_HASTE && moving && Math.random() < 0.4) fx.spawn({ x, y: y + 10, vx: -Math.cos(a) * 30, vy: -Math.sin(a) * 30, life: 0.4, max: 0.4, size: 3, grow: 4, kind: 2, color: 'rgba(220,220,220,0.5)' });
    if (flags & F_PILLAGE && Math.random() < 0.3) fx.spawn({ x: x + (Math.random() - 0.5) * 20, y: y - 10, vy: -30, life: 0.5, max: 0.5, size: 2, kind: 1, color: '#ffd34d' });
    const forged = weapon >> 4;
    weapon &= 15;
    if (forged >= 3 && Math.random() < 0.06 * forged && alpha > 0.3) {
      const c = forged >= 5 ? '#ffcf4a' : forged >= 4 ? '#c08aff' : '#8fd8ff';
      fx.spawn({ x: x + Math.cos(a) * 26 + (Math.random() - 0.5) * 10, y: y + Math.sin(a) * 20 + (Math.random() - 0.5) * 10, vy: -25, life: 0.5, max: 0.5, size: 2.2, kind: 1, color: c });
    }
    drawCharacter(ctx, x, y, a, {
      color: col, armor: info?.armor || 0, cls: info?.cls || 'knight', weapon, swing, walk, moving, alpha, skin: id % 5, forged, style: info?.style, lord: true,
    });
    if (flags & F_IRONSKIN) {
      ctx.strokeStyle = 'rgba(200,210,230,0.8)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, y - 4, 19, 0, Math.PI * 2); ctx.stroke();
    }
    if (flags & F_SLOW) {
      ctx.fillStyle = 'rgba(150,220,255,0.3)'; ctx.beginPath(); ctx.ellipse(x, y + 8, 16, 7, 0, 0, Math.PI * 2); ctx.fill();
    }
    if (flags & F_SHIELD) {
      const p = 0.5 + 0.2 * Math.sin(this.time * 3);
      const g = ctx.createRadialGradient(x, y - 4, 10, x, y - 4, 26);
      g.addColorStop(0, 'rgba(140,200,255,0)'); g.addColorStop(0.8, `rgba(140,200,255,${p * 0.35})`); g.addColorStop(1, `rgba(200,230,255,${p * 0.8})`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y - 4, 26, 0, Math.PI * 2); ctx.fill();
    }
    if (flags & F_REVOLT_TARGET) {
      ctx.strokeStyle = `rgba(255,60,30,${0.6 + 0.3 * Math.sin(this.time * 6)})`; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(x, y + 10, 22, 10, 0, 0, Math.PI * 2); ctx.stroke();
    }
    void hp; void maxHp;
  }

  drawNameplates(ctx: CanvasRenderingContext2D, v: ViewState) {
    const st = this.st;
    ctx.textAlign = 'center';
    for (const p of st.players.values()) {
      if (p.flags & F_DEAD) continue;
      const isMe = p.id === st.myId;
      if ((p.flags & F_CLOAK) && !isMe && !st.friendly(p.id, st.myId)) continue;
      const info = st.infos.get(p.id);
      const x = p.x, y = p.y - 34;
      const friendly = st.friendly(p.id, st.myId);
      this.hpBar(ctx, x, y + 6, 40, p.hp / Math.max(1, p.maxHp), isMe ? '#40d040' : friendly ? '#60c0ff' : '#e04040');
      const name = info ? `${info.clan ? `[${info.clan}] ` : ''}${info.name}` : '...';
      ctx.font = `bold ${isMe ? 12 : 11}px Georgia, serif`;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(name, x, y - 2);
      ctx.fillStyle = isMe ? '#ffffff' : friendly ? '#a0ffa0' : (info?.bot ? '#ffd0a0' : '#ffb0b0');
      ctx.fillText(name, x, y - 2);
      if (info) {
        ctx.font = 'bold 9px sans-serif';
        const lvl = `${info.level}`;
        const lw = ctx.measureText(name).width;
        ctx.fillStyle = '#2a2010'; ctx.beginPath(); ctx.arc(x - lw / 2 - 9, y - 5, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffd34d'; ctx.fillText(lvl, x - lw / 2 - 9, y - 2);
        ctx.fillStyle = info.color; ctx.beginPath(); ctx.arc(x + lw / 2 + 7, y - 5, 4, 0, Math.PI * 2); ctx.fill();
      }
      let iy = y - 16;
      const icons: string[] = [];
      if (p.flags & F_CROWN) icons.push('👑');
      if (p.flags & F_BOUNTY) icons.push('🎯');
      if (p.flags & F_TRAITOR) icons.push('🗡️');
      if (p.flags & F_REVOLT_TARGET) icons.push('🔥');
      if (p.flags & F_SHIELD) icons.push('🛡️');
      if (info?.title === 'Kingslayer') icons.push('💀');
      if (icons.length) { ctx.font = '13px sans-serif'; ctx.fillText(icons.join(''), x, iy); iy -= 14; }
      if (p.flags & F_TRAITOR) { ctx.font = 'bold 9px sans-serif'; ctx.fillStyle = '#ff5050'; ctx.fillText('TRAITOR', x, iy + 2); }
    }
    void v;
  }

  drawBuildingOverlays(ctx: CanvasRenderingContext2D, v: ViewState) {
    const st = this.st;
    ctx.textAlign = 'center';
    for (const b of st.buildings.values()) {
      const W = b.def.w * TILE;
      const x = b.tx * TILE + W / 2, y = b.ty * TILE - 6;
      const hovered = v.hover === b.id || v.selected === b.id;
      if (b.flags & BF_CONSTRUCTING) {
        this.hpBar(ctx, x, y + b.def.h * TILE + 10, Math.max(30, W - 10), b.prog / 100, '#f0c040');
      } else if (b.hp < 100 || hovered) {
        this.hpBar(ctx, x, y - 8, Math.max(30, W - 10), b.hp / 100, st.friendly(b.owner, st.myId) ? '#40d040' : '#e04040');
      }
      const icons: string[] = [];
      if (b.flags & BF_BLACKOUT) icons.push('🌑');
      else if ((b.flags & BF_UNPOWERED) && b.def.power < 0) icons.push('⚡');
      if (b.flags & BF_DISABLED) icons.push('🔧');
      if (b.flags & BF_CUTOFF) icons.push('⛓️‍💥');
      if (b.flags & BF_UNSTAFFED) icons.push('👥');
      if (b.flags & BF_STOCK) icons.push('📦');
      if (icons.length) {
        ctx.font = '14px sans-serif';
        const bob = Math.sin(this.time * 4) * 2;
        ctx.fillText(icons.join(''), x, y - 18 + bob);
      }
      if (hovered) {
        const info = st.infos.get(b.owner);
        ctx.font = 'bold 11px Georgia, serif';
        const label = `${b.def.name} Lv${b.level}${info ? ` · ${info.name}` : ''}`;
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.strokeText(label, x, y - 30);
        ctx.fillStyle = '#ffe9b0'; ctx.fillText(label, x, y - 30);
        if (b.owner === st.myId && v.hover === b.id) {
          ctx.font = '10px Georgia, serif';
          const hint = 'Right-click: manage · U: upgrade';
          ctx.strokeText(hint, x, y - 44); ctx.fillStyle = '#c9e8ff'; ctx.fillText(hint, x, y - 44);
        }
      }
      // smoke and fire on damaged buildings
      if (b.hp < 55 && !(b.flags & BF_CONSTRUCTING) && Math.random() < 0.12) {
        const sx = b.tx * TILE + Math.random() * W, sy = b.ty * TILE + Math.random() * b.def.h * TILE * 0.5;
        fx.spawn({ x: sx, y: sy, vx: 8, vy: -25, life: 1.6, max: 1.6, size: 4, grow: 10, kind: 2, color: 'rgba(50,45,40,0.55)', drag: 0.99 });
        if (b.hp < 30) fx.spawn({ x: sx, y: sy + 4, vx: 0, vy: -40, life: 0.5, max: 0.5, size: 4, grow: -5, kind: 1, color: '#ff8020' });
      }
      if (b.type === 'blacksmith' && !(b.flags & BF_CONSTRUCTING) && Math.random() < 0.06) {
        fx.spawn({ x: b.tx * TILE + 34 + 10, y: b.ty * TILE + 14 - 30 + 10, vx: 6, vy: -18, life: 2, max: 2, size: 3, grow: 6, kind: 2, color: 'rgba(90,90,95,0.5)', drag: 0.995 });
      }
      if (b.type === 'keep' && Math.random() < 0.02) {
        fx.spawn({ x: b.tx * TILE + W / 2 - 18, y: b.ty * TILE - 10, vx: 6, vy: -14, life: 2.5, max: 2.5, size: 3, grow: 5, kind: 2, color: 'rgba(200,200,200,0.35)', drag: 0.995 });
      }
    }
  }

  hpBar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, k: number, col: string) {
    k = Math.max(0, Math.min(1, k));
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(x - w / 2 - 1, y - 1, w + 2, 6);
    ctx.fillStyle = col;
    ctx.fillRect(x - w / 2, y, w * k, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(x - w / 2, y, w * k, 1.5);
  }

  /** Reach circles for the building you clicked (towers, territory, healing zone); a faint one for a hovered tower. */
  drawRanges(ctx: CanvasRenderingContext2D, v: ViewState) {
    const st = this.st;
    const ring = (x: number, y: number, r: number, col: string, fill: number, dash: number[], width: number, label?: string, rect?: [number, number]) => {
      const [cr, cg, cb] = hexToRgb(col);
      // a circle, or (for the healing zone) the building's footprint grown by r with rounded corners
      const path = () => {
        ctx.beginPath();
        if (rect) ctx.roundRect(x - rect[0] / 2 - r, y - rect[1] / 2 - r, rect[0] + 2 * r, rect[1] + 2 * r, r);
        else ctx.arc(x, y, r, 0, Math.PI * 2);
      };
      const top = rect ? r + rect[1] / 2 : r;
      if (fill > 0) {
        const R = top;
        const g = ctx.createRadialGradient(x, y, R * 0.2, x, y, R);
        g.addColorStop(0, `rgba(${cr},${cg},${cb},${fill * 0.35})`); g.addColorStop(1, `rgba(${cr},${cg},${cb},${fill})`);
        ctx.fillStyle = g; path(); ctx.fill();
      }
      ctx.strokeStyle = `rgba(${cr},${cg},${cb},0.9)`; ctx.lineWidth = width; ctx.setLineDash(dash);
      ctx.lineDashOffset = -this.time * 12;
      path(); ctx.stroke();
      ctx.setLineDash([]); ctx.lineDashOffset = 0;
      if (label) {
        ctx.font = 'bold 12px Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const tw = ctx.measureText(label).width + 12, ly = y - top - 2;
        ctx.fillStyle = 'rgba(20,14,8,0.8)'; ctx.fillRect(x - tw / 2, ly - 9, tw, 18);
        ctx.fillStyle = `rgb(${cr},${cg},${cb})`; ctx.fillText(label, x, ly);
      }
    };
    const draw = (b: CBuilding, full: boolean) => {
      const W = b.def.w * TILE, H = b.def.h * TILE;
      const cx = b.tx * TILE + W / 2, cy = b.ty * TILE + H / 2;
      const mine = b.owner === st.myId;
      const friendly = mine || st.friendly(b.owner, st.myId);
      const ownCol = st.infos.get(b.owner)?.color || '#ffd77a';
      if (b.def.turret) {
        const r = turretRange(b.def.turret, b.level);
        const col = friendly ? '#ffd77a' : '#ff5a4a';
        ring(cx, cy - H * 0.35, r, col, full ? 0.14 : 0, full ? [] : [6, 6], full ? 2.5 : 1.5, full ? `🎯 Range ${Math.round(r / TILE)} tiles` : undefined);
      }
      if (!full) return;
      const claim = claimRadius(b.type, b.level);
      if (claim) ring(cx, cy, claim * TILE, ownCol, 0, [10, 8], 2, b.def.turret ? undefined : `🚩 Land ${claim} tiles`);
      if (mine && (b.type === 'keep' || (b.type === 'barracks' && !(b.flags & BF_CONSTRUCTING)))) {
        ring(cx, cy, HEAL_HOME_TILES * TILE, '#6ee08a', 0.08, [4, 6], 2, '🏥 Soldiers heal fast here', [W, H]);
      }
    };
    const sel = v.selected ? st.buildings.get(v.selected) : undefined;
    if (sel) draw(sel, true);
    const hov = v.hover && v.hover !== v.selected ? st.buildings.get(v.hover) : undefined;
    if (hov?.def.turret) draw(hov, false);
  }

  drawGhost(ctx: CanvasRenderingContext2D, g: Ghost) {
    const W = g.def.w * TILE, H = g.def.h * TILE;
    const x = g.tx * TILE, y = g.ty * TILE;
    const info = this.st.infos.get(this.st.myId);
    const spr = buildingSprite(g.def.id, g.def.w, g.def.h, 1, info?.color || '#ffffff', info?.style);
    ctx.globalAlpha = 0.6;
    ctx.drawImage(spr, x - SPRITE_PAD, y - SPRITE_TOP);
    ctx.globalAlpha = 1;
    ctx.fillStyle = g.ok ? 'rgba(80,255,120,0.25)' : 'rgba(255,60,60,0.3)';
    ctx.fillRect(x, y, W, H);
    ctx.strokeStyle = g.ok ? 'rgba(120,255,150,0.9)' : 'rgba(255,90,90,0.9)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, W - 2, H - 2);
    if (g.def.turret) {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.arc(x + W / 2, y + H / 2, g.def.turret.range, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    const claim = claimRadius(g.def.id, 1);
    if (claim) {
      const col = this.st.infos.get(this.st.myId)?.color || '#ffffff';
      ctx.fillStyle = col; ctx.globalAlpha = 0.1;
      ctx.beginPath(); ctx.arc(x + W / 2, y + H / 2, claim * TILE, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.8; ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.setLineDash([12, 8]); ctx.stroke(); ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    if (g.def.ruleRadius) {
      const r = g.def.ruleRadius;
      ctx.strokeStyle = 'rgba(255,230,120,0.5)'; ctx.setLineDash([4, 4]);
      ctx.strokeRect((g.tx - r) * TILE, (g.ty - r) * TILE, (g.def.w + 2 * r) * TILE, (g.def.h + 2 * r) * TILE);
      ctx.setLineDash([]);
    }
    ctx.textAlign = 'center';
    ctx.font = 'bold 12px Georgia, serif';
    const label = g.ok ? g.info : g.msg;
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.9)'; ctx.strokeText(label, x + W / 2, y + H + 18);
    ctx.fillStyle = g.ok ? '#c0ffc0' : '#ffb0b0'; ctx.fillText(label, x + W / 2, y + H + 18);
  }

  drawClouds(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
    const day = 1 - this.night;
    if (day < 0.05) return;
    const span = 2600;
    const off = this.time * 14;
    ctx.globalAlpha = 0.22 * day;
    for (let i = 0; i < 6; i++) {
      const bx = hash2(i, 1, 99) * span, by = hash2(i, 2, 99) * span;
      const s = 1.2 + hash2(i, 3, 99) * 1.4;
      const gx0 = Math.floor((x0 - bx - off) / span) * span + bx + off;
      const gy0 = Math.floor((y0 - by - off * 0.4) / span) * span + by + off * 0.4;
      for (let gx = gx0 - span; gx < x1 + 100; gx += span)
        for (let gy = gy0 - span; gy < y1 + 100; gy += span)
          if (gx + 420 * s > x0 && gy + 260 * s > y0) ctx.drawImage(this.cloud, gx, gy, 420 * s, 260 * s);
    }
    ctx.globalAlpha = 1;
  }

  drawLighting(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, v: ViewState, rt: number) {
    const st = this.st;
    const night = this.night, dusk = duskAmount(st.serverNow());
    const z = this.cam.zoom;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (dusk > 0.01 && gfx.level > 0) {
      ctx.globalCompositeOperation = 'soft-light';
      ctx.fillStyle = `rgba(255,120,40,${dusk * 0.45})`;
      ctx.fillRect(0, 0, this.W, this.H);
      ctx.globalCompositeOperation = 'source-over';
    }
    if (night < 0.02) { fx.lights.length && this.drawGlows(ctx, 0.3); return; }
    const lc = this.lctx;
    const L = this.light;
    const sc = 0.5;
    lc.globalCompositeOperation = 'source-over';
    lc.clearRect(0, 0, L.width, L.height);
    lc.fillStyle = `rgba(6,10,32,${0.78 * night})`;
    lc.fillRect(0, 0, L.width, L.height);
    lc.globalCompositeOperation = 'destination-out';
    const lights: [number, number, number, number][] = [];
    const add = (x: number, y: number, r: number, i = 1) => {
      if (x + r < x0 || x - r > x1 || y + r < y0 || y - r > y1) return;
      lights.push([x, y, r, i]);
    };
    if (v.me) add(v.me.x, v.me.y, 260, 1);
    for (const p of st.players.values()) if (p.id !== st.myId && !(p.flags & (F_DEAD | F_CLOAK))) add(p.x, p.y, 150, 0.8);
    for (const b of st.buildings.values()) {
      const cx = (b.tx + b.def.w / 2) * TILE, cy = (b.ty + b.def.h / 2) * TILE;
      if (b.type === 'wall' || b.type === 'gate' || b.type === 'farm') continue;
      const r = b.type === 'keep' ? 300 : b.type === 'manashrine' ? 320 : b.type === 'magetower' || b.type === 'temple' ? 220 : b.def.turret ? 170 : 130;
      add(cx, cy, r, b.flags & BF_BLACKOUT ? 0.2 : 0.9);
    }
    for (const [lx, ly] of TOWN_LAMPS) add(lx, ly - 40, 220, 1);
    add(0, 0, 260, 0.8);
    for (const p of st.projs.values()) {
      const n = PROJ_TYPES[p.type];
      if (n === 'fireball' || n === 'bolt' || n === 'magic') add(p.x, p.y, n === 'fireball' ? 160 : 90, 1);
    }
    for (const l of fx.lights) add(l.x, l.y, l.r, l.intensity * (l.life / l.max));
    for (const w of fx.warns) add(w.x, w.y, 200, 0.8);
    for (const [x, y, r, i] of lights) {
      const s = this.worldToScreen(x, y);
      const sx = s.x * sc, sy = s.y * sc, sr = r * z * sc * (0.95 + 0.05 * Math.sin(this.time * 8 + x));
      const g = lc.createRadialGradient(sx, sy, 0, sx, sy, sr);
      g.addColorStop(0, `rgba(0,0,0,${Math.min(1, i)})`);
      g.addColorStop(0.55, `rgba(0,0,0,${Math.min(1, i) * 0.6})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      lc.fillStyle = g;
      lc.beginPath(); lc.arc(sx, sy, sr, 0, Math.PI * 2); lc.fill();
    }
    lc.globalCompositeOperation = 'source-over';
    ctx.drawImage(L, 0, 0, this.W, this.H);
    // warm glows
    ctx.globalCompositeOperation = 'lighter';
    if (gfx.level > 0) for (const [x, y, r, i] of lights) {
      const s = this.worldToScreen(x, y);
      const sr = r * z * 0.45;
      const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, sr);
      g.addColorStop(0, `rgba(255,170,80,${0.16 * night * i})`);
      g.addColorStop(1, 'rgba(255,170,80,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(s.x, s.y, sr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    this.drawGlows(ctx, night);
    // fireflies
    if (Math.random() < 0.3 * night && v.me) {
      fx.spawn({ x: v.me.x + (Math.random() - 0.5) * 900, y: v.me.y + (Math.random() - 0.5) * 600, vx: (Math.random() - 0.5) * 20, vy: (Math.random() - 0.5) * 20, life: 3, max: 3, size: 1.6, kind: 1, color: '#d8ff80', drag: 1 });
    }
    void rt;
  }

  /** Fog of war: everything outside your (and your allies') sight is shrouded. Enemies there are not even sent by the server. */
  drawFog(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, v: ViewState) {
    const st = this.st;
    const me = st.me;
    if (!me) return;
    const src: number[][] = [...(me.vis || [])];
    if (v.me) src.push([v.me.x, v.me.y, 640]);
    for (const p of st.players.values()) if (p.id !== st.myId && !(p.flags & F_DEAD) && st.friendly(p.id, st.myId)) src.push([p.x, p.y, 640]);
    for (const f of st.footmen.values()) if (st.friendly(f.owner, st.myId)) src.push([f.x, f.y, f.utype === UNIT_CART ? 200 : 340]);
    for (const b of st.buildings.values()) if (b.owner !== st.myId && st.friendly(b.owner, st.myId)) src.push([(b.tx + b.def.w / 2) * TILE, (b.ty + b.def.h / 2) * TILE, 260]);
    src.push([0, 0, 900]); // the Royal Town is always watched
    const lc = this.lctx, L = this.light, sc = 0.5, z = this.cam.zoom;
    lc.globalCompositeOperation = 'source-over';
    lc.clearRect(0, 0, L.width, L.height);
    lc.fillStyle = 'rgba(12,14,22,0.62)';
    lc.fillRect(0, 0, L.width, L.height);
    lc.globalCompositeOperation = 'destination-out';
    for (const [x, y, r] of src) {
      if (x + r < x0 || x - r > x1 || y + r < y0 || y - r > y1) continue;
      const s = this.worldToScreen(x, y);
      const sx = s.x * sc, sy = s.y * sc, sr = r * z * sc;
      const g = lc.createRadialGradient(sx, sy, sr * 0.8, sx, sy, sr);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      lc.fillStyle = g;
      lc.beginPath(); lc.arc(sx, sy, sr, 0, Math.PI * 2); lc.fill();
    }
    lc.globalCompositeOperation = 'source-over';
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.drawImage(L, 0, 0, this.W, this.H);
  }

  drawGlows(ctx: CanvasRenderingContext2D, k: number) {
    ctx.globalCompositeOperation = 'lighter';
    for (const l of fx.lights) {
      const s = this.worldToScreen(l.x, l.y);
      const a = (l.life / l.max) * l.intensity * (0.3 + k * 0.4);
      const sr = l.r * this.cam.zoom * 0.6;
      const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, sr);
      g.addColorStop(0, `rgba(${l.color},${a})`); g.addColorStop(1, `rgba(${l.color},0)`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, sr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  drawWorldEdge(ctx: CanvasRenderingContext2D) {
    const R = (this.st.R - 2) * TILE;
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 4;
    ctx.setLineDash([30, 20]);
    ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }

  drawVignette(ctx: CanvasRenderingContext2D) {
    // painted once per screen size at quarter resolution, then stretched
    if (!this.vignette) {
      const c = document.createElement('canvas'), W = Math.ceil(this.W / 4), H = Math.ceil(this.H / 4);
      c.width = W; c.height = H;
      const v = c.getContext('2d')!;
      const g = v.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.4)');
      v.fillStyle = g; v.fillRect(0, 0, W, H);
      this.vignette = c;
    }
    ctx.drawImage(this.vignette, 0, 0, this.W, this.H);
  }

  spawnAmbient(dt: number, x0: number, y0: number, x1: number, y1: number) {
    this.smokeTimer += dt;
    if (this.smokeTimer < 0.15) return;
    this.smokeTimer = 0;
    // drifting leaves in daylight
    if (gfx.level > 0 && this.night < 0.5 && Math.random() < 0.5) {
      fx.spawn({ x: x0 + Math.random() * (x1 - x0), y: y0 + Math.random() * (y1 - y0), vx: 30 + Math.random() * 20, vy: 10, life: 4, max: 4, size: 1.8, kind: 0, color: Math.random() < 0.5 ? '#7ab040' : '#c0a040', drag: 1 });
    }
  }

  /** Little puffs of dust under walking feet (none in the rain or on water). */
  dust(x: number, y: number, rain: number) {
    if (rain > 0.3 || gfx.level === 0 || Math.random() > 0.12) return;
    const k = this.st.terrain.tile(Math.floor(x / TILE), Math.floor(y / TILE));
    if (k === T.WATER || k === T.DEEP) return;
    const col = k === T.SAND ? 'rgba(220,200,150,0.5)' : k === T.SNOW ? 'rgba(240,245,255,0.6)' : k === T.ROAD ? 'rgba(170,150,120,0.5)' : 'rgba(150,130,90,0.4)';
    fx.spawn({ x: x + (Math.random() - 0.5) * 8, y, vx: (Math.random() - 0.5) * 16, vy: -6, life: 0.6, max: 0.6, size: 2.5, grow: 7, kind: 2, color: col });
  }

  /** Raindrops landing: rings on water, tiny splashes on land. */
  rainSplashes(x0: number, y0: number, x1: number, y1: number, rain: number, terr: { tile(x: number, y: number): number }) {
    const n = Math.round(rain * (x1 - x0) * (y1 - y0) / 90000);
    for (let i = 0; i < n; i++) {
      if (Math.random() > 0.5) continue;
      const x = x0 + Math.random() * (x1 - x0), y = y0 + Math.random() * (y1 - y0);
      const k = terr.tile(Math.floor(x / TILE), Math.floor(y / TILE));
      if (k === T.WATER || k === T.DEEP) fx.ring(x, y, 1, 7, 0.5, 'rgba(210,225,255,0.55)', 1);
      else fx.spawn({ x, y, vx: (Math.random() - 0.5) * 30, vy: -20, life: 0.18, max: 0.18, size: 1.2, kind: 0, color: 'rgba(210,225,255,0.7)' });
    }
  }

  classIcon(cls: string) { return CLASS_BY_ID[cls]?.icon || ''; }
}
