import { isBackendConfigured } from '../config/env';
import { useProfileStore } from '../stores/useProfileStore';
import { syncProfileRemote } from './supabase';

let syncing = false;

export async function syncProfileIfNeeded(): Promise<'synced' | 'skipped' | 'retry' | 'blocked'> {
  if (!isBackendConfigured) return 'blocked';
  const s = useProfileStore.getState();
  if (!s.hasHydrated || s.profileRevision <= s.syncedRevision) return 'skipped';
  if (syncing) return 'skipped';

  syncing = true;
  const revision = s.profileRevision;
  try {
    const result = await syncProfileRemote({
      phoneNumber: s.phoneNumber.trim(),
      fullName: s.fullName.trim(),
      age: s.age,
      bloodGroup: s.bloodGroup,
      nativePlace: s.nativePlace.trim() || null,
      medicalNotes: s.medicalNotes.trim() || null,
      contacts: s.contacts,
    });
    if (result.kind === 'ok') {
      useProfileStore.getState().markSynced(revision);
      return 'synced';
    }
    return result.kind === 'blocked' ? 'blocked' : 'retry';
  } finally {
    syncing = false;
  }
}
