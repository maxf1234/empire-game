import { gfx, GFX_LABEL } from '../render/quality';
import {
  BUILDINGS, BUILDING_BY_ID, BuildingDef, RES, RES_INFO, WEAPONS, WEAPON_BY_ID, ARMORS, ARMOR_BY_ID, ABILITIES, ABILITY_BY_ID,
  CLASSES, CONSUMABLES, Cost, canAfford, costString, upgradeCost, levelMult, hpMult, keepRadius, outpostRadius, maxOutposts, ruleMatches, scaleCost, FORGE_MAX, FORGE_NAMES, FORGE_BONUS, forgeCost,
  CLASS_BY_ID, MONSTERS, PLAYER_COLORS, Res, UNITS, UNIT_BY_ID, keepTrickle, TECHS, TECH_TIERS, MATERIALS, forgeMats, DEPOT_RANGE,
  RARITIES, RELIC_SLOTS, RELIC_BAG, relicName, relicIcon, affixText, relicStats, Relic, STEWARD_FOCI, STEWARD_JOBS, STEWARD_RESERVES,
  turretRange,
} from '../../shared/defs';
import { TILE, CLAN_COST, MAX_CLAN, SAFE_RADIUS_TILES, MAX_BUILDING_LEVEL, BF_CONSTRUCTING, BF_CUTOFF, BF_STOCK, BF_UNSTAFFED, STYLES } from '../../shared/constants';
import { T, TILE_INFO, REGION_TYPES, regionAt } from '../../shared/terrain';
import type { GameState, CBuilding } from '../state';
import { conn } from '../net';
import { audio } from '../audio';
import { buildingSprite, drawCharacter } from '../render/sprites';
import { renderMinimapTerrain } from '../render/terrain';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
function el(tag: string, cls = '', html = ''): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}
function esc(s: string) { return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)); }
export function fmt(n: number): string {
  n = Math.floor(n);
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (Math.abs(n) >= 1e4) return (n / 1e3).toFixed(1) + 'k';
  return String(n);
}
function fmtRate(n: number): string { const s = Math.abs(n) >= 10 ? n.toFixed(0) : n.toFixed(1); return (n >= 0 ? '+' : '') + s; }
function mmss(s: number) { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

export type PanelKind = 'build' | 'shop' | 'clan' | 'help' | 'ranks' | 'building' | 'account' | 'forge' | 'tech' | 'diplo' | 'army' | 'relics' | 'away' | 'style' | null;
export interface Mark { x: number; y: number; kind: string; t: number; text: string }
const EVENT_ICONS = ['🐉', '💰', '☄️'];
const EVENT_NAMES = ['Ember Dragon', 'Merchant Convoy', 'Fallen Star'];

export class UI {
  panel: PanelKind = null;
  shopTab = 'weapons';
  buildCat = 'all';
  buildType: string | null = null;
  selected = 0;
  /** Army selection: squad (-1 = every squad) and how many of each unit type ('' = all of them). */
  armySq = -1;
  armyN: Record<number, string> = {};
  armyTarget: string | null = null;   // an order waiting for a click on the map
  chatOpen = false;
  chatCh: 'all' | 'clan' = 'all';
  minimapImg: HTMLCanvasElement | null = null;
  minimapR = 0;
  bigMap = false;
  private alerts: Mark[] = [];
  lastAlert: Mark | null = null;
  peek: { x: number; y: number; until: number } | null = null;
  pingMode = false;
  questOpen = true;
  private lastPerf = 0;
  away: { secs: number; gain: Record<string, number>; log: string[] } | null = null;
  clanChat: string[] = [];
  tradeTo = 0;
  private lastPanelRender = 0;
  private panelDirty = true;
  private iconCache = new Map<string, string>();

  constructor(public st: GameState) {
    $('menu-build').onclick = () => this.toggle('build');
    $('menu-shop').onclick = () => this.toggle('shop');
    $('menu-clan').onclick = () => this.toggle('clan');
    $('menu-ranks').onclick = () => this.toggle('ranks');
    $('menu-help').onclick = () => this.toggle('help');
    $('menu-account').onclick = () => this.toggle('account');
    $('menu-style').onclick = () => this.toggle('style');
    $('menu-army').onclick = () => this.toggle('army');
    $('menu-tech').onclick = () => this.toggle('tech');
    $('menu-diplo').onclick = () => this.toggle('diplo');
    $('menu-relics').onclick = () => this.toggle('relics');
    // the status line redraws every second (timers), so listen once on the container and act on press
    $('status').addEventListener('pointerdown', e => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-view]');
      if (!a) return;
      e.preventDefault();
      const [x, y] = a.dataset.view!.split(',').map(Number);
      this.viewAt(x, y);
    });
    $('status').addEventListener('click', e => e.preventDefault());
    $('quest').onclick = () => { this.questOpen = !this.questOpen; this.drawQuest(true); };
    $('menu-map').onclick = () => this.toggleBigMap();
    $('menu-sound').onclick = () => { audio.toggleMute(); this.updateSoundBtn(); };
    $('menu-music').onclick = () => { audio.toggleMusic(); this.updateSoundBtn(); };
    $('menu-gfx').onclick = () => {
      const m = gfx.cycle();
      this.updateGfxBtn();
      this.toast(m === 'auto' ? '🎨 Graphics: Auto — lowers detail by itself if the game runs slowly' : `🎨 Graphics: ${GFX_LABEL[m]}`);
    };
    this.updateGfxBtn();
    const prevChange = gfx.onChange;
    gfx.onChange = () => { prevChange?.(); this.updateGfxBtn(); };
    $('panel-close').onclick = () => this.close();
    $('minimap').onclick = () => this.toggleBigMap();
    const bm = $<HTMLCanvasElement>('bigmapc');
    bm.onclick = e => {
      e.stopPropagation();
      if (this.pingMode) { this.markAt(bm, e); this.setPingMode(false); } else this.toggleBigMap();
    };
    bm.oncontextmenu = e => { e.preventDefault(); e.stopPropagation(); this.markAt(bm, e); };
    $('bm-ping').onclick = e => { e.stopPropagation(); this.setPingMode(!this.pingMode); };
    $('bm-close').onclick = e => { e.stopPropagation(); this.toggleBigMap(); };
    $('chat-open').onclick = () => this.openChat();
    $('chat-ch').onclick = () => { this.chatCh = this.chatCh === 'all' ? 'clan' : 'all'; this.updateChatCh(); };
    const ci = $<HTMLInputElement>('chatin');
    ci.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const text = ci.value.trim();
        if (text) conn.send({ t: 'chat', ch: this.chatCh, text });
        ci.value = '';
        this.closeChat();
      } else if (e.key === 'Escape') this.closeChat();
      else if (e.key === 'Tab') { e.preventDefault(); this.chatCh = this.chatCh === 'all' ? 'clan' : 'all'; this.updateChatCh(); }
    });
    this.updateSoundBtn();
    this.updateChatCh();
  }

  updateSoundBtn() {
    $('menu-sound').textContent = audio.muted ? '🔇' : '🔊';
    $('menu-music').style.opacity = audio.musicOn ? '1' : '0.4';
  }
  updateGfxBtn() {
    const now = ['Low', 'Medium', 'High'][gfx.level];
    $('menu-gfx').title = `Graphics quality: ${GFX_LABEL[gfx.mode]}${gfx.mode === 'auto' ? ` (now ${now})` : ''} — click to change`;
    $('menu-gfx').style.opacity = gfx.level === 2 ? '1' : gfx.level === 1 ? '0.75' : '0.5';
  }
  updateChatCh() {
    const b = $('chat-ch');
    b.textContent = this.chatCh === 'all' ? 'All' : 'Clan';
    b.className = 'chat-ch ' + this.chatCh;
  }

  openChat() {
    this.chatOpen = true;
    $('chat').classList.add('open');
    $<HTMLInputElement>('chatin').focus();
  }
  closeChat() {
    this.chatOpen = false;
    $('chat').classList.remove('open');
    $<HTMLInputElement>('chatin').blur();
  }

  toggle(p: PanelKind) {
    audio.play('click');
    if (this.panel === p) this.close(); else this.open(p);
  }
  open(p: PanelKind) {
    this.panel = p;
    this.panelDirty = true;
    $('panel').classList.remove('hidden');
    this.renderPanel();
  }
  close() {
    this.panel = null;
    this.selected = 0;
    $('panel').classList.add('hidden');
  }
  dirty() { this.panelDirty = true; }

  toggleBigMap() {
    this.bigMap = !this.bigMap;
    $('bigmap').classList.toggle('hidden', !this.bigMap);
    if (!this.bigMap) this.setPingMode(false);
  }
  setPingMode(on: boolean) {
    this.pingMode = on;
    $('bm-ping').classList.toggle('on', on);
    $('bmhint').textContent = on ? '📍 Tap the map where your allies should look' : 'World map — right-click to mark a spot for your allies · M or ✕ to close';
  }
  /** Big-map pixel → world position, sent as a ping to clan and pact allies. */
  markAt(c: HTMLCanvasElement, e: MouseEvent) {
    const r = c.getBoundingClientRect();
    const R = this.st.R * TILE;
    const x = ((e.clientX - r.left) / r.width) * 2 * R - R, y = ((e.clientY - r.top) / r.height) * 2 * R - R;
    this.mark(x, y);
  }
  mark(x: number, y: number) { conn.send({ t: 'mark', x: Math.round(x), y: Math.round(y) }); }

  // ------------------------------------------------------------------ chat & toasts
  chat(msg: any) {
    const log = $('chatlog');
    const line = el('div', 'chatline ' + (msg.ch || 'all'));
    if (msg.ch === 'sys') line.innerHTML = `<span class="sys">${esc(msg.text)}</span>`;
    else if (msg.ch === 'whisper') line.innerHTML = `<span class="ch">[${esc(msg.from)} → ${esc(msg.to)}]</span> ${esc(msg.text)}`;
    else {
      const tag = msg.clan ? `<span class="tag">[${esc(msg.clan)}]</span> ` : '';
      line.innerHTML = `${msg.ch === 'clan' ? '<span class="ch">(clan)</span> ' : ''}${tag}<b style="color:${esc(msg.color || '#fff')}">${esc(msg.from)}</b>: ${esc(msg.text)}`;
    }
    log.appendChild(line);
    if (msg.ch === 'clan') {
      this.clanChat.push(`${msg.from ? `<b style="color:${esc(msg.color || '#fff')}">${esc(msg.from)}</b>: ` : ''}${esc(msg.text)}`);
      if (this.clanChat.length > 40) this.clanChat.shift();
      if (this.panel === 'clan') this.dirty();
    }
    while (log.children.length > 60) log.removeChild(log.firstChild!);
    log.scrollTop = log.scrollHeight;
    $('chat').classList.add('active');
    clearTimeout((this as any)._chatT);
    (this as any)._chatT = setTimeout(() => $('chat').classList.remove('active'), 9000);
  }

  toast(text: string, kind = 'info', view?: { x: number; y: number }) {
    const t = el('div', 'toast ' + kind, esc(text));
    if (view) {
      const b = el('button', 'view', '👁 View');
      b.onclick = () => { this.viewAt(view.x, view.y); t.remove(); };
      t.appendChild(b);
    }
    $('toasts').appendChild(t);
    if (kind === 'bad') audio.play('error');
    const stay = 4200 + Math.max(0, text.length - 90) * 45;   // long messages stay up long enough to read
    setTimeout(() => t.classList.add('fade'), stay);
    setTimeout(() => t.remove(), stay + 800);
    while ($('toasts').children.length > 6) $('toasts').firstChild!.remove();
  }

  /** Something needs the player's attention somewhere on the map. */
  alert(m: { x: number; y: number; kind?: string; text?: string; quiet?: boolean; nomap?: boolean }) {
    const kind = m.kind || 'bld';
    const mk: Mark = { x: m.x, y: m.y, kind, t: performance.now(), text: m.text || '' };
    if (m.text) this.toast(m.text, kind === 'ping' || kind === 'event' ? 'info' : 'bad', m.nomap ? undefined : { x: m.x, y: m.y });
    if (m.nomap) return;
    this.alerts.push(mk);
    this.lastAlert = mk;
    if (kind === 'ping') audio.play('click');
    else if (kind === 'event') audio.play('level');
    else if (!m.quiet) audio.play('alert');
  }
  viewAt(x: number, y: number) { this.peek = { x, y, until: performance.now() + 3500 }; conn.send({ t: 'look', x: Math.round(x), y: Math.round(y) }); }
  viewLastAlert() {
    if (this.lastAlert) this.viewAt(this.lastAlert.x, this.lastAlert.y);
    else this.toast('No recent alerts', 'info');
  }
  /** Where the camera should look instead of at the player (null = follow the player). */
  camTarget(): { x: number; y: number } | null {
    if (this.peek && performance.now() < this.peek.until) return this.peek;
    this.peek = null;
    return null;
  }
  /** Recent alerts and pings for the renderer to point at. */
  marks() {
    const now = performance.now();
    this.alerts = this.alerts.filter(a => now - a.t < (a.kind === 'event' ? 20000 : 9000));
    return this.alerts.map(a => ({ x: a.x, y: a.y, kind: a.kind, age: (now - a.t) / 1000 }));
  }

  showAway(m: { secs: number; gain: Record<string, number>; log: string[] }) {
    this.away = m;
    this.open('away');
  }

  questDone(text: string) {
    audio.play('level');
    const q = $('quest');
    q.classList.add('flash');
    setTimeout(() => q.classList.remove('flash'), 1200);
    void text;
  }
  drawQuest(force = false) {
    const q = this.st.me?.quest, box = $('quest');
    if (!q) { if (!box.classList.contains('hidden')) box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const k = `${q.i}|${q.cur}|${this.questOpen}`;
    if (!force && box.dataset.k === k) return;
    box.dataset.k = k;
    const pct = Math.round((q.cur / q.goal) * 100);
    box.innerHTML = `<div class="qh">📜 Quest ${q.i + 1}/${q.n} <span class="qt">${this.questOpen ? '▾' : '▸'}</span></div>
      <div class="qn">${esc(q.text)} <b>${q.cur}/${q.goal}</b></div>
      <div class="qbar"><div style="width:${pct}%"></div></div>
      ${this.questOpen ? `<div class="qd">${esc(q.hint)}</div><div class="qr">Reward: ${esc(q.reward)}</div>` : ''}`;
  }

  // ------------------------------------------------------------------ per-frame HUD
  update() {
    const st = this.st, me = st.me;
    if (!me) return;
    // resources
    const rb = $('resbar');
    let html = '';
    for (const k of RES) {
      const v = me.res[k], cap = me.caps[k], inc = me.inc[k] || 0;
      const full = v >= cap - 0.5;
      html += `<div class="res ${full ? 'full' : ''}" title="${RES_INFO[k].name}: ${Math.floor(v)} / ${Math.floor(cap)} (${fmtRate(inc)}/s)">
        <span class="ic">${RES_INFO[k].icon}</span><span class="v">${fmt(v)}</span><span class="cap">/${fmt(cap)}</span>
        <span class="inc ${inc < 0 ? 'neg' : ''}">${inc ? fmtRate(inc) : ''}</span></div>`;
    }
    const [pp, pc] = me.pow;
    const effCls = me.blackout ? 'neg' : me.eff < 0.99 ? 'warn' : '';
    html += `<div class="res power ${effCls}" title="Power produced / consumed. Below 100% your buildings slow down.">
      <span class="ic">⚡</span><span class="v">${pp}/${pc}</span><span class="inc">${me.blackout ? 'BLACKOUT' : pc ? Math.round(me.eff * 100) + '%' : ''}</span></div>`;
    if (me.pop) {
      const [sold, work, housed, staff] = me.pop;
      const pc2 = staff < 0.75 ? 'neg' : staff < 0.99 ? 'warn' : '';
      html += `<div class="res pop ${pc2}" title="Population: ${housed} housed. ${work} jobs + ${sold} soldiers. Build Houses to staff every building — understaffed buildings produce less."><span class="ic">👥</span><span class="v">${work + sold}/${housed}</span><span class="inc">${work ? Math.round(staff * 100) + '%' : ''}</span></div>`;
    }
    if (me.caravans) html += `<div class="res" title="Caravans on the road carrying goods home. Escort them — raiders steal their cargo!"><span class="ic">🛒</span><span class="v">${me.caravans}</span></div>`;
    if (me.army && (me.army.units || me.army.queued)) html += `<div class="res" title="Army: ${me.army.units}/${me.army.cap} soldiers (${me.army.queued} training). Order: ${me.army.order}. N follow · J march to cursor · P guard"><span class="ic">🪖</span><span class="v">${me.army.units}/${me.army.cap}</span><span class="inc">${me.army.order}</span></div>`;
    html += `<div class="res nw" title="Net worth (rank #${me.rank}). Upkeep ${me.upk.toFixed(1)} gold/s"><span class="ic">🏆</span><span class="v">${fmt(me.nw)}</span><span class="inc">#${me.rank}</span></div>`;
    rb.innerHTML = html;

    // vitals
    const hp = st.players.get(st.myId);
    const hpv = hp ? hp.hp : me.hp, hpm = hp ? hp.maxHp : me.maxHp;
    $('hpfill').style.width = `${Math.max(0, Math.min(100, hpv / Math.max(1, hpm) * 100))}%`;
    $('hptext').textContent = `${Math.ceil(hpv)} / ${hpm}`;
    const xpk = (me.xp - me.xpCur) / Math.max(1, me.xpNext - me.xpCur);
    $('xpfill').style.width = `${Math.max(0, Math.min(100, xpk * 100))}%`;
    $('lvl').textContent = String(me.lvl);

    // weapons
    const wb = $('weapons');
    const wkey = me.weapons.join(',') + '|' + me.weapon + '|' + JSON.stringify(me.forge || {});
    if (wb.dataset.k !== wkey) {
      wb.dataset.k = wkey;
      wb.innerHTML = '';
      me.weapons.forEach((id, i) => {
        const w = WEAPON_BY_ID[id];
        const fl = me.forge?.[id] || 0;
        const b = el('div', 'slot weapon' + (id === me.weapon ? ' active' : '') + (fl ? ` forged f${fl}` : ''), `<span class="key">${i + 1}</span><span class="wi">${weaponIcon(id)}</span>${fl ? `<span class="cnt">+${fl}</span>` : ''}`);
        b.title = `${fl ? FORGE_NAMES[fl] + ' ' : ''}${w.name}${fl ? ` +${fl}` : ''}: ${Math.round(w.dmg * (1 + fl * FORGE_BONUS))} dmg, ${(1 / w.rate).toFixed(1)}/s ${w.kind}${w.bld !== 1 ? `, x${w.bld} vs buildings` : ''}`;
        b.onclick = () => conn.send({ t: 'weapon', id });
        wb.appendChild(b);
      });
    }
    // abilities
    const ab = $('abilities');
    const keys = ['Q', 'E', 'R', 'F'];
    if (ab.children.length !== 4) {
      ab.innerHTML = '';
      for (let i = 0; i < 4; i++) ab.appendChild(el('div', 'slot ability', `<span class="key">${keys[i]}</span><span class="ai"></span><div class="cd"></div><span class="cdt"></span>`));
    }
    for (let i = 0; i < 4; i++) {
      const id = me.slots[i];
      const s = ab.children[i] as HTMLElement;
      const d = id ? ABILITY_BY_ID[id] : null;
      (s.querySelector('.ai') as HTMLElement).textContent = d ? d.icon : '';
      s.title = d ? `${d.name}: ${d.desc} (cooldown ${d.cd}s${d.useCost ? `, costs ${costString(d.useCost)}` : ''})` : 'Empty slot — learn abilities in the Shop (V)';
      const cd = id ? me.cds[id] || 0 : 0;
      const frac = d && cd ? Math.min(1, cd / (d.cd * (1 - CLASS_BY_ID[me.cls].cdr))) : 0;
      (s.querySelector('.cd') as HTMLElement).style.height = `${frac * 100}%`;
      (s.querySelector('.cdt') as HTMLElement).textContent = cd ? Math.ceil(cd).toString() : '';
      s.classList.toggle('empty', !d);
    }
    $('potions').innerHTML = `<span class="key">Z</span>🧪<span class="cnt">${me.potions}</span>`;
    $('bombs').innerHTML = `<span class="key">X</span>💣<span class="cnt">${me.bombs}</span>`;

    // status banner
    const lines: string[] = [];
    const myP = st.players.get(st.myId);
    const inTown = myP && Math.hypot(myP.x, myP.y) < SAFE_RADIUS_TILES * TILE;
    if (me.dead) lines.push(`<span class="bad">💀 You have fallen. Respawning in ${Math.ceil(me.dead)}s…</span>`);
    if (st.lb?.revolt) {
      const r = st.lb.revolt;
      lines.push(r.target === st.myId
        ? `<span class="bad">🔥 THE REALM REVOLTS AGAINST YOU! ${mmss(r.left)} — everyone deals +50% damage to you.</span>`
        : `<span class="warn">🔥 Peasant Revolt against <b>${esc(r.name || '?')}</b> — ${mmss(r.left)} left. Hit them for +50% damage!</span>`);
    }
    if (me.blackout) lines.push(`<span class="bad">🌑 Your power grid is hexed! Blackout ${me.blackout}s</span>`);
    if (me.traitor) lines.push(`<span class="bad">🗡️ Marked as traitor (${mmss(me.traitor)}) — you take +25% damage</span>`);
    if (me.recall) lines.push(`<span class="info">🏰 Recalling… ${me.recall.toFixed(1)}s</span>`);
    if (me.shield > 0 && !me.dead) lines.push(`<span class="info">🛡️ Protected for ${mmss(me.shield)} — attacking anyone removes it</span>`);
    if (inTown && !me.dead) lines.push(`<span class="good">🏛️ Royal Town — a safe haven. No fighting here.</span>`);
    if (!me.keep && !me.dead) lines.push(`<span class="hint">👉 Walk out of the Royal Town and press <b>B</b> to found your <b>Keep</b>. Pick land near forests 🌲, hills ⛰️, water and gold veins ✨.</span>`);
    else if (me.keep && me.nb < 5 && !me.quest) lines.push(`<span class="hint">👉 Press <b>B</b>: build a Farm, Lumber Mill, Windmill (power ⚡) and a Quarry inside your territory.</span>`);
    else if (me.keep && me.eff < 0.99 && !me.blackout) lines.push(`<span class="warn">⚡ Low power (${Math.round(me.eff * 100)}%)! Build Windmills or Watermills — buildings and towers slow down.</span>`);
    if (st.mini?.ev) for (const e of st.mini.ev) {
      lines.unshift(`<span class="warn">${EVENT_ICONS[e[2]]} ${EVENT_NAMES[e[2]]} — ${mmss(e[3])} left · <a href="#" class="linkish" data-view="${e[0]},${e[1]}">👁 show me</a></span>`);
    }
    if (me.clanWar) {
      const cw = me.clanWar;
      lines.push(cw.startIn
        ? `<span class="warn">⚔️ Clan war with [${esc(cw.vs)}] starts in ${cw.startIn}s</span>`
        : `<span class="warn">⚔️ War with [${esc(cw.vs)}]: <b>${cw.us}</b> – <b>${cw.them}</b> · ${mmss(cw.left)} left</span>`);
    }
    if (me.tribute) lines.push(`<span class="good">👺 Goblin Tribute: +15% production for ${mmss(me.tribute)}</span>`);
    if (this.armyTarget) lines.unshift(`<span class="info">🎯 Click the map to choose where (${esc(ORDER_NAMES[this.armyTarget] || this.armyTarget)}). Right-click or Esc cancels.</span>`);
    if (me.pop && me.pop[3] < 0.9 && me.keep) lines.push(`<span class="warn">👥 Only ${Math.round(me.pop[3] * 100)}% of jobs are staffed — build <b>Houses</b>.</span>`);
    if (me.diplo?.offers.length) lines.push(`<span class="info">🤝 ${esc(me.diplo.offers.map(o => o.name).join(', '))} offer${me.diplo.offers.length > 1 ? '' : 's'} you a peace pact — press <b>L</b>.</span>`);
    if (myP && !inTown && !me.dead) {
      const r = regionAt(Math.floor(myP.x / TILE), Math.floor(myP.y / TILE), st.seed);
      const rt2 = REGION_TYPES[r.type];
      const rb2 = $('region');
      const rtxt = `${rt2.icon} ${r.name} — ${rt2.name} · ${rt2.desc}`;
      if (rb2 && rb2.textContent !== rtxt) rb2.textContent = rtxt;
    } else { const rb2 = $('region'); if (rb2 && rb2.textContent) rb2.textContent = ''; }
    if (performance.now() - this.lastPerf > 1000) {
      this.lastPerf = performance.now();
      const fps = Math.round(gfx.fps), ping = Math.round(conn.netRtt >= 0 ? conn.netRtt : conn.rtt), busy = Math.round(conn.busy);
      const srv = conn.srv;
      $('perf').innerHTML = `<span class="${fps < 30 ? 'bad' : ''}">${fps} fps</span> · <span class="${ping > 200 ? 'bad' : ''}">${ping} ms ping</span>`
        + (busy > 100 ? ` · <span class="bad">device slow (+${busy} ms)</span>` : '')
        + (srv.avg > 20 ? ` · <span class="bad">server busy ${Math.round(srv.avg)} ms</span>` : '')
        + (gfx.software ? ' · <span class="bad">no graphics card</span>' : '') + ` · 🎨 ${['Low', 'Medium', 'High'][gfx.level]}`;
      $('perf').title = `Frames per second: ${fps}. Network round trip: ${ping} ms (connection and distance to the server). `
        + `Extra wait for this device to be free: ${busy} ms.${gfx.software ? ' This browser is drawing without the graphics card: turn on hardware acceleration in its settings.' : ''} Server work per tick: ${srv.avg} ms average, ${srv.max} ms worst (of 50). Graphics: ${GFX_LABEL[gfx.mode]}.`;
    }
    if (me.upk > 0 && me.res.gold < 5 && me.inc.gold < 0) lines.push(`<span class="bad">💸 Can't pay upkeep — buildings are decaying!</span>`);
    const sb = $('status');
    const sh = lines.slice(0, 3).join('<br>');
    if (sb.dataset.h !== sh) {
      sb.dataset.h = sh;
      sb.innerHTML = sh;
    }
    this.drawQuest();

    // death overlay
    $('death').classList.toggle('hidden', !me.dead);
    if (me.dead) $('death-t').textContent = String(Math.ceil(me.dead));

    // mini leaderboard
    if (st.lb) {
      const top = st.lb.top.slice(0, 5);
      const h = `<div class="lbh">🏆 Richest <span class="online">${st.lb.players} online · ${st.lb.accounts} citizens</span></div>` + top.map((e, i) =>
        `<div class="lbr ${e.id === st.myId ? 'me' : ''}"><span class="rk">${i === 0 ? '👑' : i + 1}</span><span class="dot" style="background:${esc(e.color)}"></span><span class="nm">${e.clan ? `[${esc(e.clan)}] ` : ''}${esc(e.name)}</span><span class="nw">${fmt(e.nw)}</span>${e.bounty ? `<span class="bty">🎯${fmt(e.bounty)}</span>` : ''}</div>`).join('');
      const lb = $('lbmini');
      if (lb.innerHTML !== h) lb.innerHTML = h;
    }
    // keep the side menu clear of the minimap, region name and leaderboard above it
    if (!document.body.classList.contains('touch')) {
      const tr = $('topright').getBoundingClientRect();
      const top = Math.max(330, Math.round(tr.bottom + 8)) + 'px';
      const mn = $('menu');
      if (mn.style.top !== top) { mn.style.top = top; mn.style.maxHeight = `calc(100vh - ${parseInt(top) + 10}px)`; }
    }

    const now = performance.now();
    const selOpen = document.activeElement?.tagName === 'SELECT' && $('panel-body').contains(document.activeElement);
    if (this.panel && this.panel !== 'away' && (this.panelDirty || (!selOpen && now - this.lastPanelRender > 500))) this.renderPanel();
    else if (this.panel === 'away' && this.panelDirty) this.renderPanel();
    this.drawMinimap($<HTMLCanvasElement>('minimap'), 180);
    if (this.bigMap) this.drawMinimap($<HTMLCanvasElement>('bigmapc'), Math.min(window.innerHeight, window.innerWidth) * 0.8);
  }

  // ------------------------------------------------------------------ minimap
  drawMinimap(c: HTMLCanvasElement, size: number) {
    const st = this.st;
    if (!st.mini || !st.terrain) return;
    size = Math.round(size);
    if (c.width !== size) { c.width = size; c.height = size; }
    if (!this.minimapImg || this.minimapR !== st.R) {
      this.minimapImg = renderMinimapTerrain(st, 320);
      this.minimapR = st.R;
    }
    const ctx = c.getContext('2d')!;
    const R = st.R * TILE;
    const k = size / (2 * R);
    const toM = (x: number, y: number) => [(x + R) * k, (y + R) * k];
    ctx.imageSmoothingEnabled = true;
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); ctx.clip();
    ctx.drawImage(this.minimapImg, 0, 0, size, size);
    // town
    ctx.fillStyle = 'rgba(255,230,150,0.7)';
    const [tx, ty] = toM(0, 0);
    ctx.beginPath(); ctx.arc(tx, ty, Math.max(2, SAFE_RADIUS_TILES * TILE * k), 0, Math.PI * 2); ctx.fill();
    for (const [x, y, r, owner, kind] of st.mini.keeps) {
      const info = st.infos.get(owner);
      const [mx, my] = toM(x, y);
      if (kind === 2) {
        ctx.fillStyle = 'rgba(90,140,40,0.35)'; ctx.strokeStyle = '#9fdc4a'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(mx, my, Math.max(4, r * TILE * k), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.font = `${Math.max(10, size / 18)}px sans-serif`; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.fillText('☠', mx, my + 4);
        continue;
      }
      ctx.fillStyle = (info?.color || '#fff') + '55';
      ctx.strokeStyle = owner === st.myId ? '#fff' : st.friendly(owner, st.myId) ? '#80ff80' : (info?.color || '#fff');
      ctx.lineWidth = owner === st.myId ? 2 : 1;
      ctx.beginPath(); ctx.arc(mx, my, Math.max(3, r * TILE * k), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    for (const [bx, by, w, h] of st.mini.mine) {
      const [mx, my] = toM(bx * TILE, by * TILE);
      ctx.fillRect(mx, my, Math.max(1.5, w * TILE * k), Math.max(1.5, h * TILE * k));
    }
    if (st.mini.tyrant) {
      ctx.fillStyle = '#ff3030';
      for (const [bx, by, w, h] of st.mini.tyrant) {
        if (w < 0) { const [mx, my] = toM(bx, by); ctx.beginPath(); ctx.arc(mx, my, 4, 0, 6.3); ctx.fill(); continue; }
        const [mx, my] = toM(bx * TILE, by * TILE);
        ctx.fillRect(mx, my, Math.max(2, w * TILE * k), Math.max(2, h * TILE * k));
      }
    }
    ctx.fillStyle = '#ff5050';
    for (const [x, y] of st.mini.intel) { const [mx, my] = toM(x, y); ctx.beginPath(); ctx.arc(mx, my, 2.5, 0, 6.3); ctx.fill(); }
    ctx.fillStyle = '#60ff60';
    for (const [x, y] of st.mini.allies) { const [mx, my] = toM(x, y); ctx.beginPath(); ctx.arc(mx, my, 3, 0, 6.3); ctx.fill(); }
    if (st.mini.crown) {
      const [mx, my] = toM(st.mini.crown[0], st.mini.crown[1]);
      ctx.font = `${Math.max(12, size / 16)}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('👑', mx, my + 5);
    }
    if (st.mini.ev) for (const [x, y, kind] of st.mini.ev) {
      const [mx, my] = toM(x, y);
      ctx.font = `${Math.max(13, size / 13)}px sans-serif`; ctx.textAlign = 'center';
      ctx.fillText(EVENT_ICONS[kind] || '❗', mx, my + 5);
    }
    const now = performance.now();
    for (const a of this.alerts) {
      if (now - a.t > 9000) continue;
      const [mx, my] = toM(a.x, a.y);
      const p = ((now - a.t) / 700) % 1;
      const rgb = a.kind === 'ping' ? '95,211,255' : a.kind === 'event' ? '255,176,48' : a.kind === 'cart' ? '255,210,74' : '255,60,60';
      ctx.strokeStyle = `rgba(${rgb},${1 - p})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(mx, my, 4 + p * 14, 0, 6.3); ctx.stroke();
      if (a.kind === 'ping') { ctx.fillStyle = `rgb(${rgb})`; ctx.beginPath(); ctx.arc(mx, my, 3, 0, 6.3); ctx.fill(); }
    }
    const me = st.players.get(st.myId);
    if (me) {
      const [mx, my] = toM(me.x, me.y);
      ctx.save(); ctx.translate(mx, my); ctx.rotate(me.a);
      ctx.fillStyle = '#ffe14d'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(7, 0); ctx.lineTo(-5, -5); ctx.lineTo(-2, 0); ctx.lineTo(-5, 5); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,220,150,0.6)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2); ctx.stroke();
  }

  // ------------------------------------------------------------------ panels
  renderPanel() {
    this.lastPanelRender = performance.now();
    this.panelDirty = false;
    const body = $('panel-body'), title = $('panel-title');
    const st = this.st, me = st.me;
    if (!me) return;
    const scroll = body.scrollTop;
    // keep whatever the player is typing across the periodic re-render
    const saved = new Map<string, string>();
    body.querySelectorAll<HTMLInputElement>('input[id], select[id]').forEach(i => saved.set(i.id, i.value));
    const act = document.activeElement as HTMLInputElement | null;
    const focusId = act && body.contains(act) && act.id ? act.id : '';
    const selS = focusId ? act!.selectionStart : null, selE = focusId ? act!.selectionEnd : null;
    switch (this.panel) {
      case 'build': title.textContent = '🔨 Build'; body.innerHTML = this.buildHtml(); this.bindBuild(body); break;
      case 'shop': title.textContent = '🛒 Shop & Market'; body.innerHTML = this.shopHtml(); this.bindShop(body); break;
      case 'clan': title.textContent = '🛡️ Clan'; body.innerHTML = this.clanHtml(); this.bindClan(body); break;
      case 'help': title.textContent = '📜 How to Play'; body.innerHTML = helpHtml(); break;
      case 'style': title.textContent = '🏛️ Civilisation Style'; body.innerHTML = this.styleHtml(); this.bindStyle(body); break;
      case 'account': title.textContent = '👤 Account'; body.innerHTML = this.accountHtml(); this.bindAccount(body); break;
      case 'forge': title.textContent = '⚒️ Forge'; body.innerHTML = this.forgeHtml(); this.bindForge(body); break;
      case 'army': title.textContent = '🪖 Army'; body.innerHTML = this.armyHtml(); this.bindArmy(body); break;
      case 'tech': title.textContent = '📖 Doctrines'; body.innerHTML = this.techHtml(); this.bindTech(body); break;
      case 'diplo': title.textContent = '🤝 Diplomacy & Trade'; body.innerHTML = this.diploHtml(); this.bindDiplo(body); break;
      case 'relics': title.textContent = '🎒 Relics'; body.innerHTML = this.relicsHtml(); this.bindRelics(body); break;
      case 'away': title.textContent = '🌙 While you were away'; body.innerHTML = this.awayHtml(); body.querySelector<HTMLElement>('#away-ok')!.onclick = () => this.close(); break;
      case 'ranks': title.textContent = '🏆 Rankings'; body.innerHTML = this.ranksHtml(); break;
      case 'building': {
        const b = st.buildings.get(this.selected);
        if (!b) { this.close(); return; }
        title.textContent = `${b.def.name} — Level ${b.level}`;
        body.innerHTML = this.buildingHtml(b);
        this.bindBuilding(body, b);
        break;
      }
    }
    for (const [id, v] of saved) { const i = body.querySelector<HTMLInputElement>('#' + id); if (i && i.type !== 'checkbox' && id !== 'trto') i.value = v; }
    if (focusId) {
      const i = body.querySelector<HTMLInputElement>('#' + focusId);
      if (i) { i.focus(); try { i.setSelectionRange(selS, selE); } catch { /* not a text input */ } }
    }
    body.querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => e.stopPropagation()));
    body.scrollTop = scroll;
  }

  costHtml(cost: Cost, mult = 1): string {
    const me = this.st.me!;
    return RES.filter(k => cost[k]).map(k => {
      const v = Math.ceil(cost[k]! * mult);
      return `<span class="cost ${me.res[k] >= v ? '' : 'short'}">${RES_INFO[k].icon}${fmt(v)}</span>`;
    }).join(' ') || '<span class="cost">Free</span>';
  }

  iconFor(def: BuildingDef): string {
    const mine = this.st.infos.get(this.st.myId);
    const color = mine?.color || '#ffffff', style = mine?.style;
    const key = def.id + color + (style || '');
    let url = this.iconCache.get(key);
    if (!url) {
      const spr = buildingSprite(def.id, def.w, def.h, 1, color, style);
      const c = document.createElement('canvas');
      c.width = 64; c.height = 64;
      const ctx = c.getContext('2d')!;
      const s = Math.min(64 / spr.width, 64 / spr.height);
      ctx.drawImage(spr, (64 - spr.width * s) / 2, (64 - spr.height * s) / 2, spr.width * s, spr.height * s);
      url = c.toDataURL();
      this.iconCache.set(key, url);
    }
    return url;
  }

  buildHtml(): string {
    const me = this.st.me!;
    const keepLvl = me.keep?.level || 0;
    const mult = 1 - CLASS_BY_ID[me.cls].buildCost;
    const cats = [['all', 'All'], ['economy', 'Economy'], ['power', 'Power'], ['defense', 'Defense'], ['military', 'Military'], ['utility', 'Utility']];
    let h = `<div class="tabs">${cats.map(([c, n]) => `<button class="tab ${this.buildCat === c ? 'on' : ''}" data-cat="${c}">${n}</button>`).join('')}</div>`;
    if (!me.keep) h += `<div class="note">First, found your <b>Keep</b>. It claims territory around it — everything else must be built inside.</div>`;
    h += '<div class="grid">';
    for (const def of BUILDINGS) {
      if (def.npc) continue;
      if (this.buildCat !== 'all' && def.cat !== this.buildCat && !(def.cat === 'core')) continue;
      if (def.id === 'keep' && me.keep) continue;
      if (def.id !== 'keep' && !me.keep) continue;
      const locked = def.unlock > keepLvl && def.id !== 'keep';
      const count = me.counts[def.id] || 0;
      const maxed = !!def.max && count >= def.max;
      const afford = canAfford(me.res as Res, def.cost, mult);
      const pw = def.power ? `<span class="pw ${def.power > 0 ? 'pos' : 'neg'}">⚡${def.power > 0 ? '+' : ''}${def.power}</span>` : '';
      h += `<div class="card ${locked || maxed ? 'locked' : ''} ${afford ? '' : 'poor'} ${this.buildType === def.id ? 'sel' : ''}" data-b="${def.id}" title="${esc(def.desc)}">
        <img src="${this.iconFor(def)}"><div class="nm">${def.name}${count ? ` <span class="cnt">×${count}</span>` : ''}</div>
        <div class="cs">${this.costHtml(def.cost, mult)} ${pw}</div>
        ${locked ? `<div class="lk">🔒 Keep Lv${def.unlock}</div>` : maxed ? '<div class="lk">Max reached</div>' : ''}
        <div class="ds">${esc(def.desc)}</div></div>`;
    }
    h += '</div><div class="note small">Click a building, then click on the map to place it. Right-click / Esc cancels. Hold Shift to place several. Walls & gates can be dragged.</div>';
    return h;
  }
  bindBuild(body: HTMLElement) {
    body.querySelectorAll<HTMLElement>('[data-cat]').forEach(b => b.onclick = () => { this.buildCat = b.dataset.cat!; this.renderPanel(); });
    body.querySelectorAll<HTMLElement>('[data-b]').forEach(b => b.onclick = () => {
      if (b.classList.contains('locked')) { audio.play('error'); return; }
      this.buildType = b.dataset.b!;
      audio.play('click');
      this.close();
    });
  }

  shopHtml(): string {
    const me = this.st.me!;
    const tabs = [['weapons', '⚔️ Weapons'], ['armor', '🛡️ Armor'], ['abilities', '✨ Abilities'], ['supplies', '🧪 Supplies'], ['trade', '⚖️ Trade'], ['bounty', '🎯 Bounties']];
    let h = `<div class="tabs">${tabs.map(([c, n]) => `<button class="tab ${this.shopTab === c ? 'on' : ''}" data-tab="${c}">${n}</button>`).join('')}</div>`;
    h += '<div class="note small">You can shop in the Royal Town or inside your own territory.</div>';
    if (this.shopTab === 'weapons') {
      h += '<div class="list">';
      h += '<div class="note small">⚒️ The finest weapons are <b>forged at your Blacksmith</b>, where you can also temper any weapon up to <b>+5</b>. <a href="#" class="linkish" id="toforge">Open the Forge →</a></div>';
      for (const w of WEAPONS) {
        const owned = me.weapons.includes(w.id);
        const lock = me.lvl < w.level;
        if (w.smith && !owned) {
          h += `<div class="row"><div class="big">${weaponIcon(w.id)}</div><div class="info"><b>${w.name}</b> <span class="sub">${w.kind} · ${w.dmg} dmg · ${(1 / w.rate).toFixed(1)}/s</span><div class="ds">${w.desc}</div></div>
            <div class="act"><button data-toforge="1">⚒️ Forge (Blacksmith Lv${w.smith})</button></div></div>`;
          continue;
        }
        h += `<div class="row ${owned ? 'owned' : ''}"><div class="big">${weaponIcon(w.id)}</div><div class="info"><b>${w.name}</b> <span class="sub">${w.kind} · ${w.dmg} dmg · ${(1 / w.rate).toFixed(1)}/s${w.splash ? ' · splash' : ''}${w.bld !== 1 ? ` · ×${w.bld} vs buildings` : ''}</span><div class="ds">${w.desc}</div></div>
          <div class="act">${owned ? (me.weapon === w.id ? '<span class="eq">Equipped</span>' : `<button data-wield="${w.id}">Wield</button>`) : lock ? `<span class="lk">🔒 Lv${w.level}</span>` : `<button data-buy="weapon:${w.id}">${this.costHtml(w.cost)}</button>`}</div></div>`;
      }
      h += '</div>';
    } else if (this.shopTab === 'armor') {
      const cur = ARMORS.indexOf(ARMOR_BY_ID[me.armor]);
      h += '<div class="list">';
      ARMORS.forEach((a, i) => {
        if (a.id === 'none') return;
        const lock = me.lvl < a.level;
        h += `<div class="row ${i <= cur ? 'owned' : ''}"><div class="big" style="color:${a.color}">🛡️</div><div class="info"><b>${a.name}</b> <span class="sub">+${a.hp} HP · ${Math.round(a.dr * 100)}% damage reduction${a.speed ? ` · ${Math.round(a.speed * 100)}% speed` : ''}</span></div>
          <div class="act">${i === cur ? '<span class="eq">Worn</span>' : i < cur ? '' : lock ? `<span class="lk">🔒 Lv${a.level}</span>` : `<button data-buy="armor:${a.id}">${this.costHtml(a.cost)}</button>`}</div></div>`;
      });
      h += '</div>';
    } else if (this.shopTab === 'abilities') {
      h += '<div class="note small">Abilities are cast with Q / E / R / F at your cursor. Learn them here and assign them to slots.</div><div class="list">';
      for (const a of ABILITIES) {
        const owned = me.abilities.includes(a.id);
        const lock = me.lvl < a.level;
        const slot = me.slots.indexOf(a.id);
        h += `<div class="row ${owned ? 'owned' : ''}"><div class="big">${a.icon}</div><div class="info"><b>${a.name}</b> <span class="sub">cooldown ${a.cd}s${a.useCost ? ` · each use ${costString(a.useCost)}` : ''}</span><div class="ds">${a.desc}</div></div>
          <div class="act">${owned ? ['Q', 'E', 'R', 'F'].map((k, i) => `<button class="slotbtn ${slot === i ? 'on' : ''}" data-equip="${i}:${a.id}">${k}</button>`).join('') : lock ? `<span class="lk">🔒 Lv${a.level}</span>` : `<button data-buy="ability:${a.id}">${this.costHtml(a.cost)}</button>`}</div></div>`;
      }
      h += '</div>';
    } else if (this.shopTab === 'supplies') {
      h += '<div class="list">';
      for (const k of ['potion', 'bomb'] as const) {
        const c = CONSUMABLES[k];
        const have = k === 'potion' ? me.potions : me.bombs;
        h += `<div class="row"><div class="big">${k === 'potion' ? '🧪' : '💣'}</div><div class="info"><b>${c.name}</b> <span class="sub">carry ${have}/${c.max} · key ${c.key}</span><div class="ds">${k === 'potion' ? `Restores ${CONSUMABLES.potion.heal} health.` : `Throw at the cursor: ${CONSUMABLES.bomb.dmg} damage in an area, ×${CONSUMABLES.bomb.bld} vs buildings.`}</div></div>
          <div class="act"><button data-buy="${k}:1">${this.costHtml(c.cost)}</button><button data-buy="${k}:5">×5</button></div></div>`;
      }
      h += '</div>';
    } else if (this.shopTab === 'trade') {
      const hasMarket = (me.counts.market || 0) > 0;
      const base: Record<string, number> = { wood: 1, stone: 1.5, food: 1, iron: 3, crystal: 8 };
      h += `<div class="note small">${hasMarket ? 'Your Market gets you better prices.' : 'Build a Market for much better prices.'}</div><div class="list">`;
      for (const k of ['wood', 'stone', 'food', 'iron', 'crystal']) {
        const sell = base[k] * (hasMarket ? 0.8 : 0.55), buy = base[k] * (hasMarket ? 1.25 : 1.6);
        h += `<div class="row"><div class="big">${RES_INFO[k as keyof typeof RES_INFO].icon}</div><div class="info"><b>${RES_INFO[k as keyof typeof RES_INFO].name}</b> <span class="sub">you have ${fmt(me.res[k])} · sell ${sell.toFixed(2)}🪙 · buy ${buy.toFixed(2)}🪙</span></div>
          <div class="act">${[10, 100].map(n => `<button data-trade="sell:${k}:${n}">Sell ${n}</button>`).join('')}${[10, 100].map(n => `<button data-trade="buy:${k}:${n}">Buy ${n}</button>`).join('')}</div></div>`;
      }
      h += '</div>';
    } else if (this.shopTab === 'bounty') {
      h += `<div class="note">Put a price on someone's head. Whoever kills them collects it. The three richest lords always carry a <b>royal bounty</b> paid by the Crown.</div>
        <div class="form"><input id="bname" placeholder="Player name" maxlength="16"><input id="bamt" type="number" min="50" step="50" value="200"><button id="bgo">Place bounty</button></div>
        <div class="note small">Gift resources: <code>/give name resource amount</code> in chat.</div>`;
    }
    return h;
  }
  bindShop(body: HTMLElement) {
    body.querySelectorAll<HTMLElement>('#toforge, [data-toforge]').forEach(b => b.onclick = e => { e.preventDefault(); this.open('forge'); });
    body.querySelectorAll<HTMLElement>('[data-tab]').forEach(b => b.onclick = () => { this.shopTab = b.dataset.tab!; this.renderPanel(); });
    body.querySelectorAll<HTMLElement>('[data-buy]').forEach(b => b.onclick = () => {
      const [kind, id] = b.dataset.buy!.split(':');
      if (kind === 'potion' || kind === 'bomb') conn.send({ t: 'buy', kind, n: Number(id) });
      else conn.send({ t: 'buy', kind, id });
      audio.play('coin');
      this.dirty();
    });
    body.querySelectorAll<HTMLElement>('[data-wield]').forEach(b => b.onclick = () => { conn.send({ t: 'weapon', id: b.dataset.wield }); this.dirty(); });
    body.querySelectorAll<HTMLElement>('[data-equip]').forEach(b => b.onclick = () => {
      const [slot, id] = b.dataset.equip!.split(':');
      conn.send({ t: 'equip', slot: Number(slot), id });
      this.dirty();
    });
    body.querySelectorAll<HTMLElement>('[data-trade]').forEach(b => b.onclick = () => {
      const [dir, res, n] = b.dataset.trade!.split(':');
      conn.send({ t: 'trade', dir, res, amount: Number(n) });
      audio.play('coin');
    });
    const bg = body.querySelector<HTMLElement>('#bgo');
    if (bg) bg.onclick = () => {
      conn.send({ t: 'bounty', name: ($<HTMLInputElement>('bname')).value, amount: Number(($<HTMLInputElement>('bamt')).value) });
    };
    body.querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => e.stopPropagation()));
  }

  clanHtml(): string {
    const me = this.st.me!;
    let h = '';
    if (!me.clan) {
      h += `<div class="note">Clans have up to <b>${MAX_CLAN}</b> members. Clanmates can't hurt each other, share minimap vision, walk through each other's gates and can build in each other's territory.<br><br>Leaving a clan is <b>betrayal</b>: you are marked as a traitor for 10 minutes and take +25% damage.</div>`;
      if (me.invites.length) {
        h += '<h3>Invitations</h3><div class="list">' + me.invites.map(i => `<div class="row"><div class="info"><b>[${esc(i.tag)}]</b> ${esc(i.name)}</div><div class="act"><button data-accept="${esc(i.tag)}">Join</button><button data-decline="${esc(i.tag)}">Decline</button></div></div>`).join('') + '</div>';
      }
      h += `<h3>Found a clan (${CLAN_COST} 🪙)</h3><div class="form"><input id="ctag" placeholder="TAG" maxlength="5" style="width:70px"><input id="cname" placeholder="Clan name" maxlength="24"><button id="cgo">Found</button></div>`;
    } else {
      const c = me.clan;
      const lead = c.leader === this.st.myId;
      h += `<h2>[${esc(c.tag)}] ${esc(c.name)}</h2><div class="list">`;
      for (const m of c.members) {
        h += `<div class="row"><div class="info"><span class="dot ${m.online ? 'on' : ''}"></span><b>${esc(m.name)}</b> ${m.id === c.leader ? '👑' : ''} <span class="sub">Lv${m.level} · worth ${fmt(m.nw)}</span></div>
          <div class="act">${lead && m.id !== this.st.myId ? `<button data-kick="${esc(m.name)}">Kick</button>` : ''}</div></div>`;
      }
      h += `</div>${c.members.length < MAX_CLAN ? `<div class="form"><input id="iname" placeholder="Invite player by name" maxlength="16"><button id="igo">Invite</button></div>` : '<div class="note small">Your clan is full.</div>'}`;
      // treasury
      const bank = me.clanBank || {};
      const resOpts = RES.map(k => `<option value="${k}">${RES_INFO[k].icon} ${RES_INFO[k].name}</option>`).join('');
      h += `<h3>🏦 Clan treasury</h3><div class="treasury">${RES.map(k => `<span>${RES_INFO[k].icon} ${fmt(bank[k] || 0)}</span>`).join('')}</div>
        <div class="form"><select id="tres">${resOpts}</select><input id="tamt" type="number" min="1" value="100" style="width:80px"><button id="tdep">Deposit</button></div>`;
      if (lead) h += `<div class="form"><select id="wres">${resOpts}</select><input id="wamt" type="number" min="1" value="100" style="width:80px"><select id="wto">${c.members.map(m => `<option value="${esc(m.name)}">${esc(m.name)}</option>`).join('')}</select><button id="twd">Give out</button></div>`;
      else h += '<div class="note small">Anyone can deposit. Only the leader hands goods out.</div>';
      if (me.clanLog.length) h += `<div class="clog">${me.clanLog.slice(0, 6).map(l => `<div>${esc(l)}</div>`).join('')}</div>`;
      // war
      h += '<h3>⚔️ Clan war</h3>';
      if (me.clanWar) {
        const cw = me.clanWar;
        h += `<div class="war"><div class="wside us">[${esc(c.tag)}]<b>${cw.us}</b></div><div class="wvs">${cw.startIn ? `starts in ${cw.startIn}s` : `${mmss(cw.left)} left`}</div><div class="wside them">[${esc(cw.vs)}]<b>${cw.them}</b></div></div>
          <div class="note small">Points: lord slain 5 · Keep 15 · building 2 · soldier 1. The winner takes 20% of the loser's treasury plus 1000 gold.</div>`;
      } else if (lead && me.clanList.length) {
        h += '<div class="note small">Declare war on a rival clan: 30 minutes, points for kills and destruction, the winner takes 20% of the loser\'s treasury.</div><div class="list">';
        for (const o of me.clanList) h += `<div class="row"><div class="info"><b>[${esc(o.tag)}]</b> ${esc(o.name)} <span class="sub">${o.n} members</span></div><div class="act"><button class="danger" data-war="${esc(o.tag)}">⚔️ Declare war</button></div></div>`;
        h += '</div>';
      } else h += `<div class="note small">${lead ? 'No rival clans exist yet.' : 'Your leader can declare war on another clan.'}</div>`;
      // clan chat
      h += `<h3>💬 Clan chat</h3><div class="cchat">${this.clanChat.slice(-12).map(l => `<div>${l}</div>`).join('') || '<div class="sub">No messages yet.</div>'}</div>
        <div class="form"><input id="cmsg" placeholder="Message your clan" maxlength="200"><button id="csend">Send</button></div>
        <button id="cleave" class="danger">${c.members.length > 1 ? '🗡️ Betray & leave clan' : 'Disband clan'}</button>`;
    }
    return h;
  }
  bindClan(body: HTMLElement) {
    body.querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => e.stopPropagation()));
    const q = (s: string) => body.querySelector<HTMLElement>(s);
    const cg = q('#cgo'); if (cg) cg.onclick = () => conn.send({ t: 'clan', op: 'create', tag: ($<HTMLInputElement>('ctag')).value, name: ($<HTMLInputElement>('cname')).value });
    const ig = q('#igo'); if (ig) ig.onclick = () => { conn.send({ t: 'clan', op: 'invite', name: ($<HTMLInputElement>('iname')).value }); this.toast('Invitation sent', 'info'); };
    const cl = q('#cleave'); if (cl) cl.onclick = () => { if (confirm('Leave your clan? If others remain, you will be marked a TRAITOR for 10 minutes.')) conn.send({ t: 'clan', op: 'leave' }); };
    body.querySelectorAll<HTMLElement>('[data-accept]').forEach(b => b.onclick = () => conn.send({ t: 'clan', op: 'accept', tag: b.dataset.accept }));
    body.querySelectorAll<HTMLElement>('[data-decline]').forEach(b => b.onclick = () => conn.send({ t: 'clan', op: 'decline', tag: b.dataset.decline }));
    body.querySelectorAll<HTMLElement>('[data-kick]').forEach(b => b.onclick = () => conn.send({ t: 'clan', op: 'kick', name: b.dataset.kick }));
    const val = (id: string) => body.querySelector<HTMLInputElement | HTMLSelectElement>('#' + id)?.value || '';
    const td = q('#tdep'); if (td) td.onclick = () => { conn.send({ t: 'clan', op: 'deposit', res: val('tres'), amount: Number(val('tamt')) }); audio.play('coin'); };
    const tw = q('#twd'); if (tw) tw.onclick = () => { conn.send({ t: 'clan', op: 'withdraw', res: val('wres'), amount: Number(val('wamt')), name: val('wto') }); audio.play('coin'); };
    body.querySelectorAll<HTMLElement>('[data-war]').forEach(b => b.onclick = () => {
      if (confirm(`Declare war on [${b.dataset.war}]? It lasts 30 minutes.`)) conn.send({ t: 'clan', op: 'war', tag: b.dataset.war });
    });
    const cs = q('#csend'), cm = body.querySelector<HTMLInputElement>('#cmsg');
    const sendC = () => { if (cm && cm.value.trim()) { conn.send({ t: 'chat', ch: 'clan', text: cm.value.trim() }); cm.value = ''; } };
    if (cs) cs.onclick = sendC;
    if (cm) cm.addEventListener('keydown', e => { if (e.key === 'Enter') sendC(); });
  }

  ranksHtml(): string {
    const st = this.st, lb = st.lb, me = st.me!;
    if (!lb) return '';
    let h = `<div class="note">Your rank: <b>#${me.rank}</b> · net worth <b>${fmt(me.nw)}</b> · ${me.kills} kills / ${me.deaths} deaths${me.titles.length ? ` · titles: ${me.titles.map(esc).join(', ')}` : ''}</div>`;
    if (lb.revolt) h += `<div class="note bad">🔥 Peasant Revolt against <b>${esc(lb.revolt.name)}</b> — ${mmss(lb.revolt.left)} remaining.</div>`;
    h += '<table class="ranks"><tr><th>#</th><th>Lord</th><th>Lv</th><th>Worth</th><th>Kills</th><th>Bounty</th></tr>';
    lb.top.forEach((e, i) => {
      h += `<tr class="${e.id === st.myId ? 'me' : ''}"><td>${i === 0 ? '👑' : i + 1}</td><td><span class="dot ${e.online ? 'on' : ''}"></span><span style="color:${esc(e.color)}">■</span> ${e.clan ? `[${esc(e.clan)}] ` : ''}${esc(e.name)}</td><td>${e.level}</td><td>${fmt(e.nw)}</td><td>${e.kills}</td><td>${e.bounty ? '🎯' + fmt(e.bounty) : ''}</td></tr>`;
    });
    h += '</table>';
    h += `<div class="note small">Keeping the powerful in check: the richest lord wears the <b>Crown of Envy</b> (visible to all on the map) and the top three carry royal bounties. Poorer attackers deal up to <b>2.2×</b> damage to richer targets (Underdog Fury). Upkeep grows faster than your empire, and income shrinks as wealth grows. If one lord becomes 2.5× richer than the next, a <b>Peasant Revolt</b> erupts.</div>`;
    return h;
  }

  buildingHtml(b: CBuilding): string {
    const st = this.st, me = st.me!;
    const mine = b.owner === st.myId;
    const info = st.infos.get(b.owner);
    let h = `<div class="bhead"><img src="${this.iconFor(b.def)}"><div><div class="ds">${esc(b.def.desc)}</div>
      <div>Owner: <b style="color:${esc(info?.color || '#fff')}">${esc(info?.name || '?')}</b>${info?.clan ? ` [${esc(info.clan)}]` : ''}</div>
      <div>Health: <b>${b.hp}%</b></div></div></div>`;
    const lm = levelMult(b.level);
    const stats: string[] = [];
    if (b.def.prod) {
      const y = this.yieldFor(b.def, b.tx, b.ty);
      for (const k of RES) if (b.def.prod[k]) stats.push(`${RES_INFO[k].icon} +${(b.def.prod[k]! * lm * y).toFixed(2)}/s`);
    }
    if (b.def.power > 0) stats.push(`⚡ +${Math.round(b.def.power * lm)} power`);
    else if (b.def.power < 0) stats.push(`⚡ uses ${Math.round(-b.def.power * (1 + 0.25 * (b.level - 1)))}`);
    if (b.def.turret) stats.push(`🎯 ${Math.round(b.def.turret.dmg * lm)} dmg, range ${Math.round(turretRange(b.def.turret, b.level) / TILE)} tiles (shown on the map)`);
    if (b.def.storage) stats.push(`📦 +${fmt((b.def.storage.gold || 0) * lm)} gold storage`);
    if (b.type === 'keep') stats.push(`🧺 peddlers slowly bring ${RES.filter(k => keepTrickle(k, b.level)).map(k => RES_INFO[k].icon).join('')} you don't produce yourself (rate shown in the top bar)`);
    if (b.type === 'keep') stats.push(`🗺️ territory radius ${keepRadius(b.level)} tiles · ${maxOutposts(b.level)} outposts allowed`);
    if (b.type === 'outpost') stats.push(`🚩 claims radius ${outpostRadius(b.level)} tiles${b.level < MAX_BUILDING_LEVEL ? ` (→ ${outpostRadius(b.level + 1)} next level)` : ''}`);
    if (b.type === 'blacksmith') stats.push(`⚒️ forges weapons up to +${b.level}`);
    if (b.type === 'barracks') stats.push(`🪖 +${4} army cap per level`);
    if (b.def.housing) stats.push(`👥 houses ${Math.round(b.def.housing * (1 + 0.5 * (b.level - 1)))}`);
    if (b.def.workers) stats.push(`👷 employs ${b.def.workers}`);
    if (b.type === 'outpost') stats.push('🛒 gathers everything produced on its land and sends it to your Keep by caravan');
    if (mine && (b.flags & BF_STOCK)) stats.push('📦 goods are waiting here for the next caravan');
    if (b.flags & BF_UNSTAFFED) stats.push('👥 understaffed');
    if (stats.length) h += `<div class="stats">${stats.join(' · ')}</div>`;
    if (mine && b.type === 'blacksmith') h += `<button id="bforge">⚒️ Open the Forge</button>`;
    if (mine && b.type === 'barracks' && !(b.flags & BF_CONSTRUCTING)) h += this.barracksHtml(b);
    if (mine && b.type === 'stewardhall') h += this.stewardsHtml();
    if (mine) {
      if (b.level < MAX_BUILDING_LEVEL && !((b.type === 'wall' || b.type === 'gate') && b.level >= 3)) {
        const cost = upgradeCost(b.def, b.level + 1);
        const mult = b.type === 'keep' ? 1 : 1 - CLASS_BY_ID[me.cls].buildCost;
        const needKeep = b.type !== 'keep' && b.level + 1 > (me.keep?.level || 0);
        h += `<h3>Upgrade to level ${b.level + 1}</h3><div class="note small">+50% output, +35% health${b.type === 'keep' ? ', bigger territory, unlocks new buildings, more outposts' : b.type === 'outpost' ? ', claims more land' : b.type === 'blacksmith' ? ', higher masterwork tiers and forged weapons' : ''}. Hotkey: hover your building and press <b>U</b>.</div>
          ${needKeep ? `<div class="lk">🔒 Requires Keep level ${b.level + 1}</div>` : `<button id="bup">${this.costHtml(cost, mult)}</button>`}`;
      }
      if (b.hp < 100) {
        const base = b.type === 'keep' ? { gold: 400, stone: 300, wood: 100 } : b.def.cost;
        h += `<h3>Repair</h3><button id="brep">${this.costHtml(scaleCost(base, (1 - b.hp / 100) * 0.35 * lm))}</button>`;
      }
      h += `<h3>&nbsp;</h3><button id="bdem" class="danger">${b.type === 'keep' ? '⚠️ Abandon Keep (destroys everything)' : 'Demolish (30% refund)'}</button>`;
    } else if (!st.friendly(b.owner, st.myId)) {
      h += `<div class="note">Attack it to destroy it — you'll plunder <b>20%</b> of its value. Abilities like 🔧 Sabotage and ⚡ Blackout target buildings under your cursor.${b.type === 'keep' ? '<br><b>Destroying a Keep collapses its owner\'s entire empire!</b>' : ''}</div>`;
    }
    return h;
  }
  bindBuilding(body: HTMLElement, b: CBuilding) {
    const q = (s: string) => body.querySelector<HTMLElement>(s);
    const up = q('#bup'); if (up) up.onclick = () => { conn.send({ t: 'upgrade', id: b.id }); audio.play('build'); this.dirty(); };
    const fg = q('#bforge'); if (fg) fg.onclick = () => this.open('forge');
    body.querySelectorAll<HTMLElement>('[data-train]').forEach(e => e.onclick = () => { conn.send({ t: 'train', b: b.id, u: e.dataset.train }); audio.play('build'); this.dirty(); });
    body.querySelectorAll<HTMLElement>('[data-order]').forEach(e => e.onclick = () => { conn.send({ t: 'army', o: e.dataset.order }); this.dirty(); });
    this.bindStewards(body);
    const rp = q('#brep'); if (rp) rp.onclick = () => { conn.send({ t: 'repair', id: b.id }); this.dirty(); };
    const dm = q('#bdem'); if (dm) dm.onclick = () => {
      if (confirm(b.type === 'keep' ? 'Abandon your Keep? ALL your buildings will collapse.' : `Demolish this ${b.def.name}?`)) { conn.send({ t: 'demolish', id: b.id }); this.close(); }
    };
  }

  stewardsHtml(): string {
    const S = this.st.me!.stewards;
    if (!S) return '';
    let h = '<h3>🧑‍💼 Stewards</h3>';
    if (!S.hall?.ready) return h + '<div class="note small">Your first steward arrives when the hall is finished.</div>';
    h += `<div class="note small">Stewards walk to a building to work on it, so keep them safe: they flee when hit and can be killed. Each one does the jobs you allow, <b>in your order</b>, prefers buildings that fit its <b>focus</b>, and never spends below its <b>reserve</b>. The hall holds one steward per level (${S.list.length}/${S.hall.level}).</div>`;
    for (const s of S.list) {
      const pct = s.alive ? Math.round((s.hp / s.maxHp) * 100) : 0;
      h += `<div class="steward ${s.alive ? '' : 'dead'}"><div class="sth"><b>🧑‍💼 ${esc(s.name)}</b> <span class="sub">${esc(s.status)}</span>
        <span class="act">${s.alive ? `<span class="sthp"><i style="width:${pct}%"></i></span><button data-stview="${s.x},${s.y}" title="Look at them">👁</button>` : `<button data-strehire="${s.id}">Rehire ${this.costHtml({ gold: S.rehire })}</button>`}
        <button class="danger" data-stdis="${s.id}" title="Dismiss">✕</button></span></div>`;
      h += '<div class="stl">Focus</div><div class="tabs">' + STEWARD_FOCI.map(([f, label, tip]) => `<button class="tab ${s.focus === f ? 'on' : ''}" data-stfocus="${s.id}:${f}" title="${esc(tip)}">${label}</button>`).join('') + '</div>';
      h += '<div class="stl">Jobs in order of priority</div><div class="stjobs">';
      s.jobs.forEach((j, i) => {
        const d = STEWARD_JOBS.find(x => x[0] === j)!;
        h += `<span class="stjob" title="${esc(d[2])}"><b>${i + 1}.</b> ${d[1]} <button data-stmove="${s.id}:${i}:-1" ${i ? '' : 'disabled'}>▲</button><button data-stmove="${s.id}:${i}:1" ${i < s.jobs.length - 1 ? '' : 'disabled'}>▼</button><button data-stoff="${s.id}:${j}" title="Stop doing this">✕</button></span>`;
      });
      for (const [j, label, tip] of STEWARD_JOBS) if (!s.jobs.includes(j)) h += `<button class="stadd" data-ston="${s.id}:${j}" title="${esc(tip)}">+ ${label}</button>`;
      if (!s.jobs.length) h += '<span class="sub">No jobs: this steward just waits.</span>';
      h += '</div><div class="stl">Never spend below</div><div class="tabs">' + STEWARD_RESERVES.map(r => `<button class="tab ${s.reserve === r ? 'on' : ''}" data-stres="${s.id}:${r}">${r ? `${r * 100}% of storage` : 'spend freely'}</button>`).join('') + '</div></div>';
    }
    if (S.list.length < S.hall.level) h += `<button id="sthire">➕ Hire a steward ${S.hireCost ? this.costHtml({ gold: S.hireCost }) : '(free)'}</button>`;
    else if (S.hall.level < MAX_BUILDING_LEVEL) h += `<div class="note small">Upgrade the hall to level ${S.hall.level + 1} to hire another steward.</div>`;
    if (S.log.length) h += `<h3>Recent work</h3><div class="clog">${S.log.map(l => `<div>${esc(l)}</div>`).join('')}</div>`;
    return h;
  }
  bindStewards(body: HTMLElement) {
    const S = this.st.me?.stewards;
    if (!S) return;
    const send = (op: string, extra: Record<string, unknown>) => { conn.send({ t: 'steward', op, ...extra }); audio.play('click'); this.dirty(); };
    const rec = (id: number) => S.list.find(s => s.id === id)!;
    const hire = body.querySelector<HTMLElement>('#sthire'); if (hire) hire.onclick = () => send('hire', {});
    body.querySelectorAll<HTMLElement>('[data-strehire]').forEach(e => e.onclick = () => send('rehire', { id: +e.dataset.strehire! }));
    body.querySelectorAll<HTMLElement>('[data-stdis]').forEach(e => e.onclick = () => { if (confirm(`Dismiss ${rec(+e.dataset.stdis!).name}? Hiring a new steward costs gold.`)) send('dismiss', { id: +e.dataset.stdis! }); });
    body.querySelectorAll<HTMLElement>('[data-stview]').forEach(e => e.onclick = () => { const [x, y] = e.dataset.stview!.split(',').map(Number); this.viewAt(x, y); });
    body.querySelectorAll<HTMLElement>('[data-stfocus]').forEach(e => e.onclick = () => { const [id, f] = e.dataset.stfocus!.split(':'); send('set', { id: +id, focus: f }); });
    body.querySelectorAll<HTMLElement>('[data-stres]').forEach(e => e.onclick = () => { const [id, r] = e.dataset.stres!.split(':'); send('set', { id: +id, reserve: +r }); });
    body.querySelectorAll<HTMLElement>('[data-stmove]').forEach(e => e.onclick = () => {
      const [id, i, d] = e.dataset.stmove!.split(':').map(Number);
      const jobs = [...rec(id).jobs]; const j = i + d;
      if (j < 0 || j >= jobs.length) return;
      [jobs[i], jobs[j]] = [jobs[j], jobs[i]];
      send('set', { id, jobs });
    });
    body.querySelectorAll<HTMLElement>('[data-stoff]').forEach(e => e.onclick = () => { const [id, j] = e.dataset.stoff!.split(':'); send('set', { id: +id, jobs: rec(+id).jobs.filter(x => x !== j) }); });
    body.querySelectorAll<HTMLElement>('[data-ston]').forEach(e => e.onclick = () => { const [id, j] = e.dataset.ston!.split(':'); send('set', { id: +id, jobs: [...rec(+id).jobs, j] }); });
  }

  barracksHtml(b: CBuilding): string {
    const me = this.st.me!;
    const bq = me.barracks?.find(x => x.id === b.id);
    let h = '<h3>🪖 Train soldiers</h3>';
    if (me.army) h += `<div class="note small">Army ${me.army.units}/${me.army.cap} · ${me.army.queued} in training · population ${me.pop ? `${me.pop[0] + me.pop[1]}/${me.pop[2]}` : '?'}. Soldiers eat food; every soldier needs a bed in a House.</div>`;
    if (bq && bq.q.length) h += `<div class="note small">Queue: ${bq.q.map(u => UNIT_BY_ID[u]?.icon || '?').join(' ')} — next in ${mmss(bq.left)}</div>`;
    h += '<div class="list">';
    for (const u of UNITS) {
      if (u.barracks > 5) continue;
      const lock = b.level < u.barracks ? `🔒 Barracks Lv${u.barracks}` : '';
      h += `<div class="row"><div class="big">${u.icon}</div><div class="info"><b>${u.name}</b> <span class="sub">${u.hp} hp · ${u.dmg} dmg${u.ranged ? ' · ranged' : ''}${u.siege ? ' · siege' : ''} · ${u.pop} pop · ${mmss(u.train)}</span><div class="ds">${u.desc}</div></div>
        <div class="act">${lock ? `<span class="lk">${lock}</span>` : `<button data-train="${u.id}">${this.costHtml(u.cost)}</button>`}</div></div>`;
    }
    h += '</div><h3>Orders</h3><div class="note small">Hotkeys work anywhere: <b>N</b> follow me · <b>J</b> march to cursor (attacks what it finds) · <b>P</b> guard home.</div>';
    h += `<button data-order="follow">🚶 Follow me</button> <button data-order="guard">🏰 Guard home</button>`;
    return h;
  }

  // ------------------------------------------------------------------ army
  armySel(): { sq?: number; n?: Record<number, number> } {
    const sel: { sq?: number; n?: Record<number, number> } = {};
    if (this.armySq >= 0) sel.sq = this.armySq;
    const n: Record<number, number> = {};
    let any = false;
    for (const [k, v] of Object.entries(this.armyN)) if (v !== '' && v != null && Number.isFinite(+v)) { n[+k] = Math.max(0, Math.floor(+v)); any = true; }
    if (any) sel.n = n;
    return sel;
  }
  /** Give an order to the selected soldiers. Orders that need a place wait for a click on the map. */
  armyCommand(o: string, x?: number, y?: number) {
    const me = this.st.me;
    if (!me?.army?.units) { this.toast('You have no soldiers — train some at a Barracks', 'info'); return; }
    if (x === undefined && (o === 'move' || o === 'hold' || o === 'wander' || o === 'spread')) {
      this.armyTarget = o;
      this.close();
      return;
    }
    const msg: Record<string, unknown> = { t: 'army', o, sel: this.armySel() };
    if (x !== undefined) { msg.x = Math.round(x); msg.y = Math.round(y!); }
    conn.send(msg);
    audio.play('click');
  }
  selectionCount(): number {
    const g = this.st.me?.army?.groups || [];
    const n = this.armySel().n;
    let total = 0;
    for (let t = 0; t < 4; t++) {
      let have = 0;
      for (const row of g) if (this.armySq < 0 || row[0] === this.armySq) have += row[1 + t] as number;
      total += n && n[t] !== undefined ? Math.min(n[t], have) : have;
    }
    return total;
  }
  armyHtml(): string {
    const me = this.st.me!;
    const a = me.army;
    if (!a || (!a.units && !a.queued)) return '<div class="note">You have no soldiers yet. Build a <b>Barracks</b> (Keep level 2), right-click it and train Spearmen, Archers, Knights or Rams.</div>';
    const groups = a.groups || [];
    const icons = UNITS.slice(0, 4).map(u => u.icon);
    let h = `<div class="note small">${a.units}/${a.cap} soldiers${a.queued ? ` · ${a.queued} in training` : ''}. Choose who gets orders: a squad, and optionally how many of each type (blank = all). The closest soldiers to the target are picked.</div>`;
    h += '<h3>Squads</h3><div class="list">';
    const row = (sq: number, label: string, counts: number[], order: string, stance: string) =>
      `<div class="row sqrow ${this.armySq === sq ? 'owned' : ''}" data-sq="${sq}"><div class="info"><b>${label}</b> <span class="sub">${counts.map((c, i) => c ? `${icons[i]}${c}` : '').filter(Boolean).join(' ') || '—'}</span>
        ${order ? `<div class="ds">${ORDER_NAMES[order] || order} · ${STANCE_NAMES[stance] || stance}</div>` : ''}</div><div class="act">${this.armySq === sq ? '<span class="eq">Selected</span>' : ''}</div></div>`;
    const tot = [0, 0, 0, 0];
    for (const g of groups) for (let i = 0; i < 4; i++) tot[i] += g[1 + i] as number;
    h += row(-1, '⭐ Whole army', tot, '', '');
    for (const g of groups) h += row(g[0] as number, g[0] ? `Squad ${g[0]}` : 'Reserve', (g.slice(1, 5) as number[]), g[5] as string, g[6] as string);
    h += '</div><h3>How many</h3><div class="armyn">';
    UNITS.slice(0, 4).forEach((u, i) => {
      let have = 0;
      for (const g of groups) if (this.armySq < 0 || g[0] === this.armySq) have += g[1 + i] as number;
      h += `<label title="${u.name}">${u.icon}<input id="an-${i}" type="number" min="0" max="${have}" placeholder="all ${have}" value="${esc(this.armyN[i] ?? '')}"></label>`;
    });
    h += `<button id="anall" class="small">All</button></div><div class="note small">Selected: <b id="ansel">${this.selectionCount()}</b> soldiers</div>`;
    h += '<h3>Orders</h3><div class="ordgrid">';
    for (const [o, label, tip] of ORDERS) h += `<button data-ao="${o}" title="${tip}">${label}</button>`;
    h += '</div><h3>Stance</h3><div class="ordgrid">';
    for (const [s2, label, tip] of STANCES) h += `<button data-as="${s2}" title="${tip}">${label}</button>`;
    h += '</div><h3>Form squad</h3><div class="note small">Move the selected soldiers into a squad, so you can command them separately.</div><div class="ordgrid">';
    for (let q = 0; q <= 5; q++) h += `<button data-af="${q}">${q ? `Squad ${q}` : 'Reserve'}</button>`;
    h += '</div><div class="note small">Hotkeys use this selection: <b>N</b> follow · <b>J</b> attack-move to cursor · <b>P</b> guard home · <b>O</b> this panel.</div>';
    return h;
  }
  bindArmy(body: HTMLElement) {
    body.querySelectorAll<HTMLElement>('[data-sq]').forEach(e => e.onclick = () => { this.armySq = +e.dataset.sq!; this.armyN = {}; this.dirty(); this.renderPanel(); });
    for (let i = 0; i < 4; i++) {
      const inp = body.querySelector<HTMLInputElement>('#an-' + i);
      if (inp) inp.oninput = () => { this.armyN[i] = inp.value; const sp = body.querySelector('#ansel'); if (sp) sp.textContent = String(this.selectionCount()); };
    }
    const all = body.querySelector<HTMLElement>('#anall');
    if (all) all.onclick = () => { this.armyN = {}; body.querySelectorAll<HTMLInputElement>('.armyn input').forEach(i => (i.value = '')); this.renderPanel(); };
    body.querySelectorAll<HTMLElement>('[data-ao]').forEach(e => e.onclick = () => this.armyCommand(e.dataset.ao!));
    body.querySelectorAll<HTMLElement>('[data-as]').forEach(e => e.onclick = () => { conn.send({ t: 'army', s: e.dataset.as, sel: this.armySel() }); audio.play('click'); });
    body.querySelectorAll<HTMLElement>('[data-af]').forEach(e => e.onclick = () => {
      const to = +e.dataset.af!;
      conn.send({ t: 'army', squad: to, sel: this.armySel() });
      this.armySq = to; this.armyN = {};
      audio.play('click');
    });
  }

  // ------------------------------------------------------------------ doctrines
  techHtml(): string {
    const me = this.st.me!;
    const kl = me.keep?.level || 0;
    let h = '<div class="note">Each Keep level unlocks a tier of doctrines. Pick <b>one</b> per tier — the others are closed to you. You can switch later, but it costs 150%.</div>';
    TECH_TIERS.forEach((tier, i) => {
      const cur = me.techs?.[i] || null;
      h += `<h3>Tier ${i + 1} ${kl < tier.keep ? `<span class="lk">🔒 Keep Lv${tier.keep}</span>` : ''}</h3><div class="list">`;
      for (const t of TECHS.filter(x => x.tier === i)) {
        const chosen = cur === t.id;
        const cost = cur && !chosen ? scaleCost(tier.cost, 1.5) : tier.cost;
        h += `<div class="row ${chosen ? 'owned' : ''}"><div class="big">${t.icon}</div><div class="info"><b>${t.name}</b> <span class="sub">${t.branch}</span><div class="ds">${t.desc}</div></div>
          <div class="act">${chosen ? '<span class="eq">Chosen</span>' : kl < tier.keep ? '' : `<button data-tech="${t.id}">${cur ? 'Switch ' : ''}${this.costHtml(cost)}</button>`}</div></div>`;
      }
      h += '</div>';
    });
    return h;
  }
  bindTech(body: HTMLElement) {
    body.querySelectorAll<HTMLElement>('[data-tech]').forEach(e => e.onclick = () => { conn.send({ t: 'tech', id: e.dataset.tech }); audio.play('build'); this.dirty(); });
  }

  // ------------------------------------------------------------------ diplomacy
  diploHtml(): string {
    const st = this.st, me = st.me!;
    const d = me.diplo || { pacts: [], offers: [] };
    let h = '<div class="note">A <b>peace pact</b> makes you allies: no damage between you, shared vision, and you may cross each other\'s land. Breaking one gives <b>2 minutes</b> warning — betrayal is allowed, but everyone will know.</div>';
    if (d.offers.length) {
      h += '<h3>Offers</h3><div class="list">';
      for (const o of d.offers) h += `<div class="row"><div class="info"><b>${esc(o.name)}</b> offers peace</div><div class="act"><button data-pa="accept" data-id="${o.id}">✅ Accept</button> <button data-pa="decline" data-id="${o.id}">✖</button></div></div>`;
      h += '</div>';
    }
    h += '<h3>Your pacts</h3><div class="list">';
    if (!d.pacts.length) h += '<div class="note small">None yet.</div>';
    for (const p of d.pacts) h += `<div class="row owned"><div class="info"><b>${esc(p.name)}</b> <span class="sub">${p.breakIn ? `⚠️ ends in ${mmss(p.breakIn)}` : `allied ${mmss(p.since)}`}</span></div><div class="act">${p.breakIn ? '' : `<button class="danger" data-pa="break" data-id="${p.id}">Break</button>`}</div></div>`;
    h += '</div><h3>Offer a pact</h3><div class="row"><input id="pname" placeholder="Lord name" maxlength="16"><button id="poffer">🤝 Offer</button></div>';
    const lords = (st.lb?.top || []).filter(l => l.id !== st.myId && !d.pacts.some(p => p.id === l.id) && !st.friendly(l.id, st.myId));
    if (lords.length) {
      h += '<div class="list">';
      for (const l of lords.slice(0, 8)) h += `<div class="row"><div class="info"><b>${esc(l.name)}</b></div><div class="act"><button data-pa="offer" data-id="${l.id}">🤝 Offer</button></div></div>`;
      h += '</div>';
    }
    // trading between allies
    const resLine = (r: Record<string, number>) => RES.filter(k => r[k]).map(k => `${RES_INFO[k].icon}${fmt(r[k])}`).join(' ') || 'nothing';
    h += '<h3>⚖️ Trade with allies</h3>';
    for (const o of d.tradeIn || []) h += `<div class="row trade in"><div class="info"><b>${esc(o.from)}</b> gives ${resLine(o.give)} <span class="sub">for</span> ${resLine(o.want)} <span class="sub">${mmss(o.left)}</span></div><div class="act"><button data-tr="accept" data-id="${o.id}">✅ Accept</button><button data-tr="decline" data-id="${o.id}">✖</button></div></div>`;
    for (const o of d.tradeOut || []) h += `<div class="row trade"><div class="info">To <b>${esc(o.to)}</b>: ${resLine(o.give)} <span class="sub">for</span> ${resLine(o.want)} <span class="sub">${mmss(o.left)}</span></div><div class="act"><button data-tr="cancel" data-id="${o.id}">Withdraw</button></div></div>`;
    const allies = d.allies || [];
    if (!allies.length) h += '<div class="note small">Join a clan or swear a peace pact to trade goods with allies. Bots trade too if the deal is good for them.</div>';
    else {
      if (!allies.some(a => a.id === this.tradeTo)) this.tradeTo = allies[0].id;
      h += `<div class="form"><span>Trade with</span><select id="trto">${allies.map(a => `<option value="${a.id}" ${a.id === this.tradeTo ? 'selected' : ''}>${a.online ? '🟢' : '⚪'} ${esc(a.name)}</option>`).join('')}</select></div>
        <div class="tgrid"><div></div>${RES.map(k => `<div class="th">${RES_INFO[k].icon}</div>`).join('')}
        <div class="tl">You give</div>${RES.map(k => `<input id="tg_${k}" type="number" min="0" placeholder="0">`).join('')}
        <div class="tl">You get</div>${RES.map(k => `<input id="tw_${k}" type="number" min="0" placeholder="0">`).join('')}</div>
        <button id="trgo">⚖️ Send offer</button><div class="note small">What you give is held safely until they accept, decline or the offer expires (5 minutes).</div>`;
    }
    return h;
  }
  bindDiplo(body: HTMLElement) {
    body.querySelectorAll<HTMLElement>('[data-pa]').forEach(e => e.onclick = () => {
      if (e.dataset.pa === 'break' && !confirm('Break this pact? They get 2 minutes of warning.')) return;
      conn.send({ t: 'pact', op: e.dataset.pa, id: +e.dataset.id! }); this.dirty();
    });
    const pn = body.querySelector<HTMLInputElement>('#pname');
    const po = body.querySelector<HTMLElement>('#poffer');
    if (po && pn) po.onclick = () => { if (pn.value.trim()) { conn.send({ t: 'pact', op: 'offer', name: pn.value.trim() }); pn.value = ''; this.dirty(); } };
    body.querySelectorAll<HTMLElement>('[data-tr]').forEach(e => e.onclick = () => { conn.send({ t: 'offer', op: e.dataset.tr, id: +e.dataset.id! }); audio.play('coin'); });
    const sel = body.querySelector<HTMLSelectElement>('#trto');
    if (sel) sel.onchange = () => { this.tradeTo = +sel.value; };
    const go = body.querySelector<HTMLElement>('#trgo');
    if (go) go.onclick = () => {
      const pick = (p: string) => Object.fromEntries(RES.map(k => [k, Number(body.querySelector<HTMLInputElement>(`#${p}_${k}`)?.value) || 0]).filter(([, v]) => (v as number) > 0));
      conn.send({ t: 'offer', op: 'make', to: this.tradeTo, give: pick('tg'), want: pick('tw') });
      body.querySelectorAll<HTMLInputElement>('.tgrid input').forEach(i => { i.value = ''; });
      audio.play('coin');
    };
  }

  // ------------------------------------------------------------------ relics
  relicRow(r: Relic, worn: boolean): string {
    const rar = RARITIES[r.rar];
    return `<div class="row relic ${worn ? 'owned' : ''}" style="border-left:3px solid ${rar.color}"><div class="big">${relicIcon(r)}</div>
      <div class="info"><b style="color:${rar.color}">${esc(relicName(r))}</b><div class="ds">${r.aff.map(([k, v]) => affixText(k, v)).join(' · ')}</div></div>
      <div class="act">${worn ? `<button data-rl="unequip" data-id="${r.id}">Take off</button>` : `<button data-rl="equip" data-id="${r.id}">Wear</button>`}<button data-rl="salvage" data-id="${r.id}" title="Break it down for ${costString(rar.salvage)}">⚒️</button></div></div>`;
  }
  relicsHtml(): string {
    const me = this.st.me!;
    const eq = me.relics.filter(r => me.relicEq.includes(r.id)), bag = me.relics.filter(r => !me.relicEq.includes(r.id));
    const tot = relicStats(eq);
    const bonus = Object.entries(tot).filter(([, v]) => v > 0).map(([k, v]) => affixText(k, v));
    let h = `<div class="note">Relics drop from monsters (rarely), from <b>world bosses</b> and <b>goblin strongholds</b>. Wear up to <b>${RELIC_SLOTS}</b>; each has random bonuses. Rarities: ${RARITIES.map(r => `<b style="color:${r.color}">${r.name}</b>`).join(' · ')}.</div>`;
    h += `<h3>Worn (${eq.length}/${RELIC_SLOTS})</h3>${bonus.length ? `<div class="stats">${bonus.join(' · ')}</div>` : ''}<div class="list">${eq.map(r => this.relicRow(r, true)).join('') || '<div class="note small">Nothing worn yet.</div>'}</div>`;
    h += `<h3>Bag (${bag.length}/${RELIC_BAG})</h3><div class="list">${bag.map(r => this.relicRow(r, false)).join('') || '<div class="note small">Empty. Go hunting!</div>'}</div>`;
    return h;
  }
  bindRelics(body: HTMLElement) {
    body.querySelectorAll<HTMLElement>('[data-rl]').forEach(e => e.onclick = () => {
      if (e.dataset.rl === 'salvage' && !confirm('Break this relic down for resources?')) return;
      conn.send({ t: 'relic', op: e.dataset.rl, id: +e.dataset.id! });
      audio.play('click');
    });
  }

  awayHtml(): string {
    const a = this.away;
    if (!a) return '<button id="away-ok">OK</button>';
    const h = Math.floor(a.secs / 3600), m = Math.floor((a.secs % 3600) / 60);
    const gains = RES.filter(k => a.gain[k]).map(k => `<span class="cost ${a.gain[k] < 0 ? 'short' : ''}">${RES_INFO[k].icon} ${a.gain[k] > 0 ? '+' : ''}${fmt(a.gain[k])}</span>`).join(' ');
    return `<div class="note">You were away for <b>${h ? `${h}h ` : ''}${m}m</b>.</div>
      <h3>Your treasury changed by</h3><div class="stats">${gains || 'nothing'}</div><div class="note small">Your lands rest while you are away: nothing is produced or spent until you return.</div>
      <h3>What happened</h3><div class="list">${a.log.length ? a.log.map(l => `<div class="row"><div class="info">${esc(l)}</div></div>`).join('') : '<div class="note small">All was quiet in your lands.</div>'}</div>
      <button id="away-ok" class="primary">To arms!</button>`;
  }

  // ------------------------------------------------------------------ forge
  forgeHtml(): string {
    const me = this.st.me!;
    const smith = me.smith || 0;
    let h = smith
      ? `<div class="note">Your Blacksmith is <b>level ${smith}</b>: it can forge weapons needing Blacksmith Lv${smith} and temper weapons up to <b>+${smith}</b>. Each temper level adds <b>+${Math.round(FORGE_BONUS * 100)}% damage</b> to that weapon. Upgrade the Blacksmith to go further.</div>`
      : `<div class="note bad">You need a working, powered <b>Blacksmith</b> (Keep level 2) to use the forge.</div>`;
    h += '<div class="note small">You must stand inside your own territory to forge.</div>';
    h += `<div class="note small">Monster materials: ${Object.entries(MATERIALS).map(([k, m]) => `${m.icon} ${m.name} <b>${me.mats?.[k] || 0}</b>`).join(' · ')}</div>`;
    h += '<h3>⚒️ Forge a weapon</h3><div class="list">';
    for (const w of WEAPONS) {
      if (!w.smith) continue;
      const owned = me.weapons.includes(w.id);
      const why = owned ? '' : me.lvl < w.level ? `🔒 Your level ${w.level}` : smith < w.smith ? `🔒 Blacksmith Lv${w.smith}` : '';
      h += `<div class="row ${owned ? 'owned' : ''}"><div class="big">${weaponIcon(w.id)}</div><div class="info"><b>${w.name}</b> <span class="sub">${w.kind} · ${w.dmg} dmg · ${(1 / w.rate).toFixed(1)}/s · needs Blacksmith Lv${w.smith}${w.mats ? ' · ' + matsStr(w.mats) : ''}</span><div class="ds">${w.desc}</div></div>
        <div class="act">${owned ? '<span class="eq">Owned</span>' : why ? `<span class="lk">${why}</span>` : `<button data-craft="${w.id}">${this.costHtml(w.cost)}</button>`}</div></div>`;
    }
    h += '</div><h3>🔥 Temper your weapons</h3><div class="list">';
    for (const id of me.weapons) {
      const w = WEAPON_BY_ID[id];
      const lvl = me.forge?.[id] || 0;
      const stars = '★'.repeat(lvl) + '☆'.repeat(FORGE_MAX - lvl);
      let act = '';
      if (lvl >= FORGE_MAX) act = '<span class="eq">Legendary</span>';
      else if (smith < lvl + 1) act = `<span class="lk">🔒 Blacksmith Lv${lvl + 1}</span>`;
      else act = `<button data-temper="${id}">+${lvl + 1}: ${this.costHtml(forgeCost(w, lvl + 1))}${Object.keys(forgeMats(lvl + 1)).length ? ' ' + matsStr(forgeMats(lvl + 1)) : ''}</button>`;
      h += `<div class="row ${lvl ? 'owned' : ''}"><div class="big">${weaponIcon(id)}</div><div class="info"><b>${lvl ? FORGE_NAMES[lvl] + ' ' : ''}${w.name}</b> <span class="sub forge-stars">${stars}</span>
        <div class="ds">${Math.round(w.dmg * (1 + lvl * FORGE_BONUS))} damage${lvl < FORGE_MAX ? ` → ${Math.round(w.dmg * (1 + (lvl + 1) * FORGE_BONUS))}` : ''}</div></div><div class="act">${act}</div></div>`;
    }
    return h + '</div>';
  }
  bindForge(body: HTMLElement) {
    body.querySelectorAll<HTMLElement>('[data-craft]').forEach(b => b.onclick = () => { conn.send({ t: 'forge', op: 'craft', id: b.dataset.craft }); audio.play('build'); });
    body.querySelectorAll<HTMLElement>('[data-temper]').forEach(b => b.onclick = () => { conn.send({ t: 'forge', op: 'temper', id: b.dataset.temper }); audio.play('build'); });
  }

  // ------------------------------------------------------------------ account
  account: { name: string; email: string; verified: boolean; created: number; mail: boolean; pending: string | null } | null = null;
  acctStep: string | null = null;
  accountHtml(): string {
    const a = this.account;
    if (!a) { conn.send({ t: 'acct', op: 'info' }); return '<div class="note small">Loading…</div>'; }
    let h = `<div class="acct-grid">
      <div class="k">Lord</div><div><b>${esc(a.name)}</b></div>
      <div class="k">Email</div><div>${a.email ? `${esc(a.email)} ${a.verified ? '<span class="verified">✓ verified</span>' : '<span class="unverified">not verified</span>'}` : '<span class="unverified">none — add one to recover your account</span>'}</div>
      <div class="k">Founded</div><div>${new Date(a.created).toLocaleDateString()}</div>
    </div>`;
    if (this.acctStep === 'confirmEmail' || a.pending) {
      h += `<h3>Confirm ${esc(a.pending || '')}</h3><div class="note small">Enter the 6-digit code we emailed you.</div>
        <div class="form"><input id="acode" placeholder="123456" maxlength="6" inputmode="numeric"><button id="acodego">Confirm</button></div>`;
    }
    h += `<h3>${a.email ? 'Change email' : 'Add email'}</h3>
      <div class="form"><input id="aemail" type="email" placeholder="you@example.com" maxlength="254"><button id="aemailgo">${a.mail ? 'Send code' : 'Save'}</button></div>
      <h3>Change password</h3>
      <div class="form"><input id="aold" type="password" placeholder="Current password"><input id="anew" type="password" placeholder="New password (8+)"><button id="apassgo">Change</button></div>
      <h3>&nbsp;</h3>
      <button id="alogout">Sign out</button> <button id="alogoutall" class="danger">Sign out everywhere</button>`;
    return h;
  }
  stylePreviews = new Map<string, string>();
  /** A little picture of a style: its level-3 Keep with the lord standing in front. */
  stylePreview(style: string, color: string, cls: string): string {
    const key = style + color + cls;
    let url = this.stylePreviews.get(key);
    if (url) return url;
    const c = document.createElement('canvas');
    c.width = 150; c.height = 130;
    const ctx = c.getContext('2d')!;
    const spr = buildingSprite('keep', 3, 3, 3, color, style);
    const k = 110 / spr.height;
    ctx.drawImage(spr, (150 - spr.width * k) / 2 - 18, 2, spr.width * k, spr.height * k);
    drawCharacter(ctx, 118, 104, Math.PI / 2, { color, armor: 3, cls, weapon: 0, swing: -1, walk: 0, moving: false, scale: 1.2, skin: 0, style, lord: true });
    url = c.toDataURL();
    this.stylePreviews.set(key, url);
    return url;
  }

  styleHtml(): string {
    const mine = this.st.infos.get(this.st.myId);
    const cur = mine?.style || 'medieval', color = mine?.color || '#4a90d9', cls = this.st.me?.cls || 'knight';
    let h = `<div class="note small">Choose how your realm looks to everyone: your buildings, your lord and your soldiers. It's only for looks, it's free, and you can switch any time.</div><div class="style-grid">`;
    for (const s of STYLES) {
      h += `<button class="style-card${s.id === cur ? ' on' : ''}" data-style="${s.id}"><img src="${this.stylePreview(s.id, color, cls)}" alt=""><b>${s.icon} ${s.name}${s.id === cur ? ' ✓' : ''}</b><span class="small">${s.desc}</span></button>`;
    }
    return h + '</div>';
  }

  bindStyle(body: HTMLElement) {
    body.querySelectorAll<HTMLElement>('[data-style]').forEach(el => el.onclick = () => {
      conn.send({ t: 'style', id: el.dataset.style });
      audio.play('click');
    });
  }

  bindAccount(body: HTMLElement) {
    if (!this.account) return;
    const q = <T extends HTMLElement = HTMLInputElement>(s: string) => body.querySelector<T>(s);
    const v = (s: string) => q(s)?.value.trim() || '';
    q('#aemailgo')!.onclick = () => conn.send({ t: 'acct', op: 'setEmail', email: v('#aemail') });
    q('#apassgo')!.onclick = () => {
      if (v('#anew').length < 8) return this.toast('Password must be at least 8 characters', 'bad');
      conn.send({ t: 'acct', op: 'changePass', old: q('#aold')!.value, pass: q('#anew')!.value });
      q('#aold')!.value = ''; q('#anew')!.value = '';
    };
    const cg = q('#acodego'); if (cg) cg.onclick = () => conn.send({ t: 'acct', op: 'confirmEmail', code: v('#acode') });
    q('#alogout')!.onclick = () => conn.send({ t: 'acct', op: 'logout' });
    q('#alogoutall')!.onclick = () => { if (confirm('Sign out on every device?')) conn.send({ t: 'acct', op: 'logout', all: true }); };
  }

  yieldFor(def: BuildingDef, tx: number, ty: number): number {
    if (!def.rule || def.rule === 'farm') return 1;
    const terr = this.st.terrain;
    if (def.rule === 'wind') {
      for (let y = 0; y < def.h; y++) for (let x = 0; x < def.w; x++) if (terr.tile(tx + x, ty + y) === T.HILLS) return 1.5;
      return 1;
    }
    return Math.min(def.ruleCap || 99, terr.countAround(tx, ty, def.w, def.h, def.ruleRadius || 2, raw => ruleMatches(def.rule!, raw)));
  }

  /** Client-side placement check for the ghost preview (server re-validates). */
  checkPlacement(def: BuildingDef, tx: number, ty: number): { ok: boolean; msg: string; info: string } {
    const st = this.st, me = st.me!;
    const fail = (msg: string) => ({ ok: false, msg, info: '' });
    if (def.id === 'keep' && me.keep) return fail('You already have a Keep');
    if (def.id !== 'keep' && !me.keep) return fail('Build your Keep first');
    if (def.id !== 'keep' && def.unlock > (me.keep?.level || 0)) return fail(`Requires Keep level ${def.unlock}`);
    for (let y = 0; y < def.h; y++) for (let x = 0; x < def.w; x++) {
      const X = tx + x, Y = ty + y;
      if (!st.terrain.buildable(X, Y)) return fail(Math.hypot(X + 0.5, Y + 0.5) < SAFE_RADIUS_TILES + 2 ? 'Not in the Royal Town' : `Can't build on ${TILE_INFO[st.terrain.tile(X, Y)].name}`);
      if (st.occ.has(st.tkey(X, Y))) return fail('Occupied');
      if (def.id === 'farm') { const t = st.terrain.tile(X, Y); if (t !== T.GRASS && t !== T.PLAINS) return fail('Farms need grassland'); }
      if (def.id !== 'keep' && st.mini) {
        let mineOk = false, hostile = false;
        for (const [kx, ky, r, owner] of st.mini.keeps) {
          const d = Math.hypot(X + 0.5 - kx / TILE, Y + 0.5 - ky / TILE);
          if (d > r) continue;
          if (st.friendly(owner, st.myId)) mineOk = true; else hostile = true;
        }
        if (hostile) return fail('Enemy territory');
        if (!mineOk && def.id !== 'outpost') return fail('Outside your territory — plant an Outpost to claim land here');
      }
    }
    if (def.id === 'keep' && st.mini) {
      const cx = tx + 1.5, cy = ty + 1.5;
      for (const [kx, ky, r] of st.mini.keeps) if (Math.hypot(cx - kx / TILE, cy - ky / TILE) < keepRadius(1) + r) return fail('Too close to another domain');
    }
    if (def.id === 'outpost' && st.mini && me.keep) {
      if ((me.counts.outpost || 0) >= maxOutposts(me.keep.level)) return fail(`Keep Lv${me.keep.level} allows ${maxOutposts(me.keep.level)} outposts`);
      const cx = tx + def.w / 2, cy = ty + def.h / 2;
      for (const [kx, ky, r, owner] of st.mini.keeps)
        if (!st.friendly(owner, st.myId) && Math.hypot(cx - kx / TILE, cy - ky / TILE) < (outpostRadius(1) + r) * 0.85) return fail('Too close to another domain');
    }
    let info = '';
    if (def.id === 'outpost') info = `🚩 claims ${outpostRadius(1)} tiles around it · its goods go home by 🛒 caravan`;
    else if (def.rule && def.rule !== 'farm') {
      const y = this.yieldFor(def, tx, ty);
      if (def.ruleMin && y < def.ruleMin) return fail(`Needs ${def.ruleMin}+ ${def.rule} nearby (found ${y})`);
      if (def.prod) info = RES.filter(k => def.prod![k]).map(k => `${RES_INFO[k].icon} +${(def.prod![k]! * y).toFixed(1)}/s`).join(' ');
      if (def.rule === 'water') info = `⚡ +${def.power + y}`;
      if (def.rule === 'wind') info = `⚡ +${Math.round(def.power * y)}${y > 1 ? ' (hill bonus!)' : ''}`;
    } else if (def.prod) info = RES.filter(k => def.prod![k]).map(k => `${RES_INFO[k].icon} +${def.prod![k]!.toFixed(1)}/s`).join(' ');
    else if (def.power > 0) info = `⚡ +${def.power}`;
    else if (def.turret) info = `🎯 range ${Math.round(def.turret.range / TILE)} tiles`;
    else info = def.name;
    if (def.prod) {
      const rt = REGION_TYPES[regionAt(tx, ty, st.seed).type];
      const bonus = RES.filter(k => def.prod![k] && rt.prod[k]);
      if (bonus.length) info += ` · ${rt.icon} region +${Math.round((rt.prod[bonus[0]]! - 1) * 100)}%`;
      const k = me.keep;
      const cx = tx + def.w / 2, cy = ty + def.h / 2;
      if (k && Math.hypot(k.tx + 1.5 - cx, k.ty + 1.5 - cy) > keepRadius(k.level)) info += ' · 🛒 outpost land: goods go home by caravan';
    }
    if (!canAfford(me.res as Res, def.cost, 1 - CLASS_BY_ID[me.cls].buildCost)) return { ok: false, msg: 'Not enough resources', info };
    return { ok: true, msg: '', info };
  }
}

