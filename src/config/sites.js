// Addresses of the separate MTap sites, all served by this one API:
//   APP_URL      storefront (customers), e.g. https://example.com
//   ADMIN_URL    admin panel,            e.g. https://admin.example.com
//   PARTNER_URL  technician app,         e.g. https://partner.example.com
//   API_URL      the API's own address,  e.g. https://api.example.com
// ADMIN_URL and PARTNER_URL are optional: without them the app is opened on the storefront's address at
// /admin or /technician (one-domain setup). Read at call time so a restart with new settings is enough.
const clean = (u) => String(u || '').trim().replace(/\/+$/, '');

export const storefrontUrl = (env = process.env) => clean(env.APP_URL || env.CLIENT_URL);
export const adminUrl = (env = process.env) => clean(env.ADMIN_URL);
export const partnerUrl = (env = process.env) => clean(env.PARTNER_URL);
export const apiUrl = (env = process.env) => clean(env.API_URL).replace(/\/api$/, '');

export const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };
const hostOf = (url) => { try { return new URL(url).host.toLowerCase(); } catch { return ''; } };

// Safe to expose to the browser (embedded in the page and served at GET /api/sites).
// Empty = same address (one-domain setup).
export function publicSites(env = process.env) {
  const admin = adminUrl(env);
  const partner = partnerUrl(env);
  return { storefront: admin || partner ? storefrontUrl(env) : '', admin, partner };
}

/**
 * Which site a request is for, by its Host header: 'storefront' | 'admin' | 'partner' | 'api'.
 * In combined hosting an unmatched host resolves to 'storefront'; in API-only deployments without
 * local dist/index.html files, app fallback logic returns clean JSON 404 instead of rendering HTML.
 */
export function siteOfRequest(req, env = process.env) {
  const host = String(req.get('host') || '').toLowerCase();
  if (host && host === hostOf(adminUrl(env))) return 'admin';
  if (host && host === hostOf(partnerUrl(env))) return 'partner';
  if (host && host === hostOf(apiUrl(env)) && host !== hostOf(storefrontUrl(env))) return 'api';
  return 'storefront';
}

/**
 * The customer sign-in cookie only works when the API shares the storefront's domain (example.com and
 * api.example.com), because browsers don't send it to unrelated domains.
 */
export function apiSharesStorefrontDomain(env = process.env) {
  const api = hostOf(apiUrl(env)).replace(/:\d+$/, '');
  const store = hostOf(storefrontUrl(env)).replace(/:\d+$/, '').replace(/^www\./, '');
  return !api || !store || api === store || api.endsWith(`.${store}`);
}
