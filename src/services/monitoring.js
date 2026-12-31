// Built-in error monitoring (works with no external account) + optional Sentry forwarding.
//
// - Every server 5xx, crashed promise / exception and reported browser error is stored in the
//   ErrorEvent collection, grouped by fingerprint with a counter (admin panel -> System Health).
// - Personal data (emails, phone numbers, tokens, passwords) is redacted before storage.
// - A NEW (or re-opened) issue emails ALERT_EMAIL when SMTP is configured, throttled so an
//   error storm can't flood the inbox.
// - When SENTRY_DSN is set (see src/instrument.js) errors are also sent to Sentry.
import crypto from 'crypto';
import { AsyncLocalStorage } from 'async_hooks';
import mongoose from 'mongoose';
import * as Sentry from '@sentry/node';
import ErrorEvent from '../models/ErrorEvent.js';
import { isEmailConfigured, sendEmail, renderEmail, escapeHtml } from './emailService.js';

export const RELEASE = process.env.APP_RELEASE || process.env.npm_package_version || 'dev';
export const sentryEnabled = () => !!process.env.SENTRY_DSN;
const ALERT_EMAIL = () => (process.env.ALERT_EMAIL || '').trim();
const ALERT_PER_ISSUE_MS = 60 * 60000;  // at most one email per issue per hour
const ALERT_GLOBAL_MAX = 20;             // and at most 20 alert emails per hour overall
let alertWindow = { start: Date.now(), sent: 0 };

