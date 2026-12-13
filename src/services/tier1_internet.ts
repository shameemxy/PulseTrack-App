import { isBackendConfigured } from '../config/env';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { enqueueIncident, flushOutbox, wasIncidentDelivered, type FlushResult } from './outbox';
import { triggerTier2SmsFallback } from './tier2_sms';
import { showAndroidLockScreenCard } from './lockScreenCard';
import { buildIncidentJob } from './incidentJob';
import { confirmPending } from './pendingIncident';

const TIER_1_TIMEOUT_MS = 6500;

export async function executeTier1Alert(reason = 'MANUAL_SOS'): Promise<boolean> {
  const emergencyStore = useEmergencyStore.getState();

  const incidentId = emergencyStore.triggerEmergency(reason);
  const alertShortId = incidentId.slice(0, 8).toUpperCase();
  emergencyStore.setActiveTier('tier1_internet');
  emergencyStore.setDelivery({ cloud: isBackendConfigured ? 'pending' : 'unavailable' });

  emergencyStore.addTimelineEvent({
    label: emergencyStore.hasLocationFix ? 'GPS coordinates attached' : 'GPS fix pending',
    detail: emergencyStore.hasLocationFix
      ? `${emergencyStore.coordinates.latitude.toFixed(5)}, ${emergencyStore.coordinates.longitude.toFixed(5)} (±${Math.round(emergencyStore.coordinates.accuracy ?? 0)}m)`
      : 'Will update once satellite lock completes',
    source: 'sensor',
    status: emergencyStore.hasLocationFix ? 'ok' : 'warn',
  });

  // A lit lock-screen "SOS ACTIVE" card would reveal the alert to an onlooker, so Stealth Mode suppresses it.
  if (!useEmergencyStore.getState().isStealthMode) void showAndroidLockScreenCard(alertShortId);

  // Normal countdown path: the pre-alert already exists server-side, so just confirm it. Manual SOS (or a
  // pre-alert that could not be written) inserts an ACTIVE incident directly.
  const pending = await confirmPending(incidentId);
  let primaryLink: string | null;
  if (pending.confirmed) {
    primaryLink = pending.primaryLink;
    emergencyStore.setFamilyLink(primaryLink);
  } else {
    const built = await buildIncidentJob(incidentId, reason, 'active');
    primaryLink = built.primaryLink;
    emergencyStore.setFamilyLink(primaryLink);
    await enqueueIncident(built.job);
  }

  if (!isBackendConfigured) {
    emergencyStore.setCloudError('Missing Supabase URL or Key in .env');
    emergencyStore.addTimelineEvent({
      label: 'Cloud backend unavailable',
      detail: 'Switching to prepared SMS fallback',
      source: 'fallback',
      status: 'warn',
    });
    return triggerTier2SmsFallback(primaryLink);
  }

  const flushPromise = flushOutbox(true);
  const timeoutPromise = new Promise<FlushResult>((resolve) =>
    setTimeout(
      () =>
        resolve({
          sent: 0,
          remaining: 1,
          lastError: 'Network timeout — retrying in background',
          deliveredIncidentIds: [],
        }),
      TIER_1_TIMEOUT_MS
    )
  );

  // Judge delivery of THIS incident (a concurrent background flush may have written it already),
  // never "was anything sent", so a joined flush can't trigger a spurious SMS fallback.
  const res = await Promise.race([flushPromise, timeoutPromise]);
  if (res.deliveredIncidentIds.includes(incidentId) || wasIncidentDelivered(incidentId)) {
    emergencyStore.setDelivery({ cloud: 'ok' });
    emergencyStore.setCloudError(null);
    return true;
  }

  if (res.lastError) {
    emergencyStore.setCloudError(res.lastError);
    emergencyStore.addTimelineEvent({
      label: 'Cloud sync delayed — queued locally',
      detail: res.lastError,
      source: 'cloud',
      status: 'warn',
    });
  }
  return triggerTier2SmsFallback(primaryLink);
}
