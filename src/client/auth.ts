import { conn } from './net';
import { audio } from './audio';
import { classCardsHtml, colorSwatchesHtml } from './ui/hud';
import { PLAYER_COLORS } from '../shared/defs';

/** Login / sign-up / verification / password-reset screens. */

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
type Pane = 'continue' | 'signin' | 'register' | 'verify' | 'forgot' | 'reset' | 'googleName';

let selCls = localStorage.getItem('empire.cls') || 'knight';
let selCol = localStorage.getItem('empire.color') || PLAYER_COLORS[Math.floor(Math.random() * 16)];
let pendingEmail = '';
let waiting = false;
let gTicket = '';

function msg(text: string, info = false) {
  const e = $('lerr');
  e.textContent = text;
  e.classList.toggle('info', info);
}

function busy(on: boolean) {
  waiting = on;
  document.querySelectorAll<HTMLButtonElement>('#login .primary').forEach(b => (b.disabled = on));
}

export function showPane(p: Pane) {
  document.querySelectorAll<HTMLElement>('#login .pane').forEach(el => el.classList.toggle('on', el.dataset.pane === p));
  const tabs = $('auth-tabs');
  tabs.classList.toggle('hidden', p === 'continue' || p === 'verify' || p === 'reset' || p === 'googleName');
  tabs.querySelectorAll<HTMLElement>('button').forEach(b => b.classList.toggle('on', b.dataset.tab === p));
  msg('');
  const focus: Partial<Record<Pane, string>> = { signin: 'lid', register: 'remail', verify: 'vcode', forgot: 'femail', reset: 'xcode' };
  const f = focus[p];
  if (f) setTimeout(() => {
    const el = $(f);
    if (p === 'signin' && el.value) $('lpass').focus(); else el.focus();
  }, 30);
}

function renderPickers() {
  for (const [cl, co] of [['classes', 'colors'], ['gclasses', 'gcolors']]) {
    $(cl).innerHTML = classCardsHtml(selCls);
    $(co).innerHTML = colorSwatchesHtml(selCol);
    $(cl).querySelectorAll<HTMLElement>('[data-cls]').forEach(c => c.onclick = () => { selCls = c.dataset.cls!; renderPickers(); });
    $(co).querySelectorAll<HTMLElement>('[data-col]').forEach(c => c.onclick = () => { selCol = c.dataset.col!; renderPickers(); });
  }
}

/** "Sign in with Google" — only shown when the server has a GOOGLE_CLIENT_ID configured. */
async function initGoogle() {
  let id = '';
  try { id = (await (await fetch('/config.json')).json()).googleClientId || ''; } catch { return; }
  if (!id) return;
  const s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client';
  s.async = true;
  s.onload = () => {
    const g = (window as any).google?.accounts?.id;
    if (!g) return;
    g.initialize({ client_id: id, callback: (r: { credential: string }) => send({ t: 'google', credential: r.credential }, 'Signing in with Google…') });
    document.querySelectorAll<HTMLElement>('#login .gsi').forEach(box => {
      box.classList.remove('hidden');
      g.renderButton(box.querySelector('.gbtn'), { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', width: 280 });
    });
  };
  document.head.appendChild(s);
}

function send(m: Record<string, unknown>, text = 'One moment…') {
  if (waiting) return;
  audio.init();
  busy(true);
  msg(text, true);
  conn.send(m);
}

function onEnter(ids: string[], fn: () => void) {
  for (const id of ids) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); fn(); } });
}

