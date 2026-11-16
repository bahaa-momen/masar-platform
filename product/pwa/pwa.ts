import { useEffect, useSyncExternalStore } from 'react';
import { installWay, keepList, type InstallWay } from './rules';

/**
 * Phase 11A — the browser side of the installable app: the service worker (public/sw.js keeps the
 * public interface files only — Q-94 a, part 1), the install offer and the connection state.
 * Nothing here stores anything about the student.
 */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let promptEvent: InstallPromptEvent | null = null;
let installedNow = false;
let ver = 0;
const listeners = new Set<() => void>();
const changed = () => { ver += 1; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

let started = false;
/** Called once when the product starts (ProductRoot). Safe to call again. */
export function startPwa(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); promptEvent = e as InstallPromptEvent; changed(); });
  window.addEventListener('appinstalled', () => { promptEvent = null; installedNow = true; changed(); });
  window.addEventListener('online', changed);
  window.addEventListener('offline', changed);
  // The worker only exists in a real build; `next dev` serves changing files that must not be kept.
  if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(() => navigator.serviceWorker.ready).then((reg) => {
      const urls = keepList(performance.getEntriesByType('resource').map((r) => r.name), window.location.origin);
      reg.active?.postMessage({ type: 'keep', urls });
    }).catch(() => { /* no worker (private mode, old browser): the site works as before, without install */ });
  };
  if (document.readyState === 'complete') register(); else window.addEventListener('load', register, { once: true });
}

const standalone = (): boolean => window.matchMedia('(display-mode: standalone)').matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function currentWay(): InstallWay {
  return installWay({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, standalone: installedNow || standalone(), hasPrompt: promptEvent !== null });
}

/** How this browser can install the app, kept up to date. */
export function useInstallWay(): InstallWay {
  useSyncExternalStore(subscribe, () => ver, () => 0);
  return typeof window === 'undefined' ? 'manual' : currentWay();
}

/** Opens the browser's own install dialog. Resolves to what the person chose. */
export async function askInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const e = promptEvent;
  if (!e) return 'unavailable';
  await e.prompt();
  const { outcome } = await e.userChoice;
  promptEvent = null; // a prompt can be used once
  changed();
  return outcome;
}

/**
 * The browser's own idea of the connection. `true` can still be wrong (connected to Wi-Fi with no
 * internet); `false` is reliable — so it is used only to say "no connection", never to promise one.
 */
export function useOnline(): boolean {
  useSyncExternalStore(subscribe, () => ver, () => 0);
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

export function usePwaStart(): void {
  useEffect(() => { startPwa(); }, []);
}
