import { create } from 'zustand';
import * as Crypto from 'expo-crypto';
import type {
  DeliveryState,
  DispatchedHelpline,
  FailSafeTier,
  GeoCoordinates,
  IncidentStatus,
  LatLngPoint,
  MediaWorkflowState,
  NearbyPin,
  TimelineEvent,
  TimelineEventSource,
  TimelineEventStatus,
  UserProfileMode,
} from '../types';
import { useAppStore } from './useAppStore';
import { snapshotPeaks, resetPeaks, type PeakSnapshot } from '../services/peakTracker';

const IDLE_DELIVERY: DeliveryState = { cloud: 'idle', sms: 'idle' };
const ABORT_COOLDOWN_MS = 15_000;

export interface ActiveRouteContext {
  startLabel: string;
  destinationLabel: string;
  plannedRoute: LatLngPoint[];
  deviatedRoute: LatLngPoint[];
}

interface EmergencyState {
  isEmergencyActive: boolean;
  isDuressSilent: boolean;
  abortCountdownSec: number | null;
  /** Wall-clock deadline (epoch ms) of the abort countdown; survives JS timer throttling in the background. */
  countdownDeadlineAt: number | null;
  abortReason: string | null;
  abortCooldownUntil: number;
  /** Sensor peaks captured when the trigger fired (not the calm reading at dispatch time). */
  triggerPeaks: PeakSnapshot | null;
  activeIncidentId: string | null;
  /** Id of the locked pre-alert registered at countdown t=0 (becomes activeIncidentId if the countdown expires). */
  pendingIncidentId: string | null;
  activeAlertId: string | null;
  triggerReason: string | null;
  triggerMode: UserProfileMode | null;
  activeTier: FailSafeTier;
  isStealthMode: boolean;
  isSirenRinging: boolean;
  mediaStatus: MediaWorkflowState;
  recordedAudioUri: string | null;
  capturedPhotoUri: string | null;
  familyLink: string | null;
  cloudError: string | null;
  delivery: DeliveryState;
  coordinates: GeoCoordinates;
  hasLocationFix: boolean;
  trappedCount: number;
  routeContext: ActiveRouteContext | null;
  incomingHelplines: DispatchedHelpline[];
  nearbyPins: NearbyPin[];

  /** Two-way responder acknowledgement synced from Command Center */
  responderStatus: IncidentStatus;
  responderAcknowledgedAt: string | null;
  responderRescuedAt: string | null;

  /** Chronological Incident Confidence Timeline */
  timeline: TimelineEvent[];

  /** Returns false when the countdown could not start (SOS active, already counting, or cooldown). */
  startAbortCountdown: (reason: string, seconds?: number, bypassCooldown?: boolean) => boolean;
  tickAbortCountdown: () => number | null;
  /** Gives the running countdown a fresh window on the SAME pre-alert (resume after a long background gap). */
  restartAbortCountdown: (seconds?: number, detail?: string) => void;
  cancelAbortCountdown: () => void;
  /** Countdown reached zero: close it for dispatch while keeping the trigger-time sensor peaks. */
  completeAbortCountdown: () => void;
  triggerEmergency: (reason?: string) => string;
  resolveEmergency: () => void;
  activateDuressSilent: () => void;
  setActiveTier: (tier: FailSafeTier) => void;
  setStealthMode: (active: boolean) => void;
  setSirenRinging: (ringing: boolean) => void;
  setMediaStatus: (status: MediaWorkflowState) => void;
  setRecordedAudioUri: (uri: string | null) => void;
  setCapturedPhotoUri: (uri: string | null) => void;
  setFamilyLink: (link: string | null) => void;
  setCloudError: (err: string | null) => void;
  setDelivery: (patch: Partial<DeliveryState>) => void;
  updateCoordinates: (coords: GeoCoordinates) => void;
  setTrappedCount: (count: number) => void;
  setRouteContext: (ctx: ActiveRouteContext | null) => void;
  setIncomingHelplines: (list: DispatchedHelpline[]) => void;
  addIncomingHelpline: (item: DispatchedHelpline) => void;
  setNearbyPins: (pins: NearbyPin[]) => void;
  addTimelineEvent: (evt: {
    label: string;
    detail?: string;
    source: TimelineEventSource;
    status: TimelineEventStatus;
    confidence?: number;
  }) => void;
  setResponderStatus: (
    status: IncidentStatus,
    acknowledgedAt?: string | null,
    rescuedAt?: string | null
  ) => void;
}

function makeEvent(evt: {
  label: string;
  detail?: string;
  source: TimelineEventSource;
  status: TimelineEventStatus;
  confidence?: number;
}): TimelineEvent {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    ...evt,
  };
}

