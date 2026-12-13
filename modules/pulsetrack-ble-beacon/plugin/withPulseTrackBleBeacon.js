const { withAndroidManifest, AndroidConfig } = require('@expo/config-plugins');

const PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE',
  'android.permission.BLUETOOTH_ADVERTISE',
  'android.permission.BLUETOOTH_CONNECT',
  'android.permission.USE_FULL_SCREEN_INTENT',
];

/**
 * Permissions for the BLE distress beacon. BLUETOOTH_SCAN is declared with neverForLocation so Android 12+ does
 * not require location permission just to scan for beacons. The connectedDevice <service> itself is declared in
 * the module's own AndroidManifest.xml and merged by Gradle.
 */
module.exports = function withPulseTrackBleBeacon(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] ?? 'http://schemas.android.com/tools';

    AndroidConfig.Permissions.ensurePermissions(cfg.modResults, PERMISSIONS);

    const list = (manifest['uses-permission'] = manifest['uses-permission'] ?? []);
    const scan = list.filter((p) => p.$['android:name'] === 'android.permission.BLUETOOTH_SCAN');
    if (scan.length === 0) {
      list.push({ $: { 'android:name': 'android.permission.BLUETOOTH_SCAN' } });
      scan.push(list[list.length - 1]);
    }
    for (const p of scan) {
      p.$['android:usesPermissionFlags'] = 'neverForLocation';
      p.$['tools:targetApi'] = 's';
    }

    manifest['uses-feature'] = manifest['uses-feature'] ?? [];
    if (!manifest['uses-feature'].some((f) => f.$['android:name'] === 'android.hardware.bluetooth_le')) {
      manifest['uses-feature'].push({
        $: { 'android:name': 'android.hardware.bluetooth_le', 'android:required': 'false' },
      });
    }
    return cfg;
  });
};
