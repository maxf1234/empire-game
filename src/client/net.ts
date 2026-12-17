// WebSocket connection with auto-reconnect.
type Handler = (msg: any) => void;

export class Connection {
  ws: WebSocket | null = null;
  handlers = new Map<string, Handler[]>();
  open = false;
  rtt = 0;
  /** pure network round trip, measured from a background thread the game's drawing can't hold up (-1: not known yet) */
  netRtt = -1;
  /** of the round trip, how long the reply sat waiting for the page to be free (a busy device) */
  busy = 0;
  private pinger: Worker | null = null;
  /** the server's own load: average and worst tick time (ms) over recent seconds */
  srv = { avg: 0, max: 0 };
  private pingTimer = 0;
  private queue: string[] = [];
  onOpen: () => void = () => {};
  onClose: () => void = () => {};

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.open = true;
      for (const m of this.queue) ws.send(m);
      this.queue = [];
      this.onOpen();
      this.pingTimer = window.setInterval(() => this.send({ t: 'ping', c: performance.now() }), 2000);
      this.startPinger(`${proto}://${location.host}/ws`);
    };
    ws.onmessage = ev => {
      let msg: any;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.t === 'pong') {
        this.rtt = performance.now() - msg.c;
        this.busy = this.netRtt >= 0 ? Math.max(0, this.rtt - this.netRtt) : 0;
        if (msg.ld) this.srv = { avg: msg.ld[0], max: msg.ld[1] };
      }
      const hs = this.handlers.get(msg.t);
      if (hs) for (const h of hs) h(msg);
    };
    ws.onclose = () => {
      this.open = false;
      clearInterval(this.pingTimer);
      this.onClose();
    };
  }

  /** A tiny background thread with its own connection that only measures the network round trip. */
  private startPinger(url: string) {
    if (this.pinger || typeof Worker === 'undefined') return;
    const src = `let ws, t = 0, best = [];
      function open() {
        ws = new WebSocket(${JSON.stringify(url)});
        ws.onmessage = e => { try { const m = JSON.parse(e.data); if (m.t === 'pong') { const r = performance.now() - m.c; best.push(r); if (best.length > 3) best.shift(); postMessage(Math.min(...best)); } } catch (_) {} };
        ws.onclose = () => setTimeout(open, 5000);
      }
      open();
      setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'ping', c: performance.now() })); }, 2000);`;
    try {
      this.pinger = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      this.pinger.onmessage = e => { this.netRtt = e.data as number; };
    } catch { this.pinger = null; }
  }

  on(t: string, h: Handler) {
    let a = this.handlers.get(t);
    if (!a) { a = []; this.handlers.set(t, a); }
    a.push(h);
  }

  send(msg: unknown) {
    const s = JSON.stringify(msg);
    if (this.open && this.ws) this.ws.send(s);
    else if (this.queue.length < 20) this.queue.push(s);
  }
}

export const conn = new Connection();
