import { conn } from './net';
import { audio } from './audio';
import { classCardsHtml, colorSwatchesHtml } from './ui/hud';
import { PLAYER_COLORS } from '../shared/defs';

/** Login / sign-up / verification / password-reset screens. */

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
type Pane = 'continue' | 'signin' | 'register' | 'verify' | 'forgot' | 'reset';

let selCls = localStorage.getItem('empire.cls') || 'knight';
let selCol = localStorage.getItem('empire.color') || PLAYER_COLORS[Math.floor(Math.random() * 16)];
let pendingEmail = '';
let waiting = false;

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
  tabs.classList.toggle('hidden', p === 'continue' || p === 'verify' || p === 'reset');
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
  $('classes').innerHTML = classCardsHtml(selCls);
  $('colors').innerHTML = colorSwatchesHtml(selCol);
  $('classes').querySelectorAll<HTMLElement>('[data-cls]').forEach(c => c.onclick = () => { selCls = c.dataset.cls!; renderPickers(); });
  $('colors').querySelectorAll<HTMLElement>('[data-col]').forEach(c => c.onclick = () => { selCol = c.dataset.col!; renderPickers(); });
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
    if (m.step === 'reset') { showPane('reset'); $('reset-text').textContent = m.text; $('xcode').value = ''; }
  });
  conn.on('welcome', m => { busy(false); localStorage.setItem('empire.token', m.token); localStorage.setItem('empire.name', m.name); });
  conn.on('token', m => localStorage.setItem('empire.token', m.token));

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
