// Baseline security headers + CORS origin allowlist.
import { adminUrl, partnerUrl, originOf } from '../config/sites.js';

export const isThemePreview = (req) => (req.method === 'GET' || req.method === 'HEAD') && req.query?.themePreview === '1' && !req.path.startsWith('/api/');

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // The admin theme preview shows the home page in a frame; every other page stays unframeable. With a
  // separate admin site X-Frame-Options can't name it, so the page's CSP (frame-ancestors) allows only that site.
  if (!isThemePreview(req)) res.setHeader('X-Frame-Options', 'DENY');
  else if (!adminUrl() || (process.env.CSP_MODE || 'enforce').toLowerCase() !== 'enforce') res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  // API responses must never be cached (they may contain personal data)
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
}

// Origins allowed to call the API with credentials. Same-origin requests (no Origin header, or the
// Vite proxy) are always allowed. Configure extra origins with CORS_ORIGINS (comma-separated).
export function allowedOrigins() {
  const list = new Set(
    [process.env.CLIENT_URL, process.env.APP_URL, originOf(adminUrl()), originOf(partnerUrl()), ...(process.env.CORS_ORIGINS || '').split(',')]
      .map((s) => (s || '').trim().replace(/\/$/, ''))
      .filter(Boolean)
  );
  if (process.env.NODE_ENV !== 'production') {
    [5173, 5174, 5175].flatMap((p) => [`http://localhost:${p}`, `http://127.0.0.1:${p}`]).concat(`http://localhost:${process.env.PORT || 5000}`).forEach((o) => list.add(o));
  }
  return list;
}

export const corsOriginCheck = (origin, cb) => {
  if (!origin || allowedOrigins().has(origin)) return cb(null, true);
  return cb(null, false);
};
