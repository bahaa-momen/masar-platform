import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

export interface Column<Row> {
  key: string;
  header: string;
  align?: 'start' | 'end';
  numeric?: boolean;
  render: (row: Row) => ReactNode;
}

/** Scrollable, keyboard-reachable table with a caption and an empty state. */
export function Table<Row>({ caption, columns, rows, rowKey, empty }: { caption: string; columns: Column<Row>[]; rows: Row[]; rowKey: (r: Row) => string; empty?: ReactNode }) {
  return (
    <div className="ui-table-wrap" role="region" aria-label={caption} tabIndex={0}>
      <table className="ui-table">
        <caption className="ui-table__caption">{caption}</caption>
        <thead>
          <tr>{columns.map((c) => <th key={c.key} scope="col" className={cx(c.align === 'end' && 'is-end')}>{c.header}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={columns.length}>{empty}</td></tr>
          ) : rows.map((r) => (
            <tr key={rowKey(r)}>{columns.map((c) => <td key={c.key} className={cx(c.align === 'end' && 'is-end', c.numeric && 'num')}>{c.render(r)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