export function initAuth() {
  renderPickers();
  $('lid').value = localStorage.getItem('empire.id') || '';

  $('auth-tabs').querySelectorAll<HTMLElement>('button').forEach(b => b.onclick = () => showPane(b.dataset.tab as Pane));
  document.querySelectorAll<HTMLElement>('.to-signin').forEach(a => a.onclick = e => { e.preventDefault(); showPane('signin'); });
  $('to-forgot').onclick = e => { e.preventDefault(); $('femail').value = $('lid').value.includes('@') ? $('lid').value : ''; showPane('forgot'); };
  $('to-register').onclick = e => { e.preventDefault(); showPane('register'); };
  $('cont-switch').onclick = e => { e.preventDefault(); localStorage.removeItem('empire.token'); showPane('signin'); };

  const signin = () => {
    const id = $('lid').value.trim(), pass = $('lpass').value;
    if (!id || !pass) return msg('Enter your email (or lord name) and password');
    localStorage.setItem('empire.id', id);
    send({ t: 'login', id, pass }, 'Entering the realm…');
  };
  $('signin-go').onclick = signin;
  onEnter(['lid', 'lpass'], signin);

  const contGo = () => send({ t: 'login', token: localStorage.getItem('empire.token') }, 'Entering the realm…');
  $('cont-go').onclick = contGo;

  const register = () => {
    const email = $('remail').value.trim(), name = $('rname').value.trim();
    const pass = $('rpass').value, pass2 = $('rpass2').value;
    if (!/^\S+@\S+\.\S+$/.test(email)) return msg('Please enter a valid email address');
    if (name.length < 3) return msg('Lord name must be at least 3 characters');
    if (pass.length < 8) return msg('Password must be at least 8 characters');
    if (pass !== pass2) return msg('Passwords do not match');
    if (!$<HTMLInputElement>('ragree').checked) return msg('Please accept the fair play pledge');
    localStorage.setItem('empire.cls', selCls);
    localStorage.setItem('empire.color', selCol);
    localStorage.setItem('empire.id', email);
    pendingEmail = email;
    send({ t: 'register', email, name, pass, cls: selCls, color: selCol }, 'Founding your dynasty…');
  };
  $('register-go').onclick = register;
  onEnter(['remail', 'rname', 'rpass', 'rpass2'], register);

  const verify = () => send({ t: 'verify', email: pendingEmail, code: $('vcode').value.trim() }, 'Checking…');
  $('verify-go').onclick = verify;
  onEnter(['vcode'], verify);
  $('vcode').addEventListener('input', () => { if ($('vcode').value.replace(/\D/g, '').length === 6) verify(); });
  $('verify-resend').onclick = e => { e.preventDefault(); send({ t: 'resend', email: pendingEmail }, 'Sending…'); };

  const gfinish = () => {
    const name = $('gname').value.trim();
    if (name.length < 3) return msg('Lord name must be at least 3 characters');
    localStorage.setItem('empire.cls', selCls);
    localStorage.setItem('empire.color', selCol);
    send({ t: 'googleFinish', ticket: gTicket, name, cls: selCls, color: selCol }, 'Founding your dynasty…');
  };
  $('gname-go').onclick = gfinish;
  onEnter(['gname'], gfinish);

  const forgot = () => {
    const email = $('femail').value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return msg('Please enter a valid email address');
    pendingEmail = email;
    send({ t: 'forgot', email }, 'Sending…');
  };
  $('forgot-go').onclick = forgot;
  onEnter(['femail'], forgot);

  const reset = () => {
    const pass = $('xpass').value;
    if (pass.length < 8) return msg('Password must be at least 8 characters');
    send({ t: 'reset', email: pendingEmail, code: $('xcode').value.trim(), pass }, 'Updating…');
  };
  $('reset-go').onclick = reset;
  onEnter(['xcode', 'xpass'], reset);

  conn.on('loginErr', m => {
    busy(false);
    if (m.expired) { localStorage.removeItem('empire.token'); showPane('signin'); msg('Your session expired. Please sign in again.'); return; }
    msg(m.text);
  });
  conn.on('authInfo', m => { busy(false); msg(m.text, true); });
  conn.on('authStep', m => {
    busy(false);
    pendingEmail = m.email;
    if (m.step === 'verify') { showPane('verify'); $('verify-text').textContent = m.text; $('vcode').value = ''; }
    if (m.step === 'googleName') { gTicket = m.ticket; showPane('googleName'); $('gname-text').textContent = m.text; $('gname').value = m.suggest || ''; localStorage.setItem('empire.id', m.email); return; }
    if (m.step === 'reset') { showPane('reset'); $('reset-text').textContent = m.text; $('xcode').value = ''; }
  });
  conn.on('welcome', m => { busy(false); localStorage.setItem('empire.token', m.token); localStorage.setItem('empire.name', m.name); });
  conn.on('token', m => localStorage.setItem('empire.token', m.token));

  void initGoogle();
  const tok = localStorage.getItem('empire.token');
  const name = localStorage.getItem('empire.name');
  if (tok && name) { $('cont-name').textContent = name; showPane('continue'); }
  else showPane(localStorage.getItem('empire.id') ? 'signin' : 'register');
}

export function logout() {
  localStorage.removeItem('empire.token');
  localStorage.removeItem('empire.name');
  location.reload();
}
