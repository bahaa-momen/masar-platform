import { useApp } from '../../../src/i18n/I18nProvider';
import { TextArea } from '../../../src/components/ui';

/** 14A-4 (owner, item 8): the output's language (same as the material / Arabic / English) and her note (≤ 300). */
export function OutLangNote({ outLang, setOutLang, note, setNote, prefix }: {
  outLang: 'same' | 'ar' | 'en'; setOutLang: (v: 'same' | 'ar' | 'en') => void; note: string; setNote: (v: string) => void; prefix: 'exam' | 'guide';
}) {
  const { t } = useApp();
  const O = 'product.student.assistant.out';
  return (
    <>
      <fieldset className="as-fieldset">
        <legend>{t(`${O}.lang.${prefix}`)}</legend>
        <div className="as-chips" role="radiogroup" aria-label={t(`${O}.lang.${prefix}`)}>
          {(['same', 'ar', 'en'] as const).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={outLang === l} className="as-chip" data-on={outLang === l} onClick={() => setOutLang(l)} data-testid={`${prefix}-lang-${l}`}>{t(`${O}.${l}`)}</button>
          ))}
        </div>
      </fieldset>
      <TextArea label={t(`${O}.note`)} hint={t(`${O}.noteHint.${prefix}`)} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} data-testid={`${prefix}-note`} />
    </>
  );
}
