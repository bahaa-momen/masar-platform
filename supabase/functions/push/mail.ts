/**
 * W-7 — the two warning e-mails before an inactive account is deleted (60 and 7 days), sent from the
 * platform's own mailbox over SMTP with TLS (Gmail: smtp.gmail.com:465 and an app password, set by the
 * owner as Edge Function secrets SMTP_USER / SMTP_PASS — never in the code). Nothing is sent when they are
 * missing; the phone notice still goes. Pure parts (the message, the conversation) are unit-tested with a
 * fake connection; only `connect` touches the network.
 */
import texts from './texts.json' with { type: 'json' };

export interface MailConfig { host: string; port: number; user: string; pass: string; from: string; site: string }
export interface Conn { read(p: Uint8Array): Promise<number | null>; write(p: Uint8Array): Promise<number>; close(): void }
type Lang = 'ar' | 'en';
const T = texts as Record<Lang, Record<string, string>>;

export function mailConfig(env: (k: string) => string | undefined): MailConfig | null {
  const user = (env('SMTP_USER') ?? '').trim();
  const pass = (env('SMTP_PASS') ?? '').replace(/\s+/g, '');
  if (!user || !pass || !/^[^\s@<>]+@[^\s@<>]+$/.test(user)) return null;
  const port = Number(env('SMTP_PORT') ?? 465);
  const from = (env('SMTP_FROM') ?? user).trim();
  return { host: (env('SMTP_HOST') ?? 'smtp.gmail.com').trim(), port: Number.isInteger(port) && port > 0 ? port : 465, user, pass,
           from: /^[^\s@<>]+@[^\s@<>]+$/.test(from) ? from : user, site: (env('SITE_URL') ?? 'https://masar-bahaa.netlify.app').replace(/\/+$/, '') };
}

const fill = (s: string, v: Record<string, string>): string => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
const b64 = (s: string): string => { const b = new TextEncoder().encode(s); let x = ''; for (const c of b) x += String.fromCharCode(c); return btoa(x); };
/** RFC 2047 encoded word, so an Arabic subject arrives intact. */
const word = (s: string): string => `=?UTF-8?B?${b64(s)}?=`;
const wrap = (s: string): string => s.replace(/.{1,76}/g, '$&\r\n');

export interface Notice { id: string; stage: number; due_at: string; email: string | null; name: string | null; language: string }

/** The e-mail of one notice: headers and a plain-text body (base64, so no line or dot problems). */
export function message(n: Notice, cfg: MailConfig, now: Date): { to: string; data: string } | null {
  const to = (n.email ?? '').trim();
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(to)) return null;
  const lang: Lang = n.language === 'en' ? 'en' : 'ar';
  // stage 3 = the owner closes the free plan for everyone (in 3 days); 60 / 7 = W-7's deletion notices
  const group = n.stage === 3 ? 'free_close_mail' : 'retention_mail';
  const t = (k: string) => T[lang][`${group}.${k}`] ?? T[lang][`retention_mail.${k}`] ?? '';
  const due = new Date(n.due_at);
  const days = String(Math.max(1, Math.ceil((due.getTime() - now.getTime()) / 864e5)));
  const date = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-PS' : 'en-GB', { timeZone: 'Asia/Hebron', day: 'numeric', month: 'long', year: 'numeric' }).format(due);
  const name = (n.name ?? '').replace(/[\r\n<>]/g, ' ').trim().slice(0, 80) || (lang === 'ar' ? 'طالبنا' : 'there');
  const v = { n: days, date, name, url: cfg.site };
  const body = [t('hello'), '', t('line1'), '', t('line2'), '', t('line3'), t('line4'), '', t('link'), '', '—', t('footer')].map((l) => fill(l, v)).join('\r\n');
  const subject = fill(t(n.stage === 3 ? 'subject' : n.stage === 7 ? 'subject7' : 'subject60'), v);
  const id = `<${n.id}.${n.stage}@${cfg.from.split('@')[1]}>`;
  const data = [
    `From: ${word(lang === 'ar' ? 'مدار' : 'MADAR')} <${cfg.from}>`,
    `To: <${to}>`,
    `Subject: ${word(subject)}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: ${id}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    `Content-Language: ${lang}`,
    'Auto-Submitted: auto-generated',
    '',
    wrap(b64(body)),
  ].join('\r\n');
  return { to, data };
}

/** One SMTP conversation (implicit TLS): EHLO, AUTH LOGIN, MAIL, RCPT, DATA, QUIT. Throws on any bad reply. */
export async function send(conn: Conn, cfg: MailConfig, to: string, data: string): Promise<void> {
  const enc = new TextEncoder(), dec = new TextDecoder();
  let buf = '';
  const line = async (): Promise<string> => {
    for (;;) {
      const i = buf.indexOf('\r\n');
      if (i >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); return l; }
      const chunk = new Uint8Array(4096);
      const n = await conn.read(chunk);
      if (n === null) throw new Error('smtp:closed');
      buf += dec.decode(chunk.subarray(0, n), { stream: true });
    }
  };
  const reply = async (want: number): Promise<void> => {
    for (;;) {
      const l = await line();
      const code = Number(l.slice(0, 3));
      if (l[3] === '-') continue;
      if (code !== want) throw new Error(`smtp:${code || 'bad'}`);
      return;
    }
  };
  const say = async (s: string, want: number) => { await conn.write(enc.encode(`${s}\r\n`)); await reply(want); };
  try {
    await reply(220);
    await say(`EHLO ${cfg.from.split('@')[1] || 'localhost'}`, 250);
    await say('AUTH LOGIN', 334);
    await say(b64(cfg.user), 334);
    await say(b64(cfg.pass), 235);
    await say(`MAIL FROM:<${cfg.from}>`, 250);
    await say(`RCPT TO:<${to}>`, 250);
    await say('DATA', 354);
    // dot-stuffing (none expected: the body is base64) and the end mark
    await say(`${data.replace(/\r\n\./g, '\r\n..')}\r\n.`, 250);
    await conn.write(enc.encode('QUIT\r\n')).catch(() => 0);
  } finally {
    try { conn.close(); } catch { /* already closed */ }
  }
}

/** Sends in the daytime of Palestine only (09:00–20:59), like a person would. */
export function daytime(now: Date): boolean {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', hourCycle: 'h23' }).format(now));
  return h >= 9 && h < 21;
}
