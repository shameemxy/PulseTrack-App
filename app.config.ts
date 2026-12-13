import type { ExpoConfig, ConfigContext } from 'expo/config';

/**
 * Extends app.json. GOOGLE_MAPS_ANDROID_API_KEY is optional (EAS secret, never EXPO_PUBLIC_*):
 * when set, Android uses native Google Maps; when unset, ZoneMap renders the keyless OSM/Leaflet WebView
 * instead, so the APK never crashes or shows a grey map.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const mapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY?.trim();
  return {
    ...config,
    name: config.name ?? 'PulseTrack',
    slug: config.slug ?? 'pulsetrack',
    android: {
      ...config.android,
      ...(mapsKey ? { config: { ...config.android?.config, googleMaps: { apiKey: mapsKey } } } : {}),
    },
    extra: {
      ...config.extra,
      hasGoogleMapsKey: Boolean(mapsKey),
    },
  };
};
