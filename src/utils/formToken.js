// Signed, single-use "form tokens" for public forms (contact form).
// The server issues a token when the form is shown; on submit it checks the signature, how long
// the visitor took (bots submit instantly) and that the token hasn't been used before.
// No third-party CAPTCHA or paid service needed.
import crypto from 'crypto';
import { JWT_SECRET } from '../config/env.js';

const KEY = crypto.createHmac('sha256', JWT_SECRET).update('mtap-form-token-v1').digest();
export const MIN_FILL_MS = 3000;            // faster than this is almost certainly a bot
export const MAX_AGE_MS = 6 * 60 * 60000;   // form left open for 6h+ must be refreshed

const sign = (payload) => crypto.createHmac('sha256', KEY).update(payload).digest('base64url');

export function issueFormToken(purpose) {
  const payload = `${purpose}.${Date.now()}.${crypto.randomBytes(9).toString('base64url')}`;
  return `${payload}.${sign(payload)}`;
}

// Used tokens are remembered until they would have expired anyway (single process, bounded size).
const used = new Map();
function remember(nonce, expiresAt) {
  const now = Date.now();
  if (used.size > 50000) for (const [k, exp] of used) if (exp < now) used.delete(k);
  used.set(nonce, expiresAt);
}

/** @returns {'ok'|'missing'|'invalid'|'too_fast'|'expired'|'reused'} */
export function checkFormToken(token, purpose) {
  if (typeof token !== 'string' || !token) return 'missing';
  const parts = token.split('.');
  if (parts.length !== 4) return 'invalid';
  const [p, ts, nonce, sig] = parts;
  const expected = sign(`${p}.${ts}.${nonce}`);
  if (p !== purpose || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return 'invalid';
  const age = Date.now() - Number(ts);
  if (!Number.isFinite(age) || age < 0) return 'invalid';
  if (age > MAX_AGE_MS) return 'expired';
  if (age < MIN_FILL_MS) return 'too_fast';
  if (used.has(nonce)) return 'reused';
  remember(nonce, Number(ts) + MAX_AGE_MS);
  return 'ok';
}
