import { useEffect, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, IconButton, Modal, Select, TextField, useToast } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { Icon, type IconName } from '../../../src/components/icons/Icon';
import { formatDate, localeTag } from '../../../src/lib/format';
import { useAcademic } from '../courses/AcademicProvider';
import { AcademicError, publicLink, publicText, savePublic, toAcademicError, unsavePublic, type AcademicData } from '../courses/api';
import {
  EMPTY_PUBLIC_QUERY, courseLabel, formatBytes, kindOf, previewOf, publicFacets, savedItems, searchPublic,
  type FileKind, type PublicItem, type PublicQuery, type PublicSort,
} from '../../library/shared';

/** Texts: product.student.library.pub.* */
const PB = 'product.student.library.pub';
const KINDS: FileKind[] = ['pdf', 'image', 'doc', 'slides', 'sheet', 'text', 'audio', 'video'];
const KIND_ICON_PUBLIC: Record<FileKind, IconName> = { pdf: 'book', image: 'eye', doc: 'edit', slides: 'grid', sheet: 'chart', text: 'log', audio: 'play', video: 'play' };

/** Download a public item under its file name, through a 5-minute signed link. */
function usePublicDownload() {
  const { t } = useApp();
  const toast = useToast();
  return async (i: PublicItem) => {
    try {
      const url = await publicLink(i, true);
      const a = document.createElement('a');
      a.href = url; a.rel = 'noopener'; a.download = i.fileName;
      document.body.append(a); a.click(); a.remove();
    } catch (e) { toast.show(t(`product.student.courses.errors.${toAcademicError(e).code}`), 'error'); }
  };
}

/** Q-40 (a) for the public library: PDF, images, audio, video and text inside the site. */
export function PublicPreviewDialog({ item, onClose }: { item: PublicItem | null; onClose: () => void }) {
  const { t } = useApp();
  const download = usePublicDownload();
  const kind = item ? previewOf(item.mimeType) : null;
  const [url, setUrl] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null); setText(null); setErr(null);
    if (!item || !kind) return;
    let live = true;
    (kind === 'text' ? publicText(item).then((b) => { if (live) setText(b); }) : publicLink(item, false).then((u) => { if (live) setUrl(u); }))
      .catch((e: unknown) => { if (live) setErr(t(`product.student.courses.errors.${(e instanceof AcademicError ? e : toAcademicError(e)).code}`)); });
    return () => { live = false; };
  }, [item, kind, t]);
  return (
    <Modal open={!!item} onClose={onClose} title={item?.title ?? ''}
      footer={<>
        <Button onClick={onClose}>{t('product.student.library.close')}</Button>
        {item && <Button variant="primary" icon="download" onClick={() => { void download(item); }} data-testid="pub-preview-download">{t('product.student.library.download')}</Button>}
      </>}>
      <div className="lb-preview" data-testid="pub-preview" data-kind={kind ?? 'none'}>
        {item && <p className="st-small st-muted">{t(`${PB}.source`)}{item.author ? ` · ${t(`${PB}.author`, { name: item.author })}` : ''}</p>}
        {!kind && <p>{t('product.student.library.noPreview')}</p>}
        {err && <p className="lb-error" role="alert">{err}</p>}
        {kind && !err && !url && text === null && <p className="st-muted" role="status">{t('product.student.library.loading')}</p>}
        {url && kind === 'pdf' && <iframe src={url} title={item?.title ?? ''} className="lb-preview__frame" data-testid="pub-preview-pdf" />}
        {url && kind === 'image' && <img src={url} alt={item?.title ?? ''} className="lb-preview__img" />}
        {url && kind === 'audio' && <audio src={url} controls className="lb-preview__media" />}
        {url && kind === 'video' && <video src={url} controls className="lb-preview__media" />}
        {text !== null && <pre className="lb-preview__text" dir="auto" data-testid="pub-preview-text">{text}</pre>}
      </div>
    </Modal>
  );
}

