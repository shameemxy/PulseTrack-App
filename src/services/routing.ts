import type { LatLngPoint } from '../types';
import { distanceToPolyline, reduceRoute } from './routeGeometry';

export interface GeocodedPlace {
  label: string;
  latitude: number;
  longitude: number;
}

export async function geocodeDestination(query: string): Promise<GeocodedPlace | null> {
  const q = query.trim();
  if (!q) return null;
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'PulseTrackApp/2.0 (emergency-safety-demo)' },
    });
    if (!res.ok) return null;
    const arr = (await res.json()) as { display_name: string; lat: string; lon: string }[];
    if (!arr.length) return null;
    return {
      label: arr[0].display_name.split(',').slice(0, 2).join(',').trim(),
      latitude: parseFloat(arr[0].lat),
      longitude: parseFloat(arr[0].lon),
    };
  } catch {
    return null;
  }
}

export interface RoadRoute {
  /** Complete OSRM geometry: the only thing the watchdog measures against. */
  full: LatLngPoint[];
  /** <= 80 points for payloads (incident row, live share, map). Never used for detection. */
  reduced: LatLngPoint[];
}

/**
 * Real road geometry from OSRM, or `null` when it cannot be fetched. There is deliberately NO straight-line
 * fallback: a chord between two points can sit hundreds of metres from the real road, so arming on it would
 * raise false off-route alerts. The caller shows "Road route unavailable" instead.
 */
export async function fetchRoadRoute(start: LatLngPoint, end: LatLngPoint): Promise<RoadRoute | null> {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${start.longitude},${start.latitude};${end.longitude},${end.latitude}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      routes?: { geometry?: { coordinates?: [number, number][] } }[];
    };
    const coords = data.routes?.[0]?.geometry?.coordinates;
    if (!coords || coords.length < 2) return null;
    const full = coords.map(([lng, lat]) => ({ latitude: lat, longitude: lng }));
    return { full, reduced: reduceRoute(full, 80) };
  } catch {
    return null;
  }
}

export interface PlaceSuggestion {
  id: string;
  /** Short first line, e.g. "Mangalore International Airport". */
  title: string;
  /** Second line, e.g. "Bajpe, Karnataka, India". */
  subtitle: string;
  latitude: number;
  longitude: number;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    district?: string;
    city?: string;
    state?: string;
    country?: string;
  };
}

/**
 * Type-ahead place search on Photon (photon.komoot.io): OpenStreetMap data built for autocomplete, no key.
 * Fair-use public service with no uptime guarantee, so callers debounce, cancel stale requests via `signal`,
 * and show an error state. (Nominatim forbids client-side autocomplete, which is why it is not used here.)
 */
export async function searchPlaces(
  query: string,
  bias: LatLngPoint | null,
  signal?: AbortSignal
): Promise<PlaceSuggestion[]> {
  const q = query.trim();
  if (q.length < 3) return [];
  const params = new URLSearchParams({ q, limit: '5', lang: 'en' });
  if (bias) {
    params.set('lat', String(bias.latitude));
    params.set('lon', String(bias.longitude));
  }
  const res = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`Place search failed (HTTP ${res.status})`);
  const data = (await res.json()) as { features?: PhotonFeature[] };
  const out: PlaceSuggestion[] = [];
  for (const f of data.features ?? []) {
    const c = f.geometry?.coordinates;
    const p = f.properties;
    if (!c || !p) continue;
    const street = [p.street, p.housenumber].filter(Boolean).join(' ');
    const title = p.name || street || p.city || p.state || p.country;
    if (!title) continue;
    const subtitle = [p.name ? street : '', p.district, p.city, p.state, p.country]
      .filter((x, i, arr) => x && x !== title && arr.indexOf(x) === i)
      .join(', ');
    out.push({
      id: `${p.osm_type ?? 'x'}${p.osm_id ?? out.length}-${c[0]}-${c[1]}`,
      title,
      subtitle,
      latitude: c[1],
      longitude: c[0],
    });
  }
  return out;
}

export { haversineMeters } from './routeGeometry';

/** Minimum distance in meters from `point` to the planned route polyline (segment-based, not vertex-based). */
export function distanceToRouteMeters(point: LatLngPoint, route: LatLngPoint[]): number {
  return distanceToPolyline(point, route).meters;
}
