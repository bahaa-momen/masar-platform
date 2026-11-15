import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Button, Card, Progress, useToast } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber } from '../../../src/lib/format';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { loadFileTexts, searchFileTexts, type ContentHit, type FileTextInfo, type LibFile } from '../courses/api';
import { contentQueryOk, extractorOf, indexState, snippet } from './text';
import { TEXT_EVENT, indexStored } from './textIndex';
import '../search/search.css';

/** Texts: product.student.library.text.* and product.student.library.content.* */
const TX = 'product.student.library.text';
const CT = 'product.student.library.content';

/** Her files' text records, refreshed whenever a text is stored (TEXT_EVENT). */
export function useFileTexts(): { texts: FileTextInfo[] | null; error: boolean; reload: () => void } {
  const [texts, setTexts] = useState<FileTextInfo[] | null>(null);
  const [error, setError] = useState(false);
  const reload = useCallback(() => {
    loadFileTexts().then((x) => { setTexts(x); setError(false); }).catch(() => setError(true));
  }, []);
  useEffect(() => {
    reload();
    window.addEventListener(TEXT_EVENT, reload);
    return () => window.removeEventListener(TEXT_EVENT, reload);
  }, [reload]);
  return { texts, error, reload };
}

/**
 * Phase 9A (Q-69 a): how many of her files can be searched by content, and a button that reads the
 * ones not read yet (or that failed), one at a time, in her browser.
 */
export function TextIndexCard({ files }: { files: LibFile[] }) {
  const { t, fmt } = useApp();
  const { writeReason } = useAcademic();
  const toast = useToast();
  const { texts, error, reload } = useFileTexts();
  const [run, setRun] = useState<{ done: number; total: number } | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const st = useMemo(() => indexState(files, texts ?? []), [files, texts]);
  const n = (v: number) => formatNumber(v, fmt);
  useEffect(() => () => ctrl.current?.abort(), []);
  if (!st.readable.length) return null;
  const todo = [...st.pending, ...st.failed];
  const start = async () => {
    if (run || writeReason || !todo.length) return;
    const c = new AbortController();
    ctrl.current = c;
    setRun({ done: 0, total: todo.length });
    let i = 0;
    for (const f of todo) {
      if (c.signal.aborted) break;
      try { await indexStored(f, c.signal); } catch { /* counted as not read: it stays in the list */ }
      i += 1;
      setRun({ done: i, total: todo.length });
    }
    ctrl.current = null;
    setRun(null);
    reload();
    if (!c.signal.aborted) toast.show(t(`${TX}.doneToast`), 'success');
  };
  return (
    <Card title={t(`${TX}.title`)} headingLevel={2} data-testid="text-index" data-readable={st.readable.length} data-ok={st.ok.length}
      data-pending={st.pending.length} data-empty={st.empty.length} data-failed={st.failed.length} data-loaded={texts !== null}>
      <p className="st-small">{t(`${TX}.desc`)}</p>
      {texts === null && !error && <p className="st-small st-muted" role="status">{t(`${TX}.loading`)}</p>}
      {error && <p className="st-small lb-error" role="alert">{t(`${TX}.loadError`)}</p>}
      {texts !== null && (
        <p className="st-small" data-testid="text-index-line">
          {t(`${TX}.line`, { ok: n(st.ok.length), total: n(st.readable.length) })}
          {st.pending.length > 0 && <> · {t(`${TX}.pending`, { n: n(st.pending.length) })}</>}
          {st.failed.length > 0 && <> · {t(`${TX}.failed`, { n: n(st.failed.length) })}</>}
        </p>
      )}
      {run && <Progress value={run.total ? Math.round((run.done / run.total) * 100) : 0} label={t(`${TX}.progressLabel`)} valueText={t(`${TX}.progress`, { done: n(run.done), total: n(run.total) })} />}
      {texts !== null && (todo.length > 0 || run) && (
        <div className="lb-suggest">
          {!run && <Button size="sm" icon="search" onClick={() => { void start(); }} disabledReason={writeReason} data-testid="text-index-run">{t(`${TX}.run`, { n: n(todo.length) })}</Button>}
          {run && <Button size="sm" onClick={() => ctrl.current?.abort()} data-testid="text-index-cancel">{t(`${TX}.cancel`)}</Button>}
        </div>
      )}
      {st.empty.length > 0 && (
        <details className="lb-tree" data-testid="text-index-empty">
          <summary className="st-small">{t(`${TX}.emptyTitle`, { n: n(st.empty.length) })}</summary>
          <p className="st-small st-muted">{t(`${TX}.emptyDesc`)}</p>
          <ul className="lb-tree__files">{st.empty.slice(0, 30).map((f) => <li key={f.id} className="st-small"><bdi>{f.name}</bdi></li>)}</ul>
        </details>
      )}
      <p className="st-small st-muted">{t(`${TX}.privacy`)}</p>
    </Card>
  );
}

