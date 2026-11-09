import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, KeyboardEvent, SyntheticEvent } from 'react';

/** Pointer event shape (the offline React type shim has no PointerEvent). */
type PointerEvent<T> = SyntheticEvent<T> & { clientX: number; clientY: number };
import { useApp } from '../../../i18n/I18nProvider';
import { Button, IconButton, Modal, TextField } from '../../../components/ui';
import { Spinner } from '../../../components/states';
import { formatNumber, formatPercent } from '../../../lib/format';
import { extOf, kindOf, provisionalMaxCanvasPixels, stillReadable, type LocalFileSession, type LocalKind } from './session';
import { documentOptions, loadPdfJs, type PdfDocument, type PdfPage, type PdfTextLayer } from './pdf';
import { formatBytes } from '../when';

export type ViewerProblem = 'unsupported' | 'codec' | 'gone' | 'tooLarge' | 'protected' | 'broken' | 'needsNetwork';
const isolate = (s: string) => `⁨${s}⁩`;

/** Failure messages: never contain file content, never logged, announced via role="alert". */
function Problem({ kind, onPickAgain, onRetry }: { kind: ViewerProblem; onPickAgain: () => void; onRetry?: () => void }) {
  const { t } = useApp();
  return (
    <div className="st-viewer__problem" role="alert" data-problem={kind}>
      <p className="st-viewer__problem-title">{t(`student.local.p.${kind}.title`)}</p>
      <p>{t(`student.local.p.${kind}.desc`)}</p>
      <div className="st-sim__row">
        {(kind === 'gone' || kind === 'unsupported' || kind === 'codec') && <Button variant="primary" icon="folder" onClick={onPickAgain}>{t('student.local.pickAgain')}</Button>}
        {onRetry && (kind === 'broken' || kind === 'needsNetwork') && <Button onClick={onRetry}>{t('student.states.retry')}</Button>}
      </div>
    </div>
  );
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

function VideoView({ file, url, session, onProblem }: { file: File; url: string; session: LocalFileSession; onProblem: (p: ViewerProblem) => void }) {
  const { t, fmt } = useApp();
  const video = useRef<HTMLVideoElement | null>(null);
  const subInput = useRef<HTMLInputElement | null>(null);
  const [speed, setSpeed] = useState(1);
  const [track, setTrack] = useState<{ url: string; name: string } | null>(null);
  const [subNote, setSubNote] = useState<string | null>(null);
  const [duration, setDuration] = useState<number | null>(null);

  useEffect(() => {
    const v = video.current;
    // Stop and empty the player before the URL is revoked (rev. 2 §7.7).
    return () => { if (v) { v.pause(); v.removeAttribute('src'); v.load(); } };
  }, []);
  useEffect(() => () => { if (track) session.revoke(track.url); }, [track, session]);
  useEffect(() => { if (video.current) video.current.playbackRate = speed; }, [speed]);

  const onError = async () => { onProblem((await stillReadable(file)) ? 'codec' : 'gone'); };
  const onSub = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (extOf(f.name) === 'srt') { setSubNote(t('student.local.srt')); return; }
    if (kindOf(f) !== 'subtitle') { setSubNote(t('student.local.vttOnly')); return; }
    if (track) session.revoke(track.url);
    setSubNote(null);
    setTrack({ url: session.open(f), name: f.name });
  };

  return (
    <div className="st-viewer__video">
      <video ref={video} controls playsInline preload="metadata" src={url} onError={() => { void onError(); }}
        onLoadedMetadata={(e: SyntheticEvent<HTMLVideoElement>) => setDuration(e.currentTarget.duration)} data-testid="local-video">
        {track && <track kind="subtitles" src={track.url} srcLang={fmt.lang} label={track.name} default />}
      </video>
      <div className="st-viewer__bar">
        <div className="st-meta" role="group" aria-label={t('student.local.speed')}>
          <span className="st-small">{t('student.local.speed')}</span>
          {SPEEDS.map((s) => (
            <Button key={s} size="sm" variant={speed === s ? 'primary' : 'secondary'} aria-pressed={speed === s} onClick={() => setSpeed(s)}
              aria-label={t('student.local.speedX', { x: formatNumber(s, fmt, s % 1 ? 2 : 0) })}>{`${formatNumber(s, fmt, s % 1 ? 2 : 0)}×`}</Button>
          ))}
        </div>
        <Button size="sm" icon="chat" onClick={() => subInput.current?.click()}>{t('student.local.addSubs')}</Button>
        <input ref={subInput} type="file" accept=".vtt,text/vtt,.srt" className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={onSub} data-testid="sub-input" />
        {duration !== null && Number.isFinite(duration) && <span className="st-small st-muted" data-testid="video-duration">{t('student.local.duration', { v: formatNumber(Math.round(duration), fmt) })}</span>}
      </div>
      {track && <p className="st-small" data-testid="subs-on">{t('student.local.subsOn')} <bdi dir="ltr">{track.name}</bdi></p>}
      {subNote && <p className="st-small st-warn-text" role="alert">{subNote}</p>}
    </div>
  );
}

