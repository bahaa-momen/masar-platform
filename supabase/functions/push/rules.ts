/**
 * Phase 11E — the words of a phone notification, in the student's language (pure; unit-tested).
 * Texts come from texts.json, which `node scripts/i18n-split.mjs` copies from src/i18n (product.push.*),
 * so the function and the site never disagree. The notification shows only what the student wrote
 * herself (a title) and our fixed words — never anyone else's data.
 */
import texts from './texts.json' with { type: 'json' };

export interface Due { kind: string; title: string; n: number; link: string; language: string }
type Lang = 'ar' | 'en';
type Table = Record<string, string>;
const T = texts as Record<Lang, Table>;

const fill = (s: string, v: Record<string, string>): string => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export function words(d: Due): { title: string; body: string; link: string; tag: string } {
  const lang: Lang = d.language === 'en' ? 'en' : 'ar';
  const t = T[lang];
  const title = clip(d.title.replace(/[\u0000-\u001f]/g, ' ').trim(), 120);
  const n = String(Math.max(0, Math.round(d.n)));
  const get = (k: string) => t[`${d.kind}.${k}`] ?? t[`generic.${k}`] ?? '';
  return {
    title: fill(get('title'), { title, n }),
    body: fill(get('body'), { title, n }),
    // only our own pages: a link that is not an in-app address becomes the notifications page
    link: /^#[a-z0-9/_-]{1,120}$/i.test(d.link) ? `/${d.link}` : '/#app/notifications',
    tag: d.kind,
  };
}

/** What a push service's answer means for the device: sent, gone (remove it), or failed (try later). */
export function outcome(status: number): 'ok' | 'gone' | 'failed' {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 404 || status === 410) return 'gone';
  return 'failed';
}
