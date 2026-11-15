import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, TextField, useToast } from '../../src/components/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';
import { attachmentUrl, categoryName, errorOf, loadAttachments, loadCategories, saveCategory, type Attachment, type Category } from '../support/api';

/**
 * Phase 10C, product only. On a ticket: its category and the files the student attached (Q-81 a) —
 * a short-lived link on request, never stored. On the support page, for the owner: the ticket
 * categories (Q-82) — rename, hide (never delete: old tickets keep theirs), add.
 */
const S = 'product.admin.support';
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function TicketExtras({ ticketId }: { ticketId: string }) {
  const { t, settings } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [cat, setCat] = useState<string | null>(null);
  const [files, setFiles] = useState<Attachment[] | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [cats, tk, list] = await Promise.all([
          loadCategories(client),
          client.from('support_tickets').select('category_id').eq('id', ticketId).maybeSingle(),
          loadAttachments(client, ticketId),
        ]);
        if (!live) return;
        const c = cats.find((x: Category) => x.id === String((tk.data as { category_id?: string } | null)?.category_id ?? ''));
        setCat(categoryName(c, settings.language));
        setFiles(list);
      } catch {
        if (live) { setCat(''); setFiles([]); }
      }
    })();
    return () => { live = false; };
  }, [client, ticketId, settings.language]);
  const open = async (a: Attachment) => {
    try { window.open(await attachmentUrl(client, a), '_blank', 'noopener'); } catch { toast.show(t(`${S}.fileError`), 'error'); }
  };
  return (
    <div className="ad-stack" data-testid="ticket-extras">
      <p className="ad-small"><strong>{t(`${S}.category`)}</strong> <span data-testid="ticket-category">{cat ?? t(`${S}.loading`)}</span></p>
      <p className="ad-small"><strong>{t(`${S}.files`)}</strong></p>
      {files === null ? <p className="ad-small ad-muted">{t(`${S}.loading`)}</p>
        : !files.length ? <p className="ad-small ad-muted">{t(`${S}.noFiles`)}</p>
        : (
          <ul className="ad-stack" data-testid="ticket-files">
            {files.map((a) => (
              <li key={a.id}>
                <Button variant="ghost" size="sm" icon="download" onClick={() => void open(a)} data-testid="ticket-file"><bdi>{a.name}</bdi></Button>
                <span className="ad-small ad-muted" dir="ltr"> {kb(a.size)}</span>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

export function TicketCategories() {
  const { t } = useApp();
  const { can } = useAdmin();
  const { client } = useProductAuth();
  const toast = useToast();
  const [list, setList] = useState<Category[] | null>(null);
  const load = useCallback(async () => {
    try { setList(await loadCategories(client)); } catch { setList([]); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  if (!can('settings.manage')) return null;
  const save = async (c: Category | null, v: { nameAr: string; nameEn: string; active: boolean; position: number }) => {
    try {
      await saveCategory(client, { id: c?.id ?? null, ...v });
      toast.show(t(`${S}.catSaved`), 'success');
      await load();
      return null;
    } catch (e) {
      const [code, field] = errorOf(e);
      toast.show(t(code === 'invalid' && field === 'lastActive' ? `${S}.catLast` : code === 'limit' ? `${S}.catLimit` : 'admin.errors.invalid'), 'error');
      return field || code;
    }
  };
  const next = list ? Math.min(999, Math.max(-1, ...list.map((c) => c.position)) + 1) : 0;
  return (
    <Card title={t(`${S}.catTitle`)} headingLevel={2} data-testid="ticket-categories">
      <p className="ad-small ad-muted">{t(`${S}.catDesc`)}</p>
      {list === null ? <p className="ad-small ad-muted">{t(`${S}.loading`)}</p> : (
        <ul className="ad-stack">
          {list.map((c) => <li key={`${c.id}|${c.nameAr}|${c.nameEn}|${c.active}|${c.position}`}><CategoryRow c={c} onSave={(v) => save(c, v)} /></li>)}
          <li key={`new-${list.length}`}><CategoryRow c={null} position={next} onSave={(v) => save(null, v)} /></li>
        </ul>
      )}
    </Card>
  );
}

function CategoryRow({ c, position = 0, onSave }: { c: Category | null; position?: number; onSave: (v: { nameAr: string; nameEn: string; active: boolean; position: number }) => Promise<string | null> }) {
  const { t } = useApp();
  const [ar, setAr] = useState(c?.nameAr ?? '');
  const [en, setEn] = useState(c?.nameEn ?? '');
  const [active, setActive] = useState(c?.active ?? true);
  const [bad, setBad] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = c?.id ?? 'new';
  const submit = async () => {
    if (!ar.trim()) return setBad('nameAr');
    if (!en.trim()) return setBad('nameEn');
    setBusy(true);
    const r = await onSave({ nameAr: ar.trim(), nameEn: en.trim(), active, position: c?.position ?? position });
    setBusy(false);
    setBad(r);
  };
  return (
    <div className="ad-stack" data-testid={`category-${id}`}>
      {c ? <p className="ad-small"><strong>{c.nameAr}</strong> {!c.active && <Badge tone="neutral">{t(`${S}.catHidden`)}</Badge>}</p>
        : <p className="ad-small"><strong>{t(`${S}.catNew`)}</strong></p>}
      <div className="ad-grid">
        <TextField name="cat-ar" lang="ar" dir="rtl" label={t(`${S}.catAr`)} value={ar} maxLength={60} error={bad === 'nameAr' ? t(`${S}.catNameNeeded`) : undefined}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setAr(e.currentTarget.value)} />
        <TextField name="cat-en" lang="en" dir="ltr" label={t(`${S}.catEn`)} value={en} maxLength={60} error={bad === 'nameEn' ? t(`${S}.catNameNeeded`) : undefined}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setEn(e.currentTarget.value)} />
      </div>
      <Checkbox name="cat-active" label={t(`${S}.catActive`)} checked={active} onChange={(e: ChangeEvent<HTMLInputElement>) => setActive(e.currentTarget.checked)} />
      <div className="ad-actions"><Button variant={c ? 'secondary' : 'primary'} size="sm" onClick={() => void submit()} disabled={busy} data-testid="save-category">{t(c ? 'admin.common.save' : `${S}.catAdd`)}</Button></div>
    </div>
  );
}
