/**
 * 14J pure rule (unit-tested by tests/product/unit-notebook.mjs): a link is checked before it is saved —
 * a name (≤ 80) and an http(s) address (≤ 500, no spaces); "portal.edu" gets https:// in front.
 * The database checks the same (uni_links_url_check).
 */
export function checkLink(title: string, url: string): { url: string | null; errors: { title?: string; url?: string } } {
  const errors: { title?: string; url?: string } = {};
  if (!title.trim()) errors.title = 'required'; else if (title.trim().length > 80) errors.title = 'tooLong';
  let u = url.trim();
  if (u && !/^[a-z][a-z0-9+.-]*:/i.test(u)) u = `https://${u}`;
  let ok = false;
  try { const p = new URL(u); ok = (p.protocol === 'https:' || p.protocol === 'http:') && Boolean(p.hostname) && p.hostname.includes('.') && !/[\s<>"]/.test(u); } catch { ok = false; }
  if (!url.trim()) errors.url = 'required'; else if (u.length > 500) errors.url = 'tooLong'; else if (!ok) errors.url = 'bad';
  return { url: Object.keys(errors).length ? null : u, errors };
}
