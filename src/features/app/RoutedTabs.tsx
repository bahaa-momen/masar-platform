import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useApp } from '../../i18n/I18nProvider';

/**
 * Tabs whose selection lives in the URL (patterns 6–7: #app/courses/:id/:tab), so "Back"
 * returns to the previous tab. A new history entry is pushed without a hashchange, so focus
 * stays on the tab; going Back fires hashchange and the page restores that tab.
 * Keyboard: arrows follow the reading direction (RTL-aware), Home/End, automatic activation.
 */
export function RoutedTabs({ label, items, selected, hrefFor }: {
  label: string; items: Array<{ id: string; label: string; content: ReactNode }>; selected: string; hrefFor: (id: string) => string;
}) {
  const { dir } = useApp();
  const base = useId();
  const [active, setActive] = useState(selected);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  useEffect(() => { setActive(selected); }, [selected]);

  const choose = (id: string, focus = false) => {
    setActive(id);
    try { if (window.location.hash !== hrefFor(id)) window.history.pushState(null, '', hrefFor(id)); } catch { /* history unavailable: the tab still changes */ }
    if (focus) refs.current[id]?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = items.findIndex((x) => x.id === active);
    const next = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const prev = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
    let j = -1;
    if (e.key === next) j = (i + 1) % items.length;
    else if (e.key === prev) j = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = items.length - 1;
    if (j >= 0) { e.preventDefault(); choose(items[j].id, true); }
  };
  return (
    <div className="ui-tabs">
      <div role="tablist" aria-label={label} className="ui-tabs__list" onKeyDown={onKey}>
        {items.map((it) => (
          <button key={it.id} ref={(el: HTMLButtonElement | null) => { refs.current[it.id] = el; }} type="button" role="tab" id={`${base}-tab-${it.id}`}
            aria-selected={active === it.id} aria-controls={`${base}-panel-${it.id}`} tabIndex={active === it.id ? 0 : -1}
            className={active === it.id ? 'ui-tabs__tab is-active' : 'ui-tabs__tab'} onClick={() => choose(it.id)} data-tab={it.id}>
            {it.label}
          </button>
        ))}
      </div>
      {items.map((it) => (
        <div key={it.id} id={`${base}-panel-${it.id}`} role="tabpanel" aria-labelledby={`${base}-tab-${it.id}`} hidden={active !== it.id} tabIndex={0} className="ui-tabs__panel">
          {active === it.id ? it.content : null}
        </div>
      ))}
    </div>
  );
}