export const useEmergencyStore = create<EmergencyState>((set, get) => ({
  isEmergencyActive: false,
  isDuressSilent: false,
  abortCountdownSec: null,
  countdownDeadlineAt: null,
  abortReason: null,
  abortCooldownUntil: 0,
  triggerPeaks: null,
  activeIncidentId: null,
  pendingIncidentId: null,
  activeAlertId: null,
  triggerReason: null,
  triggerMode: null,
  activeTier: 'idle',
  isStealthMode: false,
  isSirenRinging: false,
  mediaStatus: 'idle',
  recordedAudioUri: null,
  capturedPhotoUri: null,
  familyLink: null,
  cloudError: null,
  delivery: IDLE_DELIVERY,
  trappedCount: 1,
  hasLocationFix: false,
  coordinates: {
    latitude: 0,
    longitude: 0,
    altitude: null,
    accuracy: null,
    timestamp: 0,
  },
  routeContext: null,
  incomingHelplines: [],
  nearbyPins: [],
  responderStatus: 'active',
  responderAcknowledgedAt: null,
  responderRescuedAt: null,
  timeline: [],

  startAbortCountdown: (reason, seconds = 10, bypassCooldown = false) => {
    const state = get();
    if (state.isEmergencyActive || state.abortCountdownSec !== null) return false;
    if (!bypassCooldown && Date.now() < state.abortCooldownUntil) return false;
    const pendingIncidentId = Crypto.randomUUID();
    const isRoute = reason.includes('ROUTE');
    const confidence = isRoute ? 82 : reason.includes('IMPACT') ? 76 : 72;
    set({
      abortCountdownSec: seconds,
      countdownDeadlineAt: Date.now() + seconds * 1000,
      triggerPeaks: snapshotPeaks(),
      abortReason: reason,
      pendingIncidentId,
      timeline: [
        makeEvent({
          label: isRoute ? 'Route deviation candidate' : 'Anomaly candidate detected',
          detail: `${reason.replace(/_/g, ' ')} · ${seconds}s confirmation window started`,
          source: 'sensor',
          status: 'warn',
          confidence,
        }),
      ],
    });
    // Dead-man's switch: register the locked pre-alert now, so a smashed/dead phone still alerts contacts.
    void import('../services/pendingIncident')
      .then((m) => m.beginPending(pendingIncidentId, reason))
      .catch((err) => console.warn('[pendingIncident] begin failed:', err));
    return true;
  },

  /** Recomputes the remaining whole seconds from the wall-clock deadline (never drifts, never pauses). */
  tickAbortCountdown: () => {
    const { abortCountdownSec: cur, countdownDeadlineAt } = get();
    if (cur === null) return null;
    const next =
      countdownDeadlineAt === null
        ? Math.max(0, cur - 1)
        : Math.max(0, Math.ceil((countdownDeadlineAt - Date.now()) / 1000));
    if (next !== cur) set({ abortCountdownSec: next });
    return next;
  },

  restartAbortCountdown: (seconds = 10, detail) => {
    const state = get();
    if (state.abortCountdownSec === null) return;
    set({
      abortCountdownSec: seconds,
      countdownDeadlineAt: Date.now() + seconds * 1000,
      timeline: [
        ...state.timeline,
        makeEvent({
          label: 'Countdown restarted',
          detail: detail ?? `${seconds}s confirmation window restarted`,
          source: 'sensor',
          status: 'warn',
        }),
      ],
    });
  },

  cancelAbortCountdown: () => {
    const pendingId = get().pendingIncidentId;
    if (pendingId) {
      void import('../services/pendingIncident')
        .then((m) => m.abortPending(pendingId))
        .catch((err) => console.warn('[pendingIncident] abort failed:', err));
    }
    resetPeaks();
    set({
      pendingIncidentId: null,
      abortCountdownSec: null,
      countdownDeadlineAt: null,
      triggerPeaks: null,
      abortReason: null,
      abortCooldownUntil: Date.now() + ABORT_COOLDOWN_MS,
    });
  },

  completeAbortCountdown: () =>
    set({
      abortCountdownSec: null,
      countdownDeadlineAt: null,
      abortReason: null,
    }),

  triggerEmergency: (reason) => {
    const existing = get().activeIncidentId;
    if (get().isEmergencyActive && existing) return existing;

    // A countdown that expired reuses the id of its already-registered pre-alert.
    const incidentId = get().pendingIncidentId ?? Crypto.randomUUID();
    const isManual = !reason || reason.includes('MANUAL');
    const prevTimeline = get().timeline;
    const initialEvents: TimelineEvent[] = [
      ...(isManual ? [] : prevTimeline),
      makeEvent({
        label: isManual ? 'Manual SOS triggered' : 'Countdown expired — SOS confirmed',
        detail: `Incident #${incidentId.slice(0, 8).toUpperCase()} created (${(reason ?? 'MANUAL_SOS').replace(/_/g, ' ')})`,
        source: isManual ? 'user' : 'sensor',
        status: 'ok',
        confidence: isManual ? 100 : 92,
      }),
    ];

    set({
      isEmergencyActive: true,
      isDuressSilent: false,
      abortCountdownSec: null,
      countdownDeadlineAt: null,
      triggerPeaks: get().triggerPeaks ?? snapshotPeaks(),
      abortReason: null,
      activeIncidentId: incidentId,
      pendingIncidentId: null,
      activeAlertId: incidentId.slice(0, 8).toUpperCase(),
      triggerReason: reason ?? null,
      triggerMode: useAppStore.getState().activeProfile,
      activeTier: 'tier1_internet',
      mediaStatus: 'idle',
      familyLink: null,
      cloudError: null,
      incomingHelplines: [],
      responderStatus: 'active',
      responderAcknowledgedAt: null,
      responderRescuedAt: null,
      timeline: initialEvents,
      delivery: { cloud: 'pending', sms: 'idle' },
    });
    return incidentId;
  },

  resolveEmergency: () => {
    resetPeaks();
    set({
      isEmergencyActive: false,
      isDuressSilent: false,
      abortCountdownSec: null,
      countdownDeadlineAt: null,
      triggerPeaks: null,
      abortReason: null,
      abortCooldownUntil: Date.now() + ABORT_COOLDOWN_MS,
      activeIncidentId: null,
      pendingIncidentId: null,
      activeAlertId: null,
      triggerReason: null,
      triggerMode: null,
      activeTier: 'idle',
      isSirenRinging: false,
      mediaStatus: 'idle',
      recordedAudioUri: null,
      capturedPhotoUri: null,
      familyLink: null,
      cloudError: null,
      incomingHelplines: [],
      responderStatus: 'active',
      responderAcknowledgedAt: null,
      responderRescuedAt: null,
      timeline: [],
      delivery: IDLE_DELIVERY,
    });
  },

  activateDuressSilent: () => {
    set({
      isEmergencyActive: false,
      isDuressSilent: true,
      isSirenRinging: false,
      abortCountdownSec: null,
      abortCooldownUntil: Date.now() + ABORT_COOLDOWN_MS,
    });
  },

  setActiveTier: (activeTier) => set({ activeTier }),

  setStealthMode: (active) => {
    set({ isStealthMode: active });
    if (active) {
      set({ isSirenRinging: false });
      // A lit lock-screen SOS card would reveal the alert to an onlooker: remove it when stealth turns on.
      void import('../services/lockScreenCard')
        .then((m) => m.dismissAndroidLockScreenCard())
        .catch(() => undefined);
    }
  },

  setSirenRinging: (ringing) => {
    if (get().isStealthMode && ringing) return;
    set({ isSirenRinging: ringing });
  },

  setMediaStatus: (mediaStatus) => set({ mediaStatus }),
  setRecordedAudioUri: (recordedAudioUri) => set({ recordedAudioUri }),
  setCapturedPhotoUri: (capturedPhotoUri) => set({ capturedPhotoUri }),
  setFamilyLink: (familyLink) => set({ familyLink }),
  setCloudError: (cloudError) => set({ cloudError }),
  setDelivery: (patch) => set((state) => ({ delivery: { ...state.delivery, ...patch } })),
  updateCoordinates: (coords) => set({ coordinates: coords, hasLocationFix: true }),
  setTrappedCount: (trappedCount) => set({ trappedCount }),
  setRouteContext: (routeContext) => set({ routeContext }),
  setIncomingHelplines: (incomingHelplines) => set({ incomingHelplines }),
  addIncomingHelpline: (item) =>
    set((s) => {
      if (s.incomingHelplines.some((h) => h.id === item.id)) return s;
      return {
        incomingHelplines: [item, ...s.incomingHelplines],
        timeline: [
          ...s.timeline,
          makeEvent({
            label: 'Nearby helpline received from Command Center',
            detail: `${item.service_name}${item.phone ? ` (${item.phone})` : ''}`,
            source: 'responder',
            status: 'ok',
          }),
        ],
      };
    }),
  setNearbyPins: (nearbyPins) => set({ nearbyPins }),

  addTimelineEvent: (evt) =>
    set((s) => ({
      timeline: [...s.timeline.slice(-29), makeEvent(evt)],
    })),

  setResponderStatus: (status, acknowledgedAt, rescuedAt) =>
    set((s) => {
      const changed = s.responderStatus !== status;
      const nextTimeline = [...s.timeline];
      if (changed && status === 'acknowledged') {
        nextTimeline.push(
          makeEvent({
            label: 'Command Center acknowledged SOS',
            detail: 'Responder unit assigned and en route to your coordinates',
            source: 'responder',
            status: 'ok',
          })
        );
      } else if (changed && status === 'rescued') {
        nextTimeline.push(
          makeEvent({
            label: 'Rescue confirmed by responder',
            detail: 'Help has arrived on scene; siren silenced',
            source: 'responder',
            status: 'ok',
          })
        );
      } else if (changed && status === 'resolved') {
        nextTimeline.push(
          makeEvent({
            label: 'Incident marked resolved by Command Center',
            source: 'responder',
            status: 'info',
          })
        );
      }
      return {
        responderStatus: status,
        responderAcknowledgedAt: acknowledgedAt ?? s.responderAcknowledgedAt,
        responderRescuedAt: rescuedAt ?? s.responderRescuedAt,
        timeline: nextTimeline,
      };
    }),
}));
