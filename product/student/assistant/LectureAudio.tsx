import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, Select, useToast } from '../../../src/components/ui';
import { appHref } from '../../../src/features/app/nav';
import { formatDate, formatNumber } from '../../../src/lib/format';
import { useAcademic } from '../courses/AcademicProvider';
import {
  AiError, STT_MICROS_PER_MINUTE, createPage, deleteFiles, deleteTranscript, loadSttSettings, loadTranscripts, signedLink, streamAudioNotes, transcribeFile,
  type AcademicData, type LibFile, type SttProvider, type SttSettings, type Transcript,
} from '../courses/api';
import { useFreeTool } from '../../pricing/FreeLimits';
import { OutLangNote } from './OutLangNote';
import { chatError } from './model';
import { useAssistantVisible } from './visibility';

/**
 * 14G — a recording of a lecture → its text (OpenAI or ElevenLabs, as the owner allows; she picks when
 * both are on) → organised notes written into her notebook. The text is kept in her account (her own
 * content: staff never see it). G-3: she chooses to delete the recording after (default: keep).
 * Texts: product.student.assistant.audio.*
 */
const A = 'product.student.assistant.audio';
const isAudio = (f: LibFile) => f.status === 'ready' && /^(audio\/|video\/mp4$|video\/webm$)/.test(f.mimeType);
const AUDIO_ERRORS = ['invalid:notAudio', 'invalid:tooBig', 'invalid:tooLong', 'not_configured', 'noDuration'];

/** The length of a recording in seconds, read by the browser from a signed link (no download of the whole file). */
function durationOf(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const a = new Audio();
    const done = (v: number | null) => { a.removeAttribute('src'); a.load(); if (v && Number.isFinite(v) && v > 0) resolve(v); else reject(new Error('noDuration')); };
    a.preload = 'metadata';
    a.onloadedmetadata = () => {
      if (Number.isFinite(a.duration)) { done(a.duration); return; }
      // Some recordings report Infinity until the end is sought.
      a.ontimeupdate = () => { a.ontimeupdate = null; done(a.duration); };
      a.currentTime = 1e7;
    };
    a.onerror = () => done(null);
    window.setTimeout(() => done(null), 20000);
    a.src = url;
  });
}

