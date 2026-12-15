import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const BUCKET = 'emergency_media';
const CHUNK = 100;
const RETENTION_HOURS = 72;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Storage-first retention cleanup. Called hourly by pg_cron (via pg_net) with the shared Vault secret:
 *  1. delete Storage files of media older than 72 h, and only mark a row removed when its file is really gone
 *  2. sweep orphaned Storage objects (rows already deleted by the legacy raw DELETE job)
 *  3. delete incident rows whose files are all gone (purge_expired_emergency_data keeps the rest)
 *  4. delete expired / long-ended live_shares (Live Share Tracking)
 */
Deno.serve(async (req) => {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  const provided = req.headers.get('x-purge-secret') ?? '';
  const { data: valid } = await supabase.rpc('verify_purge_cron_secret', { p_secret: provided });
  if (valid !== true) return json({ error: 'Unauthorized' }, 401);

  const errors: string[] = [];
  let removedFiles = 0;
  let removedOrphans = 0;

  try {
    const { data: expired, error: listErr } = await supabase.rpc('list_expired_media', {
      p_hours: RETENTION_HOURS,
    });
    if (listErr) errors.push(`list_expired_media: ${listErr.message}`);
    const rows = (expired ?? []) as { media_id: string; storage_path: string }[];

    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      const { error: rmErr } = await supabase.storage.from(BUCKET).remove(chunk.map((r) => r.storage_path));
      if (rmErr) {
        errors.push(`storage.remove: ${rmErr.message}`);
        continue; // keep rows unmarked so the next run retries, and the incident rows stay
      }
      const { error: markErr } = await supabase
        .from('incident_media')
        .update({ storage_removed_at: new Date().toISOString() })
        .in('id', chunk.map((r) => r.media_id));
      if (markErr) errors.push(`mark removed: ${markErr.message}`);
      else removedFiles += chunk.length;
    }

    const { data: orphans, error: orphanErr } = await supabase.rpc('list_orphan_media_objects', {
      p_hours: RETENTION_HOURS,
      p_limit: 500,
    });
    if (orphanErr) errors.push(`list_orphan_media_objects: ${orphanErr.message}`);
    const orphanNames = ((orphans ?? []) as { object_name: string }[]).map((o) => o.object_name);
    for (let i = 0; i < orphanNames.length; i += CHUNK) {
      const chunk = orphanNames.slice(i, i + CHUNK);
      const { error: rmErr } = await supabase.storage.from(BUCKET).remove(chunk);
      if (rmErr) errors.push(`orphan remove: ${rmErr.message}`);
      else removedOrphans += chunk.length;
    }

    const { data: deleted, error: purgeErr } = await supabase.rpc('purge_expired_emergency_data', {
      p_hours: RETENTION_HOURS,
    });
    if (purgeErr) errors.push(`purge_expired_emergency_data: ${purgeErr.message}`);

    const { data: sharesDeleted, error: sharesErr } = await supabase.rpc('purge_expired_live_shares');
    if (sharesErr) errors.push(`purge_expired_live_shares: ${sharesErr.message}`);

    if (errors.length) console.error('[purge-expired] completed with errors:', errors);
    return json({
      ok: errors.length === 0,
      removedFiles,
      removedOrphans,
      deletedIncidents: deleted ?? 0,
      deletedLiveShares: sharesDeleted ?? 0,
      ...(errors.length ? { errors } : {}),
    });
  } catch (err) {
    console.error('[purge-expired] unhandled error:', err);
    return json({ ok: false, error: String(err) }, 500);
  }
});
