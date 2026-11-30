import { Fragment, useMemo } from 'react';
import type { ReactNode } from 'react';
import { blocks, type Block, type Inline } from './mdParse';

/**
 * 13N-A — an answer of the assistant, rendered from Markdown as React elements only (never HTML from
 * the text). Equations read left-to-right inside Arabic (bdi dir=ltr); every paragraph and cell takes
 * its own direction from its text (dir=auto). Styles: .md-* in assistant.css.
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const tree = useMemo(() => blocks(text), [text]);
  return <div className={`md${className ? ` ${className}` : ''}`}>{tree.map((b, i) => <BlockView key={i} b={b} />)}</div>;
}

function Inlines({ c }: { c: Inline[] }): ReactNode {
  return c.map((x, i) => {
    if (x.k === 'text') return <Fragment key={i}>{x.v.split('\n').map((line, j) => <Fragment key={j}>{j > 0 && <br />}{line}</Fragment>)}</Fragment>;
    if (x.k === 'b') return <strong key={i}><Inlines c={x.c} /></strong>;
    if (x.k === 'i') return <em key={i}><Inlines c={x.c} /></em>;
    if (x.k === 'code') return <code key={i} dir="ltr" className="md-code">{x.v}</code>;
    return <bdi key={i} dir="ltr" className="md-math">{x.v}</bdi>;
  });
}

function BlockView({ b }: { b: Block }) {
  switch (b.k) {
    case 'h': { const H = `h${b.level + 1}` as 'h3' | 'h4' | 'h5'; return <H className="md-h" dir="auto"><Inlines c={b.c} /></H>; }
    case 'p': return <p dir="auto"><Inlines c={b.c} /></p>;
    case 'hr': return <hr className="md-hr" />;
    case 'code': return <pre className="md-pre" dir="ltr"><code>{b.v}</code></pre>;
    case 'math': return <div className="md-math md-math--block" dir="ltr" role="math">{b.v}</div>;
    case 'quote': return <blockquote className="md-quote">{b.c.map((x, i) => <BlockView key={i} b={x} />)}</blockquote>;
    case 'table': return (
      <div className="md-table"><table>
        <thead><tr>{b.head.map((c, i) => <th key={i} dir="auto"><Inlines c={c} /></th>)}</tr></thead>
        <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} dir="auto"><Inlines c={c} /></td>)}</tr>)}</tbody>
      </table></div>
    );
    default: {
      const items = b.items.map((it, i) => <li key={i} dir="auto"><Inlines c={it.c} />{it.sub.map((s, j) => <BlockView key={j} b={s} />)}</li>);
      return b.k === 'ol' ? <ol className="md-list" start={b.start}>{items}</ol> : <ul className="md-list">{items}</ul>;
    }
  }
}