export function LectureAudio({ data, courseId, lectureId }: { data: AcademicData; courseId: string; lectureId: string }) {
  const { t, fmt, settings } = useApp();
  const toast = useToast();
  const { writeReason, reload } = useAcademic();
  const on = useAssistantVisible();
  const free = !useFreeTool('audio'); // the owner's «recordings» tool for the free plan
  const lecture = data.lectures.find((l) => l.id === lectureId);
  const [stt, setStt] = useState<SttSettings | null>(null);
  const [list, setList] = useState<Transcript[] | null>(null);
  const [fileId, setFileId] = useState('');
  const [seconds, setSeconds] = useState<number | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [provider, setProvider] = useState<SttProvider | null>(null);
  const [agree, setAgree] = useState(false);
  const [dropAfter, setDropAfter] = useState(false);
  const [outLang, setOutLang] = useState<'same' | 'ar' | 'en'>(settings.language === 'en' ? 'en' : 'ar');
  const [note, setNote] = useState('');
  const [stage, setStage] = useState<'idle' | 'text' | 'notes'>('idle');
  const [draft, setDraft] = useState('');
  const [err, setErr] = useState<{ code: string; detail?: Record<string, unknown> } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const stopper = useRef<AbortController | null>(null);

  /** Recordings linked to this lecture first, then the rest of her library. */
  const files = useMemo(() => {
    const linked = new Set(data.fileLinks.filter((x) => x.kind === 'lecture' && x.targetId === lectureId).map((x) => x.fileId));
    const all = data.files.filter(isAudio);
    return [...all.filter((f) => linked.has(f.id)), ...all.filter((f) => !linked.has(f.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))];
  }, [data.fileLinks, data.files, lectureId]);
  const file = files.find((f) => f.id === fileId) ?? null;

  const read = useCallback(async () => { try { setList(await loadTranscripts(lectureId)); } catch { setList([]); } }, [lectureId]);
  useEffect(() => { void read(); }, [read]);
  useEffect(() => { void loadSttSettings().then((s) => { setStt(s); setProvider((p) => p ?? s.providers[0] ?? null); }).catch(() => setStt(null)); }, []);
  useEffect(() => { if (!fileId && files[0]) setFileId(files[0].id); }, [files, fileId]);
  useEffect(() => {
    setSeconds(null);
    if (!file) return;
    let live = true;
    setMeasuring(true);
    void signedLink(file, false).then(durationOf).then((s) => { if (live) setSeconds(s); }).catch(() => { if (live) setSeconds(null); }).finally(() => { if (live) setMeasuring(false); });
    return () => { live = false; };
  }, [file]);

  if (on !== true) return null;
  const minutes = seconds ? Math.ceil(seconds / 60) : null;
  const maxMin = stt?.maxMinutes ?? 120;
  const tooLong = minutes !== null && minutes > maxMin;
  const coins = minutes && provider && stt ? Math.ceil((minutes * STT_MICROS_PER_MINUTE[provider]) / stt.coinMicros) : null;
  const busy = stage !== 'idle';
  const why = writeReason
    ?? (free ? t(`${A}.free`) : undefined)
    ?? (!file ? t(`${A}.pickFile`) : undefined)
    ?? (measuring ? t(`${A}.measuring`) : undefined)
    ?? (seconds === null ? t(`${A}.noDuration`) : undefined)
    ?? (tooLong ? t(`${A}.tooLongNow`, { max: formatNumber(maxMin, fmt) }) : undefined)
    ?? (!agree ? t(`${A}.agreeFirst`) : undefined);

  const run = async () => {
    if (!file || !seconds) return;
    setErr(null); setDraft(''); setStage('text');
    const ctrl = new AbortController(); stopper.current = ctrl;
    const title = t(`${A}.defaultTitle`, { name: lecture?.title || file.name });
    try {
      const r = await transcribeFile({ fileId: file.id, lectureId, title, seconds, provider: stt && stt.providers.length > 1 ? provider : null }, ctrl.signal);
      if (!r.transcript) { setErr({ code: 'notSaved' }); return; }
      await read();
      setOpen(r.transcript.id);
      setStage('notes');
      let body = '';
      const n = await streamAudioNotes({ transcriptId: r.transcript.id, title, lang: settings.language === 'en' ? 'en' : 'ar', outLang, note }, (piece) => { body += piece; setDraft(body); }, ctrl.signal);
      const text = (n.body || body).trim();
      if (text) {
        await createPage({ courseId, lectureId, title, body: text });
        toast.show(t(`${A}.notesSaved`), 'success');
      }
      if (dropAfter) {
        try { await deleteFiles([file]); setFileId(''); await reload(); toast.show(t(`${A}.audioDeleted`), 'success'); }
        catch { toast.show(t(`${A}.audioKeepFailed`), 'error'); }
      }
    } catch (e) {
      setErr(e instanceof AiError ? { code: e.code, detail: e.detail } : { code: 'unreachable' });
    } finally { setStage('idle'); stopper.current = null; }
  };
  const remove = async (id: string) => {
    try { await deleteTranscript(id); setConfirm(null); toast.show(t(`${A}.deleted`), 'success'); await read(); }
    catch { toast.show(t(`${A}.failed`), 'error'); }
  };
  const errText = (e: { code: string; detail?: Record<string, unknown> }) => {
    if (e.code === 'notSaved') return t(`${A}.errors.notSaved`);
    if (AUDIO_ERRORS.includes(e.code)) return t(`${A}.errors.${e.code.replace(':', '_')}`, { max: formatNumber(Number(e.detail?.max_minutes ?? maxMin), fmt) });
    return t(`product.student.assistant.chat.errors.${chatError(e.code)}`);
  };
  const shown = list?.find((x) => x.id === open) ?? null;

  return (
    <Card title={t(`${A}.title`)} headingLevel={2} data-testid="audio-panel" data-count={list?.length ?? 0}>
      <div className="la">
        <p className="st-small">{t(`${A}.desc`)}</p>
        {files.length === 0 ? (
          <p className="st-small st-muted" data-testid="audio-none">{t(`${A}.noFiles`)} <a href={appHref('library')}>{t('product.student.assistant.guide.toLibrary')}</a></p>
        ) : (
          <>
            <Select name="audio-file" label={t(`${A}.file`)} value={fileId} disabled={busy}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => setFileId(e.currentTarget.value)}
              options={files.map((f) => ({ value: f.id, label: f.name }))} data-testid="audio-file" />
            <p className="st-small st-muted" data-testid="audio-length" data-minutes={minutes ?? ''}>
              {measuring ? t(`${A}.measuring`) : minutes !== null ? t(`${A}.length`, { n: formatNumber(minutes, fmt), max: formatNumber(maxMin, fmt) }) : file ? t(`${A}.noDuration`) : ''}
            </p>
            {stt && stt.providers.length > 1 && (
              <fieldset className="la-engines" data-testid="audio-engines">
                <legend className="ui-field__label">{t(`${A}.engine`)}</legend>
                {stt.providers.map((p) => (
                  <label key={p} className="la-engine">
                    <input type="radio" name="audio-engine" value={p} checked={provider === p} disabled={busy} onChange={() => setProvider(p)} />
                    <span>{t(`${A}.engines.${p}`)}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <OutLangNote outLang={outLang} setOutLang={setOutLang} note={note} setNote={setNote} prefix="guide" />
            {coins !== null && <p className="st-small" data-testid="audio-cost" data-coins={coins}>{t(`${A}.cost`, { n: formatNumber(coins, fmt) })}</p>}
            <Checkbox name="audio-agree" label={t(`${A}.agree`)} checked={agree} disabled={busy} onChange={(e: ChangeEvent<HTMLInputElement>) => setAgree(e.currentTarget.checked)} data-testid="audio-agree" />
            <Checkbox name="audio-drop" label={t(`${A}.dropAfter`)} checked={dropAfter} disabled={busy} onChange={(e: ChangeEvent<HTMLInputElement>) => setDropAfter(e.currentTarget.checked)} data-testid="audio-drop" />
            <div className="as-actions">
              {busy ? <Button onClick={() => stopper.current?.abort()} data-testid="audio-stop">{t('product.student.assistant.chat.stop')}</Button>
                : <Button variant="primary" icon="spark" disabledReason={why} onClick={() => { void run(); }} data-testid="audio-run">{t(`${A}.run`)}</Button>}
            </div>
            {stage === 'text' && <p className="st-small as-typing" role="status" data-testid="audio-working">{t(`${A}.working`)}</p>}
            {stage === 'notes' && <p className="st-small as-typing" role="status">{t(`${A}.writing`)}</p>}
            {stage === 'notes' && draft && <pre className="la-draft" data-testid="audio-draft">{draft}</pre>}
          </>
        )}
        {err && <p className="as-stop" role="alert" data-testid="audio-error" data-code={err.code}>{errText(err)}</p>}
        {list && list.length > 0 && (
          <div className="la-list" data-testid="audio-list">
            <h3 className="la-h">{t(`${A}.past`)}</h3>
            {list.map((x) => (
              <div key={x.id} className="la-item" data-testid="audio-item">
                <button type="button" className="la-open" aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? null : x.id)}>{x.title}</button>
                <span className="st-small st-muted">
                  <Badge tone="gold">{t(`${A}.engines.${x.provider}`)}</Badge>{' '}
                  {t(`${A}.meta`, { n: formatNumber(Math.ceil(x.seconds / 60), fmt), date: formatDate(new Date(x.createdAt), fmt) })}
                </span>
                <Button size="sm" icon="trash" variant="ghost" disabledReason={writeReason} onClick={() => setConfirm(x.id)} data-testid="audio-delete">{t(`${A}.delete`)}</Button>
              </div>
            ))}
            {shown && <pre className="la-text" data-testid="audio-text">{shown.body}</pre>}
          </div>
        )}
      </div>
      <Modal open={confirm !== null} onClose={() => setConfirm(null)} title={t(`${A}.deleteTitle`)}
        footer={<><Button onClick={() => setConfirm(null)}>{t(`${A}.cancel`)}</Button><Button variant="danger" onClick={() => { if (confirm) void remove(confirm); }} data-testid="audio-delete-confirm">{t(`${A}.delete`)}</Button></>}>
        <p>{t(`${A}.deleteDesc`)}</p>
      </Modal>
    </Card>
  );
}
