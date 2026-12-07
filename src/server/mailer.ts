import nodemailer from 'nodemailer';

/**
 * Outgoing email. Configure with SMTP_URL (e.g. smtps://user:pass@smtp.example.com:465)
 * and MAIL_FROM. Without SMTP_URL the server runs in "dev mail" mode: messages are
 * printed to the server log instead of being sent, and email verification is optional.
 */
const SMTP_URL = process.env.SMTP_URL || '';
const FROM = process.env.MAIL_FROM || 'Empire <no-reply@localhost>';
export const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');

const transport = SMTP_URL ? nodemailer.createTransport(SMTP_URL) : null;
export const mailEnabled = !!transport;

function esc(s: string) {
  return s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

function layout(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html><html><body style="margin:0;background:#1a120c;font-family:Georgia,serif;color:#f3e8d0">
<div style="max-width:520px;margin:0 auto;padding:28px">
<h1 style="color:#f1c75b;letter-spacing:8px;text-align:center;margin:0 0 18px">EMPIRE</h1>
<div style="background:#2b1d12;border:1px solid #9a7320;border-radius:10px;padding:22px">
<h2 style="color:#f1c75b;margin-top:0">${esc(title)}</h2>${bodyHtml}</div>
<p style="color:#8f7d60;font-size:12px;text-align:center">If you did not request this, you can ignore this email.</p>
</div></body></html>`;
}

export async function sendMail(to: string, subject: string, text: string, html: string): Promise<boolean> {
  if (!transport) {
    console.log(`[mail:dev] To: ${to}\n  Subject: ${subject}\n  ${text.replace(/\n/g, '\n  ')}`);
    return true;
  }
  try {
    await transport.sendMail({ from: FROM, to, subject, text, html });
    return true;
  } catch (e) {
    console.error('[mail] send failed:', (e as Error).message);
    return false;
  }
}

export function codeMail(kind: 'verify' | 'reset' | 'change', name: string, code: string) {
  const what = kind === 'reset' ? 'reset your password' : kind === 'change' ? 'confirm your new email address' : 'confirm your email and enter the realm';
  const subject = kind === 'reset' ? `Empire password reset code: ${code}` : `Your Empire code: ${code}`;
  const link = PUBLIC_URL ? `\n\nPlay: ${PUBLIC_URL}` : '';
  const text = `Hail, ${name}!\n\nUse this code to ${what}:\n\n    ${code}\n\nThe code expires in 15 minutes.${link}`;
  const html = layout(kind === 'reset' ? 'Password reset' : 'Your code', `<p>Hail, <b>${esc(name)}</b>!</p>
<p>Use this code to ${what}:</p>
<div style="font-size:34px;letter-spacing:10px;text-align:center;font-weight:bold;color:#fff;background:#1a120c;border-radius:8px;padding:14px;margin:14px 0">${code}</div>
<p style="color:#c9b48a">The code expires in 15 minutes.</p>${PUBLIC_URL ? `<p><a style="color:#f1c75b" href="${esc(PUBLIC_URL)}">Return to the realm</a></p>` : ''}`);
  return { subject, text, html };
}
