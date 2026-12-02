import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Button, Modal } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { cx } from '../../../src/lib/cx';
import { COURSE_COVERS, COVER_MAX_BYTES, coverUrl, updateCourse, uploadCover, type Course, type CourseCover } from './api';
import { useAcademic } from './AcademicProvider';
import { useFreeTool } from '../../pricing/FreeLimits';
import './cover.css';

/**
 * Phase 13M-2 (owner, 2026-11-30): a course cover — a ready pattern by field, drawn in the course's own
 * colour (nothing stored), or her own picture (a file of her library, counted in her storage).
 */
const P = 'product.student.courses.cover';

/** Her picture if any, else the pattern, else nothing (`always` shows the plain colour band instead). */
export function CourseCoverView({ c, size = 'card', always = false }: { c: Pick<Course, 'color' | 'cover' | 'coverFileId'>; size?: 'card' | 'hero' | 'pick'; always?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setUrl(null);
    if (c.coverFileId) void coverUrl(c.coverFileId).then((u) => { if (alive) setUrl(u); });
    return () => { alive = false; };
  }, [c.coverFileId]);
  if (!c.coverFileId && !c.cover && !always) return null;
  return (
    <div className={cx('pc-cover', `pc-cover--${size}`, `st-tone--${c.color}`, c.cover && `pc-cover--${c.cover}`)} aria-hidden="true"
      data-testid="course-cover" data-cover={c.coverFileId ? 'photo' : c.cover || 'none'}>
      {c.coverFileId && url && <img src={url} alt="" loading="lazy" decoding="async" />}
    </div>
  );
}

/** The browser makes her picture small before it leaves the device: 1200 × 400 at most, cropped to 3:1, JPEG. */
export async function toCoverBlob(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('type');
  const src = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('read'));
      i.src = src;
    });
    const w = img.naturalWidth; const h = img.naturalHeight;
    if (!w || !h) throw new Error('read');
    // crop the middle to 3:1
    const cropH = Math.min(h, Math.round(w / 3)); const cropW = Math.min(w, cropH * 3);
    const outW = Math.min(1200, cropW); const outH = Math.round(outW / 3);
    const canvas = document.createElement('canvas');
    canvas.width = outW; canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('read');
    ctx.drawImage(img, (w - cropW) / 2, (h - cropH) / 2, cropW, cropH, 0, 0, outW, outH);
    for (const q of [0.82, 0.7, 0.55]) {
      const b = await new Promise<Blob>((resolve, reject) => canvas.toBlob((x) => (x ? resolve(x) : reject(new Error('read'))), 'image/jpeg', q));
      if (b.size <= COVER_MAX_BYTES) return b;
    }
    throw new Error('size');
  } finally { URL.revokeObjectURL(src); }
}

export function CoverDialog({ open, onClose, c }: { open: boolean; onClose: () => void; c: Course }) {
  const { t } = useApp();
  const uploadOn = useFreeTool('cover_upload'); // the owner's «cover upload» tool for the free plan
  const { act, writeReason } = useAcademic();
  const [pick, setPick] = useState<CourseCover>(c.cover ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { if (open) { setPick(c.coverFileId ? '' : (c.cover ?? '')); setProblem(null); } }, [open, c.cover, c.coverFileId]);
  const savePattern = async () => {
    if (busy || writeReason) return;
    setBusy(true);
    const code = await act(() => updateCourse(c.id, { cover: pick, coverFileId: null }), t(`${P}.saved`));
    setBusy(false);
    if (!code) onClose();
  };
  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busy || writeReason) return;
    setProblem(null);
    let blob: Blob;
    try { blob = await toCoverBlob(file); } catch (x) {
      setProblem(t(`${P}.v.${(x as Error).message === 'type' ? 'type' : (x as Error).message === 'size' ? 'size' : 'read'}`)); return;
    }
    setBusy(true);
    const code = await act(() => uploadCover(c.id, blob, t(`${P}.fileName`, { name: c.name.replace(/[/\\]/g, '-').slice(0, 80).trim(), n: String(Date.now()).slice(-6) })), t(`${P}.uploaded`));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(`${P}.title`)}
      footer={<>
        <Button onClick={onClose}>{t(`${P}.cancel`)}</Button>
        <Button variant="primary" loading={busy} disabledReason={writeReason} onClick={() => { void savePattern(); }} data-testid="cover-save">{t(`${P}.save`)}</Button>
      </>}>
      <div className="st-stack" data-testid="cover-dialog">
        <fieldset className="pc-fieldset">
          <legend className="ui-field__label">{t(`${P}.ready`)}</legend>
          <div className="pc-cover-grid" role="radiogroup" aria-label={t(`${P}.ready`)}>
            {(['', ...COURSE_COVERS] as CourseCover[]).map((k) => (
              <label key={k || 'none'} className={cx('pc-cover-opt', pick === k && 'is-on')}>
                <input type="radio" className="visually-hidden" name="course-cover" value={k} checked={pick === k} onChange={() => setPick(k)} />
                <CourseCoverView c={{ color: c.color, cover: k, coverFileId: null }} size="pick" always />
                <span className="pc-cover-opt__name">{t(`${P}.kinds.${k || 'none'}`)}</span>
              </label>
            ))}
          </div>
          <p className="ui-field__hint">{t(`${P}.colorHint`)}</p>
        </fieldset>
        <div className="pc-fieldset">
          <p className="ui-field__label">{t(`${P}.own`)}</p>
          {c.coverFileId && <CourseCoverView c={c} size="pick" />}
          {!uploadOn && <p className="ui-field__hint" data-testid="cover-upload-off">{t('product.student.courses.errors.featureOff')}</p>}
          {uploadOn && <label className={cx('ui-btn ui-btn--secondary ui-btn--sm pc-cover-upload', (busy || writeReason) && 'is-unavailable')}>
            <Icon name="upload" size={16} /><span className="ui-btn__label">{t(c.coverFileId ? `${P}.replace` : `${P}.upload`)}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" className="visually-hidden" disabled={busy || Boolean(writeReason)} onChange={(e) => { void upload(e); }} data-testid="cover-file" />
          </label>}
          <p className="ui-field__hint">{t(`${P}.ownHint`)}</p>
          {problem && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {problem}</p>}
        </div>
      </div>
    </Modal>
  );
}
