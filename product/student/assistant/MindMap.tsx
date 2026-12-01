import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, TextField, useToast } from '../../../src/components/ui';
import { appHref } from '../../../src/features/app/nav';
import { formatDate } from '../../../src/lib/format';
import { useAcademic } from '../courses/AcademicProvider';
import { AiError, deleteMindMap, loadMindMaps, makeMindMap, saveMindMap, updateMindMap, type AcademicData, type MindMap } from '../courses/api';
import { layout, relabel, type Layout } from './mindLayout';
import { OutLangNote } from './OutLangNote';
import { chatError } from './model';
import { Rate, useRatings } from './Rate';
import { useAssistantVisible } from './visibility';

/**
 * 14H (B3-2 a) — the mind map of a lecture (or a course): the assistant (Sonnet, the coins of a
 * generate) draws it from the lecture's notes and up to 3 linked files; it is kept in her account (her
 * own content: staff never see it). Drawn here as an interactive picture: fold / unfold a branch,
 * zoom, rename a node, save it as a PNG picture. Texts: product.student.assistant.mind.*
 */
const M = 'product.student.assistant.mind';
const MAX_FILES = 3;
const READABLE = (m: string) => m === 'application/pdf' || /^image\/(png|jpeg|webp|gif)$/.test(m) || m.startsWith('text/') || /officedocument|msword|presentation/.test(m);

