// Unit tests for core business rules (no database needed).  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupOf, canTransition, holdsSlot, ADMIN_ACTIONS, STATUS_GROUPS } from '../src/services/bookingStatus.js';
import { generateSlotGrid, slotLabel, isValidDateString, dateClosedReason, nowLocal, DEFAULT_AVAILABILITY } from '../src/services/availabilityService.js';
import { staffPasswordProblem } from '../src/utils/passwordPolicy.js';
import { passwordProblem } from '../src/routes/customerAuthRoutes.js';
import { issueFormToken, checkFormToken } from '../src/utils/formToken.js';
import { redact } from '../src/services/monitoring.js';
import { checkProductionEnvironment } from '../src/config/env.js';
import { publicSites, siteOfRequest } from '../src/config/sites.js';

test('status groups: every detailed status maps to exactly one display group', () => {
  const seen = new Map();
  for (const [group, list] of Object.entries(STATUS_GROUPS)) for (const s of list) {
    assert.ok(!seen.has(s), `${s} is in two groups`);
    seen.set(s, group);
    assert.equal(groupOf(s), group);
  }
});

test('booking workflow: allowed and forbidden transitions', () => {
  assert.ok(canTransition('Booking Received', 'Booking Confirmed'));
  assert.ok(canTransition('Booking Confirmed', 'Repair In Progress'));
  assert.ok(!canTransition('Service Completed', 'Booking Received'), 'completed cannot go back to pending');
  assert.ok(!canTransition('Cancelled', 'Booking Confirmed'), 'cancelled is final');
  assert.ok(!canTransition('Rejected', 'Booking Confirmed'), 'rejected is final');
});

test('slot holding: cancelled/rejected bookings free their slot, others hold it', () => {
  assert.equal(holdsSlot('Cancelled'), false);
  assert.equal(holdsSlot('Rejected'), false);
  assert.equal(holdsSlot('Booking Received'), true);
  assert.equal(holdsSlot('Service Completed'), true);
});

test('admin actions require reasons where customers deserve an explanation', () => {
  assert.ok(ADMIN_ACTIONS.reject.needsReason);
  assert.ok(ADMIN_ACTIONS.cancel.needsReason);
  assert.ok(!ADMIN_ACTIONS.approve.needsReason);
});

test('slot grid: 09:00-21:00 in 120-minute slots gives 6 slots, never past closing time', () => {
  const grid = generateSlotGrid(DEFAULT_AVAILABILITY);
  assert.equal(grid.length, 6);
  assert.deepEqual(grid[0], { startTime: '09:00', endTime: '11:00' });
  assert.equal(grid.at(-1).endTime, '21:00');
  assert.equal(generateSlotGrid({ ...DEFAULT_AVAILABILITY, slotMinutes: 90 }).at(-1).endTime <= '21:00', true);
  assert.equal(slotLabel('09:00', '11:00'), '09:00 AM - 11:00 AM');
});

test('dates: validation, past, window, closed days', () => {
  assert.ok(isValidDateString('2026-12-31'));
  assert.ok(!isValidDateString('2026-02-30'));
  assert.ok(!isValidDateString('31-12-2026'));
  const now = new Date('2026-12-21T06:00:00Z'); // 11:30 IST
  const today = nowLocal(now).date;
  assert.equal(today, '2026-12-21');
  assert.equal(dateClosedReason('2026-12-20', DEFAULT_AVAILABILITY, now), 'Date is in the past');
  assert.equal(dateClosedReason('2026-12-22', DEFAULT_AVAILABILITY, now), null);
  assert.match(dateClosedReason('2027-03-01', DEFAULT_AVAILABILITY, now), /days ahead/);
  assert.equal(dateClosedReason('2026-12-25', { ...DEFAULT_AVAILABILITY, closedDates: ['2026-12-25'] }, now), 'Closed on this date');
  assert.equal(dateClosedReason('2026-12-27', { ...DEFAULT_AVAILABILITY, closedWeekdays: [0] }, now), 'Closed on this day of the week'); // Sunday
});

