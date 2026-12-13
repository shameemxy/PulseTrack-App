import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import { enqueueLocation, flushOutbox, subscribeOutbox } from './outbox';

const HEARTBEAT_MS = 18_000;
/** Safety cap so a forgotten session can't keep reporting forever. */
const MAX_DURATION_MS = 6 * 60 * 60 * 1000;

/**
 * While an SOS is active, or a silent duress escalation is running, push the phone's latest location and battery
 * to the incident every ~18 s. Writes go through the offline outbox (coalesced, newest wins), so a moving victim
 * is tracked on the Command Center and the family link even after the first GPS fix was stale or missing.
 * Stops when the server reports the incident closed (rescued/resolved), when SOS ends, or after 6 h.
 */
export function startLocationHeartbeat(): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  let trackedId: string | null = null;
  let startedAt = 0;
  let closedId: string | null = null;

  const stopTimer = () => {
    if (timer) clearInterval(timer);
    timer = null;
    trackedId = null;
  };

  const beat = () => {
    const em = useEmergencyStore.getState();
    const id = em.activeIncidentId;
    const live = (em.isEmergencyActive || em.isDuressSilent) && id && id !== closedId;
    if (!live || !id) {
      stopTimer();
      return;
    }
    if (Date.now() - startedAt > MAX_DURATION_MS) {
      stopTimer();
      return;
    }
    if (!em.hasLocationFix) return;

    const { coordinates } = em;
    void enqueueLocation(id, {
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      accuracy: coordinates.accuracy ?? null,
      altitude: coordinates.altitude ?? null,
      battery: useTelemetryStore.getState().batteryLevel,
    }).then(() => flushOutbox());
  };

  const sync = () => {
    const em = useEmergencyStore.getState();
    const id = em.activeIncidentId;
    const live = (em.isEmergencyActive || em.isDuressSilent) && id && id !== closedId;
    if (live && id) {
      if (trackedId !== id) {
        stopTimer();
        trackedId = id;
        startedAt = Date.now();
        timer = setInterval(beat, HEARTBEAT_MS);
        beat();
      }
    } else if (timer) {
      stopTimer();
    }
  };

  const unsubStore = useEmergencyStore.subscribe(sync);
  const unsubOutbox = subscribeOutbox((event) => {
    if (event.type === 'closed' && event.entry.type === 'location') {
      closedId = event.entry.incidentId;
      stopTimer();
    }
  });
  sync();

  return () => {
    unsubStore();
    unsubOutbox();
    stopTimer();
  };
}