function ImageView({ file, url, onProblem }: { file: File; url: string; onProblem: (p: ViewerProblem) => void }) {
  const { t, fmt } = useApp();
  const box = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [rot, setRot] = useState(0);
  const drag = useRef<{ x: number; y: number; sl: number; st: number } | null>(null);
  const z = zoom === 'fit' ? 1 : zoom;
  const step = (d: number) => setZoom((v) => Math.min(8, Math.max(0.1, Math.round(((v === 'fit' ? 1 : v) + d) * 100) / 100)));
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === '+' || e.key === '=') { e.preventDefault(); step(0.25); }
    else if (e.key === '-') { e.preventDefault(); step(-0.25); }
    else if (e.key === '0') { e.preventDefault(); setZoom('fit'); }
  };
  const full = async () => { try { await box.current?.requestFullscreen(); } catch { /* refused by the page frame: nothing to do */ } };
  const onError = async () => { onProblem((await stillReadable(file)) ? 'codec' : 'gone'); };
  return (
    <div className="st-viewer__image">
      <div className="st-viewer__bar">
        <IconButton icon="search" label={t('student.local.zoomIn')} onClick={() => step(0.25)} />
        <Button size="sm" onClick={() => step(-0.25)} aria-label={t('student.local.zoomOut')}>−</Button>
        <Button size="sm" variant={zoom === 'fit' ? 'primary' : 'secondary'} aria-pressed={zoom === 'fit'} onClick={() => setZoom('fit')}>{t('student.local.fit')}</Button>
        <Button size="sm" variant={zoom === 1 ? 'primary' : 'secondary'} aria-pressed={zoom === 1} onClick={() => setZoom(1)}>{formatPercent(1, fmt)}</Button>
        <Button size="sm" onClick={() => setRot((r) => (r + 90) % 360)}>{t('student.local.rotate')}</Button>
        <Button size="sm" onClick={() => { void full(); }}>{t('student.local.fullscreen')}</Button>
        <span className="st-small st-muted" aria-live="polite" data-testid="zoom-level">{zoom === 'fit' ? t('student.local.fit') : formatPercent(z, fmt)}</span>
      </div>
      <p className="st-small st-muted">{t('student.local.imageKeys')}</p>
      <div ref={box} className={`st-viewer__canvas ${zoom === 'fit' ? 'is-fit' : ''}`} tabIndex={0} role="group" aria-label={t('student.local.imageArea')} onKeyDown={onKey}
        onPointerDown={(e: PointerEvent<HTMLDivElement>) => { const b = box.current!; drag.current = { x: e.clientX, y: e.clientY, sl: b.scrollLeft, st: b.scrollTop }; }}
        onPointerMove={(e: PointerEvent<HTMLDivElement>) => { const d = drag.current; if (!d || !box.current) return; box.current.scrollLeft = d.sl - (e.clientX - d.x); box.current.scrollTop = d.st - (e.clientY - d.y); }}
        onPointerUp={() => { drag.current = null; }} onPointerLeave={() => { drag.current = null; }}>
        <img src={url} alt={t('student.local.imageAlt', { name: file.name })} draggable={false} onError={() => { void onError(); }} data-testid="local-image"
          style={{ transform: `rotate(${rot}deg)`, ...(zoom === 'fit' ? {} : { inlineSize: 'auto', maxInlineSize: 'none', zoom: z }) }} />
      </div>
    </div>
  );
}

