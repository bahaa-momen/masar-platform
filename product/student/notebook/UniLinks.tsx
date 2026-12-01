import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Button, Card, Modal, Select, TextField, useToast } from '../../../src/components/ui';
import { LINK_KINDS, deleteUniLink, loadUniLinks, saveUniLink, toAcademicError, type Course, type UniLink, type UniLinkKind } from '../courses/api';
import { checkLink } from './links';

/**
 * 14J — her university links in one place: the portal, the mail, the LMS (Moodle…), a drive, a meeting
 * room, a teacher's page — general, or under a course. Each opens in a new tab. Her own rows (staff never
 * see them). Texts: product.student.links.*
 */
const K = 'product.student.links';
const ICON: Record<UniLinkKind, string> = { portal: '🏛️', email: '✉️', lms: '🎓', drive: '📁', meet: '🎥', teacher: '👤', other: '🔗' };

type Form = { id: string | null; title: string; url: string; kind: UniLinkKind; courseId: string };

export function UniLinks({ courses, courseId = null, title }: { courses: Course[]; courseId?: string | null; title?: string }) {
  const { t } = useApp();
  const toast = useToast();
  const [links, setLinks] = useState<UniLink[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [errs, setErrs] = useState<{ title?: string; url?: string }>({});
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState<UniLink | null>(null);
  const read = useCallback(async () => { try { setLinks(await loadUniLinks()); } catch { setLinks((l) => l ?? []); } }, []);
  useEffect(() => { void read(); }, [read]);
  const shown = (links ?? []).filter((l) => (courseId ? l.courseId === courseId : true));
  const groups = courseId ? [{ id: courseId, name: '', items: shown }]
    : [{ id: '', name: t(`${K}.general`), items: shown.filter((l) => !l.courseId) },
      ...courses.filter((c) => shown.some((l) => l.courseId === c.id)).map((c) => ({ id: c.id, name: c.name, items: shown.filter((l) => l.courseId === c.id) }))];

  const save = async () => {
    if (!form || busy) return;
    const chk = checkLink(form.title, form.url);
    setErrs(chk.errors);
    if (!chk.url) return;
    setBusy(true);
    try {
      const pos = form.id ? (links?.find((l) => l.id === form.id)?.position ?? 0) : Math.min(999, (links?.length ?? 0));
      await saveUniLink(form.id, { title: form.title, url: chk.url, kind: form.kind, courseId: form.courseId || null, position: pos });
      setForm(null); toast.show(t(`${K}.saved`), 'success'); await read();
    } catch (e) { toast.show(t(`product.student.courses.errors.${toAcademicError(e).code}`), 'error'); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!del) return;
    try { await deleteUniLink(del.id); setDel(null); toast.show(t(`${K}.deleted`), 'success'); await read(); }
    catch (e) { toast.show(t(`product.student.courses.errors.${toAcademicError(e).code}`), 'error'); }
  };

  return (
    <Card title={title ?? t(`${K}.title`)} headingLevel={2} data-testid="uni-links" data-count={shown.length}
      actions={<Button size="sm" icon="plus" onClick={() => { setErrs({}); setForm({ id: null, title: '', url: '', kind: courseId ? 'lms' : 'portal', courseId: courseId ?? '' }); }} data-testid="links-add">{t(`${K}.add`)}</Button>}>
      {links === null ? <p className="st-small st-muted">{t(`${K}.loading`)}</p>
        : shown.length === 0 ? <p className="st-small st-muted" data-testid="links-empty">{t(courseId ? `${K}.emptyCourse` : `${K}.empty`)}</p>
        : groups.filter((g) => g.items.length).map((g) => (
          <div key={g.id || 'general'} className="ul-group">
            {g.name && <p className="ul-group__name st-small">{g.name}</p>}
            <ul className="ul-list">
              {g.items.map((l) => (
                <li key={l.id} className="ul-item" data-kind={l.kind}>
                  <a className="ul-link" href={l.url} target="_blank" rel="noopener noreferrer" data-testid="uni-link">
                    <span className="ul-link__icon" aria-hidden="true">{ICON[l.kind]}</span>
                    <span className="ul-link__text"><span className="ul-link__title" dir="auto">{l.title}</span><span className="ul-link__url st-small st-muted" dir="ltr">{hostOf(l.url)}</span></span>
                  </a>
                  <span className="ul-item__tools">
                    <Button size="sm" variant="ghost" icon="edit" aria-label={t(`${K}.edit`)} onClick={() => { setErrs({}); setForm({ id: l.id, title: l.title, url: l.url, kind: l.kind, courseId: l.courseId ?? '' }); }} data-testid="link-edit">{t(`${K}.edit`)}</Button>
                    <Button size="sm" variant="ghost" icon="trash" aria-label={t(`${K}.delete`)} onClick={() => setDel(l)} data-testid="link-delete">{t(`${K}.delete`)}</Button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      <Modal open={Boolean(form)} onClose={() => setForm(null)} title={t(form?.id ? `${K}.editTitle` : `${K}.addTitle`)}
        footer={<><Button onClick={() => setForm(null)}>{t(`${K}.cancel`)}</Button><Button variant="primary" loading={busy} onClick={() => { void save(); }} data-testid="link-save">{t(`${K}.save`)}</Button></>}>
        {form && (
          <div className="st-stack">
            <TextField name="link-title" label={t(`${K}.name`)} maxLength={80} value={form.title} error={errs.title ? t(`${K}.v.${errs.title}`) : undefined}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setForm({ ...form, title: e.currentTarget.value })} data-testid="link-title" />
            <TextField name="link-url" label={t(`${K}.url`)} dir="ltr" inputMode="url" maxLength={500} placeholder="https://" value={form.url} error={errs.url ? t(`${K}.v.${errs.url}`) : undefined}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setForm({ ...form, url: e.currentTarget.value })} data-testid="link-url" />
            <Select name="link-kind" label={t(`${K}.kind`)} value={form.kind} options={LINK_KINDS.map((k) => ({ value: k, label: `${ICON[k]} ${t(`${K}.kinds.${k}`)}` }))}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => setForm({ ...form, kind: e.currentTarget.value as UniLinkKind })} />
            {!courseId && <Select name="link-course" label={t(`${K}.course`)} value={form.courseId}
              options={[{ value: '', label: t(`${K}.general`) }, ...courses.filter((c) => !c.archivedAt).map((c) => ({ value: c.id, label: c.name }))]}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => setForm({ ...form, courseId: e.currentTarget.value })} />}
          </div>
        )}
      </Modal>
      <Modal open={Boolean(del)} onClose={() => setDel(null)} title={t(`${K}.deleteTitle`)}
        footer={<><Button onClick={() => setDel(null)}>{t(`${K}.cancel`)}</Button><Button variant="danger" onClick={() => { void remove(); }} data-testid="link-delete-confirm">{t(`${K}.delete`)}</Button></>}>
        <p>{t(`${K}.deleteDesc`, { name: del?.title ?? '' })}</p>
      </Modal>
    </Card>
  );
}

const hostOf = (u: string): string => { try { return new URL(u).host; } catch { return u; } };
