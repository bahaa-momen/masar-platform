import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon } from '../icons/Icon';

export interface AccordionItem { id: string; title: string; content: ReactNode }

export function Accordion({ items, headingLevel = 3 }: { items: AccordionItem[]; headingLevel?: 2 | 3 | 4 }) {
  const base = useId();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const H = (`h${headingLevel}`) as 'h2' | 'h3' | 'h4';
  return (
    <div className="ui-accordion">
      {items.map((it) => {
        const isOpen = Boolean(open[it.id]);
        return (
          <div className="ui-accordion__item" key={it.id}>
            <H className="ui-accordion__heading">
              <button
                type="button"
                id={`${base}-h-${it.id}`}
                aria-expanded={isOpen}
                aria-controls={`${base}-p-${it.id}`}
                className="ui-accordion__trigger"
                onClick={() => setOpen((s) => ({ ...s, [it.id]: !isOpen }))}
              >
                <span>{it.title}</span>
                <Icon name="chevronDown" className="ui-accordion__chev" />
              </button>
            </H>
            <div id={`${base}-p-${it.id}`} role="region" aria-labelledby={`${base}-h-${it.id}`} hidden={!isOpen} className="ui-accordion__panel">
              {it.content}
            </div>
          </div>
        );
      })}
    </div>
  );
}
