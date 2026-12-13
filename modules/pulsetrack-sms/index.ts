import { requireOptionalNativeModule } from 'expo';

export type DirectSmsStatus = 'sent' | 'failed' | 'unconfirmed';

export interface DirectSmsResult {
  phone: string;
  status: DirectSmsStatus;
  error: string | null;
}

interface PulseTrackSmsNative {
  isSupported(): boolean;
  hasPermission(): boolean;
  sendDirectSms(phones: string[], text: string): Promise<DirectSmsResult[]>;
}

/** null in Expo Go, on iOS and in any build that does not include the local module. */
const native = requireOptionalNativeModule<PulseTrackSmsNative>('PulseTrackSms');

export const isNativeSmsAvailable = (): boolean => native !== null && native.isSupported();
export const hasNativeSmsPermission = (): boolean => native !== null && native.hasPermission();

/**
 * Sends one SMS to each phone through the SIM, silently. Each result is the real per-recipient outcome of
 * Android's "sent" callback. Rejects (never fakes success) when unsupported or SEND_SMS is not granted.
 */
export async function sendDirectSms(phones: string[], text: string): Promise<DirectSmsResult[]> {
  if (!native) throw new Error('PulseTrackSms native module is not in this build');
  return native.sendDirectSms(phones, text);
}
