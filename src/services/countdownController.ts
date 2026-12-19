import { Alert, AppState } from 'react-native';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { executeTier1Alert } from './tier1_internet';
import { audioSirenService } from './audioSiren';
import { flushOutbox } from './outbox';
import { fetchIncidentStatusRemote, type IncidentRemoteStatus } from './supabase';
import { postCountdownNotifications, cancelCountdownNotifications } from './countdownNotifications';

/**
 * Owns the abort countdown's life: ticking, dispatch, background notifications and the resume decision. It used
 * to live inside AbortCountdownModal, which is a React component, so it only worked while the UI was mounted and
 * in the foreground. The modal is now display-only; App.tsx starts this once.
 *
 * Timeline when the app is suspended mid-countdown: the pre-alert was uploaded when the countdown started, so
 * the server's dead-man's switch (15 s, 20 s for route check-ins) can still alert contacts. On return:
 *   - deadline not reached           -> keep counting
 *   - up to 60 s late                -> dispatch now (Mark Safe stays available on the SOS screen)
 *   - more than 60 s late            -> ask the server what happened, then either show the active SOS (with the
 *                                       120 s false-alarm option) or give a fresh 10 s countdown
 */

const TICK_MS = 250;
/** Dispatch normally if the app comes back this soon after the deadline. */
export const LATE_DISPATCH_MS = 60_000;
const FRESH_COUNTDOWN_S = 10;
const STATUS_RETRY_DELAY_MS = 1200;

let onDispatched: (() => void) | null = null;

/** The navigator registers where to go once an SOS is dispatched (the SOS screen). */
export function setCountdownDispatchHandler(handler: (() => void) | null): void {
  onDispatched = handler;
}

let tickTimer: ReturnType<typeof setInterval> | null = null;
let dispatching = false;
/** True while the resume reconciliation waits on the server: nothing may dispatch meanwhile. */
let reconciling = false;

function stopTicking(): void {
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = null;
}

function startTicking(): void {
  if (tickTimer) return;
  tickTimer = setInterval(() => useEmergencyStore.getState().tickAbortCountdown(), TICK_MS);
}

/** Closes the countdown and fires the real SOS (reuses the pre-alert, so contacts are told exactly once). */
function dispatchNow(): void {
  if (dispatching) return;
  dispatching = true;
  const em = useEmergencyStore.getState();
  const reason = em.abortReason ?? 'AUTO_COUNTDOWN';
  const stealth = em.isStealthMode;
  em.completeAbortCountdown();
  void executeTier1Alert(reason);
  if (!stealth) audioSirenService.scheduleSirenAfterAutoClip();
  onDispatched?.();
}

async function queryStatus(id: string): Promise<IncidentRemoteStatus> {
  let res = await fetchIncidentStatusRemote(id);
  if (res.kind === 'error') {
    await new Promise((r) => setTimeout(r, STATUS_RETRY_DELAY_MS));
    res = await fetchIncidentStatusRemote(id);
  }
  return res;
}

/**
 * The countdown hit zero but the deadline passed long ago (the phone was suspended). Do not blindly dispatch:
 * the dead-man's switch may already have acted, and the person may have been fine all along.
 */
async function reconcileLateCountdown(lateS: number): Promise<void> {
  if (reconciling) return;
  reconciling = true;
  try {
    const em = useEmergencyStore.getState();
    const pendingId = em.pendingIncidentId;
    void flushOutbox(true); // get the queued pre-alert / abort to the server first

    const remote: IncidentRemoteStatus = pendingId ? await queryStatus(pendingId) : { kind: 'missing' };
    const live = useEmergencyStore.getState();
    // The person may have tapped Abort while we waited: nothing left to reconcile.
    if (live.abortCountdownSec === null || live.pendingIncidentId !== pendingId) return;

    if (remote.kind === 'found' && ['active', 'acknowledged', 'rescued'].includes(remote.status)) {
      // Promoted by the dead-man's switch while the phone was away. Show the active SOS; Mark Safe within
      // 120 s of that promotion sends the "false alarm, I am safe" notice (abort_my_incident).
      live.addTimelineEvent({
        label: 'Alert already sent while PulseTrack was in the background',
        detail: `Countdown ended ${lateS}s ago. Mark Safe within 120 s of the alert to send a false-alarm notice.`,
        source: 'cloud',
        status: 'warn',
      });
      dispatchNow();
      if (!live.isStealthMode) {
        Alert.alert(
          'SOS was sent while you were away',
          'Your countdown ended while PulseTrack was in the background, so your contacts were alerted. If you are safe, tap Mark Safe within 2 minutes to send them a false-alarm notice.'
        );
      }
      return;
    }

    if (remote.kind === 'found' && ['aborted', 'resolved'].includes(remote.status)) {
      live.cancelAbortCountdown(); // already closed on the server: nothing to send
      return;
    }

    // Never uploaded (or the server could not be asked): a fresh window on the same pre-alert. If it is still
    // queued it uploads now and unlocks 15 s later, after this 10 s window, so abort still wins.
    live.restartAbortCountdown(
      FRESH_COUNTDOWN_S,
      `Countdown ended ${lateS}s ago while PulseTrack was in the background; fresh ${FRESH_COUNTDOWN_S}s window`
    );
  } finally {
    reconciling = false;
  }
}

/** Called whenever the store shows the countdown at zero. */
function onReachedZero(): void {
  if (dispatching || reconciling) return;
  const { countdownDeadlineAt } = useEmergencyStore.getState();
  const lateMs = countdownDeadlineAt === null ? 0 : Date.now() - countdownDeadlineAt;
  if (lateMs > LATE_DISPATCH_MS) {
    void reconcileLateCountdown(Math.round(lateMs / 1000));
    return;
  }
  dispatchNow();
}

/** Starts the controller (App.tsx). Returns the cleanup. */
export function startCountdownController(): () => void {
  const onStart = () => {
    dispatching = false;
    startTicking();
    const em = useEmergencyStore.getState();
    // Started while the app is not on screen (e.g. a route check-in from a background fix): tell the person now.
    if (AppState.currentState === 'background' && !em.isStealthMode && em.countdownDeadlineAt !== null) {
      void postCountdownNotifications(em.countdownDeadlineAt);
    }
  };
  const onEnd = () => {
    stopTicking();
    void cancelCountdownNotifications();
  };

  const unsubStore = useEmergencyStore.subscribe((s, prev) => {
    if (s.abortCountdownSec !== null && prev.abortCountdownSec === null) onStart();
    else if (s.abortCountdownSec === null && prev.abortCountdownSec !== null) onEnd();
    if (s.abortCountdownSec === 0 && prev.abortCountdownSec !== 0) onReachedZero();
  });

  const appSub = AppState.addEventListener('change', (state) => {
    const em = useEmergencyStore.getState();
    if (em.abortCountdownSec === null) return;
    if (state === 'background') {
      if (!em.isStealthMode && em.countdownDeadlineAt !== null) void postCountdownNotifications(em.countdownDeadlineAt);
      return;
    }
    if (state === 'active') {
      void cancelCountdownNotifications();
      em.tickAbortCountdown(); // re-derive from the wall clock; hitting 0 goes through onReachedZero's lateness check
    }
  });

  // A countdown may already be running when this starts (hot reload): adopt it.
  if (useEmergencyStore.getState().abortCountdownSec !== null) onStart();

  return () => {
    unsubStore();
    appSub.remove();
    stopTicking();
    void cancelCountdownNotifications();
  };
}
