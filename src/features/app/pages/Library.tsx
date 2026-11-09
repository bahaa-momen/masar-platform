import { useEffect, useId, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { Badge, Button, IconButton, Modal, Switch, Table, TextField } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { Icon } from '../../../components/icons/Icon';
import { formatDate, formatNumber } from '../../../lib/format';
import type { LibraryFile } from '../../../services/data/types';
import { CourseTag, PageHeader, QueryView, SampleBadge, useWriteReason } from '../common';
import { appHref } from '../nav';
import { useStudy, type StudyData } from '../useStudy';
import { formatBytes } from '../when';
import { LocalFileOpener } from '../files/LocalFileOpener';

/**
 * Library (A-5): disclosure navigation — nested lists with aria-expanded buttons and a
 * breadcrumb, no ARIA tree and no arrow-key handling. Levels (patterns 9–13):
 * #app/library / :specId / :courseId / :instructorKey / :lectureId.
 * Sample entries are metadata only; they never show a fake preview (AT-F12).
 */
interface Level { spec?: string; course?: string; inst?: string; lecture?: string }

function instructorName(d: StudyData, courseId: string, key: string): string | undefined {
  const c = d.courses.find((k) => k.id === courseId);
  const i = Number(key.replace(/^i/, ''));
  return c?.instructors[i]?.displayName;
}

function Disclosure({ id, label, href, current, open, onToggle, children, t }: {
  id: string; label: string; href: string; current: boolean; open: boolean; onToggle: () => void; children?: ReactNode; t: (k: string, v?: Record<string, string>) => string;
}) {
  const panel = `${id}-panel`;
  return (
    <li className="st-disc">
      <div className="st-disc__row">
        {children ? (
          <button type="button" className="st-disc__btn" aria-expanded={open} aria-controls={panel} onClick={onToggle}
            aria-label={t(open ? 'student.library.collapse' : 'student.library.expand', { name: label })}>
            <Icon name="chevronDown" size={16} className={open ? '' : 'st-disc__closed'} />
          </button>
        ) : <span className="st-disc__spacer" aria-hidden="true" />}
        <a href={href} className={current ? 'st-disc__link is-current' : 'st-disc__link'} aria-current={current ? 'page' : undefined}>{label}</a>
      </div>
      {children && <ul id={panel} className="st-disc__list" hidden={!open}>{children}</ul>}
    </li>
  );
}

function LibraryNav({ d, at }: { d: StudyData; at: Level }) {
  const { t, fmt } = useApp();
  const [open, setOpen] = useState<Set<string>>(new Set());
  // Ancestors of the current level are always expanded.
  useEffect(() => {
    setOpen((s) => new Set([...s, ...[at.spec, at.spec && at.course && `${at.spec}/${at.course}`, at.inst && `${at.spec}/${at.course}/${at.inst}`].filter(Boolean) as string[]]));
  }, [at.spec, at.course, at.inst]);
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const isAt = (l: Level) => JSON.stringify(l) === JSON.stringify(at);
  return (
    <nav className="st-libnav" aria-label={t('student.library.navLabel')}>
      <ul className="st-disc__list st-disc__list--root">
        {d.specializations.map((s) => {
          const courses = d.courses.filter((c) => c.specializationId === s.id);
          return (
            <Disclosure key={s.id} id={`ln-${s.id}`} label={s.name} href={appHref('library', s.id)} current={isAt({ spec: s.id })} open={open.has(s.id)} onToggle={() => toggle(s.id)} t={t}>
              {courses.map((c) => {
                const ck = `${s.id}/${c.id}`;
                const insts = [...new Set(d.libraryLectures.filter((l) => l.courseId === c.id).map((l) => l.instructorKey))];
                return (
                  <Disclosure key={c.id} id={`ln-${c.id}`} label={c.name} href={appHref('library', s.id, c.id)} current={isAt({ spec: s.id, course: c.id })} open={open.has(ck)} onToggle={() => toggle(ck)} t={t}>
                    {insts.map((ik) => {
                      const iKey = `${ck}/${ik}`;
                      const lectures = d.libraryLectures.filter((l) => l.courseId === c.id && l.instructorKey === ik);
                      return (
                        <Disclosure key={ik} id={`ln-${c.id}-${ik}`} label={instructorName(d, c.id, ik) ?? ik} href={appHref('library', s.id, c.id, ik)}
                          current={isAt({ spec: s.id, course: c.id, inst: ik })} open={open.has(iKey)} onToggle={() => toggle(iKey)} t={t}>
                          {lectures.map((l) => (
                            <Disclosure key={l.id} id={`ln-${l.id}`} label={t('student.home.lectureN', { n: formatNumber(l.number, fmt), title: l.title })}
                              href={appHref('library', s.id, c.id, ik, l.id)} current={isAt({ spec: s.id, course: c.id, inst: ik, lecture: l.id })} open={false} onToggle={() => undefined} t={t} />
                          ))}
                        </Disclosure>
                      );
                    })}
                  </Disclosure>
                );
              })}
            </Disclosure>
          );
        })}
      </ul>
    </nav>
  );
}

function FileTable({ files, d, caption, showPlace = false }: { files: LibraryFile[]; d: StudyData; caption: string; showPlace?: boolean }) {
  const { t, fmt } = useApp();
  const reason = useWriteReason();
  const [info, setInfo] = useState<LibraryFile | null>(null);
  const place = (f: LibraryFile) => {
    const c = d.courses.find((k) => k.id === f.courseId)!;
    const l = d.libraryLectures.find((x) => x.id === f.lectureId)!;
    return <a href={appHref('library', c.specializationId, c.id, f.instructorKey, l.id)}><CourseTag name={c.name} tone={c.tone} /> · {t('student.library.lectureShort', { n: formatNumber(l.number, fmt) })}</a>;
  };
  const kind = (f: LibraryFile) => t(`student.library.kind.${f.kind}`);
  const tags = (f: LibraryFile) => (f.tags.length ? <span className="st-meta">{f.tags.map((g) => <Badge key={g}>{t(`student.library.tag.${g}`)}</Badge>)}</span> : <span className="st-muted">—</span>);
  const actions = (f: LibraryFile) => (
    <span className="st-row-actions">
      <Button size="sm" variant="ghost" icon="info" onClick={() => setInfo(f)}>{t('student.library.details')}</Button>
      <IconButton icon="star" label={t(f.favorite ? 'student.library.unfav' : 'student.library.fav', { name: f.name })} disabledReason={reason} />
    </span>
  );
  const name = (f: LibraryFile) => (
    <span className="st-file-name">
      {f.favorite && <Icon name="star" size={14} className="st-fav" />}
      {f.favorite && <span className="visually-hidden">{t('student.library.favSr')}</span>}
      <bdi dir="ltr" className="st-filename">{f.name}</bdi>
    </span>
  );
  return (
    <>
      <div className="st-only-wide">
        <Table caption={caption} rows={files} rowKey={(f) => f.id} empty={<EmptyState icon="folder" title={t('student.library.noFiles')} />}
          columns={[
            { key: 'n', header: t('student.library.colName'), render: name },
            ...(showPlace ? [{ key: 'p', header: t('student.library.colPlace'), render: place }] : []),
            { key: 'k', header: t('student.library.colKind'), render: kind },
            { key: 's', header: t('student.library.colSize'), numeric: true, render: (f: LibraryFile) => formatBytes(f.sizeBytes, fmt, t) },
            { key: 'g', header: t('student.library.colTags'), render: tags },
            { key: 'a', header: t('student.lectures.actions'), render: actions },
          ]} />
      </div>
      <ul className="st-only-narrow st-file-cards" aria-label={caption}>
        {files.length === 0 && <li><EmptyState icon="folder" title={t('student.library.noFiles')} /></li>}
        {files.map((f) => (
          <li key={f.id} className="ui-card st-file-card">
            <p>{name(f)}</p>
            {showPlace && <p className="st-small">{place(f)}</p>}
            <p className="st-small st-muted">{kind(f)} · {formatBytes(f.sizeBytes, fmt, t)}</p>
            {tags(f)}
            {actions(f)}
          </li>
        ))}
      </ul>
      <Modal open={Boolean(info)} onClose={() => setInfo(null)} title={info ? info.name : ''}>
        {info && (
          <div className="st-stack" data-testid="sample-file-info">
            <SampleBadge />
            <dl className="st-dl">
              <dt>{t('student.library.colKind')}</dt><dd>{kind(info)}</dd>
              <dt>{t('student.library.colSize')}</dt><dd>{formatBytes(info.sizeBytes, fmt, t)}</dd>
              <dt>{t('student.library.colPlace')}</dt><dd>{place(info)}</dd>
              <dt>{t('student.library.added')}</dt><dd>{formatDate(new Date(info.addedAt), fmt)}</dd>
            </dl>
            <p className="st-muted">{t('student.library.noPreview')}</p>
          </div>
        )}
      </Modal>
    </>
  );
}

export function LibraryPage({ rest }: { rest: string[] }) {
  const { t, fmt } = useApp();
  const q = useStudy();
  const [term, setTerm] = useState('');
  const [tag, setTag] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const searchId = useId();
  const at: Level = { spec: rest[0], course: rest[1], inst: rest[2], lecture: rest[3] };
  if (q.status !== 'ok') {
    return (
      <div className="st-page" data-page="library">
        <PageHeader title={t('student.nav.library')} badge={<SampleBadge />} />
        <QueryView q={q} label={t('student.nav.library')} lines={8}>{() => null}</QueryView>
      </div>
    );
  }
  return (
    <QueryView q={q} label={t('student.nav.library')} lines={8}>
      {(d) => {
        const spec = d.specializations.find((s) => s.id === at.spec);
        const course = d.courses.find((c) => c.id === at.course && c.specializationId === at.spec);
        const instName = course && at.inst ? instructorName(d, course.id, at.inst) : undefined;
        const lecture = d.libraryLectures.find((l) => l.id === at.lecture && l.courseId === at.course && l.instructorKey === at.inst);
        const invalid = (at.spec && !spec) || (at.course && !course) || (at.inst && !instName) || (at.lecture && !lecture);
        const crumbs: Array<{ label: string; href: string }> = [{ label: t('student.nav.library'), href: appHref('library') }];
        if (spec) crumbs.push({ label: spec.name, href: appHref('library', spec.id) });
        if (spec && course) crumbs.push({ label: course.name, href: appHref('library', spec.id, course.id) });
        if (spec && course && instName) crumbs.push({ label: instName, href: appHref('library', spec.id, course.id, at.inst!) });
        if (spec && course && instName && lecture) crumbs.push({ label: t('student.home.lectureN', { n: formatNumber(lecture.number, fmt), title: lecture.title }), href: appHref('library', spec.id, course.id, at.inst!, lecture.id) });
        const level = invalid ? 'notFound' : lecture ? 'lecture' : instName ? 'instructor' : course ? 'course' : spec ? 'spec' : 'root';
        const title = invalid ? t('student.library.notFound') : crumbs[crumbs.length - 1].label;

        const filtering = term.trim() !== '' || tag !== '' || favOnly;
        const needle = term.trim().toLocaleLowerCase();
        const matches = d.libraryFiles.filter((f) => (!needle || f.name.toLocaleLowerCase().includes(needle) || f.tags.some((g) => t(`student.library.tag.${g}`).toLocaleLowerCase().includes(needle)))
          && (!tag || f.tags.includes(tag)) && (!favOnly || f.favorite));
        const allTags = [...new Set(d.libraryFiles.flatMap((f) => f.tags))];

        let body: ReactNode;
        if (invalid) body = <EmptyState icon="folder" title={t('student.library.notFoundDesc')} action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('library')}><span className="ui-btn__label">{t('student.library.toRoot')}</span></a>} />;
        else if (filtering) body = <FileTable files={matches} d={d} showPlace caption={t('student.library.results', { n: formatNumber(matches.length, fmt) })} />;
        else if (level === 'root') body = (
          <ul className="st-grid st-plain">{d.specializations.map((s) => (
            <li key={s.id} className="ui-card st-lib-card"><a href={appHref('library', s.id)}><Icon name="folder" size={20} /> {s.name}</a>
              <span className="st-small st-muted">{t('student.library.nCourses', { n: formatNumber(d.courses.filter((c) => c.specializationId === s.id).length, fmt) })}</span></li>
          ))}</ul>
        );
        else if (level === 'spec') body = (
          <ul className="st-grid st-plain">{d.courses.filter((c) => c.specializationId === spec!.id).map((c) => (
            <li key={c.id} className="ui-card st-lib-card"><a href={appHref('library', spec!.id, c.id)}><CourseTag name={c.name} tone={c.tone} /></a>
              <span className="st-small st-muted">{t('student.library.nFiles', { n: formatNumber(d.libraryFiles.filter((f) => f.courseId === c.id).length, fmt) })}</span></li>
          ))}</ul>
        );
        else if (level === 'course') body = (
          <ul className="st-grid st-plain">{[...new Set(d.libraryLectures.filter((l) => l.courseId === course!.id).map((l) => l.instructorKey))].map((ik) => (
            <li key={ik} className="ui-card st-lib-card"><a href={appHref('library', spec!.id, course!.id, ik)}><Icon name="user" size={20} /> {instructorName(d, course!.id, ik)}</a>
              <span className="st-small st-muted">{t('student.library.nLectures', { n: formatNumber(d.libraryLectures.filter((l) => l.courseId === course!.id && l.instructorKey === ik).length, fmt) })}</span></li>
          ))}</ul>
        );
        else if (level === 'instructor') body = (
          <ul className="st-grid st-plain">{d.libraryLectures.filter((l) => l.courseId === course!.id && l.instructorKey === at.inst).map((l) => (
            <li key={l.id} className="ui-card st-lib-card"><a href={appHref('library', spec!.id, course!.id, at.inst!, l.id)}><Icon name="layers" size={20} /> {t('student.home.lectureN', { n: formatNumber(l.number, fmt), title: l.title })}</a>
              <span className="st-small st-muted">{t('student.library.nFiles', { n: formatNumber(d.libraryFiles.filter((f) => f.lectureId === l.id).length, fmt) })}</span></li>
          ))}</ul>
        );
        else body = <FileTable files={d.libraryFiles.filter((f) => f.lectureId === lecture!.id)} d={d} caption={t('student.library.filesOf', { name: title })} />;

        return (
          <div className="st-page" data-page="library" data-level={level}>
            <nav aria-label={t('student.library.crumbs')} className="st-crumbs">
              <ol className="st-crumbs__list">
                {crumbs.map((c, i) => (
                  <li key={c.href}>{i < crumbs.length - 1 || invalid ? <a href={c.href}>{c.label}</a> : <span aria-current="page">{c.label}</span>}</li>
                ))}
              </ol>
            </nav>
            <PageHeader title={title} badge={<SampleBadge />} description={level === 'root' ? t('student.library.desc') : undefined} />
            <p className="visually-hidden" aria-live="polite">{t(`student.library.levelSr.${level}`, { name: title })}</p>
            <LocalFileOpener />
            <div className="st-lib-tools">
              <TextField id={searchId} label={t('student.library.search')} type="search" value={term} onChange={(e: ChangeEvent<HTMLInputElement>) => setTerm(e.target.value)} />
              <div className="st-meta" role="group" aria-label={t('student.library.tags')}>
                <Button size="sm" variant={tag === '' ? 'primary' : 'secondary'} aria-pressed={tag === ''} onClick={() => setTag('')}>{t('student.library.allTags')}</Button>
                {allTags.map((g) => <Button key={g} size="sm" variant={tag === g ? 'primary' : 'secondary'} aria-pressed={tag === g} onClick={() => setTag(tag === g ? '' : g)}>{t(`student.library.tag.${g}`)}</Button>)}
              </div>
              <Switch label={t('student.library.favOnly')} checked={favOnly} onChange={setFavOnly} />
            </div>
            <div className="st-lib">
              <LibraryNav d={d} at={at} />
              <section className="st-lib__content" aria-labelledby="page-title">{body}</section>
            </div>
            <p className="st-small st-muted">{t('student.library.sampleNote')}</p>
          </div>
        );
      }}
    </QueryView>
  );
}
