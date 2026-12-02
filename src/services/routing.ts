import type { LatLngPoint } from '../types';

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

export async function fetchRoadRoute(
  start: LatLngPoint,
  end: LatLngPoint
): Promise<LatLngPoint[]> {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${start.longitude},${start.latitude};${end.longitude},${end.latitude}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    if (res.ok) {
      const data = (await res.json()) as {
        routes?: { geometry?: { coordinates?: [number, number][] } }[];
      };
      const coords = data.routes?.[0]?.geometry?.coordinates;
      if (coords && coords.length > 1) {
        // Downsample to <=80 points so JSON payload stays lean
        const step = Math.max(1, Math.floor(coords.length / 80));
        return coords
          .filter((_, idx) => idx % step === 0 || idx === coords.length - 1)
          .map(([lng, lat]) => ({ latitude: lat, longitude: lng }));
      }
    }
  } catch {
    /* fallback straight-line interpolation */
  }
  // Fallback 8-point corridor if OSRM is unreachable
  const pts: LatLngPoint[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    pts.push({
      latitude: start.latitude + (end.latitude - start.latitude) * t,
      longitude: start.longitude + (end.longitude - start.longitude) * t,
    });
  }
  return pts;
}

export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Minimum distance in meters from `point` to any vertex along the planned route. */
export function distanceToRouteMeters(point: LatLngPoint, route: LatLngPoint[]): number {
  if (route.length === 0) return 0;
  let min = Infinity;
  for (const r of route) {
    const d = haversineMeters(point, r);
    if (d < min) min = d;
  }
  return min;
}
