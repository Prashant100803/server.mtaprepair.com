// Email address verification: customers must verify their email before placing a booking.
import crypto from 'crypto';
import EmailVerificationToken from '../models/EmailVerificationToken.js';
import Customer from '../models/Customer.js';
import { hashToken } from '../middleware/customerAuth.js';
import { notify } from './notificationService.js';
import { isEmailConfigured } from './emailService.js';

export const VERIFY_TTL_HOURS = 24;

/** Create a new link (older unused links stop working) and email it.
 *  Returns { token, emailStatus } - emailStatus is the mail server's real answer ('sent' only when accepted). */
export async function sendVerificationEmail(customer) {
  await EmailVerificationToken.updateMany({ customerId: customer._id, usedAt: null }, { $set: { usedAt: new Date() } });
  const token = crypto.randomBytes(32).toString('base64url');
  await EmailVerificationToken.create({
    customerId: customer._id,
    email: customer.email,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + VERIFY_TTL_HOURS * 3600000)
  });
  const base = (process.env.APP_URL || process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
  const verifyUrl = `${base}/verify-email?token=${token}`;
  const result = await notify('email_verification', { customerId: customer._id, extra: { verifyUrl }, inApp: false });
  const emailStatus = result?.email?.status || 'failed';
  await Customer.updateOne({ _id: customer._id }, { $set: { verificationEmailStatus: emailStatus } });
  if (process.env.NODE_ENV !== 'production' && !isEmailConfigured()) {
    // Local development only: SMTP isn't configured, so surface the link in the server log
    console.log(`\n[DEV] Email verification link for ${customer.email} (email not configured):\n${verifyUrl}\n`);
  }
  return { token, emailStatus };
}

/** Consume a token atomically. Returns the verified customer, or null if invalid/expired/used. */
export async function consumeVerificationToken(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const rec = await EmailVerificationToken.findOneAndUpdate(
    { tokenHash: hashToken(token), usedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { usedAt: new Date() } },
    { new: true }
  );
  if (!rec) return null;
  // Only verify the address the link was sent to (an email change in between invalidates it)
  return Customer.findOneAndUpdate(
    { _id: rec.customerId, email: rec.email, isActive: true },
    { $set: { emailVerified: true, emailVerifiedAt: new Date() } },
    { new: true }
  );
}

/** Express middleware: new bookings need a verified email address. */
export function requireVerifiedEmail(req, res, next) {
  if (req.customer?.emailVerified) return next();
  return res.status(403).json({
    code: 'EMAIL_NOT_VERIFIED',
    message: 'Please verify your email address before booking. We sent you a link - you can also request a new one.'
  });
}
