import { randomBytes, randomInt, scrypt, timingSafeEqual, createHash } from 'crypto';
import type { World } from './world';
import type { Account } from './types';
import { mailEnabled, sendMail, codeMail } from './mailer';

/** Accounts: email + lord name + password. Hashing is async so logins never stall the game loop. */

export const REQUIRE_VERIFY = process.env.REQUIRE_EMAIL_VERIFY
  ? process.env.REQUIRE_EMAIL_VERIFY === '1'
  : mailEnabled;

const CODE_TTL = 15 * 60 * 1000;
const MAX_CODE_TRIES = 6;

export const BAD_WORDS = /\b(fuck|shit|cunt|nigg\w*|fag\w*|retard\w*)\b/gi;

export function hashPass(pass: string, salt: string): Promise<string> {
  return new Promise((res, rej) =>
    scrypt(pass.normalize('NFKC'), salt, 32, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? rej(err) : res(key.toString('hex')))));
}

export async function checkPass(acc: Account, pass: string): Promise<boolean> {
  if (!acc.passHash) return false;
  const h = await hashPass(pass, acc.salt);
  const a = Buffer.from(h, 'hex'), b = Buffer.from(acc.passHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function newToken(): string { return randomBytes(32).toString('base64url'); }
function sha(s: string) { return createHash('sha256').update(s).digest('hex'); }
function newCode(): string { return String(randomInt(0, 1_000_000)).padStart(6, '0'); }

export function normEmail(e: unknown): string { return String(e || '').trim().toLowerCase(); }
export function validEmail(e: string): boolean {
  return e.length <= 254 && /^[^\s@<>()[\],;:"]{1,64}@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/.test(e);
}
export function nameError(name: string): string | null {
  if (!/^[A-Za-z0-9_ ]{3,16}$/.test(name)) return 'Lord name must be 3-16 letters, numbers, spaces or _';
  BAD_WORDS.lastIndex = 0;
  const bad = BAD_WORDS.test(name);
  BAD_WORDS.lastIndex = 0;
  return bad ? 'Please choose another name' : null;
}
export function passError(pass: string): string | null {
  if (pass.length < 8) return 'Password must be at least 8 characters';
  if (pass.length > 128) return 'Password is too long';
  if (/^(.)\1+$/.test(pass) || /^(password|12345678|qwertyui)/i.test(pass)) return 'Please choose a stronger password';
  return null;
}

// ---------------------------------------------------------------- rate limits
class Limiter {
  private m = new Map<string, { n: number; reset: number }>();
  constructor(private max: number, private windowMs: number) {}
  hit(key: string): boolean {
    const now = Date.now();
    let e = this.m.get(key);
    if (!e || e.reset < now) { e = { n: 0, reset: now + this.windowMs }; this.m.set(key, e); }
    e.n++;
    if (this.m.size > 20000) for (const [k, v] of this.m) if (v.reset < now) this.m.delete(k);
    return e.n <= this.max;
  }
}
export const loginLimiter = new Limiter(12, 60_000);         // per IP
export const accountLimiter = new Limiter(10, 10 * 60_000);  // per account: failed passwords
export const mailIpLimiter = new Limiter(6, 30 * 60_000);    // emails sent per IP
export const mailToLimiter = new Limiter(4, 30 * 60_000);    // emails sent per address
export const registerLimiter = new Limiter(5, 60 * 60_000);  // accounts created per IP

// ---------------------------------------------------------------- one-time codes
interface PendingCode { hash: string; expires: number; tries: number; lastSent: number }

/** Registrations awaiting email verification live only in memory (keyed by email). */
export interface PendingReg { email: string; name: string; passHash: string; salt: string; cls: string; color: string; code: PendingCode }

export class Auth {
  pendingRegs = new Map<string, PendingReg>();
  resetCodes = new Map<number, PendingCode>();               // account id -> reset code
  emailChange = new Map<number, PendingCode & { email: string }>();

  constructor(public w: World) {}

  private makeCode(): { code: string; rec: PendingCode } {
    const code = newCode();
    return { code, rec: { hash: sha(code), expires: Date.now() + CODE_TTL, tries: 0, lastSent: Date.now() } };
  }

  /** Returns true when the code matches; burns the record on success or after too many tries. */
  private checkCode(rec: PendingCode | undefined, code: unknown): 'ok' | 'bad' | 'expired' {
    if (!rec || rec.expires < Date.now() || rec.tries >= MAX_CODE_TRIES) return 'expired';
    rec.tries++;
    const c = String(code || '').replace(/\D/g, '');
    const a = Buffer.from(sha(c), 'hex'), b = Buffer.from(rec.hash, 'hex');
    return timingSafeEqual(a, b) ? 'ok' : 'bad';
  }

  /** Set when the last send failed because of the mail server (not a rate limit). */
  lastMailDown = false;
  async sendCode(ip: string, to: string, kind: 'verify' | 'reset' | 'change', name: string, code: string): Promise<boolean> {
    this.lastMailDown = false;
    if (!mailIpLimiter.hit(ip) || !mailToLimiter.hit(to)) return false;
    const m = codeMail(kind, name, code);
    const ok = await sendMail(to, m.subject, m.text, m.html);
    this.lastMailDown = !ok;
    return ok;
  }

  emailTaken(email: string): boolean {
    return this.w.byEmail.has(email) || this.pendingRegs.has(email);
  }

  async startRegistration(ip: string, email: string, name: string, passHash: string, salt: string, cls: string, color: string): Promise<string | null> {
    const { code, rec } = this.makeCode();
    this.pendingRegs.set(email, { email, name, passHash, salt, cls, color, code: rec });
    const ok = await this.sendCode(ip, email, 'verify', name, code);
    if (!ok) { this.pendingRegs.delete(email); return 'Could not send the verification email right now. Try again in a few minutes.'; }
    return null;
  }

  async resendRegistration(ip: string, email: string): Promise<string | null> {
    const reg = this.pendingRegs.get(email);
    if (!reg) return 'That sign-up has expired. Please create your account again.';
    if (Date.now() - reg.code.lastSent < 45_000) return 'Please wait a little before requesting another code';
    const { code, rec } = this.makeCode();
    reg.code = rec;
    return (await this.sendCode(ip, email, 'verify', reg.name, code)) ? null : 'Too many emails requested. Try again later.';
  }

  /** On success the pending registration is consumed and returned. */
  verifyRegistration(email: string, code: unknown): PendingReg | string {
    const reg = this.pendingRegs.get(email);
    const r = this.checkCode(reg?.code, code);
    if (r === 'expired') { this.pendingRegs.delete(email); return 'That code has expired. Please sign up again.'; }
    if (r === 'bad') return 'Wrong code';
    this.pendingRegs.delete(email);
    return reg!;
  }

  async startReset(ip: string, acc: Account): Promise<void> {
    const prev = this.resetCodes.get(acc.id);
    if (prev && Date.now() - prev.lastSent < 45_000) return;
    const { code, rec } = this.makeCode();
    this.resetCodes.set(acc.id, rec);
    await this.sendCode(ip, acc.email, 'reset', acc.name, code);
  }

  checkReset(acc: Account, code: unknown): string | null {
    const r = this.checkCode(this.resetCodes.get(acc.id), code);
    if (r === 'expired') { this.resetCodes.delete(acc.id); return 'That code has expired. Request a new one.'; }
    if (r === 'bad') return 'Wrong code';
    this.resetCodes.delete(acc.id);
    return null;
  }

  async startEmailChange(ip: string, acc: Account, email: string): Promise<string | null> {
    const prev = this.emailChange.get(acc.id);
    if (prev && Date.now() - prev.lastSent < 45_000) return 'Please wait a little before requesting another code';
    const { code, rec } = this.makeCode();
    this.emailChange.set(acc.id, { ...rec, email });
    return (await this.sendCode(ip, email, 'change', acc.name, code)) ? null : 'Too many emails requested. Try again later.';
  }

  confirmEmailChange(acc: Account, code: unknown): string | null {
    const rec = this.emailChange.get(acc.id);
    const r = this.checkCode(rec, code);
    if (r === 'expired') { this.emailChange.delete(acc.id); return 'That code has expired. Request a new one.'; }
    if (r === 'bad') return 'Wrong code';
    this.emailChange.delete(acc.id);
    if (this.w.byEmail.has(rec!.email) && this.w.byEmail.get(rec!.email) !== acc) return 'That email is already used by another lord';
    this.w.setEmail(acc, rec!.email, true);
    return null;
  }

  prune() {
    const now = Date.now();
    for (const [k, v] of this.pendingRegs) if (v.code.expires < now) this.pendingRegs.delete(k);
    for (const [k, v] of this.resetCodes) if (v.expires < now) this.resetCodes.delete(k);
    for (const [k, v] of this.emailChange) if (v.expires < now) this.emailChange.delete(k);
    for (const [k, v] of googleTickets) if (v.expires < now) googleTickets.delete(k);
  }
}

// ---------------------------------------------------------------- Google sign-in
export const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
export interface GoogleId { sub: string; email: string; name: string }

/** Verify a Google Identity Services ID token. Returns null when invalid. */
export async function verifyGoogle(credential: string): Promise<GoogleId | null> {
  if (!GOOGLE_CLIENT_ID || typeof credential !== 'string' || credential.length > 4096) return null;
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential), { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const j = await r.json() as Record<string, string>;
    if (j.aud !== GOOGLE_CLIENT_ID) return null;
    if (j.iss !== 'accounts.google.com' && j.iss !== 'https://accounts.google.com') return null;
    if (Number(j.exp) * 1000 < Date.now()) return null;
    if (j.email_verified !== 'true' && (j.email_verified as unknown) !== true) return null;
    return { sub: j.sub, email: normEmail(j.email), name: j.given_name || j.name || '' };
  } catch (e) {
    console.error('[google] verify failed:', (e as Error).message);
    return null;
  }
}

/** Google sign-ins that still need a lord name, keyed by a one-time ticket. */
export const googleTickets = new Map<string, GoogleId & { expires: number }>();
