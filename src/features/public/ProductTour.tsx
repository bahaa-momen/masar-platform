import { useApp } from '../../i18n/I18nProvider';
import { Badge, Card, Progress, Stat, Tabs } from '../../components/ui';
import { Icon } from '../../components/icons/Icon';
import { formatInteger, formatNumber, formatPercent } from '../../lib/format';

/** Illustrative snapshots built from the real components with clearly labelled demo data. */
export function ProductTour() {
  const { t, fmt } = useApp();
  const demo = <Badge tone="gold"><Icon name="info" size={13} /> {t('public.tour.demo')}</Badge>;
  const tasks: Array<[string, string, 'danger' | 'warning' | 'brand']> = [
    ['task1', t('public.tour.today'), 'warning'],
    ['task2', t('public.tour.tomorrow'), 'brand'],
    ['task3', t('public.tour.inDays', { n: formatInteger(2, fmt) }), 'brand'],
  ];
  const today = (
    <div className="pub-tour__panel">
      {demo}
      <div className="pub-tour__priority">
        <span className="pub-tour__label">{t('public.tour.priority')}</span>
        <strong>{t('public.tour.priorityTitle')}</strong>
        <span>{t('public.tour.priorityWhy')}</span>
      </div>
      <ul className="pub-tour__tasks">
        {tasks.map(([k, when, tone]) => (
          <li key={k}><span className="pub-tour__check" aria-hidden="true" /><span className="pub-tour__task">{t(`public.tour.${k}`)}</span><Badge tone={tone}>{when}</Badge></li>
        ))}
      </ul>
    </div>
  );
  const exams = (
    <div className="pub-tour__panel">
      {demo}
      <div className="pub-tour__grid">
        {([['exam1', 5, 0.43], ['exam2', 3, 0.33]] as const).map(([k, days, r]) => (
          <Card key={k} accentColor="gold">
            <div className="pub-tour__exam">
              <span className="pub-tour__days num">{formatInteger(days, fmt)}</span>
              <span className="pub-muted">{t('public.tour.daysLeft')}</span>
            </div>
            <p className="pub-tour__exam-title">{t(`public.tour.${k}`)}</p>
            <Progress label={t('public.tour.readiness')} value={r * 100} valueText={formatPercent(r, fmt)} tone="gold" />
          </Card>
        ))}
      </div>
    </div>
  );
  const grades = (
    <div className="pub-tour__panel">
      <div className="pub-row">{demo}<Badge tone="warning">{t('public.tour.unofficial')}</Badge></div>
      <div className="pub-tour__grid">
        <Card><Stat label={t('public.tour.gpa')} value={formatNumber(3.43, fmt, 2)} explanation={t('public.tour.gpax')} /></Card>
        <Card><Stat label={t('public.tour.need')} value={formatPercent(0.78, fmt)} explanation={t('public.tour.needx')} /></Card>
      </div>
    </div>
  );
  return (
    <Tabs label={t('public.tour.tabsLabel')} items={[
      { id: 'today', label: t('public.tour.t1'), content: today },
      { id: 'exams', label: t('public.tour.t2'), content: exams },
      { id: 'grades', label: t('public.tour.t3'), content: grades },
    ]} />
  );
}