/** "Add to my library" / "In my library" (Q-45 a): a shortcut, not a copy. */
function SaveButton({ item, data }: { item: PublicItem; data: AcademicData }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const save = data.publicSaves.find((s) => s.itemId === item.id);
  return save
    ? <Button size="sm" icon="check" onClick={() => { void act(() => unsavePublic(save.id), t(`${PB}.removed`)); }} disabledReason={writeReason} aria-pressed="true" data-testid="pub-unsave">{t(`${PB}.saved`)}</Button>
    : <Button size="sm" icon="plus" onClick={() => { void act(() => savePublic(item.id), t(`${PB}.added`)); }} disabledReason={writeReason} aria-pressed="false" data-testid="pub-save">{t(`${PB}.save`)}</Button>;
}

/** One public item in a list. */
export function PublicRow({ item, data, onOpen }: { item: PublicItem; data: AcademicData; onOpen: (i: PublicItem) => void }) {
  const { t, fmt } = useApp();
  const download = usePublicDownload();
  const k = kindOf(item.mimeType);
  const where = [item.university, item.specialization, courseLabel(item)].filter(Boolean).join(' · ');
  return (
    <li className="lb-row" data-pub={item.id}>
      <Icon name={KIND_ICON_PUBLIC[k]} size={20} />
      <button type="button" className="lb-row__name lb-row__open" onClick={() => onOpen(item)} data-testid="pub-open"><bdi>{item.title}</bdi></button>
      <span className="lb-row__meta st-small st-muted">
        {where && <><bdi>{where}</bdi> · </>}
        {t(`product.student.library.kind.${k}`)} · <span dir="ltr">{formatBytes(item.sizeBytes, localeTag(fmt.lang, fmt.numerals))}</span>
        {item.publishedAt && <> · {formatDate(new Date(item.publishedAt), fmt, 'short')}</>}
        <> · <Badge tone="brand">{t(`${PB}.source`)}</Badge></>
        {item.author && <> · {t(`${PB}.author`, { name: item.author })}</>}
        {item.tags.length > 0 && <span className="lb-tags">{item.tags.map((x) => <Badge key={x} tone="neutral"><bdi>{x}</bdi></Badge>)}</span>}
      </span>
      {item.description && <p className="lb-row__desc st-small"><bdi>{item.description}</bdi></p>}
      <span className="lb-row__actions">
        <IconButton icon="download" size="sm" label={t('product.student.library.download')} onClick={() => { void download(item); }} data-testid="pub-download" />
        <SaveButton item={item} data={data} />
      </span>
    </li>
  );
}

