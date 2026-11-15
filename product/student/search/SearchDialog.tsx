import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Button, Modal, Select, TextField } from '../../../src/components/ui';
import { Icon, type IconName } from '../../../src/components/icons/Icon';
import { formatNumber } from '../../../src/lib/format';
import { loadAcademic, loadQuickNotes, type LibFile } from '../courses/api';
import { ContentHits } from '../library/content';
import { SEARCH_KINDS, buildIndex, countByKind, searchIndex, type SearchEntry, type SearchKind } from './model';
import './search.css';

/** Texts: product.student.search.* */
const S = 'product.student.search';
const ICON: Record<SearchKind, IconName> = {
  course: 'book', lecture: 'layers', task: 'tasks', exam: 'flag', event: 'calendar', file: 'folder', deck: 'cards', card: 'cards', question: 'help', public: 'globe', note: 'edit',
};

/**
 * Phase 8B — the global search (§23; Q-60 a): the top-bar button or Ctrl+K. Each time it opens it
 * reads the student's records with her own session (so it can only find what she may see), then
 * searches them in the browser as she types.
 */
export function SearchButton() {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true); } };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  return (
    <>
      <button type="button" className="st-search-btn" onClick={() => setOpen(true)} aria-keyshortcuts="Control+K" data-testid="search-open">
        <Icon name="search" size={18} />
        <span className="st-search-btn__label">{t(`${S}.open`)}</span>
        <kbd className="st-search-btn__kbd" dir="ltr">Ctrl K</kbd>
      </button>
      <SearchDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; index: SearchEntry[]; files: LibFile[] };

function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, fmt } = useApp();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<SearchKind | 'all'>('all');
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const read = useCallback(async () => {
    setLoad({ status: 'loading' });
    try {
      const [data, notes] = await Promise.all([loadAcademic(), loadQuickNotes()]);
      setLoad({ status: 'ready', index: buildIndex(data, notes), files: data.files });
    } catch { setLoad({ status: 'error' }); }
  }, []);
  useEffect(() => { if (open) void read(); }, [open, read]);
  const index = load.status === 'ready' ? load.index : [];
  const results = useMemo(() => searchIndex(index, q, kind), [index, q, kind]);
  const counts = useMemo(() => countByKind(index, q), [index, q]);
  const n = (v: number) => formatNumber(v, fmt);
  const name = (e: SearchEntry) => e.title || (e.kind === 'lecture' && e.number ? t(`${S}.lectureN`, { course: e.courseName, n: n(e.number) }) : e.courseName || t(`${S}.untitled`));
  const total = SEARCH_KINDS.reduce((s, k) => s + counts[k], 0);
  return (
    <Modal open={open} onClose={onClose} title={t(`${S}.title`)} initialFocus="input[name=search-q]">
      <div className="st-stack" data-testid="search-dialog" data-state={load.status}>
        <div className="sr-bar">
          <TextField name="search-q" type="search" label={t(`${S}.label`)} hint={t(`${S}.hint`)} value={q} autoComplete="off"
            onChange={(ev: ChangeEvent<HTMLInputElement>) => setQ(ev.target.value)} />
          <Select name="search-kind" label={t(`${S}.kind`)} value={kind} onChange={(ev: ChangeEvent<HTMLSelectElement>) => setKind(ev.target.value as SearchKind | 'all')}
            options={[{ value: 'all', label: `${t(`${S}.kinds.all`)}${q.trim() ? ` (${n(total)})` : ''}` },
              ...SEARCH_KINDS.map((k) => ({ value: k, label: `${t(`${S}.kinds.${k}`)}${q.trim() ? ` (${n(counts[k])})` : ''}` }))]} />
        </div>
        {load.status === 'loading' && <p className="st-small st-muted" aria-busy="true">{t(`${S}.loading`)}</p>}
        {load.status === 'error' && <div role="alert" className="st-stack"><p className="st-small">{t(`${S}.loadError`)}</p><div><Button size="sm" onClick={() => { void read(); }}>{t(`${S}.retry`)}</Button></div></div>}
        {load.status === 'ready' && (q.trim()
          ? results.length || (kind === 'all' || kind === 'file')
            ? (
              <>
                {results.length > 0 && <>
                <p className="st-small st-muted" role="status" data-testid="search-count" data-count={results.length}>{t(`${S}.found`, { n: n(results.length) })}</p>
                <ul className="sr-list" data-testid="search-results">
                  {results.map((e) => (
                    <li key={`${e.kind}:${e.id}`} data-result={e.id} data-kind={e.kind}>
                      <a className="sr-item" href={e.href} onClick={onClose}>
                        <span className="sr-item__icon" aria-hidden="true"><Icon name={ICON[e.kind]} size={18} /></span>
                        <span className="sr-item__main">
                          <span className="sr-item__title"><bdi>{name(e)}</bdi></span>
                          <span className="sr-item__sub st-small st-muted">{t(`${S}.kinds.${e.kind}`)}{e.sub ? <> · <bdi>{e.sub}</bdi></> : null}</span>
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
                </>}
                {results.length === 0 && <p className="st-small st-muted" role="status" data-testid="search-empty">{t(`${S}.none`)}</p>}
                {/* Phase 9A (Q-60 b): pages inside her files */}
                {(kind === 'all' || kind === 'file') && <ContentHits q={q} files={load.files} headingLevel={3} onOpen={onClose} />}
              </>
            )
            : <p className="st-small st-muted" role="status" data-testid="search-empty">{t(`${S}.none`)}</p>
          : <p className="st-small st-muted">{t(`${S}.start`)}</p>)}
      </div>
    </Modal>
  );
}
