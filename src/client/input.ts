import { KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT } from '../shared/constants';

export class Input {
  keys = new Set<string>();
  mouseX = 0; mouseY = 0;
  mouseDown = false;
  rightDown = false;
  wheel = 0;
  private listeners = new Map<string, (e: KeyboardEvent) => void>();
  onMouseDown: (btn: number, e: MouseEvent) => void = () => {};
  onMouseUp: (btn: number) => void = () => {};

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', e => {
      if (this.typing()) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === 'Tab' || k === ' ') e.preventDefault();
      if (!e.repeat) this.listeners.get(k)?.(e);
      this.keys.add(k);
    });
    window.addEventListener('keyup', e => {
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      this.keys.delete(k);
      this.listeners.get('up:' + k)?.(e);
    });
    window.addEventListener('blur', () => { this.keys.clear(); this.mouseDown = false; });
    canvas.addEventListener('mousemove', e => { this.mouseX = e.clientX; this.mouseY = e.clientY; });
    canvas.addEventListener('mousedown', e => {
      if (e.button === 0) this.mouseDown = true;
      if (e.button === 2) this.rightDown = true;
      this.onMouseDown(e.button, e);
    });
    window.addEventListener('mouseup', e => {
      if (e.button === 0) this.mouseDown = false;
      if (e.button === 2) this.rightDown = false;
      this.onMouseUp(e.button);
    });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('wheel', e => { this.wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
  }

  typing(): boolean {
    const a = document.activeElement;
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA');
  }

  on(key: string, fn: (e: KeyboardEvent) => void) { this.listeners.set(key, fn); }
  /** Run a key's handler as if it was pressed (touch buttons). */
  trigger(key: string) { this.listeners.get(key)?.(new KeyboardEvent('keydown', { key })); }

  moveBits(): number {
    if (this.typing()) return 0;
    let k = 0;
    if (this.keys.has('w') || this.keys.has('ArrowUp')) k |= KEY_UP;
    if (this.keys.has('s') || this.keys.has('ArrowDown')) k |= KEY_DOWN;
    if (this.keys.has('a') || this.keys.has('ArrowLeft')) k |= KEY_LEFT;
    if (this.keys.has('d') || this.keys.has('ArrowRight')) k |= KEY_RIGHT;
    return k;
  }
}
