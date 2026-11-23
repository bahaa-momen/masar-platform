import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Button, Card, Modal } from '../../../src/components/ui';
import { EmptyState, ErrorState } from '../../../src/components/states';
import { formatDate, formatNumber, formatTime } from '../../../src/lib/format';
import { formatBytes } from '../../../src/features/app/when';
import { PageHeader } from '../../../src/features/app/common';
import { AcademicProvider, useAcademic } from '../courses/AcademicProvider';
import { listTrash, purgeTrash, restoreTrash, type TrashBatch } from '../courses/api';
import './trash.css';

/**
 * Phase 13A (Q-103, Q-134 a) — "deleted items" (#app/settings/trash). What she deleted waits here
 * 7 days: "restore" puts it back as it was (with what went along with it), "delete for ever" removes
 * it now (its stored files first). Expired batches are not shown; the page removes the ones that still
 * hold files (objects first), the server removes the others every day.
 */
const P = 'product.student.trash';

export function TrashPage() {
  return <AcademicProvider><TrashInner /></AcademicProvider>;
}

type Load = { s: 'loading' } | { s: 'ready'; list: TrashBatch[] } | { s: 'error' };

function TrashInner() {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const [load, setLoad] = useState<Load>({ s: 'loading' });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<TrashBatch | 'all' | null>(null);
  const [note, setNote] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const refresh = useCallback(async () => {
    try {
      const all = await listTrash();
      const now = Date.now();
      const expired = all.filter((b) => new Date(b.expiresAt).getTime() <= now);
      // expired batches with files: remove their objects, then the batch (quietly; retried next visit)
      for (const b of expired) if (b.filePaths.length) await purgeTrash(b).catch(() => {});
      if (alive.current) setLoad({ s: 'ready', list: all.filter((b) => new Date(b.expiresAt).getTime() > now) });
    } catch {
      if (alive.current) setLoad({ s: 'error' });
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const restore = async (b: TrashBatch) => {
    if (busy || writeReason) return;
    setBusy(b.id);
    setNote('');
    let skipped = 0;
    const code = await act(async () => { skipped = (await restoreTrash(b.id)).skipped; }, t(`${P}.toast.restored`));
    if (!code && skipped > 0 && alive.current) setNote(t(`${P}.skipped`, { n: formatNumber(skipped, fmt) }));
    if (alive.current) setBusy(null);
    await refresh();
  };
  const purge = async (list: TrashBatch[]) => {
    if (busy) return;
    setBusy('purge');
    await act(async () => { for (const b of list) await purgeTrash(b); }, t(`${P}.toast.purged`));
    if (alive.current) { setBusy(null); setConfirm(null); }
    await refresh();
  };

  const daysLeft = (b: TrashBatch) => Math.max(1, Math.ceil((new Date(b.expiresAt).getTime() - Date.now()) / 86400000));
  const list = load.s === 'ready' ? load.list : [];
  const target = confirm === 'all' ? list : confirm ? [confirm] : [];

  return (
    <div className="st-page" data-testid="trash-page">
      <PageHeader title={t(`${P}.title`)} description={t(`${P}.desc`)}
        actions={<a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href="#app/settings"><span className="ui-btn__label">{t(`${P}.back`)}</span></a>} />
      {load.s === 'loading' && <p className="st-muted" role="status">{t(`${P}.loading`)}</p>}
      {load.s === 'error' && <ErrorState title={t(`${P}.error`)} action={<Button onClick={() => { setLoad({ s: 'loading' }); void refresh(); }}>{t('product.pwa.offline.retry')}</Button>} />}
      {note && <p className="st-small" role="status" data-testid="trash-skipped">{note}</p>}
      {load.s === 'ready' && list.length === 0 && <EmptyState icon="trash" title={t(`${P}.empty`)} description={t(`${P}.emptyDesc`)} />}
      {load.s === 'ready' && list.length > 0 && (
        <Card title={t(`${P}.listTitle`, { n: formatNumber(list.length, fmt) })} headingLevel={2}
          actions={<Button size="sm" variant="danger" icon="trash" disabledReason={writeReason} onClick={() => setConfirm('all')} data-testid="trash-empty">{t(`${P}.emptyAll`)}</Button>}>
          <ul className="tr-list">
            {list.map((b) => (
              <li key={b.id} className="tr-item" data-batch={b.id} data-kind={b.kind}>
                <div className="tr-item__main">
                  <p className="tr-item__title">
                    <span className="tr-item__kind">{t(`${P}.kinds.${b.kind}`)}</span>
                    <span>{b.title || t(`${P}.untitled`)}</span>
                    {b.itemCount > 1 && <span className="st-muted"> {t(`${P}.more`, { n: formatNumber(b.itemCount - 1, fmt) })}</span>}
                  </p>
                  <p className="st-small st-muted">
                    {t(`${P}.deletedAt`, { date: `${formatDate(new Date(b.deletedAt), fmt, 'short')} ${formatTime(new Date(b.deletedAt), fmt)}` })}
                    {' · '}{t(`${P}.daysLeft`, { n: formatNumber(daysLeft(b), fmt) })}
                    {b.rowCount > b.itemCount && <> · {t(`${P}.withRelated`, { n: formatNumber(b.rowCount - b.itemCount, fmt) })}</>}
                    {b.fileBytes > 0 && <> · {formatBytes(b.fileBytes, fmt, t)}</>}
                  </p>
                </div>
                <div className="tr-item__actions">
                  <Button size="sm" icon="arrowBack" loading={busy === b.id} disabledReason={writeReason} onClick={() => { void restore(b); }} data-testid="trash-restore">{t(`${P}.restore`)}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirm(b)} data-testid="trash-purge">{t(`${P}.purge`)}</Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Modal open={confirm !== null} onClose={() => setConfirm(null)} title={t(confirm === 'all' ? `${P}.confirmAllTitle` : `${P}.confirmTitle`)}
        footer={<>
          <Button onClick={() => setConfirm(null)}>{t(`${P}.cancel`)}</Button>
          <Button variant="danger" icon="trash" loading={busy === 'purge'} onClick={() => { void purge(target); }} data-testid="trash-purge-confirm">{t(`${P}.purgeNow`)}</Button>
        </>}>
        <p>{t(confirm === 'all' ? `${P}.confirmAllDesc` : `${P}.confirmDesc`, { n: formatNumber(target.length, fmt) })}</p>
      </Modal>
    </div>
  );
}

