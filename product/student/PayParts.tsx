import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Modal, TextArea, TextField, useToast } from '../../src/components/ui';
import { Icon } from '../../src/components/icons/Icon';
import { formatDate } from '../../src/lib/format';
import { useProductAuth } from '../auth/ProductAuth';
import { formatMoney } from '../pricing/money';
import {
  payErrorOf, receiptProblem, REFERENCE_MAX, sendCoinRequest, sendPayRequest, withdrawPayRequest,
  type CoinPack, type PayMethod, type PayRequest, type Plan,
} from '../pricing/api';

/**
 * Phase 13K (owner, 2026-11-27) — paying without a chat. The student picks a plan, sees the ways to pay
 * the owner typed in the admin (number, holder, note — never invented), pays, and sends the receipt's
 * picture or the transfer's reference. The owner or the manager approves it in the admin, and the
 * subscription is activated through the same path as before. WhatsApp stays as the other way.
 */
const P = 'product.pricing.pay';

/** The state of her latest request, on the plans card. */
export function PayStatus({ req, onChanged }: { req: PayRequest | null; onChanged: () => void }) {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!req || req.status === 'withdrawn') return null;
  const recent = req.decidedAt ? Date.now() - Date.parse(req.decidedAt) < 7 * 86400000 : false;
  if (req.status === 'approved' && !recent) return null;
  const withdraw = async () => {
    setBusy(true);
    try { await withdrawPayRequest(client, req.id); toast.show(t(`${P}.withdrawn`), 'success'); onChanged(); } catch { toast.show(t(`${P}.errors.network`), 'error'); }
    setBusy(false);
  };
  const tone = req.status === 'pending' ? 'warning' : req.status === 'approved' ? 'success' : 'danger';
  return (
    <div className={`pay-status is-${req.status}`} role="status" data-testid="pay-status" data-state={req.status}>
      <div className="pay-status__head">
        <Badge tone={tone}>{t(`${P}.state.${req.status}`)}</Badge>
        <span className="st-small st-muted">{t(`${P}.sentOn`, { date: formatDate(new Date(req.createdAt), fmt), amount: t('product.pricing.price', { n: formatMoney(req.amount, fmt) }) })}</span>
      </div>
      <p className="st-small">{t(`${P}.stateDesc.${req.status}`)}</p>
      {req.status === 'rejected' && req.rejectReason && <p className="st-small"><strong>{t(`${P}.reason`)}</strong> {req.rejectReason}</p>}
      {req.status === 'pending' && <div><Button size="sm" variant="ghost" loading={busy} onClick={() => { void withdraw(); }} data-testid="pay-withdraw">{t(`${P}.withdraw`)}</Button></div>}
    </div>
  );
}

