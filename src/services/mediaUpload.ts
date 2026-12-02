import { isBackendConfigured } from '../config/env';
import { supabase, ensureSession } from './supabase';

export type MediaCategory = 'auto_sos' | 'extra_photo' | 'extra_voice' | 'scene_video';

export interface UploadedClip {
  id: string;
  kind: 'audio' | 'photo' | 'video';
  category: MediaCategory;
  localUri: string;
  storagePath: string | null;
  status: 'uploading' | 'uploaded' | 'local_only';
  durationMs?: number;
  capturedAt: number;
  errorMessage?: string;
}

function extensionForKind(kind: 'audio' | 'photo' | 'video'): { ext: string; mime: string } {
  if (kind === 'photo') return { ext: 'jpg', mime: 'image/jpeg' };
  if (kind === 'video') return { ext: 'mp4', mime: 'video/mp4' };
  return { ext: 'm4a', mime: 'audio/mp4' };
}

export async function uploadIncidentMedia(params: {
  incidentId: string;
  localUri: string;
  kind: 'audio' | 'photo' | 'video';
  category: MediaCategory;
  durationMs?: number;
}): Promise<{ ok: boolean; storagePath: string | null; mediaId: string | null; error?: string }> {
  if (!isBackendConfigured) {
    return { ok: false, storagePath: null, mediaId: null, error: 'Backend not configured' };
  }

  try {
    const session = await ensureSession();
    const uid = session.user.id;
    const { ext, mime } = extensionForKind(params.kind);
    const storagePath = `${uid}/${params.incidentId}/${Date.now()}-${params.category}.${ext}`;

    const response = await fetch(params.localUri);
    const arrayBuffer = await response.arrayBuffer();

    const uploadRes = await supabase.storage
      .from('emergency_media')
      .upload(storagePath, arrayBuffer, {
        contentType: mime,
        upsert: false,
      });

    if (uploadRes.error) {
      return { ok: false, storagePath: null, mediaId: null, error: uploadRes.error.message };
    }

    let insertRes = await supabase
      .from('incident_media')
      .insert({
        incident_id: params.incidentId,
        user_id: uid,
        kind: params.kind,
        category: params.category,
        storage_path: storagePath,
        mime_type: mime,
        duration_ms: params.durationMs ?? null,
        transcript_status: params.kind === 'audio' ? 'pending' : 'not_applicable',
      })
      .select('id')
      .single();

    if (insertRes.error && insertRes.error.code === 'PGRST204') {
      insertRes = await supabase
        .from('incident_media')
        .insert({
          incident_id: params.incidentId,
          user_id: uid,
          kind: params.kind,
          storage_path: storagePath,
          mime_type: mime,
          duration_ms: params.durationMs ?? null,
          transcript_status: params.kind === 'audio' ? 'pending' : 'not_applicable',
        })
        .select('id')
        .single();
    }

    if (insertRes.error) {
      return { ok: false, storagePath, mediaId: null, error: insertRes.error.message };
    }

    const mediaId = (insertRes.data as { id: string } | null)?.id ?? null;

    // Trigger multimodal AI triage + transcription + translation + vision caption
    void supabase.functions
      .invoke('triage-incident', {
        body: {
          incident_id: params.incidentId,
          media_id: mediaId,
          storage_path: storagePath,
          kind: params.kind,
        },
      })
      .catch(() => undefined);

    return { ok: true, storagePath, mediaId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Upload failed';
    return { ok: false, storagePath: null, mediaId: null, error: msg };
  }
}
