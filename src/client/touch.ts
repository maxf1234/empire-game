// Touch controls for phones and tablets: a move stick on the left, an aim-and-attack stick on
// the right, ability buttons, tap to select or place, long-press to mark a spot, pinch to zoom.
import { KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT } from '../shared/constants';

const $ = (id: string) => document.getElementById(id) as HTMLElement;

class Stick {
  id = -1; x = 0; y = 0; cx = 0; cy = 0;
  constructor(public el: HTMLElement, private onChange: () => void) {
    const knob = el.querySelector('.knob') as HTMLElement;
    const R = () => el.clientWidth / 2;
    const upd = (px: number, py: number) => {
      let dx = px - this.cx, dy = py - this.cy;
      const r = R(), d = Math.hypot(dx, dy);
      if (d > r) { dx *= r / d; dy *= r / d; }
      this.x = dx / r; this.y = dy / r;
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.onChange();
    };
    el.addEventListener('touchstart', e => {
      e.preventDefault();
      if (this.id >= 0) return;
      const t = e.changedTouches[0];
      const b = el.getBoundingClientRect();
      this.id = t.identifier; this.cx = b.left + b.width / 2; this.cy = b.top + b.height / 2;
      el.classList.add('on');
      upd(t.clientX, t.clientY);
    }, { passive: false });
    el.addEventListener('touchmove', e => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) if (t.identifier === this.id) upd(t.clientX, t.clientY);
    }, { passive: false });
    const end = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) if (t.identifier === this.id) {
        this.id = -1; this.x = this.y = 0;
        knob.style.transform = '';
        el.classList.remove('on');
        this.onChange();
      }
    };
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
  }
  get mag() { return Math.hypot(this.x, this.y); }
}

export interface TouchHandlers {
  key(k: string): void;               // a virtual key press (abilities, potions, army orders)
  tap(sx: number, sy: number): void;  // short tap on the map
  drag(sx: number, sy: number): void; // one finger dragging on the map
  hold(sx: number, sy: number): void; // long press on the map
  zoom(f: number): void;              // pinch
}

export class TouchControls {
  enabled = false;
  move: Stick;
  aim: Stick;
  aimAngle = 0;
  private holdT = 0;
  private start: { x: number; y: number; t: number; id: number } | null = null;
  private pinch = 0;

  constructor(canvas: HTMLCanvasElement, private h: TouchHandlers) {
    this.move = new Stick($('stick-l'), () => {});
    this.aim = new Stick($('stick-r'), () => { if (this.aim.mag > 0.2) this.aimAngle = Math.atan2(this.aim.y, this.aim.x); });
    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    if (coarse) this.enable();
    window.addEventListener('touchstart', () => this.enable(), { once: true, passive: true });

    document.querySelectorAll<HTMLElement>('#touch [data-k]').forEach(b => {
      b.addEventListener('touchstart', e => { e.preventDefault(); b.classList.add('on'); this.h.key(b.dataset.k!); }, { passive: false });
      b.addEventListener('touchend', () => b.classList.remove('on'));
      b.addEventListener('click', () => this.h.key(b.dataset.k!));   // also works with a mouse, for testing
    });

    canvas.addEventListener('touchstart', e => {
      e.preventDefault();
      if (e.touches.length === 2) {
        this.start = null; clearTimeout(this.holdT);
        this.pinch = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        return;
      }
      const t = e.changedTouches[0];
      this.start = { x: t.clientX, y: t.clientY, t: performance.now(), id: t.identifier };
      clearTimeout(this.holdT);
      this.holdT = window.setTimeout(() => { if (this.start) { this.h.hold(this.start.x, this.start.y); this.start = null; } }, 650);
    }, { passive: false });
    canvas.addEventListener('touchmove', e => {
      e.preventDefault();
      if (e.touches.length === 2 && this.pinch) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        if (d > 0) { this.h.zoom(d / this.pinch); this.pinch = d; }
        return;
      }
      const t = Array.from(e.changedTouches).find(x => x.identifier === this.start?.id);
      if (!t || !this.start) return;
      if (Math.hypot(t.clientX - this.start.x, t.clientY - this.start.y) > 12) clearTimeout(this.holdT);
      this.h.drag(t.clientX, t.clientY);
    }, { passive: false });
    canvas.addEventListener('touchend', e => {
      e.preventDefault();
      clearTimeout(this.holdT);
      if (e.touches.length < 2) this.pinch = 0;
      const t = Array.from(e.changedTouches).find(x => x.identifier === this.start?.id);
      if (t && this.start && performance.now() - this.start.t < 400 && Math.hypot(t.clientX - this.start.x, t.clientY - this.start.y) < 14) this.h.tap(t.clientX, t.clientY);
      this.start = null;
    }, { passive: false });
  }

  enable() {
    if (this.enabled) return;
    this.enabled = true;
    document.body.classList.add('touch');
    $('touch').classList.remove('hidden');
  }

  /** Movement keys from the left stick (8 directions). */
  moveBits(): number {
    const s = this.move;
    if (s.mag < 0.3) return 0;
    let k = 0;
    if (s.y < -0.38) k |= KEY_UP;
    if (s.y > 0.38) k |= KEY_DOWN;
    if (s.x < -0.38) k |= KEY_LEFT;
    if (s.x > 0.38) k |= KEY_RIGHT;
    return k;
  }
  get firing() { return this.aim.mag > 0.35; }
}
