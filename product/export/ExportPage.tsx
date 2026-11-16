import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Card, Progress } from '../../src/components/ui';
import { Icon } from '../../src/components/icons/Icon';
import { formatNumber } from '../../src/lib/format';
import { formatBytes } from '../../src/features/app/when';
import { PageHeader } from '../../src/features/app/common';
import { browserClient } from '../supabase/client';
import { useOnline } from '../pwa/pwa';
import { bundleJson, dataZip, ExportFailure, fileParts, loadBundle, loadPlan, partZip, saveBlob, type Bundle, type ExportError, type FilePart, type Plan } from './api';
import { dayStamp } from './format';
import './export.css';

/**
 * Phase 11C — "export my data" (#app/settings/export). Two separate things, said separately (§45):
 *  1. the data: one JSON file with everything, and one CSV per kind — file DETAILS only;
 *  2. the files themselves: the library's files as ZIP parts of at most 300 MB (Q-93 a).
 * Allowed while the content is readable (active, or the 72 read-only hours — Q-92 a); the server decides.
 */
type Load = { s: 'loading' } | { s: 'ready'; plan: Plan } | { s: 'error'; kind: ExportError };
type Prep = { s: 'idle' } | { s: 'busy'; done: number; total: number } | { s: 'ready'; bundle: Bundle; parts: FilePart[] } | { s: 'error'; kind: ExportError };
type PartState = { s: 'idle' } | { s: 'busy'; done: number; total: number } | { s: 'done'; missing: string[] } | { s: 'error' };

