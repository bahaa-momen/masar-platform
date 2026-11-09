import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Icon, type IconName } from '../icons/Icon';
import { cx } from '../../lib/cx';

export interface MenuItem { id: string; label: string; icon?: IconName; danger?: boolean; onSelect: () => void }

/** Menu button: Enter/Space/ArrowDown open, arrows move, Esc closes and returns focus. */
export function Menu({ label, items, icon = 'more' }: { label: string; items: MenuItem[]; icon?: IconName }) {
  const [open, setOpen] = useState(false);
  const base = useId();
  const btn = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const wrap = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[0]?.focus();
    const onDoc = (e: Event) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onDoc);
    return () => document.removeEventListener('pointerdown', onDoc);
  }, [open]);

  const close = (refocus = true) => { setOpen(false); if (refocus) btn.current?.focus(); };

  const onItemKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = items.length;
    if (e.key === 'ArrowDown') { e.preventDefault(); itemRefs.current[(i + 1) % n]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); itemRefs.current[(i - 1 + n) % n]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); itemRefs.current[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); itemRefs.current[n - 1]?.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') { close(false); }
  };

  return (
    <div className="ui-menu" ref={wrap}>
      <button
        ref={btn}
        type="button"
        className="ui-btn ui-btn--secondary"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={`${base}-menu`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); } }}
      >
        <Icon name={icon} /> <span className="ui-btn__label">{label}</span>
      </button>
      {open && (
        <div id={`${base}-menu`} role="menu" aria-label={label} className="ui-menu__list">
          {items.map((it, i) => (
            <button
              key={it.id}
              ref={(el: HTMLButtonElement | null) => { itemRefs.current[i] = el; }}
              role="menuitem"
              type="button"
              tabIndex={-1}
              className={cx('ui-menu__item', it.danger && 'is-danger')}
              onClick={() => { close(); it.onSelect(); }}
              onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => onItemKey(e, i)}
            >
              {it.icon && <Icon name={it.icon} size={16} />} {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
