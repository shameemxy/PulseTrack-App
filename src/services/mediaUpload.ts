import { enqueueMedia, mediaEntryId } from './outbox';
import {
  newMediaJob,
  runMediaJob,
  takeLastMediaSuccess,
  type MediaCategory,
  type MediaKind,
} from './mediaJob';
import type { ClipUploadStatus } from '../types';

export type { MediaCategory } from './mediaJob';

export interface UploadedClip {
  id: string;
  kind: MediaKind;
  category: MediaCategory;
  localUri: string;
  storagePath: string | null;
  status: ClipUploadStatus;
  /** Outbox entry id when the upload was queued for offline retry. */
  jobId?: string;
  durationMs?: number;
  capturedAt: number;
  errorMessage?: string;
}

export interface UploadOutcome {
  ok: boolean;
  storagePath: string | null;
  mediaId: string | null;
  /** True when the upload failed transiently and was saved to the offline outbox for automatic retry. */
  queued?: boolean;
  /** Outbox entry id of the queued job, so the UI can flip the badge when it finally lands. */
  jobId?: string;
  error?: string;
}

/**
 * Uploads one evidence clip. Network/server failures are never dropped: the job is persisted in the outbox
 * (FIFO behind its incident row) and retried with backoff until it lands or the local file disappears.
 */
export async function uploadIncidentMedia(params: {
  incidentId: string;
  localUri: string;
  kind: MediaKind;
  category: MediaCategory;
  durationMs?: number;
}): Promise<UploadOutcome> {
  const job = newMediaJob(params);
  const result = await runMediaJob(job);

  if (result.kind === 'ok') {
    const done = takeLastMediaSuccess();
    return { ok: true, storagePath: done?.storagePath ?? null, mediaId: done?.mediaId ?? null };
  }

  if (result.kind === 'permanent') {
    return { ok: false, storagePath: null, mediaId: null, error: result.message };
  }

  // retry | blocked: keep it safe on disk and let the outbox deliver it.
  await enqueueMedia(job);
  return {
    ok: false,
    storagePath: null,
    mediaId: null,
    queued: true,
    jobId: mediaEntryId(job),
    error: `${result.message} — saved offline, will send automatically`,
  };
}
