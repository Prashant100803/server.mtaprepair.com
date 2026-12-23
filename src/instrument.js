// Sentry error monitoring - loaded before the app (`node --import ./src/instrument.js src/index.js`).
// Does nothing unless SENTRY_DSN is set, so the site runs the same without a Sentry account.
import './config/env.js';
import * as Sentry from '@sentry/node';

const dsn = process.env.SENTRY_DSN;
if (dsn) {
  const SENSITIVE_HEADERS = ['authorization', 'cookie', 'x-csrf-token', 'set-cookie'];
  const scrubText = (s) => String(s)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)/g, '[phone]');

  const deepScrub = (value, depth = 0) => {
    if (typeof value === 'string') return scrubText(value);
    if (!value || typeof value !== 'object' || depth > 12) return value;
    if (Array.isArray(value)) return value.map((v) => deepScrub(v, depth + 1));
    for (const k of Object.keys(value)) value[k] = deepScrub(value[k], depth + 1);
    return value;
  };

  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    release: process.env.APP_RELEASE || undefined,
    sendDefaultPii: false,   // no IP addresses, cookies or user details
    tracesSampleRate: 0,     // errors only (keeps usage inside the free plan)
    beforeBreadcrumb(crumb) {
      if (crumb?.data?.url) crumb.data.url = String(crumb.data.url).split(/[?#]/)[0];
      return deepScrub(crumb);
    },
    beforeSend(event) {
      if (event.request) {
        delete event.request.cookies;
        delete event.request.data;           // request bodies may hold passwords / addresses
        if (event.request.query_string) event.request.query_string = '[redacted]';
        for (const h of SENSITIVE_HEADERS) if (event.request.headers?.[h]) event.request.headers[h] = '[redacted]';
      }
      if (event.request?.url) event.request.url = String(event.request.url).split(/[?#]/)[0];
      delete event.user;
      // Defence in depth: mask emails / phone numbers in every text field of the report
      return deepScrub(event);
    }
  });
  console.log('[monitoring] Sentry error reporting enabled');
}
