// Small in-memory fixed-window rate limiter (single-process deployment).
// For multi-instance deployments, swap the Map for a shared store such as Redis.
const buckets = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [key, b] of buckets) if (b.resetAt <= now) buckets.delete(key);
}, 60 * 1000).unref();

/**
 * @param {object} opts
 * @param {string} opts.name        bucket namespace
 * @param {number} opts.windowMs    window length
 * @param {number} opts.max         max requests per window per key
 * @param {(req) => string} [opts.key] key builder (default: client IP)
 */
export function rateLimit({ name, windowMs, max, key = (req) => req.ip }) {
  return (req, res, next) => {
    const k = `${name}:${key(req)}`;
    const now = Date.now();
    let b = buckets.get(k);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + windowMs };
      buckets.set(k, b);
    }
    b.count += 1;
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - b.count)));
    if (b.count > max) {
      const retryAfter = Math.ceil((b.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        code: 'RATE_LIMITED',
        retryAfterSeconds: retryAfter,
        message: `Too many attempts. Please wait ${retryAfter > 60 ? `${Math.ceil(retryAfter / 60)} minutes` : `${retryAfter} seconds`} and try again.`
      });
    }
    next();
  };
}

// Test hook: reset all buckets
export const _resetRateLimits = () => buckets.clear();
