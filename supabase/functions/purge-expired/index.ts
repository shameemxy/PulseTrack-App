import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

Deno.serve(async () => {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  const { data: expiredMedia } = await supabase.rpc('list_expired_media', { p_hours: 72 });
  const rows = (expiredMedia ?? []) as { media_id: string; storage_path: string }[];

  if (rows.length > 0) {
    const paths = rows.map((r) => r.storage_path);
    await supabase.storage.from('emergency_media').remove(paths);
    const ids = rows.map((r) => r.media_id);
    await supabase
      .from('incident_media')
      .update({ storage_removed_at: new Date().toISOString() })
      .in('id', ids);
  }

  const { data: deletedCount } = await supabase.rpc('purge_expired_emergency_data', { p_hours: 72 });
  return new Response(JSON.stringify({ removedFiles: rows.length, deletedIncidents: deletedCount ?? 0 }), {
    headers: { 'Content-Type': 'application/json' },
  });
});
