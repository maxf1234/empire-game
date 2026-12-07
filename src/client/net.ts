// WebSocket connection with auto-reconnect.
type Handler = (msg: any) => void;

export class Connection {
  ws: WebSocket | null = null;
  handlers = new Map<string, Handler[]>();
  open = false;
  rtt = 0;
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
    };
    ws.onmessage = ev => {
      let msg: any;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.t === 'pong') { this.rtt = performance.now() - msg.c; }
      const hs = this.handlers.get(msg.t);
      if (hs) for (const h of hs) h(msg);
    };
    ws.onclose = () => {
      this.open = false;
      clearInterval(this.pingTimer);
      this.onClose();
    };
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
