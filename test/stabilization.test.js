import './helpers/testEnv.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServerApp } from '../src/app.js';
import { htmlShell } from '../src/services/htmlShell.js';
import { computeOtpDigest } from '../src/services/emailVerification.js';
import { checkProductionEnvironment } from '../src/config/env.js';
import { requireLiveTracking } from '../src/config/features.js';

async function withEphemeralServer({ distRoot }, fn) {
  const { server } = createServerApp({ distRoot, quiet: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    return await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe('Phase 11 backend stabilization (no DB required)', () => {
  test('disconnected database reports HTTP 503 degraded on /api/health/ready while /api/health stays online', async () => {
    const emptyDistRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mtap-api-only-'));
    try {
      await withEphemeralServer({ distRoot: emptyDistRoot }, async (base) => {
        const live = await fetch(`${base}/api/health`);
        assert.equal(live.status, 200);
        const liveJson = await live.json();
        assert.equal(liveJson.status, 'online');

        const ready = await fetch(`${base}/api/health/ready`);
        assert.equal(ready.status, 503);
        const readyJson = await ready.json();
        assert.equal(readyJson.status, 'degraded');
        assert.equal(readyJson.checks.api, 'ok');
        assert.equal(readyJson.checks.database, 'down');
      });
    } finally {
      fs.rmSync(emptyDistRoot, { recursive: true, force: true });
    }
  });

  test('backend-only host fallback returns clean JSON 404 and 204 /favicon.ico without ENOENT 500 across matched and unmatched hosts', async () => {
    const emptyDistRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mtap-host-fallback-'));
    const prevApi = process.env.API_URL;
    const prevApp = process.env.APP_URL;
    process.env.APP_URL = 'https://www.mtaprepair.com';
    process.env.API_URL = 'https://server.mtaprepair.com';

    try {
      await withEphemeralServer({ distRoot: emptyDistRoot }, async (base) => {
        for (const host of ['server.mtaprepair.com', 'unknown.internal', '127.0.0.1']) {
          const apiRes = await fetch(`${base}/api/health`, { headers: { Host: host } });
          assert.equal(apiRes.status, 200, `API /api/health failed for host ${host}`);

          for (const p of ['/', '/?&LSCWP_CTRL=before_optm&nocache=123', '/nonexistent-page', '/sitemap.xml']) {
            const res = await fetch(`${base}${p}`, { headers: { Host: host } });
            assert.equal(res.status, 404, `Expected 404 for ${host}${p}, got ${res.status}`);
            const body = await res.json();
            assert.match(body.message, /MTap API/i);
          }

          const postUnknown = await fetch(`${base}/not-an-api-route`, { method: 'POST', headers: { Host: host } });
          assert.equal(postUnknown.status, 404);
          assert.match((await postUnknown.json()).message, /MTap API/i);

          const fav = await fetch(`${base}/favicon.ico`, { headers: { Host: host } });
          assert.equal(fav.status, 204, `Expected 204 on ${host}/favicon.ico`);

          const robots = await fetch(`${base}/robots.txt`, { headers: { Host: host } });
          assert.equal(robots.status, 200);
          assert.match(await robots.text(), /Disallow: \//);
        }
      });
    } finally {
      if (prevApi === undefined) delete process.env.API_URL; else process.env.API_URL = prevApi;
      if (prevApp === undefined) delete process.env.APP_URL; else process.env.APP_URL = prevApp;
      fs.rmSync(emptyDistRoot, { recursive: true, force: true });
    }
  });

  test('htmlShell handles missing dist/index.html gracefully with JSON 404 instead of ENOENT crash', async () => {
    const missingDir = path.join(os.tmpdir(), 'mtap-missing-dist-' + Date.now());
    const handler = htmlShell(missingDir, 'storefront');
    let statusCode = null;
    let body = null;
    let nextCalledWith = null;
    const res = {
      status(c) { statusCode = c; return this; },
      json(b) { body = b; return this; }
    };
    await handler({}, res, (err) => { nextCalledWith = err || 'next'; });
    assert.equal(nextCalledWith, null);
    assert.equal(statusCode, 404);
    assert.match(body.message, /MTap API/i);
  });

  test('disabled live tracking keeps auth enforcement, preserves message, and marks skipErrorMonitoring', async () => {
    const emptyDistRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mtap-tracking-off-'));
    const prevTracking = process.env.ENABLE_LIVE_TRACKING;
    process.env.ENABLE_LIVE_TRACKING = 'false';

    try {
      await withEphemeralServer({ distRoot: emptyDistRoot }, async (base) => {
        const feat = await fetch(`${base}/api/features`);
        assert.equal(feat.status, 200);
        assert.deepEqual(await feat.json(), { liveTracking: false });

        // Security guards run before feature toggle
        const unauthLoc = await fetch(`${base}/api/tracking/location`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ latitude: 19.07, longitude: 72.87 })
        });
        assert.equal(unauthLoc.status, 401);

        const unauthAdmin = await fetch(`${base}/api/tracking/admin/live-map`);
        assert.equal(unauthAdmin.status, 401);

        // Protected API auth checks
        for (const p of ['/api/auth/me', '/api/admin/monitoring', '/api/bookings', '/api/technician/profile', '/api/customer/me']) {
          const r = await fetch(`${base}${p}`);
          assert.equal(r.status, 401, `Expected 401 on unauthenticated ${p}`);
        }

        // Consistent feature-disabled payload (never overwritten with generic error text)
        const routeRes = await fetch(`${base}/api/tracking/route/MTAP-NONEXISTENT`);
        assert.equal(routeRes.status, 503);
        assert.deepEqual(await routeRes.json(), {
          code: 'LIVE_TRACKING_DISABLED',
          message: 'Live tracking is coming soon.'
        });
      });

      // Verify middleware sets skipErrorMonitoring flag
      let statusCode = null;
      let jsonBody = null;
      const res = {
        locals: {},
        status(c) { statusCode = c; return this; },
        json(b) { jsonBody = b; return this; }
      };
      requireLiveTracking({}, res, () => { throw new Error('should not call next'); });
      assert.equal(statusCode, 503);
      assert.equal(res.locals.skipErrorMonitoring, true);
      assert.equal(jsonBody.code, 'LIVE_TRACKING_DISABLED');
    } finally {
      if (prevTracking === undefined) delete process.env.ENABLE_LIVE_TRACKING; else process.env.ENABLE_LIVE_TRACKING = prevTracking;
      fs.rmSync(emptyDistRoot, { recursive: true, force: true });
    }
  });

  test('OTP_SECRET validation and independent digest key isolation from JWT_SECRET', () => {
    const prevOtp = process.env.OTP_SECRET;
    const prevJwt = process.env.JWT_SECRET;
    try {
      process.env.OTP_SECRET = 'independent_otp_secret_value_for_testing_only_32_plus_chars';
      process.env.JWT_SECRET = 'jwt_secret_one_value_for_testing_only_at_least_32_chars';
      const args = { challengeId: 'c1', customerId: 'u1', email: 'test@example.com', otp: '123456' };
      const d1 = computeOtpDigest(args);

      // Rotating JWT_SECRET does not break OTP verification when OTP_SECRET is configured
      process.env.JWT_SECRET = 'jwt_secret_two_rotated_for_testing_at_least_32_chars';
      const d2 = computeOtpDigest(args);
      assert.equal(d1, d2);

      // Env validator checks OTP_SECRET length, placeholders, and similarity to JWT_SECRET
      const base = {
        MONGO_URI: 'mongodb+srv://u:p@c.example.net/mtap',
        APP_URL: 'https://www.example.com',
        SMTP_HOST: 'smtp',
        MAIL_FROM: 'a@b.c',
        ALERT_EMAIL: 'a@b.c',
        TRUST_PROXY: '1',
        SENTRY_DSN: 'x',
        JWT_SECRET: 'a'.repeat(48)
      };
      assert.deepEqual(checkProductionEnvironment({ ...base, OTP_SECRET: 'b'.repeat(48) }), { errors: [], warnings: [] });
      assert.match(checkProductionEnvironment({ ...base, OTP_SECRET: 'short' }).errors[0], /OTP_SECRET/);
      assert.match(checkProductionEnvironment({ ...base, OTP_SECRET: 'CHANGE_ME' }).errors[0], /Placeholder/);
      assert.match(checkProductionEnvironment({ ...base, OTP_SECRET: base.JWT_SECRET }).warnings[0], /matches JWT_SECRET/);
    } finally {
      if (prevOtp === undefined) delete process.env.OTP_SECRET; else process.env.OTP_SECRET = prevOtp;
      if (prevJwt === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = prevJwt;
    }
  });
});