const ORDER_NAMES: Record<string, string> = {
  guard: '🏰 Guarding home', follow: '🚶 Following you', move: '⚔️ Attack-move', hold: '📍 Holding position', escort: '🛒 Escorting caravans',
  scout: '🔭 Scouting', wander: '🎲 Wandering', spread: '✳️ Spread out', mixed: '🔀 mixed orders',
};
const STANCE_NAMES: Record<string, string> = { aggressive: '⚔️ aggressive', defensive: '🛡️ defensive', passive: '🕊️ passive', mixed: 'mixed stances' };
const ORDERS: [string, string, string][] = [
  ['follow', '🚶 Follow me', 'Stay with your lord and fight beside you'],
  ['guard', '🏰 Guard home', 'Return to their barracks and defend it'],
  ['move', '⚔️ Attack-move', 'Click the map: march there, fighting everything hostile on the way, and assault enemy buildings'],
  ['hold', '📍 Hold here', 'Click the map: stand at that spot and attack whoever comes close, without chasing far'],
  ['escort', '🛒 Escort caravans', 'Split up and ride with your caravans, protecting their cargo from raiders'],
  ['scout', '🔭 Scout', 'Range far around where you stand, revealing the map. Scouts never fight and report enemy Keeps'],
  ['wander', '🎲 Wander', 'Click the map: roam around that area, fighting what they meet'],
  ['spread', '✳️ Spread out', 'Click the map: fan out over an area as a picket line, each holding a spot'],
  ['heal', '🏥 Heal at base', 'Wounded soldiers fall back to your Keep or nearest Barracks, heal fully in about 20 s, then return to their orders'],
];
const STANCES: [string, string, string][] = [
  ['aggressive', '⚔️ Aggressive', 'Attack any enemy or monster that comes close'],
  ['defensive', '🛡️ Defensive', 'Only fight lords who attacked you or your things in the last 30s, and beasts that come for them'],
  ['passive', '🕊️ Passive', 'Never start a fight — good for sneaking and scouting'],
];

