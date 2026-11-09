import { useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { cx } from '../../lib/cx';

export interface TabItem { id: string; label: string; content: ReactNode }

/** WAI-ARIA tabs with roving focus. Arrow keys follow the reading direction. */
export function Tabs({ items, label, initial }: { items: TabItem[]; label: string; initial?: string }) {
  const { dir } = useApp();
  const base = useId();
  const [active, setActive] = useState(initial ?? items[0]?.id);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const move = (index: number) => {
    const i = (index + items.length) % items.length;
    setActive(items[i].id);
    refs.current[i]?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const next = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const prev = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === next) { e.preventDefault(); move(i + 1); }
    else if (e.key === prev) { e.preventDefault(); move(i - 1); }
    else if (e.key === 'Home') { e.preventDefault(); move(0); }
    else if (e.key === 'End') { e.preventDefault(); move(items.length - 1); }
  };

  return (
    <div className="ui-tabs">
      <div role="tablist" aria-label={label} className="ui-tabs__list">
        {items.map((it, i) => (
          <button
            key={it.id}
            ref={(el: HTMLButtonElement | null) => { refs.current[i] = el; }}
            id={`${base}-tab-${it.id}`}
            role="tab"
            type="button"
            aria-selected={active === it.id}
            aria-controls={`${base}-panel-${it.id}`}
            tabIndex={active === it.id ? 0 : -1}
            className={cx('ui-tabs__tab', active === it.id && 'is-active')}
            onClick={() => setActive(it.id)}
            onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => onKey(e, i)}
          >
            {it.label}
          </button>
        ))}
      </div>
      {items.map((it) => (
        <div key={it.id} id={`${base}-panel-${it.id}`} role="tabpanel" aria-labelledby={`${base}-tab-${it.id}`} hidden={active !== it.id} tabIndex={0} className="ui-tabs__panel">
          {it.content}
        </div>
      ))}
    </div>
  );
}
