import { browserClient } from '../supabase/client';

/**
 * Phase 11E — phone and computer notifications for THIS device (Q-98 a). The browser makes a private
 * push address for the site; the database keeps it with its two public keys (no content). The server
 * then sends encrypted notifications to it, even when the site is closed.
 *
 * State: 'unsupported' (no push in this browser — e.g. an iPhone where the app is not installed),
 * 'notReady' (the platform has not made its signing key yet: the push function was not deployed),
 * 'denied' (the student blocked notifications in the browser), 'off', 'on'.
 */
export type PushState = 'unsupported' | 'notReady' | 'denied' | 'off' | 'on';

const supported = (): boolean => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!supported()) return null;
  try {
    const now = await navigator.serviceWorker.getRegistration('/');
    if (now) return now;
    // the app registers its worker just after it starts: wait for it a little before saying "not supported"
    return await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => { setTimeout(() => r(null), 5000); })]);
  } catch { return null; }
}

const keyBytes = (b64: string): Uint8Array => {
  const s = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const b64 = (buf: ArrayBuffer | null): string => (buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : '');

async function publicKey(): Promise<string | null> {
  const { data, error } = await browserClient().rpc('push_public_key');
  if (error) throw new Error('network');
  return typeof data === 'string' && data ? data : null;
}

export async function pushState(): Promise<PushState> {
  // not switched on for the platform yet: true for every device, so it is said first
  if (!(await publicKey())) return 'notReady';
  const reg = await registration();
  if (!reg) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const sub = await reg.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}

/** Asks the browser for permission, makes the push address and gives it to the database. */
export async function turnPushOn(): Promise<PushState> {
  const reg = await registration();
  if (!reg) return 'unsupported';
  const key = await publicKey();
  if (!key) return 'notReady';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) as BufferSource });
  const { error } = await browserClient().rpc('push_subscribe', {
    p_endpoint: sub.endpoint, p_p256dh: b64(sub.getKey('p256dh')), p_auth: b64(sub.getKey('auth')), p_user_agent: navigator.userAgent.slice(0, 300),
  });
  if (error) { await sub.unsubscribe().catch(() => {}); throw new Error('network'); }
  return 'on';
}

export async function turnPushOff(): Promise<PushState> {
  const reg = await registration();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  if (sub) {
    await browserClient().rpc('push_unsubscribe', { p_endpoint: sub.endpoint });
    await sub.unsubscribe().catch(() => {});
  }
  return pushState();
}

/** "Send me a test": arrives with the next run of the server (within 15 minutes). */
export async function askTest(): Promise<'ok' | 'limit' | 'noDevice' | 'network'> {
  const { error } = await browserClient().rpc('push_test');
  if (!error) return 'ok';
  return /limit:tests/.test(error.message) ? 'limit' : /state:no_device/.test(error.message) ? 'noDevice' : 'network';
}

/** On sign-out the device stops receiving this account's notifications. */
export async function forgetPushOnDevice(): Promise<void> {
  try {
    const reg = await registration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) { await browserClient().rpc('push_unsubscribe', { p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
  } catch { /* no connection: the server removes the device when the push service says it is gone */ }
}
