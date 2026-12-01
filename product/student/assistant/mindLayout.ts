/**
 * 14H (B3-2 a) pure rules — where each node of a mind map is drawn. A horizontal tree: the root at the
 * start side (right in Arabic), its branches in columns towards the end side; every visible leaf has
 * its own row and a parent sits in the middle of its children. A folded node hides its branches.
 * Labels are wrapped (≤ 3 lines). Unit-tested by tests/product/unit-ai.mjs.
 */
export interface MNode { label: string; children: MNode[] }
export interface Placed {
  path: string; depth: number; branch: number; lines: string[];
  x: number; y: number; w: number; h: number;
  hasKids: boolean; folded: boolean; parent: string | null;
}
export interface Layout { nodes: Placed[]; links: Array<{ from: string; to: string }>; width: number; height: number }

const CHAR = 7.6; const LINE = 18; const PAD_X = 14; const PAD_Y = 9; const GAP_X = 56; const GAP_Y = 12; const MARGIN = 16;
const MAX_CHARS = [22, 20, 18, 18];

/** A label in at most 3 lines of about `max` characters (words kept whole; a long word is cut). */
export function wrap(label: string, max: number): string[] {
  const words = label.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w0 of words) {
    const w = w0.length > max ? `${w0.slice(0, max - 1)}…` : w0;
    if (!cur) cur = w; else if ((cur + ' ' + w).length <= max) cur += ` ${w}`; else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > 3) return [...lines.slice(0, 2), `${lines.slice(2).join(' ').slice(0, max - 1)}…`];
  return lines.length ? lines : [''];
}

export function layout(root: MNode, folded: ReadonlySet<string>, rtl: boolean): Layout {
  const nodes: Placed[] = [];
  const links: Layout['links'] = [];
  const colW: number[] = [];
  // 1. sizes, depth by depth
  const walk = (n: MNode, path: string, depth: number, branch: number, parent: string | null) => {
    const lines = wrap(n.label, MAX_CHARS[Math.min(depth, 3)]);
    const w = Math.max(depth === 0 ? 110 : 70, Math.min(depth === 0 ? 220 : 200, Math.ceil(Math.max(...lines.map((l) => l.length)) * CHAR + 2 * PAD_X)));
    const h = lines.length * LINE + 2 * PAD_Y;
    const isFolded = folded.has(path) && n.children.length > 0;
    nodes.push({ path, depth, branch, lines, x: 0, y: 0, w, h, hasKids: n.children.length > 0, folded: isFolded, parent });
    colW[depth] = Math.max(colW[depth] ?? 0, w);
    if (parent !== null) links.push({ from: parent, to: path });
    if (!isFolded) n.children.forEach((c, i) => walk(c, `${path}.${i}`, depth + 1, depth === 0 ? i : branch, path));
  };
  walk(root, '0', 0, -1, null);
  // 2. columns
  const colX: number[] = [];
  colW.forEach((w, d) => { colX[d] = d === 0 ? MARGIN : colX[d - 1] + colW[d - 1] + GAP_X; void w; });
  // 3. rows: leaves in order, parents in the middle of their children
  const byPath = new Map(nodes.map((n) => [n.path, n]));
  const kids = (p: string) => nodes.filter((n) => n.parent === p);
  let next = MARGIN;
  const place = (n: Placed) => {
    n.x = colX[n.depth];
    const ks = kids(n.path);
    if (!ks.length) { n.y = next; next += n.h + GAP_Y; return; }
    ks.forEach(place);
    const first = ks[0]; const last = ks[ks.length - 1];
    const mid = (first.y + first.h / 2 + last.y + last.h / 2) / 2;
    n.y = mid - n.h / 2;
    if (n.y < MARGIN) { const shift = MARGIN - n.y; const move = (x: Placed) => { x.y += shift; kids(x.path).forEach(move); }; move(n); next += shift; }
    next = Math.max(next, n.y + n.h + GAP_Y);
  };
  place(byPath.get('0') as Placed);
  const width = colX[colX.length - 1] + colW[colW.length - 1] + MARGIN;
  const height = Math.max(...nodes.map((n) => n.y + n.h)) + MARGIN;
  if (rtl) for (const n of nodes) n.x = width - n.x - n.w;
  return { nodes, links, width, height };
}

/** The tree with the label at `path` changed (a copy). */
export function relabel(root: MNode, path: string, label: string): MNode {
  const parts = path.split('.').slice(1).map(Number);
  const copy = (n: MNode, rest: number[]): MNode => (rest.length
    ? { ...n, children: n.children.map((c, i) => (i === rest[0] ? copy(c, rest.slice(1)) : c)) }
    : { ...n, label: label.trim().slice(0, 80) || n.label });
  return copy(root, parts);
}
