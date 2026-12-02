import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { useEmergencyStore } from '../stores/useEmergencyStore';

const SIREN_ASSET = require('../../assets/audio/siren_3000hz.wav');

class AudioSirenService {
  private player: AudioPlayer | null = null;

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
