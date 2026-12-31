import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOtp, computeOtpDigest, requireVerifiedEmail, OTP_LENGTH, OTP_TTL_MINUTES } from '../src/services/emailVerification.js';
import { renderEmail } from '../src/services/emailService.js';

test('generateOtp produces a 6-digit numeric string (leading zeros supported)', () => {
  for (let i = 0; i < 50; i++) {
    const code = generateOtp();
    assert.equal(code.length, OTP_LENGTH);
    assert.match(code, /^\d{6}$/);
  }
});

test('computeOtpDigest binds OTP to customerId, email, purpose, and challengeId', () => {
  const base = {
    challengeId: 'ch-1',
    customerId: '507f1f77bcf86cd799439011',
    email: 'User@Example.com',
    purpose: 'email_verification',
    otp: '042819'
  };
  const d1 = computeOtpDigest(base);
  const d2 = computeOtpDigest({ ...base, email: 'user@example.com' }); // case-normalized
  assert.equal(d1, d2);
  assert.equal(d1.length, 64);
  assert.ok(!d1.includes(base.otp), 'digest must never expose plaintext OTP');

  assert.notEqual(d1, computeOtpDigest({ ...base, customerId: '507f1f77bcf86cd799439012' }));
  assert.notEqual(d1, computeOtpDigest({ ...base, email: 'other@example.com' }));
  assert.notEqual(d1, computeOtpDigest({ ...base, purpose: 'password_reset' }));
  assert.notEqual(d1, computeOtpDigest({ ...base, challengeId: 'ch-2' }));
  assert.notEqual(d1, computeOtpDigest({ ...base, otp: '042818' }));
});

test('renderEmail renders branded OTP block with security warning and no verification link', () => {
  const html = renderEmail({
    heading: 'Your Mtap verification code',
    preheader: '6-digit code',
    bodyHtml: '<p>Hi Priya,</p><p>Enter this code to confirm your email.</p>',
    otpCode: '042819',
    otpExpiresMinutes: OTP_TTL_MINUTES,
    otpWarning: 'Never share this verification code with anyone.',
    afterHtml: 'Need help? Contact Mtap Support at support@mtaprepair.com.'
  });
  assert.ok(html.includes('042819'));
  assert.ok(html.includes(`Valid for ${OTP_TTL_MINUTES} minutes`));
  assert.ok(html.includes('Never share this verification code with anyone.'));
  assert.ok(!html.includes('/verify-email?token='), 'must not include verification link');
});

test('requireVerifiedEmail blocks unverified customers and allows verified ones', () => {
  let statusCode = null;
  let body = null;
  let nextCalled = false;
  const res = {
    status(c) { statusCode = c; return this; },
    json(b) { body = b; return this; }
  };
  requireVerifiedEmail({ customer: { emailVerified: false } }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(statusCode, 403);
  assert.equal(body.code, 'EMAIL_NOT_VERIFIED');

  requireVerifiedEmail({ customer: { emailVerified: true } }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
});
