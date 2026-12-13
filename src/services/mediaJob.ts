import * as Crypto from 'expo-crypto';
import { isBackendConfigured } from '../config/env';
import { supabase, ensureSession, classifyError, type WriteResult } from './supabase';

export type MediaCategory = 'auto_sos' | 'extra_photo' | 'extra_voice' | 'scene_video';
export type MediaKind = 'audio' | 'photo' | 'video';

/**
 * A persisted, retry-safe media upload. `fileId` is fixed when the job is created so every retry targets the
 * same Storage path and `incident_media` row (the upload and the row insert are both idempotent).
 */
export interface MediaJob {
  incidentId: string;
  localUri: string;
  kind: MediaKind;
  category: MediaCategory;
  durationMs?: number;
  fileId: string;
}

function extensionForKind(kind: MediaKind): { ext: string; mime: string } {
  if (kind === 'photo') return { ext: 'jpg', mime: 'image/jpeg' };
  if (kind === 'video') return { ext: 'mp4', mime: 'video/mp4' };
  return { ext: 'm4a', mime: 'audio/mp4' };
}

export function newMediaJob(params: Omit<MediaJob, 'fileId'>): MediaJob {
  return { ...params, fileId: `${Date.now()}-${params.category}-${Crypto.randomUUID().slice(0, 8)}` };
}

const PG_UNIQUE_VIOLATION = '23505';
const ALREADY_UPLOADED = /already exists|duplicate|resource already/i;

export interface MediaJobSuccess {
  storagePath: string;
  mediaId: string | null;
}

let lastSuccess: MediaJobSuccess | null = null;
/** Details of the most recent successful runMediaJob (for UI badges). */
export function takeLastMediaSuccess(): MediaJobSuccess | null {
  const v = lastSuccess;
  lastSuccess = null;
  return v;
}

export async function runMediaJob(job: MediaJob): Promise<WriteResult> {
  if (!isBackendConfigured) return { kind: 'blocked', message: 'Backend not configured' };

  try {
    const session = await ensureSession();
    const uid = session.user.id;
    const { ext, mime } = extensionForKind(job.kind);
    const storagePath = `${uid}/${job.incidentId}/${job.fileId}.${ext}`;

    // A failure here is a local-file problem, not the network: retrying can't fix it.
    let bytes: ArrayBuffer;
    try {
      const response = await fetch(job.localUri);
      bytes = await response.arrayBuffer();
    } catch {
      return { kind: 'permanent', message: 'Local media file is no longer readable' };
    }

    const uploadRes = await supabase.storage
      .from('emergency_media')
      .upload(storagePath, bytes, { contentType: mime, upsert: false });

    if (uploadRes.error && !ALREADY_UPLOADED.test(uploadRes.error.message)) {
      const status = (uploadRes.error as { status?: number; statusCode?: string | number }).status;
      return classifyError(uploadRes.error, status);
    }

    const row = {
      incident_id: job.incidentId,
      user_id: uid,
      kind: job.kind,
      category: job.category,
      storage_path: storagePath,
      mime_type: mime,
      duration_ms: job.durationMs ?? null,
      transcript_status: job.kind === 'audio' ? 'pending' : 'not_applicable',
    };

    let insertRes = await supabase.from('incident_media').insert(row).select('id').single();

    if (insertRes.error && insertRes.error.code === 'PGRST204') {
      // Older schema without the `category` column.
      insertRes = await supabase
        .from('incident_media')
        .insert({
          incident_id: row.incident_id,
          user_id: row.user_id,
          kind: row.kind,
          storage_path: row.storage_path,
          mime_type: row.mime_type,
          duration_ms: row.duration_ms,
          transcript_status: row.transcript_status,
        })
        .select('id')
        .single();
    }

    let mediaId: string | null = (insertRes.data as { id: string } | null)?.id ?? null;

    if (insertRes.error) {
      if (insertRes.error.code === PG_UNIQUE_VIOLATION) {
        // An earlier attempt already wrote the row: look it up and carry on.
        const existing = await supabase
          .from('incident_media')
          .select('id')
          .eq('storage_path', storagePath)
          .maybeSingle();
        mediaId = (existing.data as { id: string } | null)?.id ?? null;
      } else {
        return classifyError(insertRes.error, insertRes.status);
      }
    }

    // Multimodal AI triage (transcription, translation, scene caption). Best-effort; failures are logged server-side.
    void supabase.functions
      .invoke('triage-incident', {
        body: { incident_id: job.incidentId, media_id: mediaId, storage_path: storagePath, kind: job.kind },
      })
      .catch(() => undefined);

    lastSuccess = { storagePath, mediaId };
    return { kind: 'ok' };
  } catch (err) {
    return classifyError(err as { message?: string; name?: string });
  }
}
