import { isBackendConfigured } from '../config/env';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useProfileStore, NAME_NOT_PROVIDED } from '../stores/useProfileStore';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import { useAppStore } from '../stores/useAppStore';
import { createFamilyAccess } from './familyToken';
import { enqueueIncident, flushOutbox, wasIncidentDelivered, type FlushResult } from './outbox';
import { triggerTier2SmsFallback } from './tier2_sms';
import { showAndroidLockScreenCard } from './lockScreenCard';
import type { IncidentWriteJob } from './supabase';

const TIER_1_TIMEOUT_MS = 6500;

export async function executeTier1Alert(reason = 'MANUAL_SOS'): Promise<boolean> {
  const emergencyStore = useEmergencyStore.getState();
  const profile = useProfileStore.getState();
  const telemetry = useTelemetryStore.getState();
  const app = useAppStore.getState();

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

  const peaks = useEmergencyStore.getState().triggerPeaks;

  const contactIds = profile.contacts.length > 0 ? profile.contacts.map((c) => c.id) : ['primary'];
  const familyAccess = await createFamilyAccess(incidentId, contactIds);
  const primaryLink = familyAccess[0]?.link ?? null;
  emergencyStore.setFamilyLink(primaryLink);

  const route = emergencyStore.routeContext;

  const job: IncidentWriteJob = {
    incidentId,
    publicRow: {
      victim_phone: profile.phoneNumber.trim() || null,
      victim_name: profile.fullName.trim() || NAME_NOT_PROVIDED,
      latitude: emergencyStore.hasLocationFix ? emergencyStore.coordinates.latitude : null,
      longitude: emergencyStore.hasLocationFix ? emergencyStore.coordinates.longitude : null,
      altitude: emergencyStore.hasLocationFix ? (emergencyStore.coordinates.altitude ?? null) : null,
      accuracy: emergencyStore.hasLocationFix ? (emergencyStore.coordinates.accuracy ?? null) : null,
      battery_pct: telemetry.batteryLevel,
      impact_g: telemetry.currentImpactG,
      audio_db: telemetry.currentNoiseDb,
      network_state: app.networkQuality,
      mode: app.activeProfile,
      trigger_reason: reason.slice(0, 80),
      transmission_tier: 'tier1_internet',
      trapped_count: emergencyStore.trappedCount,
      route_start: route?.startLabel ?? null,
      route_destination: route?.destinationLabel ?? null,
      route_planned: route?.plannedRoute ?? null,
      route_deviated: route?.deviatedRoute ?? null,
      trigger_peak_ms2: peaks?.peakMs2 ?? null,
      trigger_peak_db: peaks?.peakDb ?? null,
    },
    privateRow: {
      victim_name: profile.fullName.trim() || NAME_NOT_PROVIDED,
      victim_phone: profile.phoneNumber.trim() || null,
      blood_group: profile.bloodGroup,
      native_place: profile.nativePlace.trim() || null,
      medical_notes: profile.medicalNotes.trim() || null,
      ice_contacts: profile.contacts.map((c) => ({
        name: c.name,
        relationship: c.relationship,
        phone: c.phone,
      })),
    },
    familyLinks: familyAccess.map((f) => f.linkRow),
  };

  await enqueueIncident(job);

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