// ---------------------------------------------------------------- redaction
const REDACTIONS = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)/g, '[phone]'],
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [token]'],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[jwt]'],
  [/((?:password|passwd|pwd|token|secret|otp|csrf|cookie|mtap_sid)["'\s:=]+)[^\s"'&,}]+/gi, '$1[redacted]']
];
export function redact(text, max = 4000) {
  let s = String(text ?? '');
  for (const [re, rep] of REDACTIONS) s = s.replace(re, rep);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
const stripQuery = (u) => String(u || '').split(/[?#]/)[0].slice(0, 300);
// Group "/api/customer/bookings/MTAP-2026-ABC123" and ".../6af4..." under one route
const normalizePath = (p) => stripQuery(p)
  .replace(/MTAP-\d{4}-[A-Z0-9]+/gi, ':bookingId')
  .replace(/\b[a-f0-9]{24}\b/gi, ':id')
  .replace(/\/\d+(?=\/|$)/g, '/:n');

function fingerprintOf({ source, message, stack, method, path }) {
  const firstFrame = String(stack || '').split('\n').find((l) => /^\s*at /.test(l)) || '';
  const msg = String(message).replace(/\d+/g, 'N').slice(0, 200);
  return crypto.createHash('sha1').update([source, method, normalizePath(path), msg, firstFrame.trim()].join('|')).digest('hex');
}

// ---------------------------------------------------------------- recording
/** Record one error occurrence. Never throws. */
export async function recordError({ source = 'server', error, message, stack, method = '', path = '', status, url = '', userAgent = '' }) {
  try {
    const msg = redact(message || error?.message || String(error || 'Unknown error'), 500);
    const stk = redact(stack ?? error?.stack ?? '', 4000);
    if (source !== 'client' && sentryEnabled() && error instanceof Error) Sentry.captureException(error);
    if (mongoose.connection.readyState !== 1) {
      console.error(`[monitoring] (database unavailable, not stored) ${source}: ${msg}`);
      return null;
    }
    const fingerprint = fingerprintOf({ source, message: msg, stack: stk, method, path });
    const now = new Date();
    const before = await ErrorEvent.findOneAndUpdate(
      { fingerprint },
      {
        $inc: { count: 1 },
        $set: { lastSeen: now, resolved: false, stack: stk, status, path: normalizePath(path), url: stripQuery(url), userAgent: String(userAgent).slice(0, 200), release: RELEASE },
        $setOnInsert: { source, message: msg, method, firstSeen: now }
      },
      { upsert: true, returnDocument: 'before' } // returns the previous state (null when brand new)
    );
    const isNew = !before;
    const reopened = !!before?.resolved;
    if (isNew || reopened) maybeAlert(fingerprint, { source, message: msg, path: normalizePath(path), method, url, isNew });
    return fingerprint;
  } catch (e) {
    console.error('[monitoring] failed to record error:', e.message);
    return null;
  }
}

async function maybeAlert(fingerprint, info) {
  try {
    const to = ALERT_EMAIL();
    if (!to) return;
    const now = Date.now();
    if (now - alertWindow.start > 60 * 60000) alertWindow = { start: now, sent: 0 };
    const doc = await ErrorEvent.findOne({ fingerprint }, 'lastAlertAt');
    if (doc?.lastAlertAt && now - doc.lastAlertAt.getTime() < ALERT_PER_ISSUE_MS) return;
    if (alertWindow.sent >= ALERT_GLOBAL_MAX) return;
    alertWindow.sent += 1;

    let status = 'not_configured';
    if (isEmailConfigured()) {
      const where = info.source === 'client' ? `Page: ${stripQuery(info.url)}` : `${info.method} ${info.path}`.trim();
      const result = await sendEmail({
        to,
        subject: `[MTap alert] ${info.isNew ? 'New' : 'Returning'} ${info.source} error: ${info.message.slice(0, 80)}`,
        html: renderEmail({
          heading: info.isNew ? 'New error detected' : 'A resolved error happened again',
          bodyHtml: `<p><strong>${escapeHtml(info.message)}</strong><br>${escapeHtml(where)}</p><p>Open the admin panel &rarr; <strong>System Health</strong> to see details, how often it happened and the stack trace.</p>`,
          ctaText: 'Open admin panel',
          ctaUrl: process.env.ADMIN_URL || process.env.APP_URL || process.env.CLIENT_URL || ''
        }),
        text: `${info.message}\n${where}\nOpen the admin panel -> System Health for details.`
      });
      status = result.status;
    }
    await ErrorEvent.updateOne({ fingerprint }, { $set: { lastAlertAt: new Date(), lastAlertStatus: status } });
  } catch (e) {
    console.error('[monitoring] alert failed:', e.message);
  }
}

// ---------------------------------------------------------------- request context
// Many routes catch their own errors, log them with console.error and answer 500. We remember the
// last Error logged during each request so the 5xx recorder can attach the real stack trace.
const requestContext = new AsyncLocalStorage();
let consolePatched = false;
function patchConsoleError() {
  if (consolePatched) return;
  consolePatched = true;
  const original = console.error.bind(console);
  console.error = (...args) => {
    const store = requestContext.getStore();
    if (store) {
      const err = args.find((a) => a instanceof Error);
      if (err) store.error = err;
    }
    original(...args);
  };
}

/** Express middleware: put early in the chain. Records every 5xx response once it is sent. */
export function monitorRequests() {
  patchConsoleError();
  return (req, res, next) => {
    const store = { error: null, recorded: false };
    res.on('finish', () => {
      if (res.statusCode < 500 || store.recorded) return;
      if (req.originalUrl.startsWith('/api/health')) return; // readiness 503 = expected signal, not a bug
      if (res.locals?.skipErrorMonitoring && !res.locals?.error) return; // intentional feature-disabled response, not a failure
      store.recorded = true;
      const err = res.locals.error || store.error;
      recordError({
        source: 'server',
        error: err,
        message: err?.message || `HTTP ${res.statusCode} response`,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        userAgent: req.get('user-agent') || ''
      });
    });
    requestContext.run(store, next);
  };
}

/** Process-level crash handlers. In production an uncaught exception exits so the process manager restarts a clean process. */
export function installProcessHandlers() {
  process.on('unhandledRejection', (reason) => {
    console.error('[process] Unhandled promise rejection:', reason);
    recordError({ source: 'process', error: reason instanceof Error ? reason : undefined, message: `Unhandled rejection: ${reason?.message || reason}` });
  });
  process.on('uncaughtException', async (err) => {
    console.error('[process] Uncaught exception:', err);
    await recordError({ source: 'process', error: err, message: `Uncaught exception: ${err.message}` });
    if (sentryEnabled()) await Sentry.flush(2000).catch(() => {});
    if (process.env.NODE_ENV === 'production') process.exit(1);
  });
}

// ---------------------------------------------------------------- health
export async function healthSnapshot() {
  const started = Date.now();
  let database = 'down';
  let dbLatencyMs = null;
  if (mongoose.connection.readyState === 1) {
    try {
      await Promise.race([
        mongoose.connection.db.admin().ping(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2000))
      ]);
      database = 'ok';
      dbLatencyMs = Date.now() - started;
    } catch { database = 'down'; }
  }
  const mem = process.memoryUsage();
  return {
    status: database === 'ok' ? 'ok' : 'degraded',
    checks: { api: 'ok', database },
    dbLatencyMs,
    uptimeSeconds: Math.round(process.uptime()),
    memoryMb: Math.round(mem.rss / 1048576),
    heapUsedMb: Math.round(mem.heapUsed / 1048576),
    node: process.version,
    release: RELEASE,
    environment: process.env.NODE_ENV || 'development',
    timestamp: new Date().toISOString()
  };
}
