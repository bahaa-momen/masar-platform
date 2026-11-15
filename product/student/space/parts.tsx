import { useId } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Icon } from '../../../src/components/icons/Icon';
import { useNow } from '../../../src/lib/useNow';
import type { AcademicData } from '../courses/api';
import { homeSemester } from '../planning/model';
import { useSpace } from './SpaceProvider';
import { occasionOf, tipOfDay } from './model';
import './space.css';

/** Texts: product.student.space.* */
export const SP = 'product.student.space';

/**
 * Phase 10E: the verses come from the database — the owner adds and approves them on his verses page
 * (Q-86 a); a student only ever receives approved, active ones. The 8 verses approved on 2026-11-15
 * (verses.json, kept as the record of that approval) were seeded as approved.
 */
export const useVerses = () => useSpace().verses;
export const verseFor = (list: ReturnType<typeof useVerses>, section: string) => list.find((v) => v.sections.includes(section));

/** An eight-point star (two squares turned 45°), the classic mushaf rosette. Decoration only. */
const STAR = 'M12 1.5l3.1 4.4 5.3.9-.9 5.3 4.4 3.1-4.4 3.1.9 5.3-5.3.9L12 22.5l-3.1-4.4-5.3-.9.9-5.3L.1 8.8l4.4-3.1-.9-5.3 5.3-.9z';

function Rosette({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={STAR} fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="3.2" fill="currentColor" />
    </svg>
  );
}

/**
 * One short verse at the top of a section — only after the owner approved the list and while she
 * keeps them on. The one shared component for every section (Shell renders it). Design: a framed
 * panel on the header colour (follows her accent), a faint geometric pattern, gold rosettes and a
 * gold divider, the verse centred in a Quranic type stack, the reference under it. Text exactly as
 * in verses.json.
 */
export function SectionVerse({ section }: { section: string }) {
  const { t } = useApp();
  const { space, verses } = useSpace();
  const pid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const v = verseFor(verses, section);
  if (!space.showVerses || !v) return null;
  return (
    <figure className="sp-verse" data-testid="section-verse" data-section={section} aria-label={t(`${SP}.verse.label`)}>
      <svg className="sp-verse__pattern" aria-hidden="true" focusable="false" preserveAspectRatio="none">
        <defs>
          <pattern id={`vp-${pid}`} width="48" height="48" patternUnits="userSpaceOnUse">
            <path d="M24 4l5.6 8 9.4 1.6-1.6 9.4 8 5.6-8 5.6 1.6 9.4-9.4 1.6L24 52l-5.6-8-9.4-1.6 1.6-9.4-8-5.6 8-5.6-1.6-9.4 9.4-1.6z"
              fill="none" stroke="currentColor" strokeWidth="0.8" transform="translate(0 -4)" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#vp-${pid})`} />
      </svg>
      <Rosette className="sp-verse__corner sp-verse__corner--start" />
      <Rosette className="sp-verse__corner sp-verse__corner--end" />
      <blockquote lang="ar" dir="rtl" className="sp-verse__text">
        <span className="sp-verse__mark" aria-hidden="true">{'\uFD3F'}</span>
        <span className="sp-verse__words">{v.body}</span>
        <span className="sp-verse__mark" aria-hidden="true">{'\uFD3E'}</span>
      </blockquote>
      <div className="sp-verse__divider" aria-hidden="true"><span /><Rosette className="sp-verse__dot" /><span /></div>
      <figcaption lang="ar" dir="rtl" className="sp-verse__ref">{v.ref}</figcaption>
    </figure>
  );
}

/** Her motivational line and the tip of the day, on the home page. */
export function HomeSpaceLine({ data, today }: { data: AcademicData; today: string }) {
  const { t } = useApp();
  const { space, tips } = useSpace();
  const now = useNow(60000).getTime();
  const motivation = space.motivation.trim();
  const sem = homeSemester(data.semesters, today);
  const occasion = occasionOf({ today, now: Math.max(now, Date.now()), examStarts: data.exams.map((x) => x.startsAt), semesterStart: sem?.startsOn ?? null });
  const tip = space.showTip ? tipOfDay(tips, occasion, today) : null;
  if (!motivation && !tip) return null;
  return (
    <div className="sp-home" data-testid="home-space">
      {motivation && <p className="sp-motivation" data-testid="home-motivation"><Icon name="spark" size={18} /> <span>{motivation}</span></p>}
      {tip && (
        <aside className="sp-tip" data-testid="home-tip" data-occasion={occasion} data-tip={tip.id} aria-labelledby="home-tip-title">
          <p id="home-tip-title" className="sp-tip__title"><Icon name="star" size={16} /> {t(`${SP}.tip.title`)}</p>
          <p className="sp-tip__body">{tip.body}</p>
        </aside>
      )}
    </div>
  );
}

/** Her picture (or her initial) — used in the top bar and on the space page. */
export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const { avatar } = useSpace();
  const initial = (name.trim()[0] ?? '?').toUpperCase();
  return avatar
    ? <img className="sp-avatar" src={avatar} alt="" width={size} height={size} data-testid="avatar-img" />
    : <span className="sp-avatar sp-avatar--initial" aria-hidden="true" style={{ inlineSize: size, blockSize: size }} data-testid="avatar-initial">{initial}</span>;
}

/**
 * The browser makes the picture small before it leaves the device: a centred square of 256 px,
 * JPEG. Rejects files that are not JPEG / PNG / WebP or that the browser cannot read.
 */
export async function toAvatarBlob(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('type');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('read'));
      i.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) throw new Error('read');
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('read');
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('read'))), 'image/jpeg', 0.85));
  } finally { URL.revokeObjectURL(url); }
}
