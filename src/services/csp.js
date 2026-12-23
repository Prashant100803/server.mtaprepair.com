// Content-Security-Policy for the website's HTML pages.
// CSP_MODE=enforce (default) | report-only | off. Violations are reported to /api/monitoring/csp-report
// and appear in Admin -> System Health, so a policy problem after deployment is visible immediately.
import crypto from 'crypto';
import { isThemePreview } from '../middleware/security.js';
import { adminUrl, apiUrl, originOf, storefrontUrl } from '../config/sites.js';

// Map tiles used by the live-tracking and address maps
const MAP_TILE_HOSTS = ['https://*.tile.openstreetmap.org', 'https://tile.openstreetmap.org', 'https://*.basemaps.cartocdn.com'];

export const newNonce = () => crypto.randomBytes(16).toString('base64');

export function cspHeader(req, nonce, site = 'storefront') {
  const isProd = process.env.NODE_ENV === 'production';
  const host = req.get('host');
  const socketHosts = host ? [`wss://${host}`, ...(isProd ? [] : [`ws://${host}`])] : [];
  // Separate API address (API_URL): requests, live updates and uploaded photos/videos come from there
  const api = originOf(apiUrl());
  const apiHosts = api ? [api, api.replace(/^http/, 'ws')] : [];
  // The admin panel and partner app show the storefront's pictures; the admin panel also previews its home page
  const storefront = site !== 'storefront' ? [originOf(storefrontUrl())].filter(Boolean) : [];
  const previewParent = adminUrl() ? originOf(adminUrl()) : "'self'";
  const sentry = (process.env.SENTRY_DSN || process.env.VITE_SENTRY_DSN) ? ['https://*.sentry.io', 'https://*.ingest.sentry.io', 'https://*.ingest.de.sentry.io'] : [];
  const directives = {
    'default-src': ["'self'"],
    'script-src': ["'self'", `'nonce-${nonce}'`],
    // 'unsafe-inline' for styles only: map markers and pop-ups are built with inline style attributes
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', ...(api ? [api] : []), ...storefront, ...MAP_TILE_HOSTS],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", ...socketHosts, ...apiHosts, ...sentry],
    'media-src': ["'self'", 'blob:', ...(api ? [api] : [])],
    'frame-src': ["'self'", ...(site === 'admin' ? storefront : [])],
    'worker-src': ["'self'", 'blob:'],
    'manifest-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': [site === 'storefront' && isThemePreview(req) ? previewParent : "'none'"],
    'report-uri': ['/api/monitoring/csp-report']
  };
  if (isProd) directives['upgrade-insecure-requests'] = [];
  return Object.entries(directives).map(([k, v]) => (v.length ? `${k} ${v.join(' ')}` : k)).join('; ');
}

export function cspHeaderName() {
  const mode = (process.env.CSP_MODE || 'enforce').toLowerCase();
  if (mode === 'off') return null;
  return mode === 'report-only' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
}
