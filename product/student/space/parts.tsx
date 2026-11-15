import { useApp } from '../../../src/i18n/I18nProvider';
import { Icon } from '../../../src/components/icons/Icon';
import { useNow } from '../../../src/lib/useNow';
import type { AcademicData } from '../courses/api';
import { homeSemester } from '../planning/model';
import { useSpace } from './SpaceProvider';
import { occasionOf, tipOfDay } from './model';
import verses from './verses.json';
import './space.css';

/** Texts: product.student.space.* */
export const SP = 'product.student.space';

interface Verse { sections: string[]; text: string; ref: string }
const LIST = verses as { approved: boolean; items: Verse[] };

/** Whether the reviewed verses may show at all (the owner's approval, Q-65). */
export const VERSES_APPROVED = LIST.approved === true;
export const verseFor = (section: string): Verse | undefined => LIST.items.find((v) => v.sections.includes(section));

/** One short verse at the top of a section — only after the owner approved the list and while she keeps them on. */
export function SectionVerse({ section }: { section: string }) {
  const { t } = useApp();
  const { space } = useSpace();
  const v = verseFor(section);
  if (!VERSES_APPROVED || !space.showVerses || !v) return null;
  return (
    <figure className="sp-verse" data-testid="section-verse" data-section={section} aria-label={t(`${SP}.verse.label`)}>
      <blockquote lang="ar" dir="rtl" className="sp-verse__text">{'\uFD3F'}{v.text}{'\uFD3E'}</blockquote>
      <figcaption lang="ar" dir="rtl" className="sp-verse__ref">[{v.ref}]</figcaption>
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
