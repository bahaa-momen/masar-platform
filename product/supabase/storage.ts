import { supabasePublishableKey, supabaseUrl } from './config';

/**
 * Phase 6A: the only network code of the library besides the Supabase SDK (static check P-7b).
 * putObject sends one file straight from the browser to Supabase Storage (never through Netlify),
 * with upload progress and cancel — the SDK's upload offers neither. getText reads a signed link
 * (text preview). Authorization is the student's own session token; the storage policies decide.
 */
export type PutResult = { ok: true } | { ok: false; status: number; text: string } | 'aborted' | 'network';

export function putObject(bucket: string, path: string, contentType: string, body: Blob, token: string,
  onProgress: (sent: number, total: number) => void, signal: AbortSignal): Promise<PutResult> {
  const url = `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/${encodeURIComponent(bucket)}/${path.split('/').map(encodeURIComponent).join('/')}`;
  return new Promise((resolve) => {
    if (signal.aborted) { resolve('aborted'); return; }
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('apikey', supabasePublishableKey);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.setRequestHeader('cache-control', 'max-age=3600');
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded, e.total); };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300 ? { ok: true } : { ok: false, status: xhr.status, text: xhr.responseText || '' });
    xhr.onerror = () => resolve('network');
    xhr.onabort = () => resolve('aborted');
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

export async function getText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    return res.ok ? await res.text() : null;
  } catch { return null; }
}

/**
 * 13N-A — the assistant's answer as it is written: a POST to an Edge Function whose reply is read piece
 * by piece (the SDK's functions.invoke waits for the whole reply). Kept here with the other network code
 * (static check P-7b). Authorization is the student's own session token. Null = unreachable / stopped.
 */
export async function postFunction(name: string, body: unknown, token: string, signal?: AbortSignal): Promise<Response | null> {
  try {
    return await fetch(`${supabaseUrl.replace(/\/+$/, '')}/functions/v1/${encodeURIComponent(name)}`, {
      method: 'POST', signal,
      headers: { apikey: supabasePublishableKey, Authorization: `Bearer ${token || supabasePublishableKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch { return null; }
}
