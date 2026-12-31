import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import morgan from 'morgan';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as Sentry from '@sentry/node';
import compression from 'compression';

import { initializeTrackingSocket } from './socket/trackingSocket.js';
import authRoutes from './routes/authRoutes.js';
import brandRoutes from './routes/brandRoutes.js';
import modelRoutes from './routes/modelRoutes.js';
import serviceRoutes from './routes/serviceRoutes.js';
import pricingRoutes from './routes/pricingRoutes.js';
import bookingRoutes from './routes/bookingRoutes.js';
import settingsRoutes from './routes/settingsRoutes.js';
import contactRoutes from './routes/contactRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import technicianRoutes from './routes/technicianRoutes.js';
import trackingRoutes from './routes/trackingRoutes.js';
import customerAuthRoutes from './routes/customerAuthRoutes.js';
import customerRoutes from './routes/customerRoutes.js';
import availabilityRoutes from './routes/availabilityRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import { publicThemeRouter, adminThemeRouter } from './routes/themeRoutes.js';
import { loadCustomer } from './middleware/customerAuth.js';
import { securityHeaders, corsOriginCheck } from './middleware/security.js';
import { setIo } from './services/realtime.js';
import { monitorRequests, sentryEnabled } from './services/monitoring.js';
import { healthRouter, monitoringRouter } from './routes/monitoringRoutes.js';
import { serveOptimizedUploads } from './services/imageOptimizer.js';
import { htmlShell } from './services/htmlShell.js';
import { publicFeatures } from './config/features.js';
import { adminUrl, apiUrl, partnerUrl, publicSites, siteOfRequest, storefrontUrl } from './config/sites.js';
import { uploadsDir as getUploadsDir } from './config/paths.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FRIENDLY_5XX = /^(Could not|Failed to|Unable to|Server error during|Something went wrong)/;
const API_ROOT_404 = { message: 'This is the MTap API. Requests start with /api.' };

/**
 * Create the configured Express application, HTTP server, and Socket.IO instance.
 * Accepting `distRoot` keeps backend-only split deployments (where `client/dist/index.html` is absent)
 * verifiable in automated tests alongside combined single-server builds.
 */
