import { useEffect, useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Card, Segmented, useToast } from '../../src/components/ui';
import { useProductAuth } from '../auth/ProductAuth';
import { loadAddressAs, saveAddressAs, type AddressAs } from '../pricing/api';

/**
 * 14A-3 / 14A-4 (P-12, owner choice "6a" and item 7): how the assistant addresses the student — male / female
 * (nothing chosen = masculine). Asked at registration (optional) and kept in Settings; the assistant page
 * shows a card only to someone who has not chosen yet.
 */
const A = 'product.student.assistant.address';

function useAddress() {
  const { t } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [v, setV] = useState<AddressAs | undefined>(undefined);
  const [initial, setInitial] = useState<AddressAs | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void loadAddressAs(client).then((x) => { if (live) { setV(x); setInitial(x); } }).catch(() => { if (live) { setV(null); setInitial(null); } });
    return () => { live = false; };
  }, [client]);
  const choose = async (x: 'm' | 'f') => {
    const was = v ?? null;
    setV(x);
    try { await saveAddressAs(client, x); toast.show(t(`${A}.saved`), 'success'); } catch { setV(was); toast.show(t(`${A}.failed`), 'error'); }
  };
  return { v, initial, choose };
}

/** The choice as a row (Settings). */
export function AddressSetting() {
  const { t } = useApp();
  const { v, choose } = useAddress();
  return (
    <div data-testid="ai-address" data-as={v ?? ''}>
      <Segmented legend={t(`${A}.title`)} name="address-as" value={v ?? ''}
        options={[{ value: 'm', label: t(`${A}.m`) }, { value: 'f', label: t(`${A}.f`) }]}
        onChange={(x) => { if (x === 'm' || x === 'f') void choose(x); }} />
      <p className="st-small st-muted">{t(`${A}.hint`)}</p>
    </div>
  );
}

/** The card in the assistant page: only while nothing was chosen (it stays until the page is opened again). */
export function AddressCard() {
  const { t } = useApp();
  const { v, initial, choose } = useAddress();
  if (initial !== null) return null;
  return (
    <Card title={t(`${A}.title`)} headingLevel={2} data-testid="ai-address-card" data-as={v ?? ''}>
      <div className="as-chips" role="radiogroup" aria-label={t(`${A}.title`)}>
        {(['m', 'f'] as const).map((x) => (
          <button key={x} type="button" role="radio" aria-checked={v === x} className="as-chip" data-on={v === x} onClick={() => { void choose(x); }} data-testid={`ai-address-${x}`}>{t(`${A}.${x}`)}</button>
        ))}
      </div>
      <p className="st-small st-muted">{t(`${A}.hint`)}</p>
    </Card>
  );
}
