import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useProfileStore, NAME_NOT_PROVIDED } from '../stores/useProfileStore';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import { useAppStore } from '../stores/useAppStore';
import { createFamilyAccess } from './familyToken';
import type { IncidentWriteJob } from './supabase';

export interface BuiltIncidentJob {
  job: IncidentWriteJob;
  primaryLink: string | null;
}

/**
 * Snapshots the current profile, telemetry, location and route into an outbox job. `pending_confirmation`
 * builds the locked pre-alert written at countdown t=0; `active` is a direct SOS (manual trigger / fallback).
 */
export async function buildIncidentJob(
  incidentId: string,
  reason: string,
  status: 'active' | 'pending_confirmation'
): Promise<BuiltIncidentJob> {
  const emergencyStore = useEmergencyStore.getState();
  const profile = useProfileStore.getState();
  const telemetry = useTelemetryStore.getState();
  const app = useAppStore.getState();

  const peaks = emergencyStore.triggerPeaks;
  const contactIds = profile.contacts.length > 0 ? profile.contacts.map((c) => c.id) : ['primary'];
  const familyAccess = await createFamilyAccess(incidentId, contactIds);
  const primaryLink = familyAccess[0]?.link ?? null;
  const route = emergencyStore.routeContext;

  const job: IncidentWriteJob = {
    incidentId,
    publicRow: {
      status,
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
      age: profile.age,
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
  return { job, primaryLink };
}
