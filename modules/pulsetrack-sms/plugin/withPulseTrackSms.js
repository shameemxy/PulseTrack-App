const { withAndroidManifest, AndroidConfig } = require('@expo/config-plugins');

/** Adds SEND_SMS, makes telephony optional (tablets / Wi-Fi-only devices still install), and un-blocks SEND_SMS. */
module.exports = function withPulseTrackSms(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    AndroidConfig.Permissions.ensurePermissions(cfg.modResults, ['android.permission.SEND_SMS']);

    // `blockedPermissions` is emitted as tools:node="remove" entries: drop any that would strip SEND_SMS.
    manifest['uses-permission'] = (manifest['uses-permission'] ?? []).filter(
      (p) => !(p.$['android:name'] === 'android.permission.SEND_SMS' && p.$['tools:node'] === 'remove')
    );
    const present = (manifest['uses-permission'] ?? []).some((p) => p.$['android:name'] === 'android.permission.SEND_SMS');
    if (!present) {
      manifest['uses-permission'] = [
        ...(manifest['uses-permission'] ?? []),
        { $: { 'android:name': 'android.permission.SEND_SMS' } },
      ];
    }

    manifest['uses-feature'] = manifest['uses-feature'] ?? [];
    if (!manifest['uses-feature'].some((f) => f.$['android:name'] === 'android.hardware.telephony')) {
      manifest['uses-feature'].push({
        $: { 'android:name': 'android.hardware.telephony', 'android:required': 'false' },
      });
    }
    return cfg;
  });
};
