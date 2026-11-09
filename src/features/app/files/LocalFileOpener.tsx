import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, SyntheticEvent } from 'react';

/** Drag event shape (the offline React type shim has no DragEvent). */
type DragEvent<T> = SyntheticEvent<T> & { dataTransfer: DataTransfer | null };
import { useApp } from '../../../i18n/I18nProvider';
import { Button } from '../../../components/ui';
import { Icon } from '../../../components/icons/Icon';
import { ACCEPT, LocalFileSession, PROVISIONAL_LIMITS, kindOf, type LocalKind } from './session';
import { LocalViewer, type ViewerProblem } from './LocalViewer';
import { formatBytes } from '../when';

/**
 * "Open a file from your device" (D-28). The file stays on the device; the session
 * (and every temporary URL) ends when the viewer closes, another file replaces it,
 * the student leaves the library, access changes (the whole app unmounts) or on sign-out.
 */
export function LocalFileOpener() {
  const { t, fmt } = useApp();
  const input = useRef<HTMLInputElement | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const session = useRef(new LocalFileSession());
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<LocalKind>('unsupported');
  const [confirmBig, setConfirmBig] = useState<File | null>(null);
  const [problem, setProblem] = useState<ViewerProblem | null>(null);
  const [dragOver, setDragOver] = useState(false);

  // End of the viewing session when this component goes away (leaving the library, D-04, sign-out).
  useEffect(() => () => session.current.revokeAll(), []);

  const start = (f: File, skipSizeCheck = false) => {
    session.current.revokeAll();
    const k = kindOf(f);
    setProblem(null);
    if (!skipSizeCheck && (k === 'image' || k === 'pdf')) {
      const lim = PROVISIONAL_LIMITS[k];
      if (lim.refuseBytes !== null && f.size > lim.refuseBytes) { setFile(f); setKind(k); setProblem('tooLarge'); return; }
      if (lim.warnBytes !== null && f.size > lim.warnBytes) { setConfirmBig(f); return; }
    }
    setFile(f);
    setKind(k);
  };

  const close = () => {
    session.current.revokeAll();
    setFile(null);
    setProblem(null);
    setConfirmBig(null);
    opener.current?.focus();
  };

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = ''; // the same file can be chosen again; cancelling changes nothing (AT-F09)
    if (f) start(f);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) start(f);
  };

  return (
    <div className="st-local" data-testid="local-opener">
      <div className={`st-local__zone ${dragOver ? 'is-over' : ''}`} onDragOver={(e: DragEvent<HTMLDivElement>) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)} onDrop={onDrop} data-testid="drop-zone">
        <Icon name="eye" size={22} />
        <div className="st-local__text">
          <p className="st-local__title">{t('student.local.title')}</p>
          <p className="st-small">{t('student.local.onlyHere')}</p>
          <p className="st-small st-muted">{t('student.local.lifetime')}</p>
        </div>
        <Button ref={opener} variant="primary" icon="folder" onClick={() => input.current?.click()} data-testid="open-local">{t('student.local.open')}</Button>
        <input ref={input} type="file" accept={ACCEPT} className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={onPick} data-testid="local-input" />
      </div>
      {confirmBig && (
        <div className="st-local__confirm" role="alert">
          <p>{t('student.local.bigWarn', { size: formatBytes(confirmBig.size, fmt, t) })}</p>
          <p className="st-small st-muted">{t('student.local.provisional')}</p>
          <div className="st-sim__row">
            <Button variant="primary" onClick={() => { const f = confirmBig; setConfirmBig(null); start(f, true); }}>{t('student.local.continue')}</Button>
            <Button onClick={close}>{t('student.local.cancel')}</Button>
          </div>
        </div>
      )}
      {file && (
        <LocalViewer key={`${file.name}-${file.size}-${file.lastModified}`} file={file} kind={kind} session={session.current}
          initialProblem={problem} onClose={close} onPickAgain={() => input.current?.click()} />
      )}
    </div>
  );
}
