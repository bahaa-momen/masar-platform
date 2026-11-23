import { useEffect } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { PageHeader } from '../../../src/features/app/common';
import './help.css';

/**
 * Phase 13D (Q-142 a) — "help" (#app/settings/help[/topic]): short answers, one per part of the app.
 * The small "How?" links next to the harder places open their topic here.
 */
const P = 'product.student.help';
export const HELP_TOPICS = ['start', 'timetable', 'tasks', 'planner', 'focus', 'grades', 'library', 'review', 'notify', 'offline', 'trash', 'subscription', 'privacy'] as const;
export type HelpTopic = typeof HELP_TOPICS[number];

export function HelpPage({ topic }: { topic?: string }) {
  const { t } = useApp();
  const open = HELP_TOPICS.includes(topic as HelpTopic) ? topic : undefined;
  useEffect(() => {
    if (open) document.getElementById(`help-${open}`)?.scrollIntoView({ block: 'start' });
  }, [open]);
  return (
    <div className="st-page" data-testid="help-page">
      <PageHeader title={t(`${P}.title`)} description={t(`${P}.desc`)}
        actions={<a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href="#app/settings"><span className="ui-btn__label">{t(`${P}.back`)}</span></a>} />
      <div className="hp-list">
        {HELP_TOPICS.map((k) => (
          <details key={k} id={`help-${k}`} className="hp-item" open={open === k} data-topic={k}>
            <summary className="hp-item__q">{t(`${P}.t.${k}.q`)}</summary>
            <div className="hp-item__a">
              {t(`${P}.t.${k}.a`).split('\n').map((line, i) => <p key={i}>{line}</p>)}
            </div>
          </details>
        ))}
      </div>
      <p className="st-small st-muted">{t(`${P}.more`)} <a href="#support">{t(`${P}.support`)}</a></p>
    </div>
  );
}

/** The small "How?" link next to a harder place; opens its answer on the help page. */
export function HelpLink({ topic }: { topic: HelpTopic }) {
  const { t } = useApp();
  return <a className="hp-link" href={`#app/settings/help/${topic}`} data-testid={`help-${topic}`}>{t(`${P}.how`)}</a>;
}
