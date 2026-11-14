import { createFileRow, deleteFiles, finalizeFile, uploadObject, type LibFile } from '../courses/api';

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
    return { ...row, status: 'ready' };
  } catch (e) {
    await deleteFiles([row]).catch(() => {});
    throw e;
  }
}