function matsStr(m: Record<string, number>): string {
  return Object.entries(m).map(([k, n]) => `${n}${MATERIALS[k]?.icon || k}`).join(' ');
}

export function weaponIcon(id: string): string {
  return ({ sword: '🗡️', wand: '🪄', bow: '🏹', axe: '🪓', crossbow: '🎯', firestaff: '🔥', warhammer: '🔨', runeblade: '⚔️', stormbow: '⚡' } as Record<string, string>)[id] || '⚔️';
}

function helpHtml(): string {
  return `<div class="help">
  <h3>Controls</h3>
  <table>
  <tr><td><b>WASD</b></td><td>Move</td></tr>
  <tr><td><b>Mouse / Left click</b></td><td>Aim / attack (hold)</td></tr>
  <tr><td><b>1-9</b></td><td>Switch weapon</td></tr>
  <tr><td><b>Q E R F</b></td><td>Abilities (cast at cursor)</td></tr>
  <tr><td><b>Z / X</b></td><td>Drink potion / throw fire bomb</td></tr>
  <tr><td><b>B</b></td><td>Build menu</td></tr>
  <tr><td><b>Right click</b></td><td>Manage a building (upgrade, repair, demolish)</td></tr>
  <tr><td><b>U</b></td><td>Upgrade the building under your cursor</td></tr>
  <tr><td><b>G</b></td><td>Forge: craft &amp; temper weapons (needs a Blacksmith)</td></tr>
  <tr><td><b>O</b></td><td>Army: squads, how many of each type, orders &amp; stances</td></tr>
  <tr><td><b>N / J / P</b></td><td>Selected soldiers: follow me / attack-move to cursor / guard home</td></tr>
  <tr><td><b>K</b></td><td>Doctrines (one choice per tier)</td></tr>
  <tr><td><b>L</b></td><td>Diplomacy &amp; peace pacts</td></tr>
  <tr><td><b>T</b> (hold)</td><td>Show territory borders</td></tr>
  <tr><td><b>V</b></td><td>Shop, trade &amp; bounties</td></tr>
  <tr><td><b>C</b></td><td>Clan</td></tr>
  <tr><td><b>Tab</b> / <b>M</b></td><td>Rankings / world map</td></tr>
  <tr><td><b>Enter</b></td><td>Chat (Tab switches All/Clan)</td></tr>
  <tr><td><b>I</b></td><td>Relics: wear up to 3 for bonuses</td></tr>
  <tr><td><b>Space</b></td><td>Look at the latest alert</td></tr>
  <tr><td><b>Alt+click</b> / <b>middle click</b></td><td>Mark a spot for your clan and allies (or 📍 on the world map)</td></tr>
  <tr><td><b>Mouse wheel</b></td><td>Zoom</td></tr>
  </table>
  <h3>On a phone or tablet</h3>
  <p>The left stick moves, the right stick aims and attacks while you hold it. <b>Q E R F</b>, 🧪 and 💣 are buttons; the bar above controls your army, 👁 looks at the latest alert, ➖➕ zoom (or pinch). <b>Tap</b> a building to manage it. In build mode drag the outline into place and press ✅ <b>Place</b>. <b>Hold</b> a spot to mark it for your allies. ☰ opens every menu.</p>
  <h3>Quests</h3>
  <p>New lords get a short chain of quests (top left) that walks through founding a Keep, food, wood, power, houses, the first soldiers and an outpost, each with a reward. Tap it for a hint.</p>
  <h3>The Realm</h3>
  <p>You earn a steady trickle of gold while in the realm. Found a <b>Keep</b> outside the Royal Town — it claims land around it. Inside your territory, build an economy: farms, lumber mills near forests, quarries near hills, mines on ore veins. Most buildings need <b>⚡ power</b> from windmills, watermills or mana shrines — knock out an enemy's power and their whole empire slows down.</p>
  <h3>Growing your Domain</h3>
  <p><b>Upgrade</b> any building (right-click it, or hover and press <b>U</b>) for +50% output and +35% health. Buildings can't exceed your Keep's level, so upgrade the Keep first: it widens your territory, unlocks buildings and allows more outposts.</p>
  <p><b>Outposts</b> 🚩 claim a circle of new land anywhere you like — next to gold veins, crystal or rivers far from home. Each Keep level allows one more outpost, and if an outpost falls, its land goes with it.</p>
  <h3>Steward's Hall 🧑‍💼</h3>
  <p>At Keep level 3, build a <b>Steward's Hall</b> to get a steward: a manager who repairs, builds, upgrades and trains for you. Right-click the hall to set each steward's <b>focus</b> (resources, security, expansion, upgrades), the <b>order of jobs</b> it does and a <b>reserve</b> it won't spend below. Each hall level holds one more steward. Stewards must walk to a building to work on it, and enemies can kill them — rehire a slain one at the hall.</p>
  <h3>Civilisation Styles 🏛️</h3>
  <p>Press 🏛️ in the side menu to choose how your realm looks to everyone: <b>Medieval</b> castles, an <b>Egyptian</b> pyramid with temples and obelisks (your lord walks as a winged god), a <b>Modern</b> glass-tower HQ with wind turbines and soldiers in camo, or an <b>Eastern</b> pagoda castle with torii gates and a samurai lord. It changes looks only, never strength. It's free and you can switch any time.</p>
  <h3>The Forge</h3>
  <p>Build a <b>Blacksmith</b> and press <b>G</b>. Forge weapons the shop doesn't sell (Crossbow, Fire Staff, Warhammer, the life-stealing <b>Runeblade</b>, the chain-lightning <b>Stormbow</b>) and temper any weapon from +1 up to <b>+5 Legendary</b> (+10% damage per level). Higher tiers need a higher-level Blacksmith.</p>
  <p>Everything you own sits in a persistent world that runs 24/7, even while you're offline, so defend it with towers, walls, footmen and allies. Your buildings only produce while you're in the realm: offline, nothing is produced and no upkeep is paid.</p>
  <h3>Resources you can't produce</h3>
  <p>Your <b>Keep</b> slowly gathers every resource your empire doesn't make itself (more at higher Keep levels) — even crystal far from the Crystal Wastes. For more, buy it with gold at the <b>Market (V)</b>, raid enemy caravans, trade with clanmates, or push outposts toward the right region.</p>
  <h3>People, Regions &amp; Caravans</h3>
  <p>Every building needs <b>👷 workers</b> and every soldier a bed: build <b>Houses</b> or production falls. The map is split into <b>regions</b> — Fertile Vales, Old Forests, Stonelands, Iron Hills, Golden Reaches and the rare <b>Crystal Wastes</b>, the only place crystal exists. Your current region shows under the minimap.</p>
  <p><b>Outposts</b> 🚩 can be planted anywhere on the map that isn't someone else's land. Everything produced on an outpost's land is gathered at the outpost 📦 and sent to your Keep by <b>🛒 caravan</b>. Caravans can be ambushed — whoever destroys one steals its cargo — so escort them (Army panel, <b>O</b>). Buildings on your Keep's own land deliver directly.</p>
  <h3>Armies, Doctrines &amp; Diplomacy</h3>
  <p>Train Spearmen, Archers, Knights and Rams at the Barracks (right-click it). Wounded soldiers heal very slowly in the field (starting 30 seconds after the fight), but near your Keep or a Barracks they heal fully in about 20 seconds: the <b>🏥 Heal at base</b> order sends only the wounded back, and they return to their post afterwards. <b>N</b> makes them follow you, <b>J</b> sends them marching to your cursor where they attack anything hostile, <b>P</b> sends them home. Press <b>O</b> for the Army panel: pick a squad and how many of each type, then order them to <b>hold</b> a spot, <b>escort caravans</b>, <b>scout</b> (they never fight and report enemy Keeps), <b>wander</b> an area or <b>spread out</b> as a picket line. Stances: <b>aggressive</b> (attack anyone close), <b>defensive</b> (only those who attacked you) or <b>passive</b>. Each Keep level unlocks a tier of <b>doctrines (K)</b>: Trade, War or Arcane — you can only pick one. <b>Peace pacts (L)</b> make allies of rival lords, but either side may break them with 2 minutes' warning.</p>
  <p>You only see what your lord, soldiers, buildings and allies can see — the rest is <b>fog of war</b>.</p>
  <h3>Death &amp; Plunder</h3>
  <p>When you die you <b>keep your empire</b> but drop <b>75%</b> of the goods you hold; your killer takes 20%. Destroying a Keep still collapses its entire empire. New and respawned players get a 5-minute shield that breaks if they attack.</p>
  <h3>Keeping the Powerful in Check</h3>
  <ul>
  <li><b>Crown of Envy</b> — the richest lord is visible to everyone on the map.</li>
  <li><b>Royal Bounties</b> — the top 3 always have gold on their heads (5% / 3% / 2% of their worth).</li>
  <li><b>Underdog Fury</b> — attacking someone richer than you deals up to <b>2.2×</b> damage.</li>
  <li><b>Peasant Revolt</b> — if one lord is 2.5× richer than the next, everyone deals +50% damage to them for 10 minutes, their income drops and their whole empire is revealed.</li>
  <li><b>Progressive upkeep</b> and <b>diminishing income</b> make huge empires costly.</li>
  <li><b>Kingslayer</b> — slay the crowned lord for a title and crystal.</li>
  </ul>
  <h3>World Events &amp; Goblin Strongholds</h3>
  <p>Every so often something big happens, announced to everyone and shown on the map: an <b>🐉 Ember Dragon</b> that burns buildings, a <b>💰 merchant convoy</b> to rob before it crosses the realm, or a <b>☄️ fallen star</b> full of crystal guarded by golems. Everyone who wounds the boss shares its loot (and may get a relic).</p>
  <p><b>☠ Goblin strongholds</b> sit in the wilds behind walls, towers and a garrison that keeps coming back. Smash the great hall for its hoard, a relic and the <b>Goblin Tribute</b> (+15% production for 30 minutes) for you and nearby allies. A new stronghold rises elsewhere later; the farther from the Royal Town, the tougher and richer.</p>
  <h3>Relics</h3>
  <p>Rare drops from monsters, bosses and strongholds: rings, amulets, idols and more with random bonuses (damage, health, speed, armor, regeneration, gold, life steal). Common, Rare, Epic or Legendary. Wear 3, keep 16, melt the rest for gold (<b>I</b>).</p>
  <h3>Clans</h3>
  <p>Up to 5 members. Betrayal is allowed — but leaving marks you as a traitor for 10 minutes.</p>
  <p>Each clan has a <b>treasury</b>: anyone can deposit, the leader hands goods out. Leaders can declare a 30-minute <b>clan war</b> with a live scoreboard (lords slain, buildings and Keeps destroyed, soldiers killed); the winner takes 20% of the loser's treasury. The clan panel also has clan chat.</p>
  <h3>Trading with Allies</h3>
  <p>Clanmates and peace-pact partners can swap goods in the Diplomacy panel (<b>L</b>): offer what you give and what you want. Your side is held safely until they accept, decline or the offer runs out.</p>
  <h3>While you were away</h3>
  <p>When you come back, a report shows what your empire produced and what happened: attacks, caravans, buildings lost.</p>
  </div>`;
}

export function classCardsHtml(selected: string): string {
  return CLASSES.map(c => `<div class="ccard ${c.id === selected ? 'sel' : ''}" data-cls="${c.id}"><div class="ci">${c.icon}</div><b>${c.name}</b><div class="cd">${c.desc}</div></div>`).join('');
}
export function colorSwatchesHtml(selected: string): string {
  return PLAYER_COLORS.slice(0, 16).map(c => `<div class="sw ${c === selected ? 'sel' : ''}" data-col="${c}" style="background:${c}"></div>`).join('');
}
export { MONSTERS, hpMult };