test('password rules: customer and staff', () => {
  assert.ok(passwordProblem('short1'));
  assert.ok(passwordProblem('onlyletters'));
  assert.equal(passwordProblem('GoodPass123'), null);
  assert.ok(passwordProblem('é'.repeat(40) + '1'), 'over 72 bytes rejected (bcrypt limit)');
  assert.ok(staffPasswordProblem('tech123'));
  assert.ok(staffPasswordProblem('admin123456'), 'known default prefix rejected');
  assert.ok(staffPasswordProblem('Short1'));
  assert.equal(staffPasswordProblem('FieldTech2026x'), null);
});

test('redaction removes personal data from error messages', () => {
  const out = redact('Failed for priya@example.com +91 9876543210 Bearer abc.def password=Secret123 token=xyz');
  for (const leak of ['priya@example.com', '9876543210', 'abc.def', 'Secret123', 'xyz']) assert.ok(!out.includes(leak), `${leak} leaked: ${out}`);
});

test('form tokens: tampering, wrong purpose, bot speed, single use', async () => {
  const t = issueFormToken('contact');
  assert.equal(checkFormToken(undefined, 'contact'), 'missing');
  assert.equal(checkFormToken(t.slice(0, -2) + 'xx', 'contact'), 'invalid');
  assert.equal(checkFormToken(t, 'other'), 'invalid');
  assert.equal(checkFormToken(t, 'contact'), 'too_fast');
  await new Promise((r) => setTimeout(r, 3100));
  assert.equal(checkFormToken(t, 'contact'), 'ok');
  assert.equal(checkFormToken(t, 'contact'), 'reused');
});

test('production environment check: blocking errors vs warnings', () => {
  const ok = checkProductionEnvironment({ MONGO_URI: 'mongodb+srv://u:p@c.example.net/mtap', APP_URL: 'https://www.example.com', SMTP_HOST: 'smtp', MAIL_FROM: 'a@b.c', ALERT_EMAIL: 'a@b.c', TRUST_PROXY: '1', SENTRY_DSN: 'x' });
  assert.deepEqual(ok, { errors: [], warnings: [] });
  assert.equal(checkProductionEnvironment({ APP_URL: 'https://x.com' }).errors.length, 1, 'missing MONGO_URI');
  assert.match(checkProductionEnvironment({ MONGO_URI: 'mongodb://h/db', APP_URL: 'http://www.example.com' }).errors[0], /https/);
  assert.equal(checkProductionEnvironment({ MONGO_URI: 'mongodb://h/db', APP_URL: 'http://localhost:5000' }).errors.length, 0, 'local http allowed for testing');
  assert.match(checkProductionEnvironment({ MONGO_URI: 'mongodb+srv://<username>:<password>@x', APP_URL: 'https://x.com' }).errors[0], /placeholder/);
});

test('separate sites: the Host header picks the app; nothing changes without ADMIN_URL / PARTNER_URL', () => {
  const env = { APP_URL: 'https://www.example.com', ADMIN_URL: 'https://admin.other.com/', PARTNER_URL: 'https://partner.example.com', API_URL: 'https://api.example.com' };
  const site = (host, e = env) => siteOfRequest({ get: () => host }, e);
  assert.deepEqual(['www.example.com', 'ADMIN.other.com', 'partner.example.com', 'api.example.com', 'unknown.com'].map((h) => site(h)), ['storefront', 'admin', 'partner', 'api', 'storefront']);
  assert.equal(site('www.example.com', { APP_URL: env.APP_URL, API_URL: env.APP_URL }), 'storefront', 'API on the storefront address');
  assert.deepEqual(publicSites(env), { storefront: 'https://www.example.com', admin: 'https://admin.other.com', partner: 'https://partner.example.com' });
  assert.deepEqual(publicSites({ APP_URL: env.APP_URL }), { storefront: '', admin: '', partner: '' });
});

test('separate sites: production check wants https and an API under the storefront domain', () => {
  const base = { MONGO_URI: 'mongodb://h/db', APP_URL: 'https://www.example.com' };
  const warned = (API_URL) => checkProductionEnvironment({ ...base, API_URL }).warnings.some((w) => w.startsWith('API_URL'));
  assert.equal(warned('https://api.example.com'), false);
  assert.equal(warned('https://api.other.com'), true);
  assert.match(checkProductionEnvironment({ ...base, ADMIN_URL: 'http://admin.example.com' }).errors[0], /ADMIN_URL must use https/);
});
