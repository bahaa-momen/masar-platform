/**
 * 13N-A — the assistant's answers are Markdown. This is a small, SAFE reader (no HTML is ever produced
 * from her or the model's text: Markdown.tsx renders these blocks as React elements). It knows what the
 * server's rules ask for: headings, paragraphs, lists (ordered and not, one level of nesting), tables,
 * quotes, code, rules, and equations between $…$ (inline) or $$…$$ (on their own lines) — equations are
 * shown left-to-right inside Arabic text. Unit-tested by tests/product/unit-ai.mjs.
 */
export type Inline =
  | { k: 'text'; v: string }
  | { k: 'b'; c: Inline[] }
  | { k: 'i'; c: Inline[] }
  | { k: 'code'; v: string }
  | { k: 'math'; v: string };
export type Block =
  | { k: 'h'; level: 2 | 3 | 4; c: Inline[] }
  | { k: 'p'; c: Inline[] }
  | { k: 'ul' | 'ol'; start: number; items: Array<{ c: Inline[]; sub: Block[] }> }
  | { k: 'quote'; c: Block[] }
  | { k: 'code'; v: string }
  | { k: 'math'; v: string }
  | { k: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { k: 'hr' };

const TOKEN = /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|`[^`\n]+`|\$[^$\n]+?\$|\*[^*\s][^*\n]*?\*)/;

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest) {
    const m = TOKEN.exec(rest);
    if (!m) { out.push({ k: 'text', v: rest }); break; }
    if (m.index) out.push({ k: 'text', v: rest.slice(0, m.index) });
    const t = m[0];
    if (t.startsWith('**') || t.startsWith('__')) out.push({ k: 'b', c: inline(t.slice(2, -2)) });
    else if (t.startsWith('`')) out.push({ k: 'code', v: t.slice(1, -1) });
    else if (t.startsWith('$')) out.push({ k: 'math', v: t.slice(1, -1).trim() });
    else out.push({ k: 'i', c: inline(t.slice(1, -1)) });
    rest = rest.slice(m.index + t.length);
  }
  return out;
}

const BULLET = /^(\s*)([-*•]|\d{1,3}[.)])\s+(.*)$/;
const cells = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isRule = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);

export function blocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) { out.push({ k: 'p', c: inline(para.join('\n')) }); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { flush(); continue; }
    if (t.startsWith('```')) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith('```'); i++) body.push(lines[i]);
      out.push({ k: 'code', v: body.join('\n') });
      continue;
    }
    if (t.startsWith('$$')) {
      flush();
      if (t.length > 4 && t.endsWith('$$')) { out.push({ k: 'math', v: t.slice(2, -2).trim() }); continue; }
      const body: string[] = [t.slice(2)];
      for (i++; i < lines.length && !lines[i].includes('$$'); i++) body.push(lines[i]);
      if (i < lines.length) body.push(lines[i].slice(0, lines[i].indexOf('$$')));
      out.push({ k: 'math', v: body.join('\n').trim() });
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(t);
    if (h) { flush(); out.push({ k: 'h', level: Math.min(4, Math.max(2, h[1].length + 1)) as 2 | 3 | 4, c: inline(h[2].replace(/\s#+$/, '')) }); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flush(); out.push({ k: 'hr' }); continue; }
    if (t.startsWith('>')) {
      flush();
      const body: string[] = [];
      for (; i < lines.length && lines[i].trim().startsWith('>'); i++) body.push(lines[i].trim().replace(/^>\s?/, ''));
      i--;
      out.push({ k: 'quote', c: blocks(body.join('\n')) });
      continue;
    }
    if (t.startsWith('|') && i + 1 < lines.length && isRule(lines[i + 1])) {
      flush();
      const head = cells(t).map(inline);
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) rows.push(cells(lines[i]).map(inline));
      i--;
      out.push({ k: 'table', head, rows });
      continue;
    }
    const b = BULLET.exec(line);
    if (b) {
      flush();
      const ordered = /\d/.test(b[2]);
      const list: Extract<Block, { k: 'ul' | 'ol' }> = { k: ordered ? 'ol' : 'ul', start: ordered ? parseInt(b[2], 10) : 1, items: [] };
      const base = b[1].length;
      for (; i < lines.length; i++) {
        const x = BULLET.exec(lines[i]);
        if (x && x[1].length <= base + 1 && /\d/.test(x[2]) === ordered) { list.items.push({ c: inline(x[3]), sub: [] }); continue; }
        if (x && x[1].length > base + 1 && list.items.length) {
          const sub: string[] = [];
          for (; i < lines.length && (BULLET.exec(lines[i])?.[1].length ?? 0) > base + 1; i++) sub.push(lines[i].slice(base + 2));
          i--;
          list.items[list.items.length - 1].sub.push(...blocks(sub.join('\n')));
          continue;
        }
        if (lines[i].trim() && !x && /^\s{2,}/.test(lines[i]) && list.items.length) { list.items[list.items.length - 1].c.push({ k: 'text', v: '\n' }, ...inline(lines[i].trim())); continue; }
        break;
      }
      i--;
      out.push(list);
      continue;
    }
    para.push(t);
  }
  flush();
  return out;
}
