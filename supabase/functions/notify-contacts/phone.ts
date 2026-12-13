// Pure helper (no Deno imports) so it can be unit-tested under Node: node scripts/test-phase1.mjs

/** E.164 normalisation; bare 10-digit Indian mobiles (and 0/91-prefixed forms) become +91XXXXXXXXXX. */
export function normalizePhone(raw: string): string | null {
  let s = String(raw ?? '').replace(/[\s\-().]/g, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (/^\+\d{8,15}$/.test(s)) return s;
  if (/^\d{10}$/.test(s)) return `+91${s}`;
  if (/^0\d{10}$/.test(s)) return `+91${s.slice(1)}`;
  if (/^91\d{10}$/.test(s)) return `+${s}`;
  return null;
}
