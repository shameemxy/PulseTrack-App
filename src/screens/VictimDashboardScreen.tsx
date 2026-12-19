import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  Alert,
  Share,
  Linking,
  Modal,
  TextInput,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { KeyboardSafe } from '../components/common/KeyboardSafe';
import { MediaStateMachine } from '../components/emergency/MediaStateMachine';
import { IncidentTimelineCard } from '../components/emergency/IncidentTimelineCard';
import { ZoneMap } from '../components/safe/ZoneMap';
import { CollapsibleCard } from '../components/protection/CollapsibleCard';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useAppStore } from '../stores/useAppStore';
import { useProfileStore, NAME_NOT_PROVIDED } from '../stores/useProfileStore';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import { audioSirenService } from '../services/audioSiren';
import { enqueueResolve, enqueueDuress, flushOutbox } from '../services/outbox';
import { verifySafePin } from '../services/safePin';
import { triggerTier2SmsFallback } from '../services/tier2_sms';
import { supabase, fetchDispatchedHelplines, fetchContactNotifications } from '../services/supabase';
import { dismissAndroidLockScreenCard } from '../services/lockScreenCard';
import { getDesignTokens, ON_FILL, SCRIM, cardShadow, tabular, LAYOUT, MIN_TOUCH } from '../theme/design';
import { tr } from '../i18n/translations';
import { buildShareMessage } from '../services/shareMessage';
import type { ContactNotification, DeliveryChannelState, DispatchedHelpline, IncidentStatus } from '../types';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList, 'VictimDashboard'>;

