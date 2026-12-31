// Email address verification via 6-digit OTP: customers must verify their email before placing a booking.
// Security model:
//  - CSPRNG 6-digit OTP generated with crypto.randomInt
//  - Stored only as a domain-separated HMAC-SHA256 digest bound to (challengeId, customerId, email, purpose)
//  - Never exposed in API responses, server logs, email subjects, or database dumps
//  - 10-minute expiry, 5 max attempts per challenge, 60s minimum resend cooldown, atomic single-use consume
import crypto from 'crypto';
import EmailVerificationToken from '../models/EmailVerificationToken.js';
import Customer from '../models/Customer.js';
import Settings from '../models/Settings.js';
import { JWT_SECRET, OTP_SECRET } from '../config/env.js';
import { notify } from './notificationService.js';

export const OTP_LENGTH = 6;
export const OTP_TTL_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_PURPOSE = 'email_verification';
export const OTP_MAX_SENDS_PER_HOUR = 6;

const normEmail = (e) => String(e || '').trim().toLowerCase();

function getOtpHmacKey() {
  const secret = process.env.OTP_SECRET || OTP_SECRET || process.env.JWT_SECRET || JWT_SECRET;
  return crypto.createHmac('sha256', String(secret)).update('mtap:email-verification-otp-key:v1').digest();
}

export function generateOtp() {
  return crypto.randomInt(0, 1_000_000).toString().padStart(OTP_LENGTH, '0');
}

export function computeOtpDigest({ challengeId, customerId, email, purpose = OTP_PURPOSE, otp }) {
  const payload = `${String(challengeId)}|${String(customerId)}|${normEmail(email)}|${String(purpose)}|${String(otp)}`;
  return crypto.createHmac('sha256', getOtpHmacKey()).update(payload).digest('hex');
}

function digestsEqual(expectedHex, suppliedHex) {
  if (typeof expectedHex !== 'string' || typeof suppliedHex !== 'string') return false;
  if (expectedHex.length !== 64 || suppliedHex.length !== 64) return false;
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(suppliedHex, 'hex');
  return a.length === 32 && b.length === 32 && crypto.timingSafeEqual(a, b);
}

/** Return timing / attempt metadata (never any OTP secret) for the currently authenticated customer. */
export async function getVerificationStatus(customer) {
  if (!customer || customer.emailVerified) {
    return { verified: Boolean(customer?.emailVerified), otpActive: false, resendAfterSeconds: 0, attemptsRemaining: 0, expiresAt: null };
  }
  const email = normEmail(customer.email);
  const latest = await EmailVerificationToken.findOne({
    customerId: customer._id,
    email,
    purpose: OTP_PURPOSE,
    codeDigest: { $type: 'string' }
  }).sort({ createdAt: -1 }).lean();

  if (!latest) {
    return { verified: false, otpActive: false, resendAfterSeconds: 0, attemptsRemaining: 0, expiresAt: null };
  }

  const now = Date.now();
  const createdMs = new Date(latest.createdAt).getTime();
  const expiresMs = new Date(latest.expiresAt).getTime();
  const cooldownUntil = createdMs + OTP_RESEND_COOLDOWN_SECONDS * 1000;
  const resendAfterSeconds = cooldownUntil > now ? Math.ceil((cooldownUntil - now) / 1000) : 0;
  const maxAttempts = latest.maxAttempts || OTP_MAX_ATTEMPTS;
  const attemptsUsed = latest.attempts || 0;
  const otpActive = Boolean(!latest.usedAt && expiresMs > now && attemptsUsed < maxAttempts);

  return {
    verified: false,
    otpActive,
    resendAfterSeconds,
    attemptsRemaining: otpActive ? Math.max(0, maxAttempts - attemptsUsed) : 0,
    expiresAt: otpActive ? latest.expiresAt : null
  };
}

/** Safely invalidate any unconsumed verification challenges (e.g. on password reset, change, or resend). */
export async function invalidateVerificationChallenges(customerId, reason = 'superseded') {
  if (!customerId) return;
  await EmailVerificationToken.updateMany(
    { customerId, usedAt: null },
    { $set: { usedAt: new Date(), invalidatedReason: reason } }
  );
}

