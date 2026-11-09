import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Icon, type IconName } from '../icons/Icon';
import { cx } from '../../lib/cx';

export type ToastTone = 'success' | 'error' | 'info';
interface ToastItem { id: number; message: string; tone: ToastTone }
interface ToastApi { show: (message: string, tone?: ToastTone) => void }

const ToastContext = createContext<ToastApi | null>(null);
const ICON: Record<ToastTone, IconName> = { success: 'check', error: 'alert', info: 'info' };

/** Polite live region for success/info, assertive for errors. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useApp();
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => setItems((l) => l.filter((x) => x.id !== id)), []);
  const show = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = ++seq.current;
    setItems((l) => [...l.slice(-3), { id, message, tone }]);
    window.setTimeout(() => dismiss(id), 6000);
  }, [dismiss]);

  const api = useMemo(() => ({ show }), [show]);
  const render = (list: ToastItem[]) => list.map((x) => (
    <div key={x.id} className={cx('ui-toast', `ui-toast--${x.tone}`)}>
      <Icon name={ICON[x.tone]} />
      <span className="ui-toast__msg">{x.message}</span>
      <button type="button" className="ui-toast__close" aria-label={t('ui.dismiss')} onClick={() => dismiss(x.id)}><Icon name="x" size={16} /></button>
    </div>
  ));

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="ui-toasts">
        <div role="status" aria-live="polite">{render(items.filter((x) => x.tone !== 'error'))}</div>
        <div role="alert" aria-live="assertive">{render(items.filter((x) => x.tone === 'error'))}</div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
