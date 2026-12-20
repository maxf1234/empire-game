import { E, BOOM } from '../shared/protocol';
import { PROJ_TYPES, ABILITIES, MONSTERS } from '../shared/defs';
import { TILE } from '../shared/constants';
import type { GameState, QueuedEvent } from './state';
import { fx } from './render/fx';
import { audio } from './audio';

export function processEvents(st: GameState, myPos: { x: number; y: number } | null) {
  const rt = st.renderTime();
  let n = 0;
  while (st.events.length && st.events[0].t <= rt + 0.02 && n++ < 400) handle(st, st.events.shift()!, myPos);
  if (st.events.length > 600) st.events.splice(0, st.events.length - 300);
}

function vol(myPos: { x: number; y: number } | null, x: number, y: number) {
  if (!myPos) return 0.5;
  const d = Math.hypot(x - myPos.x, y - myPos.y);
  return Math.max(0, 1 - d / 1300);
}

function handle(st: GameState, ev: QueuedEvent, myPos: { x: number; y: number } | null) {
  const d = ev.d as number[];
  const type = d[0];
  const x = d[d.length - 2], y = d[d.length - 1];
  const v = vol(myPos, x, y);
  switch (type) {
    case E.HIT: {
      const dmg = d[1], kind = d[2], id = d[3];
      const isMe = kind === 0 && id === st.myId;
      fx.text(x, y, String(dmg), isMe ? '#ff4040' : kind === 2 ? '#ffd080' : '#ffffff', isMe ? 16 : kind === 2 ? 12 : 14);
      if (kind === 2) { fx.burst(x, y + 10, 6, '#9a958c', 120, { kind: 3, size: 2.5, vz: 80, grav: 300, max: 0.6 }); audio.play('hitb', v); }
      else { fx.burst(x, y + 10, 7, kind === 1 ? '#c03030' : '#e04040', 110, { kind: 0, size: 2, max: 0.4 }); audio.play('hit', v); }
      if (isMe) fx.shake = Math.min(10, fx.shake + 3);
      break;
    }
    case E.SWING: if (!(d[1] === 0 && d[2] === st.myId)) audio.play('swing', v * 0.8); break;   // your own swing already sounded when you clicked
    case E.BOOM: {
      const r = d[1], style = d[2];
      fx.explosion(x, y, r, style);
      audio.play(style === BOOM.FROST ? 'frost' : style === BOOM.MAGIC ? 'zap' : 'boom', v);
      break;
    }
    case E.DIE: {
      const kind = d[1], id = d[2];
      const col = kind === 1 ? (MONSTERS[d[3]]?.color || '#888') : '#c0c0c0';
      fx.burst(x, y, 18, col, 160, { kind: 3, size: 3, vz: 120, grav: 380, max: 0.9 });
      fx.burst(x, y, 10, 'rgba(230,230,230,0.6)', 60, { kind: 2, size: 6, grow: 14, max: 0.9 });
      if (kind === 0) { fx.ring(x, y, 5, 60, 0.6, 'rgba(255,255,255,0.7)'); if (id === st.myId) audio.play('die'); }
      break;
    }
    case E.BDESTROY: {
      const w = d[1] * TILE, h = d[2] * TILE;
      for (let i = 0; i < 6; i++) fx.burst(x + (Math.random() - 0.5) * w, y + (Math.random() - 0.5) * h, 6, 'rgba(120,110,95,0.6)', 70, { kind: 2, size: 10, grow: 22, max: 2, drag: 0.96, grav: -8 });
      fx.burst(x, y, 30, '#7a746a', w * 4, { kind: 3, size: 4, vz: 200, grav: 450, max: 1.4 });
      fx.burst(x, y, 16, '#ff9030', w * 2, { kind: 1, size: 6, grow: -6, max: 0.8 });
      fx.light(x, y, w * 3, 0.8);
      fx.scorch.push({ x, y, r: w * 0.7, life: 40 });
      fx.shake = Math.min(20, fx.shake + 6 * v);
      audio.play('crumble', v);
      break;
    }
    case E.LIGHTNING: {
      const pts = d.slice(1, -2);
      fx.bolts.push({ pts, life: 0.25, max: 0.25 });
      for (let i = 2; i + 1 < pts.length; i += 2) { fx.burst(pts[i], pts[i + 1], 8, '#d0c0ff', 140, { kind: 1, size: 3, max: 0.3 }); fx.light(pts[i], pts[i + 1], 140, 0.25, '190,160,255'); }
      audio.play('zap', v);
      break;
    }
    case E.DASH: {
      const [x1, y1, x2, y2] = [d[1], d[2], d[3], d[4]];
      for (let i = 0; i <= 12; i++) {
        const k = i / 12;
        fx.spawn({ x: x1 + (x2 - x1) * k, y: y1 + (y2 - y1) * k, life: 0.4, max: 0.4, size: 7, grow: -12, kind: 1, color: '#a0d8ff' });
      }
      audio.play('swing', v);
      break;
    }
    case E.SHOOT: {
      const p = PROJ_TYPES[d[1]];
      if (p === 'arrow' || p === 'quarrel') audio.play('arrow', v);
      else if (p === 'fireball') audio.play('fire', v);
      else if (p === 'cannon' || p === 'boulder') { audio.play('boom', v * 0.5); fx.burst(x, y - 20, 10, 'rgba(200,200,200,0.6)', 60, { kind: 2, size: 6, grow: 12, max: 0.8 }); }
      else audio.play('magic', v);
      break;
    }
    case E.LEVEL: {
      fx.ring(x, y, 10, 90, 0.9, 'rgba(255,220,80,0.9)', 5);
      fx.burst(x, y, 30, '#ffd34d', 160, { kind: 1, size: 3, max: 1 });
      fx.text(x, y - 50, 'LEVEL UP!', '#ffd34d', 18);
      if (d[1] === st.myId) audio.play('level');
      break;
    }
    case E.BUILD: {
      const w = d[1] * TILE;
      fx.burst(x, y + d[2] * TILE / 2, 14, 'rgba(200,180,150,0.6)', w * 1.5, { kind: 2, size: 6, grow: 12, max: 1 });
      audio.play('build', v);
      break;
    }
    case E.COIN: {
      fx.text(x, y, `+${d[1]} 🪙`, '#ffd34d', 15);
      fx.burst(x, y + 20, 8, '#ffd34d', 90, { kind: 1, size: 2.5, max: 0.6, vz: 60, grav: 200 });
      audio.play('coin', v);
      break;
    }
    case E.METEOR_WARN: fx.warns.push({ x, y, r: d[1], life: d[2], max: d[2] }); break;
    case E.ABILITY: {
      const ab = ABILITIES[d[2]]?.id;
      if (ab === 'warcry') { fx.ring(x, y, 10, 320, 0.6, 'rgba(255,170,40,0.9)', 6); audio.play('level', v * 0.5); }
      else if (ab === 'cloak') fx.burst(x, y, 20, 'rgba(40,40,60,0.7)', 80, { kind: 2, size: 8, grow: 10, max: 0.8 });
      else if (ab === 'ironskin') fx.burst(x, y, 16, '#dde4f0', 100, { kind: 1, size: 2.5, max: 0.5 });
      else if (ab === 'eagle') fx.ring(x, y, 10, 400, 0.8, 'rgba(255,255,200,0.6)', 3);
      else if (ab === 'pillage') fx.burst(x, y, 16, '#ffd34d', 100, { kind: 1, size: 2.5, max: 0.6 });
      else if (ab === 'recall') fx.ring(x, y, 40, 10, 3, 'rgba(120,200,255,0.8)', 3);
      break;
    }
    case E.TELEPORT:
      fx.burst(x, y, 30, '#80d0ff', 140, { kind: 1, size: 3, max: 0.7 });
      fx.ring(x, y, 50, 5, 0.5, 'rgba(140,210,255,0.9)', 4);
      fx.light(x, y, 200, 0.5, '140,210,255');
      audio.play('teleport', v);
      break;
    case E.NOVA:
      fx.ring(x, y, 10, d[1], 0.45, 'rgba(200,240,255,0.95)', 8);
      break;
    case E.HEALFX:
      for (let i = 0; i < 18; i++) fx.spawn({ x: x + (Math.random() - 0.5) * 30, y: y + (Math.random() - 0.5) * 20, vy: -40 - Math.random() * 30, life: 1, max: 1, size: 2.5, kind: 1, color: '#80ff90' });
      audio.play('heal', v);
      break;
  }
}