export function createServerApp({ distRoot = path.resolve(__dirname, '../..'), quiet = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Behind a reverse proxy (e.g. Nginx) set TRUST_PROXY=1 so req.ip / rate limits use the real client IP
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
  const server = http.createServer(app);

  // Initialize Socket.IO. Browsers connect with HTTP long polling and upgrade to WebSocket when allowed.
  // REALTIME_WEBSOCKETS=false: polling only, never offer the upgrade - for hosts without inbound
  // WebSockets (e.g. Hostinger web hosting), so browsers never attempt a WebSocket that would fail.
  const realtimeWebSockets = String(process.env.REALTIME_WEBSOCKETS ?? 'true').trim().toLowerCase() !== 'false';
  const io = new Server(server, {
    cors: {
      origin: corsOriginCheck,
      credentials: true,
      methods: ['GET', 'POST']
    },
    ...(realtimeWebSockets ? {} : { transports: ['polling'], allowUpgrades: false })
  });
  initializeTrackingSocket(io);
  setIo(io);

  // Error monitoring: records every genuine 5xx response (with stack trace when available)
  app.use(monitorRequests());

  // Never send internal error text (database/driver messages, stack details) to visitors.
  // Hand-written friendly messages ("Could not ...") and intentional feature notices are kept.
  app.use('/api', (req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body) => {
      if (
        res.statusCode >= 500 &&
        !res.locals?.skipErrorMonitoring &&
        body &&
        typeof body.message === 'string' &&
        !FRIENDLY_5XX.test(body.message)
      ) {
        body = { message: 'Something went wrong on our side. Please try again in a moment.', ...(body.code ? { code: body.code } : {}) };
      }
      return json(body);
    };
    next();
  });

  app.use((req, res, next) => {
    req.io = io;
    next();
  });

  app.use(compression());
  app.use(securityHeaders);
  app.use(cors({
    origin: corsOriginCheck,
    credentials: true
  }));
  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: true, limit: '100kb' }));
  app.use('/api', loadCustomer);
  if (!quiet) app.use(morgan('dev'));

  // Static uploads directory
  const uploadsDir = getUploadsDir();
  app.use('/uploads', (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', apiUrl() ? 'cross-origin' : 'same-origin');
    next();
  });
  app.use('/uploads', serveOptimizedUploads(uploadsDir));
  app.use('/uploads', express.static(uploadsDir, { dotfiles: 'deny', index: false, maxAge: '30d' }));

  const distOf = (dir) => path.resolve(distRoot, dir, 'dist');
  const staticFiles = (dir) => express.static(dir, {
    index: false,
    setHeaders: (res, filePath) => {
      if (/[\\/]assets[\\/]/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
      else res.setHeader('Cache-Control', 'public, max-age=86400');
    }
  });

  const apps = Object.fromEntries(
    [['storefront', 'client'], ['admin', 'admin'], ['partner', 'partner']].map(([site, dir]) => {
      const dirPath = distOf(dir);
      const available = fs.existsSync(path.join(dirPath, 'index.html'));
      return [site, { dir, available, files: available ? staticFiles(dirPath) : null, page: available ? htmlShell(dirPath, site) : null }];
    })
  );
  if (!quiet) {
    const builtList = Object.values(apps).filter((a) => a.available).map((a) => `${a.dir}/dist`);
    console.log(builtList.length
      ? `Serving the built apps from: ${builtList.join(', ')}`
      : 'API-only mode: no built frontend bundles found locally (serving /api, /uploads, /socket.io)');
  }

  app.use((req, res, next) => {
    const site = siteOfRequest(req);
    if (site === 'api') return next();
    const sites = site === 'storefront' ? ['storefront', ...(adminUrl() ? [] : ['admin']), ...(partnerUrl() ? [] : ['partner'])] : [site];
    const active = sites.filter((s) => apps[s]?.available);
    if (!active.length) return next();
    const tryNext = (i) => (err) => (err || i >= active.length ? next(err) : apps[active[i]].files(req, res, tryNext(i + 1)));
    tryNext(0)();
  });

  // API Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/brands', brandRoutes);
  app.use('/api/models', modelRoutes);
  app.use('/api/services', serviceRoutes);
  app.use('/api/pricing', pricingRoutes);
  app.use('/api/bookings', bookingRoutes);
  app.use('/api/settings', settingsRoutes);
  app.get('/api/features', (req, res) => res.json(publicFeatures()));
  app.get('/api/sites', (req, res) => res.json(publicSites()));
  app.use('/api/contact', contactRoutes);
  app.use('/api/upload', uploadRoutes);
  app.use('/api/technician', technicianRoutes);
  app.use('/api/tracking', trackingRoutes);
  app.use('/api/customer/auth', customerAuthRoutes);
  app.use('/api/customer', customerRoutes);
  app.use('/api/availability', availabilityRoutes);
  app.use('/api/theme', publicThemeRouter);
  app.use('/api/admin/themes', adminThemeRouter);
  app.use('/api/admin', adminRoutes);

  // robots.txt + sitemap.xml, built from APP_URL so no domain is hard-coded
  const publicBaseUrl = () => storefrontUrl();
  app.get('/robots.txt', (req, res) => {
    if (siteOfRequest(req) !== 'storefront' || !apps.storefront.available) {
      return res.type('text/plain').send('User-agent: *\nDisallow: /\n');
    }
    const base = publicBaseUrl() || `${req.protocol}://${req.get('host')}`;
    res.type('text/plain').send([
      'User-agent: *',
      'Allow: /',
      'Disallow: /api/',
      'Disallow: /dashboard',
      'Disallow: /admin',
      'Disallow: /technician',
      'Disallow: /reset-password',
      'Disallow: /verify-email',
      'Disallow: /track-repair',
      '',
      `Sitemap: ${base}/sitemap.xml`,
      ''
    ].join('\n'));
  });
  app.get('/sitemap.xml', (req, res, next) => {
    if (siteOfRequest(req) !== 'storefront' || !apps.storefront.available) return next();
    const base = publicBaseUrl() || `${req.protocol}://${req.get('host')}`;
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${base}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>
</urlset>
`);
  });

  // Health checks for uptime monitors (/api/health, /api/health/ready) + browser error reports
  app.use('/api/health', healthRouter);
  app.use('/api/monitoring', monitoringRouter);

  // Unknown API routes return JSON (not Express's default HTML page) so the client can parse the error
  app.use('/api', (req, res) => {
    res.status(404).json({ message: `API route not found: ${req.method} ${req.originalUrl}` });
  });

  // Backend-only / API / non-GET unknown non-API routes never attempt to read missing frontend dist files
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      return next();
    }
    const site = siteOfRequest(req);
    if (req.path === '/favicon.ico' && (site === 'api' || !apps[site]?.available)) {
      return res.status(204).end();
    }
    if (site === 'api' || !apps[site]?.available) {
      return res.status(404).json(API_ROOT_404);
    }
    if (site === 'storefront') {
      const moved = /^\/admin(\/|$)/.test(req.path) ? ['admin', adminUrl()] : /^\/technician(\/|$)/.test(req.path) ? ['partner', partnerUrl()] : null;
      if (moved) {
        if (moved[1]) return res.redirect(302, `${moved[1]}/`);
        return apps[moved[0]]?.available ? apps[moved[0]].page(req, res, next) : res.status(404).json(API_ROOT_404);
      }
    }
    return apps[site].page(req, res, next);
  });

  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
    const site = siteOfRequest(req);
    if (req.path === '/favicon.ico' && (site === 'api' || !apps[site]?.available)) {
      return res.status(204).end();
    }
    if (site === 'api' || !apps[site]?.available) {
      return res.status(404).json(API_ROOT_404);
    }
    return next();
  });

  // Forward unexpected errors to Sentry when configured (must come after all routes)
  if (sentryEnabled()) Sentry.setupExpressErrorHandler(app);

  // Error handling middleware
  app.use((err, req, res, next) => {
    res.locals.error = err; // picked up by the 5xx recorder
    if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Malformed JSON body' });
    if (err.type === 'entity.too.large') return res.status(413).json({ message: 'Request body too large' });
    console.error('Server error:', err);
    res.status(err.status && err.status < 500 ? err.status : 500).json({
      message: err.status && err.status < 500 ? err.message : 'Internal Server Error'
    });
  });

  return { app, server, io };
}
