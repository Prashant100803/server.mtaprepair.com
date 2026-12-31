// Feature flags from the environment. Read at call time so a restart with a changed setting is enough.
//
// ENABLE_LIVE_TRACKING=true turns on technician GPS sharing, the live maps (customer tracker, admin
// radar, technician route view) and road-route calculation (Google Directions when GOOGLE_MAPS_API_KEY
// is set, otherwise OSRM). Default: off - the site shows "Live Tracking Coming Soon" instead, and
// booking, assignment, status updates, OTP and estimate approval keep working as usual.
export const isLiveTrackingEnabled = (env = process.env) => String(env.ENABLE_LIVE_TRACKING || '').trim().toLowerCase() === 'true';

// Safe to expose to the browser (embedded in the page and served at GET /api/features)
export const publicFeatures = () => ({ liveTracking: isLiveTrackingEnabled() });

export const LIVE_TRACKING_OFF = { code: 'LIVE_TRACKING_DISABLED', message: 'Live tracking is coming soon.' };

// Express guard for GPS/map-only endpoints.
// Flags the response as intentional so error monitoring and generic 5xx rewriting leave it untouched.
export const requireLiveTracking = (req, res, next) => {
  if (isLiveTrackingEnabled()) return next();
  if (res.locals) res.locals.skipErrorMonitoring = true;
  return res.status(503).json(LIVE_TRACKING_OFF);
};
