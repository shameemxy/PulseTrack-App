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

const IDLE_DELIVERY: DeliveryState = { cloud: 'idle', sms: 'idle', ble: 'idle' };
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
  abortReason: string | null;
  abortCooldownUntil: number;
  activeIncidentId: string | null;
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

  startAbortCountdown: (reason: string, seconds?: number, bypassCooldown?: boolean) => void;
  tickAbortCountdown: () => number | null;
  cancelAbortCountdown: () => void;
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
  abortReason: null,
  abortCooldownUntil: 0,
  activeIncidentId: null,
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
    if (state.isEmergencyActive || state.abortCountdownSec !== null) return;
    if (!bypassCooldown && Date.now() < state.abortCooldownUntil) return;
    const isRoute = reason.includes('ROUTE');
    const confidence = isRoute ? 82 : reason.includes('IMPACT') ? 76 : 72;
    set({
      abortCountdownSec: seconds,
      abortReason: reason,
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
  },

  tickAbortCountdown: () => {
    const cur = get().abortCountdownSec;
    if (cur === null) return null;
    const next = Math.max(0, cur - 1);
    set({ abortCountdownSec: next });
    return next;
  },

  cancelAbortCountdown: () =>
    set({
      abortCountdownSec: null,
      abortReason: null,
      abortCooldownUntil: Date.now() + ABORT_COOLDOWN_MS,
    }),

  triggerEmergency: (reason) => {
    const existing = get().activeIncidentId;
    if (get().isEmergencyActive && existing) return existing;

    const incidentId = Crypto.randomUUID();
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
      abortReason: null,
      activeIncidentId: incidentId,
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
      delivery: { cloud: 'pending', sms: 'idle', ble: 'idle' },
    });
    return incidentId;
  },

  resolveEmergency: () => {
    set({
      isEmergencyActive: false,
      isDuressSilent: false,
      abortCountdownSec: null,
      abortReason: null,
      abortCooldownUntil: Date.now() + ABORT_COOLDOWN_MS,
      activeIncidentId: null,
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
