/** Pure request validation for mesh-relay (unit-testable without Deno). */
export interface RelayRequest {
  originHash: string; // 12 hex
  incidentPrefix: string; // 8 hex
  latitude: number | null;
  longitude: number | null;
  battery: number | null;
  flags: number;
  minutesSinceTrigger: number;
}

const HEX12 = /^[0-9a-f]{12}$/;
const HEX8 = /^[0-9a-f]{8}$/;

export function parseRelayRequest(body: unknown): { ok: true; value: RelayRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'JSON body required' };
  const b = body as Record<string, unknown>;
  const originHash = String(b.origin_hash ?? '').toLowerCase();
  const incidentPrefix = String(b.incident_prefix ?? '').toLowerCase();
  if (!HEX12.test(originHash)) return { ok: false, error: 'origin_hash must be 12 hex chars' };
  if (!HEX8.test(incidentPrefix)) return { ok: false, error: 'incident_prefix must be 8 hex chars' };

  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  let latitude = num(b.latitude);
  let longitude = num(b.longitude);
  if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    latitude = null;
    longitude = null;
  }
  const battery = num(b.battery);
  const flags = num(b.flags);
  const minutes = num(b.minutes_since_trigger);
  return {
    ok: true,
    value: {
      originHash,
      incidentPrefix,
      latitude,
      longitude,
      battery: battery === null ? null : Math.max(0, Math.min(100, Math.round(battery))),
      flags: flags === null ? 1 : Math.max(0, Math.min(255, Math.floor(flags))),
      minutesSinceTrigger: minutes === null ? 0 : Math.max(0, Math.min(255, Math.floor(minutes))),
    },
  };
}

export const meshKey = (r: Pick<RelayRequest, 'originHash' | 'incidentPrefix'>) => r.originHash + r.incidentPrefix;
