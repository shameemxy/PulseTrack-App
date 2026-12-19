/**
 * Pure share-text formatting (no React / Expo / store imports) so it runs under plain Node in
 * scripts/test-phase1.mjs. shareMessage.ts feeds it from the stores.
 */

export type ShareKind = 'live' | 'sos' | 'sms';

/** Longest medical-notes excerpt put into a message. SMS keeps a shorter one so it stays a few segments. */
export const MEDICAL_MAX_CHARS = 160;
export const MEDICAL_MAX_CHARS_SMS = 80;

export const SHARE_HEADERS: Record<ShareKind, string> = {
  live: 'PulseTrack Live Location',
  sos: 'URGENT: PulseTrack SOS',
  sms: 'URGENT: PulseTrack SOS',
};

/** Collapses whitespace and trims to `max` characters, ending in an ellipsis when it had to cut. */
export function trimMedical(notes: string, max: number = MEDICAL_MAX_CHARS): string {
  const flat = notes.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1).trimEnd()}…`;
}

export interface ShareFields {
  header: string;
  name: string;
  age: number | null;
  blood: string | null;
  medical: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  batteryPct: number | null;
  link: string | null;
}

/** Pure formatter (unit-testable): turns fields into the message text, skipping every empty line / part. */
export function formatShareMessage(f: ShareFields, kind: ShareKind): string {
  const lines: string[] = [f.header];

  const identity: string[] = [];
  if (f.name) identity.push(`Name: ${f.name}`);
  if (f.age !== null) identity.push(`Age: ${f.age}`);
  if (f.blood) identity.push(`Blood: ${f.blood}`);
  if (identity.length > 0) lines.push(identity.join(' · '));

  if (f.medical) lines.push(`Medical: ${f.medical}`);

  if (f.latitude !== null && f.longitude !== null) {
    const acc = f.accuracyM !== null && f.accuracyM > 0 ? ` (±${Math.round(f.accuracyM)} m)` : '';
    lines.push(`Location: ${f.latitude.toFixed(5)}, ${f.longitude.toFixed(5)}${acc}`);
  }
  if (f.batteryPct !== null) lines.push(`Battery: ${Math.round(f.batteryPct)}%`);
  if (f.link) lines.push(`${kind === 'live' ? 'Live tracking' : 'Track live'}: ${f.link}`);
  return lines.join('\n');
}