function PdfView({ file, onProblem }: { file: File; onProblem: (p: ViewerProblem) => void }) {
  const { t, fmt } = useApp();
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [pageNo, setPageNo] = useState(1);
  const [scale, setScale] = useState<number | 'width'>('width');
  const [busy, setBusy] = useState(true);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [goto, setGoto] = useState('1');
  const [link, setLink] = useState<string | null>(null);
  const [links, setLinks] = useState<Array<{ url: string; style: Record<string, string> }>>([]);
  const [attempt, setAttempt] = useState(0);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const textBox = useRef<HTMLDivElement | null>(null);
  const wrap = useRef<HTMLDivElement | null>(null);
  const maxPx = provisionalMaxCanvasPixels();

  useEffect(() => {
    const on = () => setOffline(false); const off = () => setOffline(true);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  // Load library + document (bytes read locally).
  useEffect(() => {
    let alive = true;
    let task: { destroy(): Promise<void> } | null = null;
    const end = () => { if (task) { task.destroy().catch(() => undefined); task = null; } };
    setBusy(true);
    (async () => {
      let lib;
      try { lib = await loadPdfJs(); } catch { if (alive) onProblem(navigator.onLine ? 'broken' : 'needsNetwork'); return; }
      let bytes: Uint8Array;
      try { bytes = new Uint8Array(await file.arrayBuffer()); } catch { if (alive) onProblem('gone'); return; }
      try {
        task = lib.getDocument(documentOptions(bytes));
        const opened = await (task as unknown as { promise: Promise<PdfDocument> }).promise;
        if (!alive) { end(); return; }
        setDoc(opened);
      } catch (e: unknown) {
        if (!alive) return;
        const name = (e as { name?: string })?.name;
        onProblem(name === 'PasswordException' ? 'protected' : 'broken');
      }
    })();
    // End of the viewing session: the loading task owns the document and is destroyed with it.
    return () => { alive = false; end(); };
  }, [file, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Render only the visible page.
  useEffect(() => {
    if (!doc || !canvas.current) return undefined;
    let cancelled = false;
    let task: { cancel(): void } | null = null;
    let text: PdfTextLayer | null = null;
    let page: PdfPage | null = null;
    setBusy(true);
    (async () => {
      try {
        page = await doc.getPage(pageNo);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const avail = Math.max(240, (wrap.current?.clientWidth ?? 800) - 16);
        const css = scale === 'width' ? avail / base.width : scale;
        const viewport = page.getViewport({ scale: css });
        const dpr = window.devicePixelRatio || 1;
        let out = dpr;
        if (viewport.width * viewport.height * out * out > maxPx.value) out = Math.sqrt(maxPx.value / (viewport.width * viewport.height));
        const c = canvas.current!;
        c.width = Math.floor(viewport.width * out);
        c.height = Math.floor(viewport.height * out);
        c.style.inlineSize = `${Math.floor(viewport.width)}px`;
        c.style.blockSize = `${Math.floor(viewport.height)}px`;
        const ctx = c.getContext('2d')!;
        const render = page.render({ canvasContext: ctx, viewport, transform: out !== 1 ? [out, 0, 0, out, 0, 0] : null });
        task = render;
        await render.promise;
        if (cancelled) return;
        // Text layer: selection and screen readers (scanned PDFs have no text — documented limit).
        const tb = textBox.current!;
        tb.replaceChildren();
        tb.style.setProperty('--total-scale-factor', String(viewport.scale));
        tb.style.setProperty('--scale-round-x', '1px');
        tb.style.setProperty('--scale-round-y', '1px');
        const lib = await loadPdfJs();
        text = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: tb, viewport });
        await text.render();
        const ann = await page.getAnnotations();
        if (cancelled) return;
        setLinks(ann.filter((a) => a.subtype === 'Link' && a.url).map((a) => {
          // PDF space → viewport space with the viewport's transform matrix [a b c d e f].
          const [ta, tb2, tc, td, te, tf] = viewport.transform;
          const pt = (x: number, y: number) => [ta * x + tc * y + te, tb2 * x + td * y + tf];
          const [x1, y1] = pt(a.rect[0], a.rect[1]);
          const [x2, y2] = pt(a.rect[2], a.rect[3]);
          return { url: a.url!, style: { insetInlineStart: `${Math.min(x1, x2)}px`, insetBlockStart: `${Math.min(y1, y2)}px`, inlineSize: `${Math.abs(x2 - x1)}px`, blockSize: `${Math.abs(y2 - y1)}px` } };
        }));
        setBusy(false);
      } catch (e: unknown) {
        if (!cancelled && (e as { name?: string })?.name !== 'RenderingCancelledException') onProblem('broken');
      }
    })();
    return () => { cancelled = true; try { task?.cancel(); text?.cancel(); page?.cleanup(); } catch { /* already gone with the document */ } };
  }, [doc, pageNo, scale]); // eslint-disable-line react-hooks/exhaustive-deps

  const n = doc?.numPages ?? 0;
  const go = (p: number) => { if (doc && p >= 1 && p <= n) { setPageNo(p); setGoto(String(p)); } };
  return (
    <div className="st-viewer__pdf" data-testid="local-pdf" data-pages={n} data-page={pageNo} data-busy={busy}>
      {offline && <p className="st-viewer__offline" role="status">{t('student.local.offlinePdf')}</p>}
      <div className="st-viewer__bar">
        <IconButton icon="chevronBack" label={t('student.local.prevPage')} onClick={() => go(pageNo - 1)} disabledReason={pageNo <= 1 ? t('student.local.firstPage') : undefined} />
        <span aria-live="polite" data-testid="page-count">{t('student.local.pageOf', { n: formatNumber(pageNo, fmt), total: formatNumber(n, fmt) })}</span>
        <IconButton icon="chevronNext" label={t('student.local.nextPage')} onClick={() => go(pageNo + 1)} disabledReason={pageNo >= n ? t('student.local.lastPage') : undefined} />
        <form className="st-goto" onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); go(Number(goto)); }}>
          <TextField label={t('student.local.goto')} type="number" min={1} max={n || 1} value={goto} onChange={(e: ChangeEvent<HTMLInputElement>) => setGoto(e.target.value)} />
          <Button size="sm" type="submit">{t('student.local.go')}</Button>
        </form>
        <Button size="sm" onClick={() => setScale((s) => Math.max(0.5, (s === 'width' ? 1 : s) - 0.25))} aria-label={t('student.local.zoomOut')}>−</Button>
        <Button size="sm" onClick={() => setScale((s) => Math.min(4, (s === 'width' ? 1 : s) + 0.25))} aria-label={t('student.local.zoomIn')}>+</Button>
        <Button size="sm" variant={scale === 'width' ? 'primary' : 'secondary'} aria-pressed={scale === 'width'} onClick={() => setScale('width')}>{t('student.local.fitWidth')}</Button>
        {offline === false && <Button size="sm" variant="ghost" onClick={() => setAttempt((a) => a + 1)}>{t('student.local.rerender')}</Button>}
      </div>
      <div ref={wrap} className="st-viewer__pdfwrap">
        {busy && <div className="st-viewer__busy"><Spinner label={t('student.local.rendering')} /></div>}
        <div className="st-pdfpage">
          <canvas ref={canvas} aria-hidden="true" />
          <div ref={textBox} className="textLayer st-textlayer" />
          {links.map((l, i) => (
            <button key={i} type="button" className="st-pdflink" style={l.style} onClick={() => setLink(l.url)} aria-label={t('student.local.linkSr', { url: l.url })} />
          ))}
        </div>
      </div>
      <p className="st-small st-muted">{t('student.local.pdfNote', { mode: t(`student.local.canvas.${maxPx.profile}`) })}</p>
      {link && (
        <div className="st-local__confirm" role="alert">
          <p>{t('student.local.leaveTitle')}</p>
          <p dir="ltr" className="st-filename">{link}</p>
          <div className="st-sim__row">
            <a className="ui-btn ui-btn--primary ui-btn-link" href={link} target="_blank" rel="noopener noreferrer" onClick={() => setLink(null)}><span className="ui-btn__label">{t('student.local.leaveGo')}</span></a>
            <Button onClick={() => setLink(null)}>{t('student.local.cancel')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The viewer dialog: named after the file, focus trapped, Esc closes and focus returns to the opener (Modal from 1A). */
export function LocalViewer({ file, kind, session, initialProblem, onClose, onPickAgain }: {
  file: File; kind: LocalKind; session: LocalFileSession; initialProblem: ViewerProblem | null; onClose: () => void; onPickAgain: () => void;
}) {
  const { t, fmt } = useApp();
  const [problem, setProblem] = useState<ViewerProblem | null>(initialProblem ?? (kind === 'unsupported' || kind === 'subtitle' ? 'unsupported' : null));
  const [url, setUrl] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (problem || kind === 'pdf') return undefined;
    if (kind === 'video') {
      const probe = document.createElement('video');
      if (file.type && probe.canPlayType(file.type) === '' && !['video/quicktime'].includes(file.type)) { setProblem('codec'); return undefined; }
    }
    const u = session.open(file);
    setUrl(u);
    return () => { setUrl(null); session.revoke(u); };
  }, [file, kind, problem, session, retry]);

  const onProblem = (p: ViewerProblem) => { if (url) session.revoke(url); setUrl(null); setProblem(p); };

  return (
    <Modal open onClose={onClose} title={isolate(file.name)} footer={<Button onClick={onClose}>{t('student.form.close')}</Button>}>
      <div className="st-viewer" data-testid="local-viewer" data-kind={kind}>
        <p className="st-viewer__meta st-small st-muted">
          {t('student.local.meta', { kind: t(`student.local.kind.${kind}`), size: formatBytes(file.size, fmt, t) })} · {t('student.local.onlyHere')}
        </p>
        {problem ? <Problem kind={problem} onPickAgain={onPickAgain} onRetry={() => { setProblem(null); setRetry((r) => r + 1); }} /> : (
          <>
            {kind === 'video' && url && <VideoView file={file} url={url} session={session} onProblem={onProblem} />}
            {kind === 'image' && url && <ImageView file={file} url={url} onProblem={onProblem} />}
            {kind === 'pdf' && <PdfView key={retry} file={file} onProblem={onProblem} />}
          </>
        )}
      </div>
    </Modal>
  );
}
