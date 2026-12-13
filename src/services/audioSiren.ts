import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { useEmergencyStore } from '../stores/useEmergencyStore';

const SIREN_ASSET = require('../../assets/audio/siren_3000hz.wav');

/**
 * Upper bound for waiting on the auto clip: 0.9 s start delay + 10 s recording + stop/restore headroom.
 * If the clip never starts (mic permission denied, recorder error) the siren still sounds.
 */
const SIREN_MAX_WAIT_MS = 14_000;

class AudioSirenService {
  private player: AudioPlayer | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;

  private cancelPending(): void {
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
  }

  /**
   * Starts the siren once the 10 s auto SOS audio clip has finished, so the clip carries the victim's voice and
   * surroundings instead of a 3000 Hz tone (and so the siren's audio-mode switch can't cut the recording short).
   */
  public scheduleSirenAfterAutoClip(maxWaitMs: number = SIREN_MAX_WAIT_MS): void {
    if (useEmergencyStore.getState().isStealthMode) return;
    this.cancelPending();
    this.pendingTimer = setTimeout(() => {
      this.pendingTimer = null;
      void this.startSiren();
    }, maxWaitMs);
  }

  /** Called by the recorder as soon as the auto clip has stopped (before its upload begins). */
  public onAutoClipFinished(): void {
    if (!this.pendingTimer) return;
    this.cancelPending();
    void this.startSiren();
  }

  private async configureLoudspeakerRouting(): Promise<void> {
    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        shouldRouteThroughEarpiece: false,
        allowsRecording: false,
        interruptionMode: 'doNotMix',
      });
    } catch {
      /* ignore */
    }
  }

  public async startSiren(): Promise<void> {
    this.cancelPending();
    const { isStealthMode, setSirenRinging } = useEmergencyStore.getState();
    if (isStealthMode) return;

    await this.configureLoudspeakerRouting();

    try {
      if (this.player) {
        this.player.pause();
        this.player.remove();
        this.player = null;
      }
      const player = createAudioPlayer(SIREN_ASSET);
      player.loop = true;
      player.volume = 1.0;
      player.play();
      this.player = player;
      setSirenRinging(true);
    } catch {
      setSirenRinging(false);
    }
  }

  public async stopSiren(): Promise<void> {
    this.cancelPending();
    const { setSirenRinging } = useEmergencyStore.getState();
    try {
      if (this.player) {
        this.player.pause();
        this.player.remove();
        this.player = null;
      }
    } finally {
      setSirenRinging(false);
    }
  }
}

export const audioSirenService = new AudioSirenService();