/** The "Public library" tab: browse university → specialization → course, search, filter, preview, download, save. */
export function PublicView({ data }: { data: AcademicData }) {
  const { t } = useApp();
  const [q, setQ] = useState<PublicQuery>(EMPTY_PUBLIC_QUERY);
  const [open, setOpen] = useState<PublicItem | null>(null);
  const facets = useMemo(() => publicFacets(data.publicItems, q), [data.publicItems, q]);
  const list = useMemo(() => searchPublic(data.publicItems, q), [data.publicItems, q]);
  const label = (v: string) => (v === '' ? t(`${PB}.general`) : v);
  const set = (p: Partial<PublicQuery>) => setQ((x) => ({ ...x, ...p }));
  const active = q.text.trim() || q.university || q.specialization || q.course || q.kind;
  return (
    <section className="st-stack" aria-labelledby="pub-h" data-testid="public-library">
      <h2 id="pub-h" className="st-section__title">{t(`${PB}.title`)}</h2>
      <p className="st-small st-muted">{t(`${PB}.desc`)}</p>
      {data.publicItems.length === 0 ? <EmptyState title={t(`${PB}.empty`)} description={t(`${PB}.emptyDesc`)} /> : <>
        <Card title={t(`${PB}.browse`)} headingLevel={3}>
          <div className="lb-search">
            <TextField name="pub-q" type="search" label={t(`${PB}.search`)} hint={t(`${PB}.searchHint`)} value={q.text}
              onChange={(e: ChangeEvent<HTMLInputElement>) => set({ text: e.currentTarget.value })} data-testid="pub-search" />
            <Select name="pub-uni" label={t(`${PB}.university`)} value={q.university} data-testid="pub-uni"
              options={[{ value: '', label: t(`${PB}.allUni`) }, ...facets.universities.filter((v) => v !== '').map((v) => ({ value: v, label: v }))]}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => set({ university: e.currentTarget.value, specialization: '', course: '' })} />
            <Select name="pub-spec" label={t(`${PB}.specialization`)} value={q.specialization} data-testid="pub-spec"
              options={[{ value: '', label: t(`${PB}.allSpec`) }, ...facets.specializations.filter((v) => v !== '').map((v) => ({ value: v, label: label(v) }))]}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => set({ specialization: e.currentTarget.value, course: '' })} />
            <Select name="pub-course" label={t(`${PB}.course`)} value={q.course} data-testid="pub-course"
              options={[{ value: '', label: t(`${PB}.allCourse`) }, ...facets.courses.filter((v) => v !== '').map((v) => ({ value: v, label: v }))]}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => set({ course: e.currentTarget.value })} />
            <Select name="pub-kind" label={t('product.student.library.search.kind')} value={q.kind}
              options={[{ value: '', label: t('product.student.library.search.anyKind') }, ...KINDS.map((k) => ({ value: k, label: t(`product.student.library.kind.${k}`) }))]}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => set({ kind: e.currentTarget.value as FileKind | '' })} />
            <Select name="pub-sort" label={t('product.student.library.search.sort')} value={q.sort}
              options={(['new', 'title', 'size'] as PublicSort[]).map((s) => ({ value: s, label: t(`${PB}.sortBy.${s}`) }))}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => set({ sort: e.currentTarget.value as PublicSort })} />
          </div>
          {active && <div className="ad-actions"><Button size="sm" variant="ghost" onClick={() => setQ(EMPTY_PUBLIC_QUERY)} data-testid="pub-clear">{t('product.student.library.search.clear')}</Button></div>}
        </Card>
        <p className="st-small st-muted" role="status" data-testid="pub-count">{t(`${PB}.count`, { n: list.length })}</p>
        {list.length === 0
          ? <EmptyState title={t('product.student.library.search.none')} description={t('product.student.library.search.noneDesc')} />
          : <ul className="lb-list" aria-label={t(`${PB}.title`)} data-testid="pub-list">{list.map((i) => <PublicRow key={i.id} item={i} data={data} onOpen={setOpen} />)}</ul>}
      </>}
      <PublicPreviewDialog item={open} onClose={() => setOpen(null)} />
    </section>
  );
}

/** The "Saved from public" tab: the student's shortcuts; hidden or deleted items say so (nothing of hers is deleted). */
export function SavedView({ data }: { data: AcademicData }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const [open, setOpen] = useState<PublicItem | null>(null);
  const list = savedItems(data.publicSaves, data.publicItems);
  return (
    <section className="st-stack" aria-labelledby="saved-h" data-testid="public-saved">
      <h2 id="saved-h" className="st-section__title">{t(`${PB}.savedTitle`)}</h2>
      <p className="st-small st-muted">{t(`${PB}.savedDesc`)}</p>
      {list.length === 0 ? <EmptyState title={t(`${PB}.savedEmpty`)} description={t(`${PB}.savedEmptyDesc`)} /> : (
        <ul className="lb-list" aria-label={t(`${PB}.savedTitle`)}>
          {list.map(({ save, item }) => (item
            ? <PublicRow key={save.id} item={item} data={data} onOpen={setOpen} />
            : (
              <li key={save.id} className="lb-row" data-save={save.id} data-gone="true">
                <Icon name="info" size={20} />
                <span className="lb-row__name"><bdi>{save.title}</bdi></span>
                <span className="lb-row__meta st-small st-muted" role="note">{t(`${PB}.gone`)}</span>
                <span className="lb-row__actions">
                  <Button size="sm" icon="trash" disabledReason={writeReason} onClick={() => { void act(() => unsavePublic(save.id), t(`${PB}.removed`)); }} data-testid="pub-gone-remove">{t(`${PB}.remove`)}</Button>
                </span>
              </li>
            )))}
        </ul>
      )}
      <PublicPreviewDialog item={open} onClose={() => setOpen(null)} />
    </section>
  );
}
