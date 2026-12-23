import './config/env.js'; // must be first: loads .env and validates JWT_SECRET
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';

import morgan from 'morgan';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectDB } from './config/db.js';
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
import * as Sentry from '@sentry/node';
import { monitorRequests, installProcessHandlers, sentryEnabled } from './services/monitoring.js';
import { healthRouter, monitoringRouter } from './routes/monitoringRoutes.js';
import compression from 'compression';
import { serveOptimizedUploads } from './services/imageOptimizer.js';
import { htmlShell } from './services/htmlShell.js';
import { publicFeatures } from './config/features.js';
import { adminUrl, apiUrl, partnerUrl, publicSites, siteOfRequest, storefrontUrl } from './config/sites.js';
import { uploadsDir as getUploadsDir } from './config/paths.js';



const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Record crashed promises / uncaught exceptions (and exit cleanly in production)
installProcessHandlers();

// Connect to Database
connectDB();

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

// Error monitoring: records every 5xx response (with stack trace when available)
app.use(monitorRequests());

// Never send internal error text (database/driver messages, stack details) to visitors.
// Hand-written friendly messages ("Could not ...") are kept; anything else becomes a generic message.
// The real error is still logged and recorded by monitoring.
const FRIENDLY_5XX = /^(Could not|Failed to|Unable to|Server error during|Something went wrong)/;
app.use('/api', (req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500 && body && typeof body.message === 'string' && !FRIENDLY_5XX.test(body.message)) {
      body = { message: 'Something went wrong on our side. Please try again in a moment.', ...(body.code ? { code: body.code } : {}) };
    }
    return json(body);
  };
  next();
});

// Make io accessible in route handlers
app.use((req, res, next) => {
  req.io = io;
  next();
});

// Middlewares
// gzip/deflate text responses (HTML, JS, CSS, JSON): ~70% smaller downloads
app.use(compression());
app.use(securityHeaders);
// Only our own front-end origins may make credentialed cross-origin calls
app.use(cors({
  origin: corsOriginCheck,
  credentials: true
}));
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
// Resolve the customer session cookie (if any) for every API request
app.use('/api', loadCustomer);
app.use(morgan('dev'));

// Static uploads directory
// Uploaded files are served as inert media: never sniffed, never able to run scripts
// (sandbox CSP also neutralises SVG/HTML opened directly), never framed.
const uploadsDir = getUploadsDir(); // server/uploads unless UPLOAD_DIR is set
app.use('/uploads', (req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
  // With the API on its own address (API_URL) the sites show these files from another origin
  res.setHeader('Cross-Origin-Resource-Policy', apiUrl() ? 'cross-origin' : 'same-origin');
  next();
});
// Browsers that support WebP get the optimised copy of PNG/JPEG uploads (originals untouched)
app.use('/uploads', serveOptimizedUploads(uploadsDir));
// Upload file names are unique, so they can be cached for 30 days
app.use('/uploads', express.static(uploadsDir, { dotfiles: 'deny', index: false, maxAge: '30d' }));

// The built apps. Each has its own address (server/.env: APP_URL, ADMIN_URL, PARTNER_URL); the Host header
// decides which one is shown. They can also be hosted elsewhere - then only /api, /uploads and /socket.io are used.
const distOf = (dir) => path.resolve(__dirname, '../..', dir, 'dist');
const staticFiles = (dir) => express.static(dir, {
  index: false, // index.html is rendered by htmlShell (settings + hero preload injected)
  setHeaders: (res, filePath) => {
    // Vite gives built files content-hashed names -> safe to cache for a year; HTML must always be revalidated
    if (/[\\/]assets[\\/]/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=86400');
  }
});
const apps = Object.fromEntries([['storefront', 'client'], ['admin', 'admin'], ['partner', 'partner']]
  .map(([site, dir]) => [site, { files: staticFiles(distOf(dir)), page: htmlShell(distOf(dir), site) }]));
console.log('Serving the built apps from: client/dist, admin/dist, partner/dist');

app.use((req, res, next) => {
  const site = siteOfRequest(req);
  if (site === 'api') return next();
  // One-domain setup: /admin and /technician are opened on the storefront's address, so their files are too
  const sites = site === 'storefront' ? ['storefront', ...(adminUrl() ? [] : ['admin']), ...(partnerUrl() ? [] : ['partner'])] : [site];
  const tryNext = (i) => (err) => (err || i >= sites.length ? next(err) : apps[sites[i]].files(req, res, tryNext(i + 1)));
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
  // Only the storefront belongs in search results
  if (siteOfRequest(req) !== 'storefront') return res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  const base = publicBaseUrl() || `${req.protocol}://${req.get('host')}`;
  res.type('text/plain').send([
    'User-agent: *',
    'Allow: /',
    // Private / app areas that shouldn't appear in search results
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
  if (siteOfRequest(req) !== 'storefront') return next();
  const base = publicBaseUrl() || `${req.protocol}://${req.get('host')}`;
  // Single-page site: the home page holds all public sections (#services, #brands, #about, #contact)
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

// SPA fallback for frontend client routing
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
    return next();
  }
  const site = siteOfRequest(req);
  if (site === 'api') return res.status(404).json({ message: 'This is the MTap API. Requests start with /api.' });
  if (site === 'storefront') {
    // Old links keep working: forward to the separate site, or open the app here when it has none
    const moved = /^\/admin(\/|$)/.test(req.path) ? ['admin', adminUrl()] : /^\/technician(\/|$)/.test(req.path) ? ['partner', partnerUrl()] : null;
    if (moved) return moved[1] ? res.redirect(302, `${moved[1]}/`) : apps[moved[0]].page(req, res, next);
  }
  return apps[site].page(req, res, next);
});

// Forward unexpected errors to Sentry when configured (must come after all routes)
if (sentryEnabled()) Sentry.setupExpressErrorHandler(app);

// Error handling middleware
app.use((err, req, res, next) => {
  res.locals.error = err; // picked up by the 5xx recorder
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Malformed JSON body' });
  if (err.type === 'entity.too.large') return res.status(413).json({ message: 'Request body too large' });
  console.error('Server error:', err);
  // Don't leak internal error details to clients
  res.status(err.status && err.status < 500 ? err.status : 500).json({
    message: err.status && err.status < 500 ? err.message : 'Internal Server Error'
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`🚀 Mtap API Server with Real-Time Tracking & Socket.IO running on port ${PORT} (http://localhost:${PORT})`);
});

// ---------------------------------------------------------------- graceful shutdown
// On deploy/restart (SIGTERM/SIGINT, or PM2's "shutdown" message on Windows): stop accepting new
// connections, let in-flight requests finish, close sockets and the database, then exit.
let shuttingDown = false;
async function shutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${reason}: closing server...`);
  const force = setTimeout(() => { console.error('[shutdown] timed out, forcing exit'); process.exit(1); }, 8000);
  force.unref();
  try {
    io.close();
    await new Promise((resolve) => server.close(resolve));
    const { default: mongoose } = await import('mongoose');
    await mongoose.connection.close();
    console.log('[shutdown] closed cleanly');
    process.exit(0);
  } catch (err) {
    console.error('[shutdown] error during shutdown:', err.message);
    process.exit(1);
  }
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('message', (msg) => { if (msg === 'shutdown') shutdown('shutdown message'); });