export function ExportPage() {
  const { t, fmt } = useApp();
  const online = useOnline();
  const [load, setLoad] = useState<Load>({ s: 'loading' });
  const [prep, setPrep] = useState<Prep>({ s: 'idle' });
  const [partStates, setPartStates] = useState<Record<number, PartState>>({});
  const [attempt, setAttempt] = useState(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    let on = true;
    setLoad({ s: 'loading' });
    loadPlan(browserClient()).then((plan) => { if (on) setLoad({ s: 'ready', plan }); })
      .catch((e) => { if (on) setLoad({ s: 'error', kind: e instanceof ExportFailure ? e.kind : 'network' }); });
    return () => { on = false; };
  }, [attempt]);

  const n = (v: number) => formatNumber(v, fmt);
  const texts = { readme: t('product.export.readme'), missingTitle: t('product.export.missingTitle') };
  const stamp = dayStamp(new Date());

  const prepare = async (plan: Plan) => {
    setPrep({ s: 'busy', done: 0, total: plan.tables.length + 1 });
    try {
      const bundle = await loadBundle(browserClient(), plan, (done, total) => { if (alive.current) setPrep({ s: 'busy', done, total }); });
      if (alive.current) { setPartStates({}); setPrep({ s: 'ready', bundle, parts: fileParts(bundle.tables) }); }
    } catch (e) {
      if (alive.current) setPrep({ s: 'error', kind: e instanceof ExportFailure ? e.kind : 'network' });
    }
  };

  const savePart = async (part: FilePart, count: number) => {
    const set = (v: PartState) => { if (alive.current) setPartStates((p) => ({ ...p, [part.index]: v })); };
    set({ s: 'busy', done: 0, total: part.files.length });
    try {
      const { zip, missing } = await partZip(browserClient(), part, texts, (done, total) => set({ s: 'busy', done, total }));
      saveBlob(zip, count > 1 ? `my-files-${stamp}-part-${part.index}-of-${count}.zip` : `my-files-${stamp}.zip`);
      set({ s: 'done', missing });
    } catch { set({ s: 'error' }); }
  };

  const errorText = (kind: ExportError) => t(`product.export.error.${kind}`);

  return (
    <div className="st-page" data-testid="export-page">
      <PageHeader title={t('product.export.title')} description={t('product.export.desc')}
        actions={<a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href="#app/settings"><span className="ui-btn__label">{t('product.export.back')}</span></a>} />
      {load.s === 'loading' && <p className="st-muted" role="status">{t('product.export.loading')}</p>}
      {load.s === 'error' && (
        <Card title={t('product.export.error.title')} headingLevel={2}>
          <div className="st-stack">
            <p role="alert" data-testid="export-error">{errorText(load.kind)}</p>
            {load.kind === 'network' && <div><Button onClick={() => setAttempt((a) => a + 1)}>{t('product.pwa.offline.retry')}</Button></div>}
          </div>
        </Card>
      )}
      {load.s === 'ready' && !load.plan.allowed && (
        <Card title={t('product.export.closedTitle')} headingLevel={2}>
          <p data-testid="export-closed">{t('product.export.closed')}</p>
        </Card>
      )}
      {load.s === 'ready' && load.plan.allowed && (() => {
        const plan = load.plan;
        const withRows = plan.tables.filter((x) => x.rows > 0);
        const total = withRows.reduce((s, x) => s + x.rows, 0);
        return (
          <div className="st-stack">
            <Card title={t('product.export.dataTitle')} headingLevel={2}>
              <div className="st-stack">
                <p>{t('product.export.dataDesc')}</p>
                <p className="st-small st-muted" data-testid="export-summary">{t('product.export.summary', { kinds: n(withRows.length), rows: n(total) })}</p>
                {!online && <p className="st-small" role="status"><Icon name="alert" size={14} /> {t('product.export.needsOnline')}</p>}
                {prep.s !== 'ready' && (
                  <div><Button variant="primary" icon="download" loading={prep.s === 'busy'} disabled={!online} onClick={() => prepare(plan)} data-testid="export-prepare">{t('product.export.prepare')}</Button></div>
                )}
                {prep.s === 'busy' && <Progress value={Math.round((prep.done / prep.total) * 100)} label={t('product.export.preparing')} valueText={t('product.export.step', { done: n(prep.done), total: n(prep.total) })} />}
                {prep.s === 'error' && <p role="alert" data-testid="export-error">{errorText(prep.kind)}</p>}
                {prep.s === 'ready' && (
                  <>
                    <p className="exp-ok" role="status" data-testid="export-ready"><Icon name="check" size={16} /> {t('product.export.ready')}</p>
                    <div className="exp-row">
                      <Button variant="primary" icon="download" data-testid="export-zip"
                        onClick={async () => saveBlob(await dataZip(prep.bundle, texts), `my-data-${stamp}.zip`)}>{t('product.export.saveZip')}</Button>
                      <Button icon="download" data-testid="export-json"
                        onClick={() => saveBlob(new Blob([bundleJson(prep.bundle)], { type: 'application/json' }), `my-data-${stamp}.json`)}>{t('product.export.saveJson')}</Button>
                    </div>
                    <p className="st-small st-muted">{t('product.export.formats')}</p>
                  </>
                )}
              </div>
            </Card>
            <Card title={t('product.export.filesTitle')} headingLevel={2}>
              <div className="st-stack">
                <p>{t('product.export.filesDesc')}</p>
                {prep.s !== 'ready' && <p className="st-small st-muted">{t('product.export.filesFirst')}</p>}
                {prep.s === 'ready' && prep.parts.length === 0 && <p className="st-small st-muted" data-testid="export-nofiles">{t('product.export.noFiles')}</p>}
                {prep.s === 'ready' && prep.parts.length > 0 && (
                  <>
                    <ul className="exp-parts" data-testid="export-parts">
                      {prep.parts.map((p) => {
                        const st = partStates[p.index] ?? { s: 'idle' };
                        return (
                          <li key={p.index} className="st-stack" data-testid="export-part">
                            <div className="exp-row exp-row--apart">
                              <span>{t('product.export.part', { i: n(p.index), of: n(prep.parts.length), files: n(p.files.length), size: formatBytes(p.bytes, fmt, t) })}</span>
                              <Button size="sm" icon="download" loading={st.s === 'busy'} disabled={!online} onClick={() => savePart(p, prep.parts.length)} data-testid="export-part-save">{t('product.export.savePart')}</Button>
                            </div>
                            {st.s === 'busy' && <Progress value={Math.round((st.done / st.total) * 100)} label={t('product.export.fetching')} valueText={t('product.export.step', { done: n(st.done), total: n(st.total) })} />}
                            {st.s === 'done' && st.missing.length === 0 && <p className="st-small" role="status">{t('product.export.partDone')}</p>}
                            {st.s === 'done' && st.missing.length > 0 && <p className="st-small" role="alert">{t('product.export.partMissing', { n: n(st.missing.length) })}</p>}
                            {st.s === 'error' && <p className="st-small" role="alert">{t('product.export.error.network')}</p>}
                          </li>
                        );
                      })}
                    </ul>
                    <p className="st-small st-muted">{t('product.export.filesNote')}</p>
                  </>
                )}
              </div>
            </Card>
            <Card title={t('product.export.aboutTitle')} headingLevel={2}>
              <ul className="exp-list st-small">
                {(['own', 'when', 'notIn', 'keep'] as const).map((k) => <li key={k}>{t(`product.export.about.${k}`)}</li>)}
              </ul>
            </Card>
          </div>
        );
      })()}
    </div>
  );
}
