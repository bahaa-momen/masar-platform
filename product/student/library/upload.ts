import { createFileRow, deleteFiles, finalizeFile, uploadObject, type LibFile } from '../courses/api';
import { indexBlob } from './textIndex';

/**
 * Phase 6A/6B: one upload, all or nothing — the file row ('uploading'), the object straight to
 * the private bucket, then finalize (the stored size). If anything fails or is cancelled, what was
 * created is removed again and the error is passed on ('aborted' when cancelled).
 */
export async function uploadOne(body: Blob, p: { name: string; mime: string; size: number }, folderId: string | null,
  onProgress: (sent: number) => void, signal: AbortSignal): Promise<LibFile> {
  const row = await createFileRow({ folderId, name: p.name, mimeType: p.mime, sizeBytes: p.size });
  try {
    await uploadObject(row, body, (sent) => onProgress(sent), signal);
    await finalizeFile(row.id);
  } catch (e) {
    await deleteFiles([row]).catch(() => {});
    throw e;
  }
  // Phase 9A (Q-69 a): its text is read in the browser from the bytes in hand, for the content
  // search. It never fails the upload: a file that cannot be read is stored as 'failed', and the
  // library offers to read it again.
  void indexBlob(row, body).catch(() => {});
  return { ...row, status: 'ready' };
}
