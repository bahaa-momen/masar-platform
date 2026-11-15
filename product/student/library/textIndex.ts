import { downloadFile, saveFileText, type LibFile } from '../courses/api';
import { extractText } from './extract';

/**
 * Phase 9A (Q-69 a): read a file's text in the browser and store it for the content search.
 * After every store the window gets TEXT_EVENT, so the library's summary refreshes itself.
 */
export const TEXT_EVENT = 'masar:filetexts';

/** From bytes already in hand (just uploaded). Null = this kind is not read. */
export async function indexBlob(file: Pick<LibFile, 'id' | 'mimeType'>, body: Blob, signal?: AbortSignal): Promise<'ok' | 'empty' | 'failed' | null> {
  const r = await extractText(body, file.mimeType, signal);
  if (!r) return null;
  if (signal?.aborted) throw new Error('aborted');
  await saveFileText(file.id, r);
  window.dispatchEvent(new Event(TEXT_EVENT));
  return r.status;
}

/** A file stored earlier: downloaded with her own session, then read like a new one. */
export async function indexStored(file: Pick<LibFile, 'id' | 'mimeType' | 'storagePath'>, signal?: AbortSignal): Promise<'ok' | 'empty' | 'failed' | null> {
  const body = await downloadFile(file);
  return indexBlob(file, body, signal);
}