export const VictimDashboardScreen: React.FC = () => {
  const navigation = useNavigation<Nav>();
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const networkQuality = useAppStore((s) => s.networkQuality);
  const duressEnabled = useAppStore((s) => s.duressEnabled);

  const activeIncidentId = useEmergencyStore((s) => s.activeIncidentId);
  const activeAlertId = useEmergencyStore((s) => s.activeAlertId);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const setStealthMode = useEmergencyStore((s) => s.setStealthMode);
  const isSirenRinging = useEmergencyStore((s) => s.isSirenRinging);
  const familyLink = useEmergencyStore((s) => s.familyLink);
  const cloudError = useEmergencyStore((s) => s.cloudError);
  const delivery = useEmergencyStore((s) => s.delivery);
  const incomingHelplines = useEmergencyStore((s) => s.incomingHelplines);
  const setIncomingHelplines = useEmergencyStore((s) => s.setIncomingHelplines);
  const addIncomingHelpline = useEmergencyStore((s) => s.addIncomingHelpline);
  const responderStatus = useEmergencyStore((s) => s.responderStatus);
  const responderAcknowledgedAt = useEmergencyStore((s) => s.responderAcknowledgedAt);
  const setResponderStatus = useEmergencyStore((s) => s.setResponderStatus);
  const resolveEmergency = useEmergencyStore((s) => s.resolveEmergency);
  const activateDuressSilent = useEmergencyStore((s) => s.activateDuressSilent);

  const fullName = useProfileStore((s) => s.fullName);
  const phoneNumber = useProfileStore((s) => s.phoneNumber);
  const age = useProfileStore((s) => s.age);
  const bloodGroup = useProfileStore((s) => s.bloodGroup);
  const nativePlace = useProfileStore((s) => s.nativePlace);
  const medicalNotes = useProfileStore((s) => s.medicalNotes);
  const contacts = useProfileStore((s) => s.contacts);
  const batteryLevel = useTelemetryStore((s) => s.batteryLevel);

  const t = getDesignTokens(theme, isStealthMode);

  const lastCancelTapRef = useRef<number>(0);
  const [tapHint, setTapHint] = useState(false);
  const [duressModalOpen, setDuressModalOpen] = useState(false);
  const [pinEntry, setPinEntry] = useState('');
  /** Identical for a real cancel and a duress cancel, so an onlooker can't tell which one happened. */
  const [showCancelled, setShowCancelled] = useState(false);
  const [contactReceipts, setContactReceipts] = useState<ContactNotification[]>([]);

  // Two-Way Sync: Live Responder Acknowledgement + Incoming Helplines from Command Center
  useEffect(() => {
    if (!activeIncidentId) return;

    const syncResponderState = async () => {
      try {
        const { data } = await supabase
          .from('incidents_public')
          .select('status, acknowledged_at, rescued_at')
          .eq('id', activeIncidentId)
          .maybeSingle();

        if (data?.status) {
          const st = data.status as IncidentStatus;
          setResponderStatus(st, data.acknowledged_at, data.rescued_at);
          if (st === 'rescued' || st === 'resolved') {
            void audioSirenService.stopSiren();
          }
        }
      } catch {
        /* ignore offline poll */
      }
    };

    void syncResponderState();
    void fetchDispatchedHelplines(activeIncidentId).then(setIncomingHelplines);
    const loadReceipts = () => void fetchContactNotifications(activeIncidentId).then(setContactReceipts);
    loadReceipts();

    const channel = supabase
      .channel(`victim_twoway_${activeIncidentId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'incidents_public',
          filter: `id=eq.${activeIncidentId}`,
        },
        (payload) => {
          const row = payload.new as {
            status?: IncidentStatus;
            acknowledged_at?: string | null;
            rescued_at?: string | null;
          };
          if (row?.status) {
            setResponderStatus(row.status, row.acknowledged_at, row.rescued_at);
            if (row.status === 'rescued' || row.status === 'resolved') {
              void audioSirenService.stopSiren();
            }
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'contact_notifications',
          filter: `incident_id=eq.${activeIncidentId}`,
        },
        (payload) => {
          const row = payload.new as ContactNotification | undefined;
          if (row?.id) {
            setContactReceipts((prev) => (prev.some((r) => r.id === row.id) ? prev : [...prev, row]));
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'incident_dispatches',
          filter: `incident_id=eq.${activeIncidentId}`,
        },
        (payload) => {
          if (payload.new) {
            addIncomingHelpline(payload.new as DispatchedHelpline);
          }
        }
      )
      .subscribe();

    const poll = setInterval(() => {
      void syncResponderState();
      void fetchDispatchedHelplines(activeIncidentId).then(setIncomingHelplines);
      loadReceipts();
    }, 10_000);

    return () => {
      clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [activeIncidentId, setIncomingHelplines, addIncomingHelpline, setResponderStatus]);

  const finishNormalResolve = async () => {
    await audioSirenService.stopSiren();
    await dismissAndroidLockScreenCard();
    if (activeIncidentId) {
      await enqueueResolve(activeIncidentId);
      void flushOutbox(true);
    }
    resolveEmergency();
    navigation.reset({ index: 0, routes: [{ name: 'Protection' }] });
  };

  const handleDoubleTapCancel = () => {
    const now = Date.now();
    if (now - lastCancelTapRef.current < 900) {
      setTapHint(false);
      if (duressEnabled) {
        setPinEntry('');
        setDuressModalOpen(true);
      } else {
        void finishNormalResolve();
      }
    } else {
      lastCancelTapRef.current = now;
      setTapHint(true);
      setTimeout(() => setTapHint(false), 1800);
    }
  };

  const handleConfirmPin = async () => {
    const entry = pinEntry;
    setDuressModalOpen(false);
    setPinEntry('');
    const genuine = await verifySafePin(entry);
    setShowCancelled(true);

    if (genuine) {
      setTimeout(() => void finishNormalResolve(), 1800);
      return;
    }

    // Anything other than the Safe PIN (wrong PIN, blank, the duress code) looks cancelled but escalates silently.
    await audioSirenService.stopSiren();
    await dismissAndroidLockScreenCard();
    if (activeIncidentId) {
      await enqueueDuress(activeIncidentId);
      activateDuressSilent();
      void flushOutbox(true);
    }
    setTimeout(() => navigation.reset({ index: 0, routes: [{ name: 'Protection' }] }), 1800);
  };

  const toggleStealth = () => {
    const next = !isStealthMode;
    if (next) void audioSirenService.stopSiren();
    setStealthMode(next);
  };

  const toggleSiren = () => {
    if (isStealthMode) {
      Alert.alert('Stealth Active', 'Disable Stealth Mode to sound the siren.');
      return;
    }
    if (isSirenRinging) void audioSirenService.stopSiren();
    else void audioSirenService.startSiren();
  };

  const handleShareLink = async () => {
    if (!familyLink) return;
    try {
      await Share.share({
        message: buildShareMessage('sos', familyLink),
      });
    } catch {
      /* cancelled */
    }
  };

  const receiptBadge = (st: DeliveryChannelState) => {
    if (st === 'ok') return { text: 'DELIVERED', fg: t.emerald, bg: t.emeraldSoft };
    if (st === 'pending') return { text: 'SYNCING', fg: t.amber, bg: t.amberSoft };
    if (st === 'failed') return { text: 'FAILED', fg: t.crimson, bg: t.crimsonSoft };
    if (st === 'unavailable') return { text: 'UNAVAILABLE', fg: t.textMuted, bg: t.cardInner };
    return { text: 'STANDBY', fg: t.textMuted, bg: t.cardInner };
  };

  const channelsOk = [delivery.cloud, delivery.sms].filter((st) => st === 'ok').length;
  const contactsSent = contactReceipts.filter((r) => r.status === 'sent').length;
  const alertsSummary =
    contactReceipts.length > 0
      ? `${channelsOk}/2 channels · ${contactsSent}/${contactReceipts.length} contacts notified`
      : `${channelsOk}/2 channels · waiting for contact receipts`;

  if (showCancelled) {
    return (
      <SafeAreaView style={[styles.safe, styles.cancelledWrap, { backgroundColor: t.bg }]}>
        <MaterialCommunityIcons name="shield-check" size={64} color={t.emerald} />
        <Text style={[styles.alertTitle, { color: t.textPrimary }]}>SOS Cancelled</Text>
        <Text style={[styles.modalSub, { color: t.textSecondary }]}>You are marked safe.</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]}>
      <View style={styles.topBar}>
        <View style={styles.flex}>
          <Text
            style={[
              styles.beaconTag,
              {
                color:
                  responderStatus === 'rescued' || responderStatus === 'resolved'
                    ? t.emerald
                    : responderStatus === 'acknowledged'
                    ? t.amber
                    : t.crimson,
              },
            ]}
          >
            {responderStatus === 'rescued'
              ? 'RESCUE CONFIRMED'
              : responderStatus === 'acknowledged'
              ? 'RESPONDER EN ROUTE'
              : tr(language, 'beaconActive').toUpperCase()}
          </Text>
          <Text style={[styles.alertTitle, tabular, { color: t.textPrimary }]}>
            {phoneNumber || activeAlertId || 'LIVE SOS'}
          </Text>
        </View>
        <View style={[styles.metaChip, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <Text style={[styles.metaText, tabular, { color: t.textSecondary }]}>
            {batteryLevel !== null ? `${batteryLevel}%` : '--'} · {networkQuality.toUpperCase()}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {/* Two-Way Responder Acknowledgement Banner */}
        {responderStatus === 'acknowledged' ? (
          <View style={[styles.ackBanner, { backgroundColor: t.amberSoft }]}>
            <MaterialCommunityIcons name="account-check-outline" size={24} color={t.amber} />
            <View style={styles.flex}>
              <Text style={[styles.ackTitle, { color: t.amber }]}>
                RESPONDER EN ROUTE — SOS ACKNOWLEDGED
              </Text>
              <Text style={[styles.ackSub, { color: t.textPrimary }]}>
                Command Center confirmed your alert
                {responderAcknowledgedAt
                  ? ` at ${new Date(responderAcknowledgedAt).toLocaleTimeString()}`
                  : ''}
                . Stay calm and keep your phone accessible.
              </Text>
            </View>
          </View>
        ) : responderStatus === 'rescued' || responderStatus === 'resolved' ? (
          <View style={[styles.ackBanner, { backgroundColor: t.emeraldSoft }]}>
            <MaterialCommunityIcons name="shield-check" size={24} color={t.emerald} />
            <View style={styles.flex}>
              <Text style={[styles.ackTitle, { color: t.emerald }]}>
                {responderStatus === 'rescued' ? 'RESCUE CONFIRMED' : 'INCIDENT RESOLVED'}
              </Text>
              <Text style={[styles.ackSub, { color: t.textPrimary }]}>
                Command Center updated your status. Siren has been silenced.
              </Text>
            </View>
          </View>
        ) : null}

        {/* Primary controls: never more than one glance away from silencing the siren or cancelling */}
        <View style={styles.controlRow}>
          <Pressable
            disabled={isStealthMode}
            onPress={toggleSiren}
            accessibilityRole="button"
            accessibilityLabel={isSirenRinging ? 'Stop siren' : 'Sound siren'}
            style={[
              styles.controlTile,
              { backgroundColor: isSirenRinging ? t.crimsonSoft : t.card },
              cardShadow(t.isDark),
              isStealthMode && styles.disabled,
            ]}
          >
            <MaterialCommunityIcons
              name={isSirenRinging ? 'volume-high' : 'volume-off'}
              size={20}
              color={isSirenRinging ? t.crimson : t.textPrimary}
            />
            <Text style={[styles.controlText, { color: isSirenRinging ? t.crimson : t.textPrimary }]} numberOfLines={1}>
              {isSirenRinging ? 'Siren on' : 'Siren off'}
            </Text>
          </Pressable>

          <Pressable
            onPress={toggleStealth}
            accessibilityRole="switch"
            accessibilityState={{ checked: isStealthMode }}
            accessibilityLabel="Stealth mode"
            style={[
              styles.controlTile,
              { backgroundColor: isStealthMode ? t.emeraldSoft : t.card },
              cardShadow(t.isDark),
            ]}
          >
            <MaterialCommunityIcons
              name={isStealthMode ? 'moon-waning-crescent' : 'weather-night'}
              size={20}
              color={isStealthMode ? t.emerald : t.textPrimary}
            />
            <Text style={[styles.controlText, { color: isStealthMode ? t.emerald : t.textPrimary }]} numberOfLines={1}>
              {isStealthMode ? 'Stealth on' : 'Stealth off'}
            </Text>
          </Pressable>

          <Pressable
            onPress={handleDoubleTapCancel}
            accessibilityRole="button"
            accessibilityLabel="Mark safe. Double tap to cancel the SOS."
            style={[styles.controlTile, { backgroundColor: t.crimsonSoft }, cardShadow(t.isDark)]}
          >
            <MaterialCommunityIcons name="shield-check-outline" size={20} color={t.crimson} />
            <Text style={[styles.controlText, { color: t.crimson }]} numberOfLines={1}>
              {tapHint ? 'Tap again' : 'Mark Safe'}
            </Text>
          </Pressable>
        </View>
        <Text style={[styles.controlHint, { color: tapHint ? t.crimson : t.textMuted }]} numberOfLines={1}>
          {tapHint ? 'Tap Mark Safe once more to confirm Safe / Cancel' : tr(language, 'doubleTapCancel')}
        </Text>

        {cloudError ? (
          <Pressable
            onPress={() => void flushOutbox(true)}
            style={[styles.errBanner, { backgroundColor: t.crimsonSoft }]}
          >
            <Text style={[styles.errBannerText, { color: t.crimson }]}>
              Sync note: {cloudError} (Tap to retry now)
            </Text>
          </Pressable>
        ) : null}

        {/* Incoming Nearby Helplines Sent by Command Center */}
        {incomingHelplines.length > 0 ? (
          <View style={[styles.card, { backgroundColor: t.emeraldSoft }]}>
            <View style={styles.rowHead}>
              <MaterialCommunityIcons name="hospital-building" size={18} color={t.emerald} />
              <Text style={[styles.cardTitle, { color: t.emerald }]}>
                Nearby Help Sent by Command Center
              </Text>
            </View>
            {incomingHelplines.map((h) => (
              <View key={h.id} style={[styles.helpTile, { backgroundColor: t.card }]}>
                <View style={styles.flex}>
                  <Text style={[styles.helpName, { color: t.textPrimary }]}>{h.service_name}</Text>
                  <Text style={[styles.helpMeta, tabular, { color: t.textSecondary }]}>
                    {h.service_type.toUpperCase()}
                    {h.distance_km != null ? ` · ${h.distance_km.toFixed(1)} km away` : ''}
                    {h.phone ? ` · ${h.phone}` : ''}
                  </Text>
                  {h.message ? (
                    <Text style={[styles.helpMsg, { color: t.textPrimary }]}>{h.message}</Text>
                  ) : null}
                </View>
                <View style={styles.helpBtns}>
                  {h.phone ? (
                    <Pressable
                      onPress={() => void Linking.openURL(`tel:${h.phone}`)}
                      style={[styles.miniBtn, { backgroundColor: t.emerald }]}
                    >
                      <MaterialCommunityIcons name="phone" size={16} color={ON_FILL} />
                    </Pressable>
                  ) : null}
                  {h.latitude && h.longitude ? (
                    <Pressable
                      onPress={() =>
                        void Linking.openURL(
                          `https://www.google.com/maps/dir/?api=1&destination=${h.latitude},${h.longitude}`
                        )
                      }
                      style={[styles.miniBtn, { backgroundColor: t.blue }]}
                    >
                      <MaterialCommunityIcons name="navigation-variant" size={16} color={ON_FILL} />
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        ) : null}

        {/* Incident Confidence Timeline */}
        <IncidentTimelineCard />

        {/* Auto 10s Audio + Unlimited Extra Manual Photo & Voice Intel */}
        <MediaStateMachine autoCaptureOnMount />

        {/* Single collapsed "Alerts Sent" summary: dispatch channels + per-contact WhatsApp / SMS receipts */}
        <CollapsibleCard
          title="Alerts Sent"
          subtitle={alertsSummary}
          icon="send-check-outline"
          tone={contactsSent > 0 || delivery.cloud === 'ok' ? 'emerald' : 'amber'}
          defaultOpen={Boolean(cloudError)}
        >
          <Text style={[styles.sectionTag, { color: t.textMuted }]}>DISPATCH RECEIPTS</Text>
          {[
            { label: 'Cloud Command Center', st: receiptBadge(delivery.cloud) },
            { label: 'Prepared Offline SMS Fallback', st: receiptBadge(delivery.sms) },
          ].map((r) => (
            <View key={r.label} style={styles.receiptRow}>
              <Text style={[styles.receiptLabel, { color: t.textPrimary }]}>{r.label}</Text>
              <View style={[styles.pillBadge, { backgroundColor: r.st.bg }]}>
                <Text style={[styles.pillBadgeText, { color: r.st.fg }]}>{r.st.text}</Text>
              </View>
            </View>
          ))}

          <Text style={[styles.sectionTag, styles.sectionGap, { color: t.crimson }]}>FAMILY ALERT RECEIPTS</Text>
          {contactReceipts.length === 0 ? (
            <Text style={[styles.receiptLabel, { color: t.textSecondary, marginTop: 8 }]}>
              Waiting for the server to notify your emergency contacts…
            </Text>
          ) : (
            contactReceipts.map((r) => {
              const channelLabel = r.channel === 'whatsapp' ? 'WhatsApp' : r.channel === 'sms' ? 'SMS' : 'Not sent';
              const ok = r.status === 'sent';
              const bg = ok ? t.emeraldSoft : r.status === 'skipped' ? t.amberSoft : t.crimsonSoft;
              const fg = ok ? t.emerald : r.status === 'skipped' ? t.amber : t.crimson;
              return (
                <View key={r.id} style={{ marginTop: 10 }}>
                  <View style={styles.receiptRow}>
                    <Text style={[styles.receiptLabel, { color: t.textPrimary, flex: 1 }]} numberOfLines={1}>
                      {r.contact_name || r.contact_phone || 'Contact'}
                      {r.kind === 'false_alarm' ? ' · false-alarm notice' : ''}
                    </Text>
                    <View style={[styles.pillBadge, { backgroundColor: bg }]}>
                      <Text style={[styles.pillBadgeText, { color: fg }]}>
                        {ok ? `${channelLabel} ✓` : `${channelLabel} ✗`}
                      </Text>
                    </View>
                  </View>
                  {!ok && r.error ? (
                    <Text style={[styles.receiptLabel, { color: t.textMuted, fontSize: 11, marginTop: 2 }]}>
                      {r.error}
                    </Text>
                  ) : null}
                </View>
              );
            })
          )}

          <View style={styles.actionRow}>
            <Pressable
              onPress={() => void triggerTier2SmsFallback(familyLink, true)}
              style={[styles.subAction, { backgroundColor: t.cardInner }]}
            >
              <MaterialCommunityIcons name="message-alert-outline" size={16} color={t.textPrimary} />
              <Text style={[styles.subActionText, { color: t.textPrimary }]}>Send Prepared SMS</Text>
            </Pressable>

            <Pressable
              onPress={() => void handleShareLink()}
              style={[styles.subAction, { backgroundColor: t.cardInner }]}
            >
              <MaterialCommunityIcons name="share-variant-outline" size={16} color={t.blue} />
              <Text style={[styles.subActionText, { color: t.blue }]}>Share Live Link</Text>
            </Pressable>
          </View>
        </CollapsibleCard>

        {/* Rescuer Info Card */}
        <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <View style={styles.rowBetween}>
            <Text style={[styles.sectionTag, { color: t.crimson }]}>RESCUER MEDICAL CARD</Text>
            <View style={[styles.bloodPill, { backgroundColor: t.crimsonSoft }]}>
              <Text style={[styles.bloodText, tabular, { color: t.crimson }]}>
                Blood: {bloodGroup ?? 'Unknown'}
              </Text>
            </View>
          </View>

          <Text style={[styles.victimName, { color: t.textPrimary }]}>
            {fullName.trim() || NAME_NOT_PROVIDED}
          </Text>
          <Text style={[styles.victimMeta, tabular, { color: t.textSecondary }]}>
            {age !== null ? `Age: ${age} · ` : ''}Phone: {phoneNumber || 'Not set'} · Native: {nativePlace || 'Not set'}
          </Text>
          {medicalNotes ? (
            <Text style={[styles.medNotes, { backgroundColor: t.cardInner, color: t.textPrimary }]}>
              {medicalNotes}
            </Text>
          ) : null}

          {contacts.length > 0 ? (
            <View style={styles.iceWrap}>
              {contacts.map((c) => (
                <Pressable
                  key={c.id}
                  onPress={() => void Linking.openURL(`tel:${c.phone}`)}
                  style={[styles.iceRow, { backgroundColor: t.cardInner }]}
                >
                  <Text style={[styles.iceText, { color: t.textPrimary }]}>
                    {c.name} {c.relationship ? `(${c.relationship})` : ''}
                  </Text>
                  <Text style={[styles.icePhone, tabular, { color: t.blue }]}>{c.phone}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>

        {/* Live Map */}
        <ZoneMap height={180} showNearbyPins />

      </ScrollView>

      {/* Optional Duress PIN Cancel Dialog */}
      <Modal visible={duressModalOpen} transparent animationType="fade">
        <KeyboardSafe style={[styles.modalBackdrop, { backgroundColor: SCRIM }]}>
          <View style={[styles.modalCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
            <Text style={[styles.modalTitle, { color: t.textPrimary }]}>Confirm Cancellation</Text>
            <Text style={[styles.modalSub, { color: t.textSecondary }]}>
              Enter your 4-digit Safe PIN to cancel.
            </Text>
            <TextInput
              value={pinEntry}
              onChangeText={(txt) => setPinEntry(txt.replace(/[^0-9]/g, '').slice(0, 4))}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={4}
              placeholder="PIN"
              placeholderTextColor={t.textMuted}
              style={[styles.pinBox, tabular, { backgroundColor: t.cardInner, color: t.textPrimary }]}
            />
            <View style={styles.actionRow}>
              <Pressable
                onPress={() => setDuressModalOpen(false)}
                style={[styles.subAction, { backgroundColor: t.cardInner }]}
              >
                <Text style={[styles.subActionText, { color: t.textPrimary }]}>Back</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleConfirmPin()}
                style={[styles.subAction, { backgroundColor: t.primaryBg }]}
              >
                <Text style={[styles.subActionText, { color: t.primaryText }]}>Confirm Safe</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardSafe>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1 },
  cancelledWrap: { alignItems: 'center', justifyContent: 'center', gap: 10 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: LAYOUT.screenPad,
    paddingVertical: 12,
  },
  beaconTag: { fontSize: 10, fontWeight: '800', letterSpacing: 1.1 },
  alertTitle: { fontSize: 20, fontWeight: '800', marginTop: 2 },
  metaChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14 },
  metaText: { fontSize: 11, fontWeight: '700' },
  body: { paddingHorizontal: LAYOUT.screenPad, paddingBottom: 40, gap: LAYOUT.gap },
  ackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: LAYOUT.cardRadius,
    padding: LAYOUT.cardPad,
  },
  ackTitle: { fontSize: 12, fontWeight: '800', letterSpacing: 0.5 },
  ackSub: { fontSize: 12, lineHeight: 17, marginTop: 3 },
  card: { borderRadius: LAYOUT.cardRadius, padding: LAYOUT.cardPad },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  sectionTag: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6, marginBottom: 8 },
  sectionGap: { marginTop: 14 },
  bloodPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  bloodText: { fontSize: 12, fontWeight: '800' },
  victimName: { fontSize: 18, fontWeight: '700', marginTop: 4 },
  victimMeta: { fontSize: 12, marginTop: 3 },
  medNotes: { borderRadius: 12, padding: 10, fontSize: 12, lineHeight: 17, marginTop: 10 },
  iceWrap: { marginTop: 10, gap: 6 },
  iceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  iceText: { fontSize: 13, fontWeight: '600' },
  icePhone: { fontSize: 13, fontWeight: '700' },
  helpTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 16,
    padding: 12,
    marginTop: 8,
  },
  helpName: { fontSize: 14, fontWeight: '700' },
  helpMeta: { fontSize: 11, marginTop: 2 },
  helpMsg: { fontSize: 12, marginTop: 4, lineHeight: 17 },
  helpBtns: { flexDirection: 'row', gap: 6 },
  miniBtn: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  receiptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  receiptLabel: { fontSize: 13, fontWeight: '600' },
  pillBadge: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8 },
  pillBadgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  errBanner: { marginTop: 8, padding: 10, borderRadius: 12 },
  errBannerText: { fontSize: 12, fontWeight: '600' },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  subAction: {
    flex: 1,
    minHeight: MIN_TOUCH,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  subActionText: { fontSize: 13, fontWeight: '700' },
  controlRow: { flexDirection: 'row', gap: 8 },
  controlTile: {
    flex: 1,
    minHeight: 64,
    borderRadius: LAYOUT.compactRadius,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
  controlText: { fontSize: 13, fontWeight: '700' },
  controlHint: { fontSize: 12, textAlign: 'center', marginTop: -4 },
  disabled: { opacity: 0.4 },
  modalBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: { width: '100%', maxWidth: 340, borderRadius: LAYOUT.cardRadius, padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: '700' },
  modalSub: { fontSize: 13, lineHeight: 18, marginTop: 6 },
  pinBox: {
    minHeight: 48,
    borderRadius: 14,
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 6,
    marginTop: 16,
  },
});