export function MindMapPanel({ data, courseId, lectureId }: { data: AcademicData; courseId: string; lectureId?: string }) {
  const { t, fmt, settings } = useApp();
  const toast = useToast();
  const { writeReason } = useAcademic();
  const on = useAssistantVisible();
  const course = data.courses.find((c) => c.id === courseId);
  const lecture = lectureId ? data.lectures.find((l) => l.id === lectureId) : undefined;
  const [list, setList] = useState<MindMap[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState(true);
  const [title, setTitle] = useState('');
  const [outLang, setOutLang] = useState<'same' | 'ar' | 'en'>(settings.language === 'en' ? 'en' : 'ar');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const stopper = useRef<AbortController | null>(null);

  const files = useMemo(() => {
    const lectureIds = new Set(lectureId ? [lectureId] : data.lectures.filter((l) => l.courseId === courseId).map((l) => l.id));
    const ids = new Set(data.fileLinks.filter((x) => (lectureId ? x.kind === 'lecture' && x.targetId === lectureId : (x.kind === 'course' && x.targetId === courseId) || (x.kind === 'lecture' && lectureIds.has(x.targetId)))).map((x) => x.fileId));
    return data.files.filter((f) => ids.has(f.id) && f.status === 'ready' && READABLE(f.mimeType)).sort((a, b) => a.name.localeCompare(b.name));
  }, [data.fileLinks, data.files, data.lectures, courseId, lectureId]);
  const hasNotes = Boolean(lecture?.notes.trim());

  const read = useCallback(async () => {
    try { const l = await loadMindMaps(lectureId ? { lectureId } : { courseId }); setList(l); setSel((s) => (s && l.some((m) => m.id === s) ? s : l[0]?.id ?? null)); } catch { setList([]); }
  }, [courseId, lectureId]);
  useEffect(() => { void read(); }, [read]);
  useEffect(() => { setPicked(new Set(files.slice(0, MAX_FILES).map((f) => f.id))); }, [files]);
  useEffect(() => { setTitle(t(`${M}.defaultTitle`, { name: lecture?.title || course?.name || '' })); }, [course?.name, lecture?.title, t]);
  const ratings = useRatings('mindmap', useMemo(() => (list ?? []).map((m) => m.id), [list]));

  if (on !== true) return null;
  const map = list?.find((m) => m.id === sel) ?? null;

  const build = async () => {
    const chosen = [...picked];
    const withNotes = notes && hasNotes;
    if (!chosen.length && !withNotes) { setErr('pickSource'); return; }
    setErr(null); setBusy(true);
    const ctrl = new AbortController(); stopper.current = ctrl;
    try {
      const name = title.trim() || t(`${M}.defaultTitle`, { name: '' });
      const r = await makeMindMap({ title: name, lang: settings.language === 'en' ? 'en' : 'ar', outLang, note, lectureId: withNotes && lectureId ? lectureId : null,
        files: chosen.slice(0, MAX_FILES).map((id) => ({ id, from: null, to: null })) }, ctrl.signal);
      const m = await saveMindMap({ courseId: course ? courseId : null, lectureId: lectureId ?? null, title: name, tree: r.tree, sources: r.sources, model: r.model });
      setSel(m.id); setBuilding(false);
      toast.show(t(`${M}.saved`), 'success');
      await read();
    } catch (e) { setErr(e instanceof AiError ? e.code : 'unreachable'); } finally { setBusy(false); stopper.current = null; }
  };
  const remove = async () => {
    if (!map) return;
    try { await deleteMindMap(map.id); setSel(null); setConfirm(false); toast.show(t(`${M}.deleted`), 'success'); await read(); }
    catch { toast.show(t(`${M}.failed`), 'error'); }
  };

  return (
    <Card title={t(`${M}.title`)} headingLevel={2} data-testid="mind-panel" data-count={list?.length ?? 0}>
      <div className="mm">
        {list && list.length > 1 && !building && (
          <div className="gd-tabs" role="tablist" aria-label={t(`${M}.list`)}>
            {list.map((m) => <button key={m.id} type="button" role="tab" aria-selected={m.id === sel} className="gd-tab" onClick={() => setSel(m.id)}>{m.title}</button>)}
          </div>
        )}
        {map && !building ? (
          <>
            <MindView map={map} writeReason={writeReason} onSaved={() => { void read(); }} />
            <p className="st-small st-muted">
              <Badge tone="gold">{t('product.student.assistant.chat.generated')}</Badge>{' '}
              {t(`${M}.meta`, { date: formatDate(new Date(map.updatedAt), fmt) })}
              {map.sources.length > 0 && <> · {map.sources.map((x) => x.name).filter(Boolean).join(t('student.common.listSep'))}</>}
            </p>
            <Rate feature="mindmap" target={map.id} initial={ratings.get(map.id) ?? null} />
            <div className="as-actions">
              <Button icon="plus" variant="ghost" disabledReason={writeReason} onClick={() => setBuilding(true)} data-testid="mind-new">{t(`${M}.new`)}</Button>
              <Button icon="trash" variant="ghost" disabledReason={writeReason} onClick={() => setConfirm(true)} data-testid="mind-delete">{t(`${M}.delete`)}</Button>
            </div>
          </>
        ) : (
          <div className="gd-build" data-testid="mind-build">
            <p className="st-small">{t(`${M}.desc`)}</p>
            <TextField name="mind-title" label={t(`${M}.titleLabel`)} maxLength={200} value={title} onChange={(e: ChangeEvent<HTMLInputElement>) => setTitle(e.currentTarget.value)} />
            {files.length > 0 ? (
              <fieldset className="gd-sources">
                <legend className="ui-field__label">{t(`${M}.sources`, { n: MAX_FILES })}</legend>
                {files.map((f) => (
                  <Checkbox key={f.id} name={`mind-file-${f.id}`} label={f.name} checked={picked.has(f.id)}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      const v = e.currentTarget.checked;
                      setPicked((s) => { const x = new Set(s); if (v) { if (x.size < MAX_FILES) x.add(f.id); } else x.delete(f.id); return x; });
                    }} />
                ))}
              </fieldset>
            ) : <p className="st-small st-muted">{t(`${M}.noFiles`)} <a href={appHref('library')}>{t('product.student.assistant.guide.toLibrary')}</a></p>}
            {hasNotes && <Checkbox name="mind-notes" label={t(`${M}.useNotes`)} checked={notes} onChange={(e: ChangeEvent<HTMLInputElement>) => setNotes(e.currentTarget.checked)} />}
            <OutLangNote outLang={outLang} setOutLang={setOutLang} note={note} setNote={setNote} prefix="guide" />
            <p className="st-small st-muted">{t(`${M}.cost`)}</p>
            <div className="as-actions">
              {busy ? <Button onClick={() => stopper.current?.abort()} data-testid="mind-stop">{t('product.student.assistant.chat.stop')}</Button>
                : <Button variant="primary" icon="spark" disabledReason={writeReason ?? ((files.length || hasNotes) ? undefined : t(`${M}.noSource`))} onClick={() => { void build(); }} data-testid="mind-build-run">{t(`${M}.build`)}</Button>}
              {map && !busy && <Button variant="ghost" onClick={() => setBuilding(false)}>{t(`${M}.cancel`)}</Button>}
            </div>
            {busy && <p className="st-small as-typing" role="status">{t(`${M}.drawing`)}</p>}
          </div>
        )}
        {err && <p className="as-stop" role="alert" data-testid="mind-error" data-code={err}>{err === 'pickSource' ? t(`${M}.pickSource`) : t(`product.student.assistant.chat.errors.${chatError(err)}`)}</p>}
      </div>
      <Modal open={confirm} onClose={() => setConfirm(false)} title={t(`${M}.deleteTitle`)}
        footer={<><Button onClick={() => setConfirm(false)}>{t(`${M}.cancel`)}</Button><Button variant="danger" onClick={() => { void remove(); }} data-testid="mind-delete-confirm">{t(`${M}.delete`)}</Button></>}>
        <p>{t(`${M}.deleteDesc`)}</p>
      </Modal>
    </Card>
  );
}

