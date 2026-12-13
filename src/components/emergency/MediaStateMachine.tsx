import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  Modal,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  useAudioRecorder,
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
} from 'expo-audio';
import { CameraView, Camera } from 'expo-camera';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useAppStore } from '../../stores/useAppStore';
import {
  uploadIncidentMedia,
  type MediaCategory,
  type UploadedClip,
  type UploadOutcome,
} from '../../services/mediaUpload';
import { micArbiter, type MicLease } from '../../services/micArbiter';
import { audioSirenService } from '../../services/audioSiren';
import { subscribeOutbox } from '../../services/outbox';
import { getDesignTokens, cardShadow, MIN_TOUCH, tabular } from '../../theme/design';

interface MediaStateMachineProps {
  autoCaptureOnMount?: boolean;
}

export const MediaStateMachine: React.FC<MediaStateMachineProps> = ({
  autoCaptureOnMount = true,
}) => {
  const theme = useAppStore((s) => s.theme);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const activeIncidentId = useEmergencyStore((s) => s.activeIncidentId);
  const mediaStatus = useEmergencyStore((s) => s.mediaStatus);
  const setMediaStatus = useEmergencyStore((s) => s.setMediaStatus);
  const setRecordedAudioUri = useEmergencyStore((s) => s.setRecordedAudioUri);
  const setCapturedPhotoUri = useEmergencyStore((s) => s.setCapturedPhotoUri);

  const t = getDesignTokens(theme, isStealthMode);

  const [clips, setClips] = useState<UploadedClip[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [recordingCategory, setRecordingCategory] = useState<MediaCategory>('extra_voice');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [capturingPhoto, setCapturingPhoto] = useState(false);
  const [errorNote, setErrorNote] = useState<string | null>(null);

  const [autoCamArmed, setAutoCamArmed] = useState(false);

  const cameraRef = useRef<CameraView>(null);
  const autoCamRef = useRef<CameraView>(null);
  const autoPhotoStartedRef = useRef(false);
  const autoPhotoBusyRef = useRef(false);
  const recStartRef = useRef<number>(0);
  const autoTriggeredRef = useRef(false);
  const autoStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micLeaseRef = useRef<MicLease | null>(null);

  const releaseMic = () => {
    micLeaseRef.current?.release();
    micLeaseRef.current = null;
  };

  const clipStatusFor = (res: UploadOutcome): UploadedClip['status'] =>
    res.ok ? 'uploaded' : res.queued ? 'queued' : 'failed';

  // Queued uploads are delivered later by the outbox: flip their badge when that happens.
  useEffect(
    () =>
      subscribeOutbox((event) => {
        if (event.entry.type !== 'media') return;
        const entryId = event.entry.id;
        if (event.type === 'sent') {
          setClips((prev) => prev.map((c) => (c.jobId === entryId ? { ...c, status: 'uploaded' } : c)));
        } else if (event.type === 'failed') {
          setClips((prev) =>
            prev.map((c) =>
              c.jobId === entryId ? { ...c, status: 'failed', errorMessage: event.message } : c
            )
          );
        }
      }),
    []
  );

  useEffect(() => () => releaseMic(), []);

  const audioRecorder = useAudioRecorder({
    ...RecordingPresets.LOW_QUALITY,
    sampleRate: 16000,
    numberOfChannels: 1,
    bitRate: 24000,
  });

  useEffect(() => {
    if (mediaStatus !== 'recording') {
      setElapsedSec(0);
      return;
    }
    const interval = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [mediaStatus]);

  const restoreSpeakerAudioMode = async () => {
    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
        shouldRouteThroughEarpiece: false,
      });
    } catch {
      /* ignore */
    }
  };

  const stopAndUploadVoiceNote = async (cat: MediaCategory) => {
    if (autoStopTimerRef.current) {
      clearTimeout(autoStopTimerRef.current);
      autoStopTimerRef.current = null;
    }
    try {
      setMediaStatus('uploading');
      await audioRecorder.stop();
      await restoreSpeakerAudioMode();
      releaseMic();
      // The 10 s auto clip is complete: the 3000 Hz siren may start now (it was held back so it can't
      // drown out the victim's voice or cut the recording short).
      if (cat === 'auto_sos') audioSirenService.onAutoClipFinished();

      const uri = audioRecorder.uri;
      const durationMs = Math.max(500, Date.now() - recStartRef.current);
      if (!uri) {
        setMediaStatus('error');
        setErrorNote('Recording produced no audio file.');
        return;
      }

      setRecordedAudioUri(uri);
      const tempId = `audio-${Date.now()}`;
      const newClip: UploadedClip = {
        id: tempId,
        kind: 'audio',
        category: cat,
        localUri: uri,
        storagePath: null,
        status: 'uploading',
        durationMs,
        capturedAt: Date.now(),
      };
      setClips((prev) => [newClip, ...prev]);

      const incidentId = useEmergencyStore.getState().activeIncidentId;
      if (!incidentId) {
        setClips((prev) => prev.map((c) => (c.id === tempId ? { ...c, status: 'failed' } : c)));
        setMediaStatus('idle');
        return;
      }

      const res = await uploadIncidentMedia({
        incidentId,
        localUri: uri,
        kind: 'audio',
        category: cat,
        durationMs,
      });

      setClips((prev) =>
        prev.map((c) =>
          c.id === tempId
            ? {
                ...c,
                storagePath: res.storagePath,
                status: clipStatusFor(res),
                jobId: res.jobId,
                errorMessage: res.error,
              }
            : c
        )
      );
      setMediaStatus(res.ok ? 'sent' : res.queued ? 'idle' : 'error');
      if (res.ok) {
        useEmergencyStore.getState().addTimelineEvent({
          label: cat === 'auto_sos' ? 'Auto 10s SOS audio uploaded' : 'Extra voice note uploaded',
          detail: 'Sent to Gemini AI for transcription & translation',
          source: 'media',
          status: 'ok',
        });
      } else if (res.error) {
        setErrorNote(res.error);
      }
    } catch {
      await restoreSpeakerAudioMode();
      releaseMic();
      if (cat === 'auto_sos') audioSirenService.onAutoClipFinished();
      setMediaStatus('error');
      setErrorNote('Failed to stop or upload voice clip.');
    }
  };

  const startVoiceNote = async (cat: MediaCategory, autoStopAfterSec?: number) => {
    setErrorNote(null);
    setRecordingCategory(cat);
    try {
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setErrorNote('Microphone permission denied.');
        if (cat === 'auto_sos') audioSirenService.onAutoClipFinished();
        return;
      }
      // Take the microphone from the passive level meter (awaits its release) before opening a recorder.
      releaseMic();
      micLeaseRef.current = await micArbiter.acquire('sos');
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await audioRecorder.prepareToRecordAsync();
      recStartRef.current = Date.now();
      audioRecorder.record();
      setMediaStatus('recording');

      if (autoStopAfterSec) {
        autoStopTimerRef.current = setTimeout(() => {
          void stopAndUploadVoiceNote(cat);
        }, autoStopAfterSec * 1000);
      }
    } catch {
      releaseMic();
      if (cat === 'auto_sos') audioSirenService.onAutoClipFinished();
      setMediaStatus('error');
      setErrorNote('Could not start voice recording.');
    }
  };

  // Automatic 10-second audio capture as soon as SOS console opens
  useEffect(() => {
    if (!autoCaptureOnMount || !activeIncidentId || autoTriggeredRef.current) return;
    autoTriggeredRef.current = true;
    const tmr = setTimeout(() => {
      void startVoiceNote('auto_sos', 10);
    }, 900);
    return () => clearTimeout(tmr);
  }, [autoCaptureOnMount, activeIncidentId]);

  // Automatic single scene photo on SOS. Never prompts for permission and never blocks dispatch/audio:
  // if camera permission is missing or anything fails, it silently does nothing.
  useEffect(() => {
    if (!autoCaptureOnMount || !activeIncidentId || autoPhotoStartedRef.current) return;
    autoPhotoStartedRef.current = true;
    let cancelled = false;
    const tmr = setTimeout(() => {
      void (async () => {
        try {
          const perm = await Camera.getCameraPermissionsAsync();
          if (perm.granted && !cancelled) setAutoCamArmed(true);
        } catch {
          /* camera unavailable: skip silently */
        }
      })();
    }, 1800); // after the auto audio recorder has started
    return () => {
      cancelled = true;
      clearTimeout(tmr);
    };
  }, [autoCaptureOnMount, activeIncidentId]);

  const snapAutoPhoto = async () => {
    if (autoPhotoBusyRef.current) return;
    autoPhotoBusyRef.current = true;
    try {
      await new Promise((r) => setTimeout(r, 700)); // let exposure settle
      const cam = autoCamRef.current;
      if (!cam) return;
      const photo = await Promise.race([
        cam.takePictureAsync({ quality: 0.5, skipProcessing: true, shutterSound: false }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
      ]);
      if (!photo?.uri) return;

      setCapturedPhotoUri(photo.uri);
      const incidentId = useEmergencyStore.getState().activeIncidentId;
      if (!incidentId) return;

      const tempId = `autophoto-${Date.now()}`;
      setClips((prev) => [
        {
          id: tempId,
          kind: 'photo',
          category: 'auto_sos',
          localUri: photo.uri,
          storagePath: null,
          status: 'uploading',
          capturedAt: Date.now(),
        },
        ...prev,
      ]);
      const res = await uploadIncidentMedia({
        incidentId,
        localUri: photo.uri,
        kind: 'photo',
        category: 'auto_sos',
      });
      setClips((prev) =>
        prev.map((c) =>
          c.id === tempId
            ? {
                ...c,
                storagePath: res.storagePath,
                status: clipStatusFor(res),
                jobId: res.jobId,
                errorMessage: res.error,
              }
            : c
        )
      );
      if (res.ok) {
        useEmergencyStore.getState().addTimelineEvent({
          label: 'Auto scene photo uploaded',
          detail: 'Sent to Command Center & Gemini scene vision',
          source: 'media',
          status: 'ok',
        });
      }
    } catch {
      /* silent: auto photo is best-effort */
    } finally {
      setAutoCamArmed(false);
    }
  };

  const openPhotoCapture = async () => {
    setErrorNote(null);
    try {
      const perm = await Camera.requestCameraPermissionsAsync();
      if (!perm.granted) {
        setErrorNote('Camera permission denied.');
        return;
      }
      setCameraOpen(true);
    } catch {
      setErrorNote('Camera unavailable on this device.');
    }
  };

  const snapAndUploadPhoto = async () => {
    if (!cameraRef.current || capturingPhoto) return;
    setCapturingPhoto(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.5 });
      setCameraOpen(false);
      if (!photo?.uri) return;

      setCapturedPhotoUri(photo.uri);
      const tempId = `photo-${Date.now()}`;
      setClips((prev) => [
        {
          id: tempId,
          kind: 'photo',
          category: 'extra_photo',
          localUri: photo.uri,
          storagePath: null,
          status: 'uploading',
          capturedAt: Date.now(),
        },
        ...prev,
      ]);

      const incidentId = useEmergencyStore.getState().activeIncidentId;
      if (!incidentId) return;

      const res = await uploadIncidentMedia({
        incidentId,
        localUri: photo.uri,
        kind: 'photo',
        category: 'extra_photo',
      });

      setClips((prev) =>
        prev.map((c) =>
          c.id === tempId
            ? {
                ...c,
                storagePath: res.storagePath,
                status: clipStatusFor(res),
                jobId: res.jobId,
                errorMessage: res.error,
              }
            : c
        )
      );
      if (res.ok) {
        useEmergencyStore.getState().addTimelineEvent({
          label: 'Extra scene photo uploaded',
          detail: 'Sent to Command Center & Gemini scene vision',
          source: 'media',
          status: 'ok',
        });
      } else if (res.error) {
        setErrorNote(res.error);
      }
    } catch {
      setCameraOpen(false);
      setErrorNote('Photo capture failed.');
    } finally {
      setCapturingPhoto(false);
    }
  };

  const isRecording = mediaStatus === 'recording';
  const isUploading = mediaStatus === 'uploading';

  return (
    <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
      <View style={styles.head}>
        <MaterialCommunityIcons name="microphone-message" size={18} color={t.blue} />
        <Text style={[styles.title, { color: t.textPrimary }]}>
          Evidence & Extra Intel Uploads
        </Text>
      </View>
      <Text style={[styles.sub, { color: t.textSecondary }]}>
        Auto-records 10s SOS audio for AI transcription & English translation. Send unlimited extra photos or voice updates anytime.
      </Text>

      <View style={styles.actions}>
        <Pressable
          disabled={isUploading}
          onPress={() =>
            void (isRecording
              ? stopAndUploadVoiceNote(recordingCategory)
              : startVoiceNote('extra_voice'))
          }
          style={({ pressed }) => [
            styles.btn,
            { backgroundColor: isRecording ? t.crimson : t.primaryBg },
            isUploading && { opacity: 0.5 },
            pressed && { opacity: 0.85 },
          ]}
        >
          {isUploading ? (
            <ActivityIndicator size="small" color={t.primaryText} />
          ) : (
            <MaterialCommunityIcons
              name={isRecording ? 'stop-circle-outline' : 'microphone-outline'}
              size={19}
              color={isRecording ? '#FFFFFF' : t.primaryText}
            />
          )}
          <Text
            style={[
              styles.btnText,
              tabular,
              { color: isRecording ? '#FFFFFF' : t.primaryText },
            ]}
          >
            {isUploading
              ? 'Uploading...'
              : isRecording
              ? `Stop & Send (${elapsedSec}s)`
              : 'Extra Voice Note'}
          </Text>
        </Pressable>

        <Pressable
          disabled={isRecording || isUploading}
          onPress={() => void openPhotoCapture()}
          style={({ pressed }) => [
            styles.photoBtn,
            { backgroundColor: t.cardInner },
            (isRecording || isUploading) && { opacity: 0.4 },
            pressed && { opacity: 0.8 },
          ]}
        >
          <MaterialCommunityIcons name="camera-outline" size={20} color={t.textPrimary} />
          <Text style={[styles.photoBtnText, { color: t.textPrimary }]}>Photo</Text>
        </Pressable>
      </View>

      {errorNote ? <Text style={[styles.errorText, { color: t.crimson }]}>{errorNote}</Text> : null}

      {clips.length > 0 ? (
        <View style={styles.clipList}>
          {clips.map((c, idx) => (
            <View key={c.id} style={[styles.clipRow, { backgroundColor: t.cardInner }]}>
              <MaterialCommunityIcons
                name={c.kind === 'photo' ? 'image-outline' : 'waveform'}
                size={16}
                color={t.textSecondary}
              />
              <Text style={[styles.clipLabel, { color: t.textPrimary }]}>
                {c.category === 'auto_sos'
                  ? 'Auto 10s SOS Audio'
                  : c.kind === 'photo'
                  ? `Extra Photo #${clips.length - idx}`
                  : `Extra Voice #${clips.length - idx}`}
                {c.durationMs ? ` (${Math.round(c.durationMs / 1000)}s)` : ''}
              </Text>
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor:
                      c.status === 'uploaded'
                        ? t.emeraldSoft
                        : c.status === 'uploading' || c.status === 'queued'
                        ? t.amberSoft
                        : t.crimsonSoft,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    {
                      color:
                        c.status === 'uploaded'
                          ? t.emerald
                          : c.status === 'uploading' || c.status === 'queued'
                          ? t.amber
                          : t.crimson,
                    },
                  ]}
                >
                  {c.status === 'uploaded'
                    ? 'UPLOADED'
                    : c.status === 'uploading'
                    ? 'UPLOADING'
                    : c.status === 'queued'
                    ? 'QUEUED · AUTO-RETRY'
                    : 'FAILED'}
                </Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {autoCamArmed ? (
        <CameraView
          ref={autoCamRef}
          style={styles.hiddenCamera}
          facing="back"
          mode="picture"
          mute
          onCameraReady={() => void snapAutoPhoto()}
          onMountError={() => setAutoCamArmed(false)}
        />
      ) : null}

      <Modal visible={cameraOpen} animationType="slide" onRequestClose={() => setCameraOpen(false)}>
        <View style={styles.cameraModal}>
          <CameraView ref={cameraRef} style={styles.cameraView} facing="back" />
          <View style={styles.cameraControls}>
            <Pressable onPress={() => setCameraOpen(false)} style={styles.camCancelBtn}>
              <Text style={styles.camCancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={capturingPhoto}
              onPress={() => void snapAndUploadPhoto()}
              style={styles.shutterBtn}
            >
              <View style={styles.shutterInner} />
            </Pressable>
            <View style={{ width: 64 }} />
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  card: { borderRadius: 24, padding: 18 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, fontWeight: '700' },
  sub: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  btn: {
    flex: 1,
    minHeight: MIN_TOUCH,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  btnText: { fontSize: 13, fontWeight: '700' },
  photoBtn: {
    minHeight: MIN_TOUCH,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  photoBtnText: { fontSize: 13, fontWeight: '700' },
  errorText: { fontSize: 12, marginTop: 8 },
  clipList: { marginTop: 14, gap: 8 },
  clipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  clipLabel: { flex: 1, fontSize: 13, fontWeight: '600' },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  badgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  hiddenCamera: { position: 'absolute', width: 2, height: 2, opacity: 0.01, top: 0, left: 0 },
  cameraModal: { flex: 1, backgroundColor: '#000000' },
  cameraView: { flex: 1 },
  cameraControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 28,
    backgroundColor: '#000000',
  },
  camCancelBtn: { width: 64, minHeight: MIN_TOUCH, justifyContent: 'center' },
  camCancelText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  shutterBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 4,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#FFFFFF' },
});
