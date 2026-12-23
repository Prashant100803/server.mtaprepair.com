// Public monitoring endpoints:
//   GET  /api/health          - liveness (is the API process answering?)
//   GET  /api/health/ready    - readiness (API + database); 503 when degraded. Point uptime monitors here.
//   POST /api/monitoring/client-error - browser error reports from the website (rate-limited, redacted)
import express from 'express';
import { rateLimit } from '../middleware/rateLimit.js';
import { requireJson } from '../middleware/customerAuth.js';
import { recordError, healthSnapshot, RELEASE } from '../services/monitoring.js';

export const healthRouter = express.Router();

healthRouter.get('/', (req, res) => {
  res.json({ status: 'online', service: 'Mtap Mobile Repair API Server', release: RELEASE, timestamp: new Date().toISOString() });
});

healthRouter.get('/ready', async (req, res) => {
  const h = await healthSnapshot();
  // Only what an uptime monitor needs - no memory/version details on the public endpoint
  res.status(h.status === 'ok' ? 200 : 503).json({ status: h.status, checks: h.checks, timestamp: h.timestamp });
});

export const monitoringRouter = express.Router();

// Noise that isn't a bug in this site: browser extensions, cross-origin script errors, benign browser warnings
const IGNORED = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  /extension:\/\//i,
  /chrome-extension|moz-extension|safari-extension/i,
  /Non-Error promise rejection captured/i,
  /AbortError|The user aborted a request/i
];

monitoringRouter.post(
  '/client-error',
  requireJson,
  rateLimit({ name: 'client-error', max: 30, windowMs: 15 * 60000 }),
  async (req, res) => {
    const { message, stack, url, kind } = req.body || {};
    if (typeof message !== 'string' || !message.trim()) return res.status(400).json({ message: 'message required' });
    const text = `${message}\n${typeof stack === 'string' ? stack : ''}`;
    if (IGNORED.some((re) => re.test(text))) return res.status(202).json({ ignored: true });
    await recordError({
      source: 'client',
      message: `${kind === 'unhandledrejection' ? 'Unhandled promise rejection: ' : ''}${message.slice(0, 500)}`,
      stack: typeof stack === 'string' ? stack.slice(0, 4000) : '',
      url: typeof url === 'string' ? url : '',
      userAgent: req.get('user-agent') || ''
    });
    res.status(202).json({ received: true });
  }
);

// Content-Security-Policy violation reports from browsers (rate-limited, recorded in System Health)
monitoringRouter.post(
  '/csp-report',
  express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '16kb' }),
  rateLimit({ name: 'csp-report', max: 60, windowMs: 15 * 60000 }),
  async (req, res) => {
    const r = req.body?.['csp-report'] || (Array.isArray(req.body) ? req.body[0]?.body : req.body) || {};
    const directive = String(r['violated-directive'] || r.effectiveDirective || r['effective-directive'] || 'unknown').slice(0, 80);
    const blocked = String(r['blocked-uri'] || r.blockedURL || 'unknown').split(/[?#]/)[0].slice(0, 200);
    await recordError({ source: 'client', message: `CSP violation: ${directive} blocked ${blocked}`, url: String(r['document-uri'] || r.documentURL || '') });
    res.status(204).end();
  }
);

// Deliberate failure for automated tests only. Never registered unless explicitly enabled.
if (process.env.ENABLE_TEST_ERROR_ROUTE === '1' && process.env.NODE_ENV !== 'production') {
  monitoringRouter.get('/test-error', (req) => {
    throw new Error(`Monitoring test error ${String(req.query.tag || '').slice(0, 40)}`);
  });
}