const ZOOMS = [0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5];

/** The drawn map: fold a branch (click a node with branches), zoom, rename a node, save as PNG. */
function MindView({ map, writeReason, onSaved }: { map: MindMap; writeReason?: string; onSaved: () => void }) {
  const { t, settings } = useApp();
  const toast = useToast();
  const rtl = settings.language !== 'en';
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const [zoom, setZoom] = useState(3);
  const [picked, setPicked] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const svg = useRef<SVGSVGElement | null>(null);
  useEffect(() => { setFolded(new Set()); setPicked(null); }, [map.id]);
  const L: Layout = useMemo(() => layout(map.tree, folded, rtl), [map.tree, folded, rtl]);
  const byPath = useMemo(() => new Map(L.nodes.map((n) => [n.path, n])), [L]);
  const z = ZOOMS[zoom];
  const toggle = (path: string, hasKids: boolean) => {
    setPicked(path);
    setLabel(labelAt(map.tree, path));
    if (hasKids && path !== '0') setFolded((f) => { const x = new Set(f); if (x.has(path)) x.delete(path); else x.add(path); return x; });
  };
  const rename = async () => {
    if (!picked || !label.trim()) return;
    try { await updateMindMap(map.id, { tree: relabel(map.tree, picked, label) }); toast.show(t(`${M}.renamed`), 'success'); setPicked(null); onSaved(); }
    catch { toast.show(t(`${M}.failed`), 'error'); }
  };
  const exportPng = async () => {
    const el = svg.current;
    if (!el) return;
    try { await savePng(el, L.width, L.height, `${map.title}.png`); } catch { toast.show(t(`${M}.pngFailed`), 'error'); }
  };
  const edge = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => {
    const out = rtl ? a.x : a.x + a.w; const inn = rtl ? b.x + b.w : b.x;
    const y1 = a.y + a.h / 2; const y2 = b.y + b.h / 2; const mid = (out + inn) / 2;
    return `M${out},${y1} C${mid},${y1} ${mid},${y2} ${inn},${y2}`;
  };

  return (
    <div className="mm-view" data-testid="mind-view" data-nodes={L.nodes.length}>
      <div className="mm-tools" role="toolbar" aria-label={t(`${M}.tools`)}>
        <Button size="sm" variant="ghost" disabledReason={zoom === 0 ? t(`${M}.zoomMin`) : undefined} onClick={() => setZoom((x) => Math.max(0, x - 1))} aria-label={t(`${M}.zoomOut`)} data-testid="mind-zoom-out">−</Button>
        <span className="st-small" aria-live="polite">{Math.round(z * 100)}%</span>
        <Button size="sm" variant="ghost" disabledReason={zoom === ZOOMS.length - 1 ? t(`${M}.zoomMax`) : undefined} onClick={() => setZoom((x) => Math.min(ZOOMS.length - 1, x + 1))} aria-label={t(`${M}.zoomIn`)} data-testid="mind-zoom-in">+</Button>
        <Button size="sm" variant="ghost" onClick={() => setFolded(new Set())} data-testid="mind-unfold">{t(`${M}.unfold`)}</Button>
        <Button size="sm" variant="ghost" onClick={() => setFolded(new Set(L.nodes.filter((n) => n.depth === 1 && n.hasKids).map((n) => n.path)))} data-testid="mind-fold">{t(`${M}.fold`)}</Button>
        <Button size="sm" icon="download" onClick={() => { void exportPng(); }} data-testid="mind-png">{t(`${M}.png`)}</Button>
      </div>
      <div className="mm-canvas" tabIndex={0} aria-label={t(`${M}.canvas`)}>
        <svg ref={svg} className="mm-svg" xmlns="http://www.w3.org/2000/svg" width={L.width * z} height={L.height * z} viewBox={`0 0 ${L.width} ${L.height}`} role="img" aria-label={map.title}>
          <rect className="mm-bg" x={0} y={0} width={L.width} height={L.height} />
          {L.links.map((k) => {
            const a = byPath.get(k.from); const b = byPath.get(k.to);
            return a && b ? <path key={k.to} className={`mm-link mm-b${(b.branch + 6) % 6}`} d={edge(a, b)} /> : null;
          })}
          {L.nodes.map((n) => (
            <g key={n.path} className={`mm-node mm-d${Math.min(n.depth, 3)} mm-b${(n.branch + 6) % 6}${picked === n.path ? ' is-picked' : ''}`} transform={`translate(${n.x},${n.y})`}
              role="button" tabIndex={0} aria-expanded={n.hasKids ? !n.folded : undefined} aria-label={n.lines.join(' ')}
              onClick={() => toggle(n.path, n.hasKids)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(n.path, n.hasKids); } }}
              data-testid="mind-node" data-path={n.path} data-folded={n.folded}>
              <rect className="mm-box" width={n.w} height={n.h} rx={n.depth === 0 ? 14 : 10} />
              <text className="mm-text" x={n.w / 2} y={9 + 13} textAnchor="middle" direction={rtl ? 'rtl' : 'ltr'}>
                {n.lines.map((l, i) => <tspan key={i} x={n.w / 2} dy={i === 0 ? 0 : 18}>{l}</tspan>)}
              </text>
              {n.folded && <g className="mm-more"><circle cx={rtl ? 0 : n.w} cy={n.h / 2} r={9} /><text x={rtl ? 0 : n.w} y={n.h / 2 + 4} textAnchor="middle">+</text></g>}
            </g>
          ))}
        </svg>
      </div>
      {picked && (
        <div className="mm-edit" data-testid="mind-edit">
          <TextField name="mind-node-label" label={t(`${M}.nodeLabel`)} maxLength={80} value={label} onChange={(e: ChangeEvent<HTMLInputElement>) => setLabel(e.currentTarget.value)} />
          <div className="as-actions">
            <Button size="sm" variant="primary" disabledReason={writeReason ?? (label.trim() ? undefined : t(`${M}.nodeEmpty`))} onClick={() => { void rename(); }} data-testid="mind-rename">{t(`${M}.rename`)}</Button>
            <Button size="sm" variant="ghost" onClick={() => setPicked(null)}>{t(`${M}.cancel`)}</Button>
          </div>
        </div>
      )}
      <p className="st-small st-muted">{t(`${M}.howTo`)}</p>
    </div>
  );
}

function labelAt(root: MindMap['tree'], path: string): string {
  let n = root;
  for (const i of path.split('.').slice(1).map(Number)) n = n.children[i] ?? n;
  return n.label;
}

/** The map as a PNG: a copy of the drawing with its computed colours and fonts written in, drawn at 2× on a canvas. */
async function savePng(el: SVGSVGElement, w: number, h: number, name: string): Promise<void> {
  const copy = el.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('width', String(w * 2)); copy.setAttribute('height', String(h * 2));
  const src = el.querySelectorAll('*'); const dst = copy.querySelectorAll('*');
  const PROPS = ['fill', 'stroke', 'stroke-width', 'font-family', 'font-size', 'font-weight', 'opacity'];
  src.forEach((s, i) => {
    const cs = getComputedStyle(s as Element);
    const d = dst[i] as SVGElement;
    d.setAttribute('style', PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';'));
  });
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error('img')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = w * 2; canvas.height = h * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
    if (!blob) throw new Error('png');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'mind-map.png';
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } finally { URL.revokeObjectURL(url); }
}
