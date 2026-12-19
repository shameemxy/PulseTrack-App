export type FailSafeTier = 'tier1_internet' | 'tier2_sms' | 'idle';

export type UserProfileMode = 'default' | 'travel_solo' | 'disaster';

export type AppThemeMode = 'light' | 'dark' | 'oled';

export type AppLanguage = 'English' | 'Hindi' | 'Kannada';

export type NetworkQuality = 'strong' | 'weak' | 'offline';

export type MediaWorkflowState = 'idle' | 'recording' | 'compressing' | 'uploading' | 'sent' | 'error';

export type IncidentStatus =
  | 'pending_confirmation'
  | 'active'
  | 'acknowledged'
  | 'rescued'
  | 'resolved'
  | 'aborted';

/** One delivery attempt written by the notify-contacts Edge Function (WhatsApp / SMS receipt). */
export interface ContactNotification {
  id: string;
  incident_id: string;
  contact_name: string | null;
  contact_phone: string | null;
  channel: 'whatsapp' | 'sms' | 'none';
  kind: 'initial' | 'false_alarm';
  status: 'sent' | 'failed' | 'skipped';
  provider_sid: string | null;
  error: string | null;
  created_at: string;
}

export type TriagePriority = 'critical' | 'high' | 'medium' | 'low';

export type BloodGroup = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-';

export const BLOOD_GROUPS: BloodGroup[] = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export type DeliveryChannelState =
  | 'idle'
  | 'pending'
  | 'ok'
  | 'failed'
  | 'unavailable';

/** A queued/offline media upload as shown in the evidence list. */
export type ClipUploadStatus = 'uploading' | 'uploaded' | 'queued' | 'failed';

export interface DeliveryState {
  cloud: DeliveryChannelState;
  sms: DeliveryChannelState;
}

export interface GeoCoordinates {
  latitude: number;
  longitude: number;
  altitude?: number | null;
  accuracy?: number | null;
  timestamp: number;
}

export interface LatLngPoint {
  latitude: number;
  longitude: number;
}

export interface EmergencyContact {
  id: string;
  name: string;
  relationship: string;
  phone: string;
}

export interface DispatchedHelpline {
  id: string;
  incident_id: string;
  service_name: string;
  service_type: string;
  phone: string | null;
  address: string | null;
  distance_km: number | null;
  latitude: number | null;
  longitude: number | null;
  message: string | null;
  created_at: string;
}

export interface NearbyPin {
  id: string;
  latitude: number;
  longitude: number;
  status: string;
  mode: string;
  created_at: string;
}

export interface IncidentPublic {
  id: string;
  user_id: string;
  victim_phone: string | null;
  victim_name: string | null;
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
  accuracy: number | null;
  battery_pct: number | null;
  impact_g: number | null;
  audio_db: number | null;
  network_state: string | null;
  duress_flag: boolean;
  mode: UserProfileMode;
  trigger_reason: string | null;
  status: IncidentStatus;
  transmission_tier: Exclude<FailSafeTier, 'idle'>;
  trapped_count: number;
  route_start: string | null;
  route_destination: string | null;
  route_planned: LatLngPoint[] | null;
  route_deviated: LatLngPoint[] | null;
  trigger_peak_ms2: number | null;
  trigger_peak_db: number | null;
  location_updated_at: string | null;
  claim_version: number;
  claimed_by_ai: string | null;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  rescued_at: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface IncidentPrivate {
  incident_id: string;
  user_id: string;
  victim_name: string;
  victim_phone: string | null;
  age: number | null;
  blood_group: string | null;
  native_place: string | null;
  medical_notes: string | null;
  ice_contacts: { name: string; relationship: string; phone: string }[];
  ai_status: 'pending' | 'processing' | 'complete' | 'failed';
  ai_summary: string | null;
  ai_priority: TriagePriority | null;
  ai_priority_score: number | null;
  locked_at: string | null;
  created_at: string;
}

export interface IncidentMedia {
  id: string;
  incident_id: string;
  user_id: string;
  kind: 'audio' | 'video' | 'photo';
  category: 'auto_sos' | 'extra_photo' | 'extra_voice' | 'scene_video';
  storage_path: string;
  mime_type: string | null;
  duration_ms: number | null;
  transcript: string | null;
  translated_transcript: string | null;
  ai_caption: string | null;
  transcript_status: 'pending' | 'processing' | 'complete' | 'failed' | 'not_applicable';
  captured_at: string;
  storage_removed_at: string | null;
  created_at: string;
}

export interface ZonePolygon {
  id: string;
  type: 'danger' | 'safe';
  title: string;
  description: string;
  coordinates: { latitude: number; longitude: number }[];
  radiusMeters?: number;
}

export type SurvivalCategory =
  | 'trauma'
  | 'medical'
  | 'bites'
  | 'earthquake'
  | 'flood'
  | 'fire'
  | 'collapse'
  | 'weather'
  | 'hostile'
  | 'safety'
  | 'general';

export interface SurvivalProtocol {
  id: string;
  category: SurvivalCategory;
  title: string;
  summary: string;
  criticalSteps: string[];
  dos: string[];
  donts: string[];
  tags: string[];
  /** English variants people actually type ("dog bit", "fits", "blood"). */
  synonyms: string[];
  /** Hindi / Kannada terms in Latin transliteration and native script. */
  hindiKannadaTerms: string[];
  /** Public guidance the protocol is condensed from (NDMA, WHO, IFRC, AHA, MoHFW...). */
  source: string;
  /** YYYY-MM the entry was last reviewed. */
  verified: string;
  /** Best Indian helpline to call for this situation (tel: number). */
  helpline: string;
}

export type TimelineEventSource = 'sensor' | 'user' | 'cloud' | 'media' | 'responder' | 'fallback';
export type TimelineEventStatus = 'ok' | 'warn' | 'error' | 'info';

export interface TimelineEvent {
  id: string;
  timestamp: number;
  label: string;
  detail?: string;
  source: TimelineEventSource;
  status: TimelineEventStatus;
  confidence?: number;
}
