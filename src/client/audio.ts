// Tiny WebAudio synth for sound effects and a gentle procedural medieval ambience.
export class Audio {
  ctx: AudioContext | null = null;
  master!: GainNode;
  sfx!: GainNode;
  music!: GainNode;
  muted = localStorage.getItem('empire.muted') === '1';
  musicOn = localStorage.getItem('empire.music') !== '0';
  private noiseBuf: AudioBuffer | null = null;
  private nextNote = 0;
  private step = 0;
  private lastPlay = new Map<string, number>();

  init() {
    if (this.ctx) return;
    try {
      this.ctx = new AudioContext();
    } catch { return; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.7; this.master.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.gain.value = 0.55; this.sfx.connect(this.master);
    this.music = c.createGain(); this.music.gain.value = this.musicOn ? 0.12 : 0; this.music.connect(this.master);
    const len = c.sampleRate;
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem('empire.muted', this.muted ? '1' : '0');
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.7;
  }
  toggleMusic() {
    this.musicOn = !this.musicOn;
    localStorage.setItem('empire.music', this.musicOn ? '1' : '0');
    if (this.music) this.music.gain.value = this.musicOn ? 0.12 : 0;
  }

  private throttle(name: string, ms: number): boolean {
    const now = performance.now();
    if ((this.lastPlay.get(name) || 0) + ms > now) return false;
    this.lastPlay.set(name, now);
    return true;
  }

  private noise(dur: number, freq: number, q: number, vol: number, type: BiquadFilterType = 'bandpass', sweep = 0) {
    const c = this.ctx!;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), c.currentTime + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    src.connect(f); f.connect(g); g.connect(this.sfx);
    src.start(); src.stop(c.currentTime + dur);
  }

  private tone(freq: number, dur: number, vol: number, type: OscillatorType = 'sine', slide = 0, delay = 0) {
    const c = this.ctx!;
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
    const t0 = c.currentTime + delay;
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t0 + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(this.sfx);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }

  play(name: string, vol = 1) {
    if (!this.ctx || this.muted || vol < 0.03) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    switch (name) {
      case 'swing': if (this.throttle(name, 40)) this.noise(0.12, 2400, 1.2, 0.25 * vol, 'bandpass', 0.4); break;
      case 'arrow': if (this.throttle(name, 40)) this.noise(0.15, 3500, 3, 0.18 * vol, 'bandpass', 0.5); break;
      case 'magic': if (this.throttle(name, 40)) { this.tone(880, 0.15, 0.08 * vol, 'triangle', 1.8); } break;
      case 'fire': if (this.throttle(name, 60)) { this.noise(0.35, 700, 0.8, 0.25 * vol, 'lowpass', 0.5); } break;
      case 'hit': if (this.throttle(name, 35)) { this.noise(0.08, 900, 1, 0.3 * vol, 'lowpass'); this.tone(140, 0.08, 0.12 * vol, 'square', 0.5); } break;
      case 'hitb': if (this.throttle(name, 50)) { this.noise(0.12, 500, 2, 0.3 * vol, 'bandpass'); this.tone(220, 0.06, 0.08 * vol, 'square', 0.7); } break;
      case 'boom': if (this.throttle(name, 60)) { this.noise(0.9, 400, 0.7, 0.7 * vol, 'lowpass', 0.15); this.tone(60, 0.5, 0.4 * vol, 'sine', 0.4); } break;
      case 'coin': if (this.throttle(name, 80)) { this.tone(1320, 0.08, 0.12 * vol, 'square'); this.tone(1760, 0.18, 0.1 * vol, 'square', 1, 0.07); } break;
      case 'build': if (this.throttle(name, 120)) { for (let i = 0; i < 3; i++) this.tone(180 + i * 30, 0.06, 0.18 * vol, 'square', 0.6, i * 0.11); } break;
      case 'level': for (const [i, f] of [523, 659, 784, 1047].entries()) this.tone(f, 0.35, 0.12 * vol, 'triangle', 1, i * 0.09); break;
      case 'die': this.tone(300, 0.6, 0.2 * vol, 'sawtooth', 0.3); this.noise(0.4, 600, 1, 0.2 * vol, 'lowpass'); break;
      case 'crumble': if (this.throttle(name, 120)) { this.noise(1.2, 300, 0.6, 0.6 * vol, 'lowpass', 0.3); } break;
      case 'zap': if (this.throttle(name, 50)) { this.noise(0.2, 5000, 0.5, 0.2 * vol, 'highpass'); this.tone(1200, 0.12, 0.08 * vol, 'sawtooth', 0.3); } break;
      case 'heal': this.tone(660, 0.4, 0.08 * vol, 'sine', 1.5); this.tone(990, 0.4, 0.06 * vol, 'sine', 1.5, 0.08); break;
      case 'click': this.tone(700, 0.04, 0.06, 'square'); break;
      case 'error': this.tone(200, 0.15, 0.1, 'square', 0.8); break;
      case 'alert': this.tone(880, 0.12, 0.12, 'square'); this.tone(660, 0.2, 0.12, 'square', 1, 0.14); break;
      case 'frost': this.noise(0.5, 6000, 0.5, 0.25 * vol, 'highpass', 0.3); break;
      case 'teleport': this.tone(300, 0.5, 0.1 * vol, 'sine', 4); break;
    }
  }

  /** Called every frame: schedules a soft lute-like procedural tune. */
  updateMusic(night: number) {
    if (!this.ctx || !this.musicOn || this.muted) return;
    const c = this.ctx;
    if (this.nextNote < c.currentTime) this.nextNote = c.currentTime + 0.1;
    // D dorian
    const scale = [146.83, 164.81, 174.61, 196, 220, 246.94, 261.63, 293.66, 329.63, 349.23, 392, 440];
    while (this.nextNote < c.currentTime + 0.5) {
      const beat = this.step % 16;
      const t = this.nextNote;
      const pat = Math.floor(this.step / 64) % 4;
      const roots = [0, 3, 4, 2];
      const root = roots[pat];
      if (beat % 4 === 0) this.pluck(scale[root] / 2, t, 0.9, 0.5);
      if (Math.random() < (night > 0.5 ? 0.35 : 0.55)) {
        const deg = root + [0, 2, 4, 7, 9][Math.floor(Math.random() * 5)];
        this.pluck(scale[deg % scale.length] * (deg >= scale.length ? 2 : 1), t, 0.6, 0.3);
      }
      this.nextNote += night > 0.5 ? 0.34 : 0.26;
      this.step++;
    }
  }

  private pluck(freq: number, t: number, dur: number, vol: number) {
    const c = this.ctx!;
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = freq;
    const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = freq * 2.01;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(freq * 8, t); f.frequency.exponentialRampToValueAtTime(freq * 1.5, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.005); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    const g2 = c.createGain(); g2.gain.value = 0.3;
    o.connect(f); o2.connect(g2); g2.connect(f); f.connect(g); g.connect(this.music);
    o.start(t); o2.start(t); o.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
  }
}

export const audio = new Audio();