async function getSupportDetails() {
  try {
    const s = await Settings.findOne().select('websiteName businessEmail businessPhone').lean();
    return {
      supportEmail: s?.businessEmail || 'support@mtaprepair.com',
      supportPhone: s?.businessPhone || ''
    };
  } catch {
    return { supportEmail: 'support@mtaprepair.com', supportPhone: '' };
  }
}

/**
 * Create a new 6-digit OTP challenge (invalidating any earlier unused links/OTPs) and email it.
 * Never logs or returns the plaintext OTP.
 */
export async function sendVerificationOtp(customer, { enforceCooldown = false, enforceHourlyCap = false } = {}) {
  const email = normEmail(customer.email);
  const now = Date.now();

  if (enforceCooldown) {
    const latest = await EmailVerificationToken.findOne({
      customerId: customer._id,
      email,
      purpose: OTP_PURPOSE,
      codeDigest: { $type: 'string' }
    }).sort({ createdAt: -1 }).lean();

    if (latest) {
      const cooldownUntil = new Date(latest.createdAt).getTime() + OTP_RESEND_COOLDOWN_SECONDS * 1000;
      if (cooldownUntil > now) {
        const retryAfterSeconds = Math.ceil((cooldownUntil - now) / 1000);
        return {
          sent: false,
          rateLimited: true,
          code: 'OTP_COOLDOWN',
          retryAfterSeconds,
          message: `Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} before requesting another verification code.`
        };
      }
    }
  }

  if (enforceHourlyCap) {
    const sentLastHour = await EmailVerificationToken.countDocuments({
      customerId: customer._id,
      purpose: OTP_PURPOSE,
      codeDigest: { $type: 'string' },
      createdAt: { $gt: new Date(now - 3600000) }
    });
    if (sentLastHour >= OTP_MAX_SENDS_PER_HOUR) {
      return {
        sent: false,
        rateLimited: true,
        code: 'OTP_RATE_LIMITED',
        retryAfterSeconds: 900,
        message: 'Too many verification code requests. Please wait a few minutes and try again.'
      };
    }
  }

  // Invalidate all previous unused links and OTPs before issuing a new challenge
  await invalidateVerificationChallenges(customer._id, 'superseded');

  const challengeId = crypto.randomBytes(16).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(challengeId).digest('hex');
  const otp = generateOtp();
  const codeDigest = computeOtpDigest({
    challengeId,
    customerId: customer._id,
    email,
    purpose: OTP_PURPOSE,
    otp
  });

  await EmailVerificationToken.create({
    customerId: customer._id,
    email,
    purpose: OTP_PURPOSE,
    challengeId,
    tokenHash,
    codeDigest,
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    expiresAt: new Date(now + OTP_TTL_MINUTES * 60000)
  });

  const support = await getSupportDetails();
  const result = await notify('email_verification', {
    customerId: customer._id,
    extra: { otp, expiresMinutes: OTP_TTL_MINUTES, ...support },
    inApp: false
  });
  const emailStatus = result?.email?.status || 'failed';
  await Customer.updateOne({ _id: customer._id }, { $set: { verificationEmailStatus: emailStatus } });

  return {
    sent: true,
    emailStatus,
    resendAfterSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    expiresInMinutes: OTP_TTL_MINUTES
  };
}

// Keep alias so any internal import transitioning from link-based naming works cleanly
export const sendVerificationEmail = sendVerificationOtp;

/**
 * Verify a 6-digit OTP atomically for the authenticated customer, bound to customerId + email + purpose.
 * Enforces max 5 attempts per challenge, 10-minute expiry, and atomic single-use consumption.
 */
