// Serves the built index.html of an app (client/dist, admin/dist or partner/dist) with speed-ups injected server-side:
//  1. the public site settings (same data as GET /api/settings), so the first render already has the
//     hero image and texts - no extra API round-trip and no fallback-image flash
//  2. storefront only: a high-priority <link rel=preload> for the hero image (with phone-sized variants)
// The settings are cached for 30 s; admins' changes appear within that time.
import fs from 'fs';
import path from 'path';
import Settings from '../models/Settings.js';
import { newNonce, cspHeader, cspHeaderName } from './csp.js';
import { publicFeatures } from '../config/features.js';
import { apiUrl, publicSites } from '../config/sites.js';
import { activeThemePayload } from './themeService.js';

let cachedSettings = null;
let settingsAt = 0;

const escapeAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
// JSON safe inside <script>: no "</script>", no HTML comment openers, no line separators
const safeJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export function invalidateShellSettings() { settingsAt = 0; }

async function publicSettings() {
  if (cachedSettings && Date.now() - settingsAt < 30000) return cachedSettings;
  try {
    const doc = await Settings.findOne().lean();
    cachedSettings = doc ? JSON.parse(JSON.stringify(doc)) : null;
    settingsAt = Date.now();
  } catch { /* database unavailable: page still works, the app fetches settings itself */ }
  return cachedSettings;
}

function heroPreload(settings) {
  const hero = settings?.heroImage || '/images/doorstep-technician.jpg';
  const isUpload = /^\/uploads\/[\w.-]+\.(png|jpe?g)$/i.test(hero);
  // With a separate API address the page may load uploads from there: skip the hint rather than download twice
  if (isUpload && apiUrl()) return '';
  return isUpload
    ? `<link rel="preload" as="image" href="${escapeAttr(hero)}" imagesrcset="${escapeAttr(`${hero}?w=480 480w, ${hero}?w=828 828w, ${hero}?w=1200 1200w`)}" imagesizes="(min-width: 1024px) 42vw, 100vw" fetchpriority="high">`
    : `<link rel="preload" as="image" href="${escapeAttr(hero)}" fetchpriority="high">`;
}

export function htmlShell(distDir, site = 'storefront') {
  const file = path.join(distDir, 'index.html');
  let template = null;
  let templateMtime = 0;
  return async (req, res, next) => {
    try {
      const st = fs.statSync(file);
      if (!template || st.mtimeMs !== templateMtime) { template = fs.readFileSync(file, 'utf8'); templateMtime = st.mtimeMs; }
      const settings = await publicSettings();
      const preload = site === 'storefront' ? heroPreload(settings) : '';
      const nonce = newNonce();
      const theme = await activeThemePayload();
      const boot = `<script nonce="${nonce}">window.__MTAP_BOOT__=${safeJson({ ...(settings ? { settings } : {}), features: publicFeatures(), theme, sites: publicSites() })}</script>`;
      const html = template.replace('</head>', `    ${preload}\n    ${boot}\n  </head>`);
      res.setHeader('Cache-Control', 'no-cache');
      const cspName = cspHeaderName();
      if (cspName) res.setHeader(cspName, cspHeader(req, nonce, site));
      res.type('html').send(html);
    } catch (err) {
      if (err?.code === 'ENOENT') {
        return res.status(404).json({ message: 'This is the MTap API. Requests start with /api.' });
      }
      next(err);
    }
  };
}