type HitsState = { status: 'idle' } | { status: 'short' } | { status: 'loading' } | { status: 'error' } | { status: 'ready'; hits: ContentHit[] };

/**
 * Phase 9A — pages of her files where every word of `q` is found (the database decides what she
 * may read). Waits 350 ms after the last key; nothing below 3 letters.
 */
export function ContentHits({ q, files, headingLevel = 2, onOpen }: { q: string; files: LibFile[]; headingLevel?: 2 | 3; onOpen?: () => void }) {
  const { t, fmt } = useApp();
  const [state, setState] = useState<HitsState>({ status: 'idle' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const v = q.trim();
    if (!v) { setState({ status: 'idle' }); return; }
    if (!contentQueryOk(v)) { setState({ status: 'short' }); return; }
    let live = true;
    setState({ status: 'loading' });
    const h = window.setTimeout(() => {
      searchFileTexts(v).then((hits) => { if (live) setState({ status: 'ready', hits }); }).catch(() => { if (live) setState({ status: 'error' }); });
    }, 350);
    return () => { live = false; window.clearTimeout(h); };
  }, [q, tick]);
  if (state.status === 'idle') return null;
  const H = headingLevel === 2 ? 'h2' : 'h3';
  const byId = new Map(files.map((f) => [f.id, f]));
  const hits = state.status === 'ready' ? state.hits.filter((h) => byId.has(h.fileId)) : [];
  const n = (v: number) => formatNumber(v, fmt);
  return (
    <section className="st-stack" aria-labelledby="content-hits-h" data-testid="content-hits" data-state={state.status} data-count={hits.length}>
      <H id="content-hits-h" className="st-section__title">{t(`${CT}.title`)}</H>
      {state.status === 'short' && <p className="st-small st-muted">{t(`${CT}.short`)}</p>}
      {state.status === 'loading' && <p className="st-small st-muted" aria-busy="true">{t(`${CT}.loading`)}</p>}
      {state.status === 'error' && <div role="alert" className="st-stack"><p className="st-small">{t(`${CT}.error`)}</p><div><Button size="sm" onClick={() => setTick((x) => x + 1)}>{t(`${CT}.retry`)}</Button></div></div>}
      {state.status === 'ready' && (hits.length ? (
        <>
          <p className="st-small st-muted" role="status">{t(`${CT}.count`, { n: n(hits.length) })}</p>
          <ul className="sr-list lb-hits" data-testid="content-hit-list">
            {hits.map((h) => {
              const f = byId.get(h.fileId) as LibFile;
              const ex = extractorOf(f.mimeType);
              const where = ex === 'pdf' ? t(`${CT}.page`, { n: n(h.page) }) : ex === 'pptx' ? t(`${CT}.slide`, { n: n(h.page) }) : '';
              const sn = snippet(h.body, q);
              return (
                <li key={`${h.fileId}:${h.page}`} data-hit-file={h.fileId} data-hit-page={h.page}>
                  <a className="sr-item" href={appHref('library', 'file', h.fileId, String(h.page))} onClick={onOpen}>
                    <span className="sr-item__icon" aria-hidden="true"><Icon name="search" size={18} /></span>
                    <span className="sr-item__main">
                      <span className="sr-item__title"><bdi>{f.name}</bdi>{where ? <span className="st-small st-muted"> · {where}</span> : null}</span>
                      <span className="sr-item__sub st-small st-muted lb-hit" dir="auto">{sn.before}{sn.match && <mark>{sn.match}</mark>}{sn.after}</span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      ) : <p className="st-small st-muted" role="status" data-testid="content-none">{t(`${CT}.none`)}</p>)}
    </section>
  );
}
