import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

const HASH_KEY = 'pulsetrack.safepin.hash';
const SALT_KEY = 'pulsetrack.safepin.salt';

const isFourDigits = (pin: string) => /^[0-9]{4}$/.test(pin);

async function hashPin(pin: string, salt: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${pin}`);
}

/** Stores a salted SHA-256 of the Safe PIN in the OS keystore. The PIN itself is never persisted. */
export async function setSafePin(pin: string): Promise<boolean> {
  if (!isFourDigits(pin)) return false;
  const salt = Crypto.randomUUID();
  await SecureStore.setItemAsync(SALT_KEY, salt);
  await SecureStore.setItemAsync(HASH_KEY, await hashPin(pin, salt));
  return true;
}

export async function hasSafePin(): Promise<boolean> {
  return (await SecureStore.getItemAsync(HASH_KEY)) !== null;
}

export async function clearSafePin(): Promise<void> {
  await SecureStore.deleteItemAsync(HASH_KEY);
  await SecureStore.deleteItemAsync(SALT_KEY);
}

/** True only for the exact Safe PIN. Any other input, including blank, returns false. */
export async function verifySafePin(entry: string): Promise<boolean> {
  const [salt, stored] = await Promise.all([
    SecureStore.getItemAsync(SALT_KEY),
    SecureStore.getItemAsync(HASH_KEY),
  ]);
  if (!salt || !stored) return false;
  return (await hashPin(entry, salt)) === stored;
}
