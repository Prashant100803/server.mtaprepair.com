// Customer session authentication (HttpOnly cookie) + CSRF protection.
//
// - The session cookie holds a random 256-bit token; the DB stores only its SHA-256 hash.
// - Cookie: HttpOnly, SameSite=Lax, Secure in production, Path=/.
// - "Remember me" => persistent cookie + 30 day server expiry; otherwise a browser-session
//   cookie with a 12 hour server expiry.
// - CSRF: synchronizer token stored on the session, returned by GET /api/customer/auth/me and
//   required in the X-CSRF-Token header on every state-changing customer request.
import crypto from 'crypto';
import Session from '../models/Session.js';
import Customer from '../models/Customer.js';

export const SESSION_COOKIE = 'mtap_sid';
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
const SHORT_MS = 12 * 60 * 60 * 1000;
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

const isProd = () => process.env.NODE_ENV === 'production';
export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    try { out[key] = decodeURIComponent(part.slice(idx + 1).trim()); } catch { /* ignore malformed */ }
  }
  return out;
}

function setSessionCookie(res, token, rememberMe) {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    ...(isProd() ? ['Secure'] : []),
    ...(rememberMe ? [`Max-Age=${Math.floor(REMEMBER_MS / 1000)}`] : [])
  ];
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res) {
  res.append('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax${isProd() ? '; Secure' : ''}; Max-Age=0`);
}

export async function createSession(req, res, customerId, rememberMe) {
  const token = crypto.randomBytes(32).toString('base64url');
  const session = await Session.create({
    tokenHash: hashToken(token),
    customerId,
    csrfToken: crypto.randomBytes(32).toString('base64url'),
    rememberMe: !!rememberMe,
    expiresAt: new Date(Date.now() + (rememberMe ? REMEMBER_MS : SHORT_MS)),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 400),
    ip: req.ip || ''
  });
  setSessionCookie(res, token, rememberMe);
  return session;
}

// Resolve the session for a raw cookie value (also used by Socket.IO handshakes)
export async function resolveSession(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length > 200) return null;
  const session = await Session.findOne({ tokenHash: hashToken(rawToken), expiresAt: { $gt: new Date() } });
  if (!session) return null;
  const customer = await Customer.findById(session.customerId);
  if (!customer || !customer.isActive) return null;
  return { session, customer };
}

// Attach req.customer / req.customerSession when a valid session cookie is present (never rejects)
export async function loadCustomer(req, res, next) {
  try {
    const raw = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (raw) {
      const resolved = await resolveSession(raw);
      if (resolved) {
        req.customer = resolved.customer;
        req.customerSession = resolved.session;
        if (Date.now() - new Date(resolved.session.lastSeenAt).getTime() > TOUCH_INTERVAL_MS) {
          Session.updateOne({ _id: resolved.session._id }, { $set: { lastSeenAt: new Date() } }).catch(() => {});
        }
      } else {
        req.customerSessionExpired = true;
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireCustomer(req, res, next) {
  if (!req.customer) {
    return res.status(401).json({
      code: req.customerSessionExpired ? 'SESSION_EXPIRED' : 'AUTH_REQUIRED',
      message: req.customerSessionExpired
        ? 'Your session has expired. Please sign in again.'
        : 'Please sign in to continue.'
    });
  }
  next();
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function requireCsrf(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const supplied = String(req.headers['x-csrf-token'] || '');
  const expected = req.customerSession?.csrfToken || '';
  const ok = supplied.length > 0 && supplied.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
  if (!ok) {
    return res.status(403).json({ code: 'CSRF_INVALID', message: 'Security token missing or invalid. Please refresh the page and try again.' });
  }
  next();
}

// Login/register happen before a session exists, so they can't use the synchronizer token.
// Requiring a JSON body blocks cross-site HTML form posts (which can't send application/json
// without a CORS preflight, and CORS is restricted to our own origins).
export function requireJson(req, res, next) {
  if (!req.is('application/json')) {
    return res.status(415).json({ message: 'Content-Type must be application/json' });
  }
  next();
}