/** «Pay and send the receipt» for one plan — or (14A) for one pack of coins. */
export function PayDialog({ plan, pack = null, amount, code, methods, open, onClose, onSent }: {
  plan: Plan | null; pack?: CoinPack | null; amount: number; code: string | null; methods: PayMethod[]; open: boolean; onClose: () => void; onSent: () => void;
}) {
  const { t, fmt, settings } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const formId = useId();
  const fileId = useId();
  const en = settings.language === 'en';
  const [method, setMethod] = useState<string>('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    setMethod(methods.length === 1 ? methods[0].id : ''); setReference(''); setNote(''); setFile(null); setFileErr(null); setTried(false); setFailed(null);
  }, [open, methods]);
  const chosen = methods.find((m) => m.id === method) ?? null;
  const noProof = !file && !reference.trim();
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!f) return;
    const bad = receiptProblem(f);
    if (bad) { setFile(null); setFileErr(t(`${P}.file.${bad}`)); return; }
    setFile(f); setFileErr(null);
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.show(t(`${P}.copied`), 'success'); } catch { /* the number is shown; she can copy it by hand */ }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!chosen || noProof || busy) return;
    setBusy(true); setFailed(null);
    try {
      if (pack) await sendCoinRequest(client, { packId: pack.id, methodId: chosen.id, reference, note, file });
      else if (plan) await sendPayRequest(client, { planId: plan.id, methodId: chosen.id, code, reference, note, file });
      toast.show(t(`${P}.sent`), 'success');
      onSent();
    } catch (x) {
      setFailed(t(`${P}.errors.${payErrorOf(x)}`));
    }
    setBusy(false);
  };
  return (
    <Modal open={open} onClose={onClose} title={t(`${P}.title`)}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t(`${P}.cancel`)}</Button>
        <Button variant="primary" type="submit" form={formId} loading={busy} data-testid="pay-send">{t(`${P}.send`)}</Button>
      </>}>
      <form id={formId} className="st-stack pay-form" onSubmit={(e: FormEvent) => { void submit(e); }} noValidate data-testid="pay-form">
        <p className="pay-sum"><bdi>{pack ? `${en ? pack.nameEn : pack.nameAr} · ${t('product.pricing.coins.packLine', { n: pack.coins })}` : plan ? (en ? plan.nameEn : plan.nameAr) : ''}</bdi> · <strong>{t('product.pricing.price', { n: formatMoney(amount, fmt) })}</strong>
          {code && <span className="st-small st-muted"> · {t(`${P}.withCode`, { code })}</span>}</p>
        <ol className="pay-steps st-small">
          <li>{t(`${P}.step1`, { amount: t('product.pricing.price', { n: formatMoney(amount, fmt) }) })}</li>
          <li>{t(`${P}.step2`)}</li>
          <li>{t(`${P}.step3`)}</li>
        </ol>
        <fieldset className="pay-methods">
          <legend className="ui-field__label">{t(`${P}.method`)}</legend>
          {methods.map((m) => (
            <label key={m.id} className={`pay-method${method === m.id ? ' is-on' : ''}`} data-method={m.id}>
              <input type="radio" name="pay-method" value={m.id} checked={method === m.id} onChange={() => setMethod(m.id)} />
              <span className="pay-method__body">
                <span className="pay-method__name">{en ? m.nameEn : m.nameAr}</span>
                <span className="pay-method__acct"><bdi dir="ltr">{m.account}</bdi>
                  <button type="button" className="pay-copy" onClick={(ev) => { ev.preventDefault(); void copy(m.account); }}>{t(`${P}.copy`)}</button></span>
                {m.holder && <span className="st-small st-muted">{t(`${P}.holder`, { name: m.holder })}</span>}
                {(en ? m.noteEn ?? m.noteAr : m.noteAr) && <span className="st-small">{en ? m.noteEn ?? m.noteAr : m.noteAr}</span>}
              </span>
            </label>
          ))}
          {tried && !chosen && <p className="pay-error" role="alert">{t(`${P}.errors.pickMethod`)}</p>}
        </fieldset>
        <div className="pay-file">
          <span className="ui-field__label">{t(`${P}.file.label`)}</span>
          <p className="st-small st-muted" id={`${fileId}-hint`}>{t(`${P}.file.hint`)}</p>
          {/* the browser's own picker writes its labels in its language — a button of ours opens it instead */}
          <input ref={picker} id={fileId} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={pick} className="visually-hidden" tabIndex={-1} aria-hidden="true" data-testid="pay-file" />
          <div><Button icon="upload" onClick={() => picker.current?.click()} aria-describedby={`${fileId}-hint`} data-testid="pay-file-pick">{t(file ? `${P}.file.change` : `${P}.file.pick`)}</Button></div>
          {file && <p className="st-small"><Icon name="check" size={14} /> <bdi>{file.name}</bdi> <button type="button" className="pay-link" onClick={() => setFile(null)}>{t(`${P}.file.remove`)}</button></p>}
          {fileErr && <p className="pay-error" role="alert">{fileErr}</p>}
        </div>
        <TextField name="pay-reference" dir="ltr" maxLength={REFERENCE_MAX} label={t(`${P}.reference`)} hint={t(`${P}.referenceHint`)} value={reference}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setReference(e.target.value)} />
        {tried && noProof && <p className="pay-error" role="alert">{t(`${P}.errors.proof`)}</p>}
        <TextArea name="pay-note" rows={2} maxLength={500} label={t(`${P}.note`)} value={note} onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setNote(e.target.value)} />
        {failed && <p className="pay-error" role="alert" data-testid="pay-failed">{failed}</p>}
      </form>
    </Modal>
  );
}