export async function verifyEmailOtp(customer, rawOtp) {
  if (!customer?._id || !customer.isActive) {
    return { ok: false, status: 401, code: 'AUTH_REQUIRED', message: 'Please sign in to verify your email.' };
  }
  const otp = String(rawOtp ?? '').trim();
  if (!/^\d{6}$/.test(otp)) {
    return { ok: false, status: 400, code: 'OTP_FORMAT_INVALID', message: 'Please enter a valid 6-digit verification code.' };
  }

  const now = new Date();
  const email = normEmail(customer.email);

  // Reserve one attempt atomically on the latest active OTP challenge
  const challenge = await EmailVerificationToken.findOneAndUpdate(
    {
      customerId: customer._id,
      email,
      purpose: OTP_PURPOSE,
      codeDigest: { $type: 'string' },
      usedAt: null,
      expiresAt: { $gt: now },
      attempts: { $lt: OTP_MAX_ATTEMPTS }
    },
    { $inc: { attempts: 1 } },
    { sort: { createdAt: -1 }, returnDocument: 'after' }
  );

  if (!challenge) {
    const latest = await EmailVerificationToken.findOne({
      customerId: customer._id,
      email,
      purpose: OTP_PURPOSE,
      codeDigest: { $type: 'string' }
    }).sort({ createdAt: -1 }).lean();

    if (!latest) {
      return {
        ok: false,
        status: 400,
        code: 'OTP_NOT_FOUND',
        message: 'No active verification code was found. Please click Resend OTP to receive a new 6-digit code.'
      };
    }
    const maxAttempts = latest.maxAttempts || OTP_MAX_ATTEMPTS;
    if ((latest.attempts || 0) >= maxAttempts || latest.invalidatedReason === 'max_attempts') {
      return {
        ok: false,
        status: 429,
        code: 'OTP_ATTEMPTS_EXCEEDED',
        attemptsRemaining: 0,
        message: 'Too many incorrect verification attempts. Please request a new 6-digit code.'
      };
    }
    if (!latest.usedAt && new Date(latest.expiresAt) <= now) {
      return {
        ok: false,
        status: 400,
        code: 'OTP_EXPIRED',
        message: `Your verification code has expired after ${OTP_TTL_MINUTES} minutes. Please request a new code.`
      };
    }
    return {
      ok: false,
      status: 400,
      code: 'OTP_USED',
      message: 'This verification code has already been used or replaced. Please request a new code.'
    };
  }

  const suppliedDigest = computeOtpDigest({
    challengeId: challenge.challengeId,
    customerId: customer._id,
    email,
    purpose: OTP_PURPOSE,
    otp
  });

  if (!digestsEqual(challenge.codeDigest, suppliedDigest)) {
    const maxAttempts = challenge.maxAttempts || OTP_MAX_ATTEMPTS;
    const attemptsRemaining = Math.max(0, maxAttempts - (challenge.attempts || 0));
    if (attemptsRemaining === 0) {
      await EmailVerificationToken.updateOne(
        { _id: challenge._id, usedAt: null },
        { $set: { usedAt: now, invalidatedReason: 'max_attempts' } }
      );
      return {
        ok: false,
        status: 429,
        code: 'OTP_ATTEMPTS_EXCEEDED',
        attemptsRemaining: 0,
        message: `Maximum verification attempts (${maxAttempts}) reached. Please request a new verification code.`
      };
    }
    return {
      ok: false,
      status: 400,
      code: 'OTP_INVALID',
      attemptsRemaining,
      message: `Incorrect verification code. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? '' : 's'} remaining.`
    };
  }

  // Atomically mark this challenge single-use before verifying the customer account
  const consumed = await EmailVerificationToken.findOneAndUpdate(
    { _id: challenge._id, usedAt: null },
    { $set: { usedAt: now, invalidatedReason: 'verified' } },
    { returnDocument: 'after' }
  );
  if (!consumed) {
    return {
      ok: false,
      status: 400,
      code: 'OTP_USED',
      message: 'This verification code has already been used. Please request a new code if needed.'
    };
  }

  const verifiedCustomer = await Customer.findOneAndUpdate(
    { _id: customer._id, email, isActive: true },
    { $set: { emailVerified: true, emailVerifiedAt: now } },
    { returnDocument: 'after' }
  );
  if (!verifiedCustomer) {
    return {
      ok: false,
      status: 400,
      code: 'OTP_INVALID',
      message: 'Could not verify this email address. Please request a new verification code.'
    };
  }

  await EmailVerificationToken.updateMany(
    { customerId: customer._id, _id: { $ne: consumed._id }, usedAt: null },
    { $set: { usedAt: now, invalidatedReason: 'verified' } }
  );

  return { ok: true, customer: verifiedCustomer };
}

/** Express middleware: new bookings and booking uploads need a verified email address. */
export function requireVerifiedEmail(req, res, next) {
  if (req.customer?.emailVerified) return next();
  return res.status(403).json({
    code: 'EMAIL_NOT_VERIFIED',
    message: 'Please verify your email address with the 6-digit verification code sent to your inbox before booking.'
  });
}
