import express from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import Customer from '../models/Customer.js';
import Session from '../models/Session.js';
import PasswordResetToken from '../models/PasswordResetToken.js';
import {
  createSession, clearSessionCookie, hashToken, requireCustomer, requireCsrf, requireJson
} from '../middleware/customerAuth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { isValidEmail, isValidCustomerName, isValidIndianMobile } from '../middleware/validation.js';
import { notify } from '../services/notificationService.js';
import { isEmailConfigured } from '../services/emailService.js';
import {
  sendVerificationOtp,
  verifyEmailOtp,
  getVerificationStatus,
  invalidateVerificationChallenges
} from '../services/emailVerification.js';
import { describeDevice, deviceHash, formatIST } from '../services/deviceInfo.js';

const router = express.Router();

const BCRYPT_COST = 12;
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const RESET_TTL_MIN = 30;
// Used to keep login timing constant when the email doesn't exist (prevents account enumeration)
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-real-password', BCRYPT_COST);

export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters.';
  if (Buffer.byteLength(password, 'utf8') > 72) return 'Password is too long (maximum 72 bytes).';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Password must contain at least one letter and one number.';
  return null;
}

const normEmail = (e) => String(e || '').trim().toLowerCase();
const sessionPayload = (customer, session) => ({
  customer: customer.toPublic(),
  csrfToken: session.csrfToken,
  session: { rememberMe: session.rememberMe, expiresAt: session.expiresAt }
});

const ipLimiter = (name, max, windowMin) => rateLimit({ name, max, windowMs: windowMin * 60 * 1000 });

// ---------------------------------------------------------------- REGISTER
router.post('/register', requireJson, ipLimiter('register', 10, 60), async (req, res) => {
  try {
    const { name, email, mobile, password, confirmPassword, acceptTerms, rememberMe } = req.body || {};
    const errors = {};
    if (!isValidCustomerName(name)) errors.name = 'Please enter your full name (letters only, 2-70 characters).';
    if (!isValidEmail(email) || String(email).length > 254) errors.email = 'Please enter a valid email address.';
    if (!isValidIndianMobile(String(mobile || '').trim())) errors.mobile = 'Please enter a valid 10-digit Indian mobile number.';
    const pw = passwordProblem(password);
    if (pw) errors.password = pw;
    if (password !== confirmPassword) errors.confirmPassword = 'Passwords do not match.';
    if (acceptTerms !== true) errors.acceptTerms = 'You must accept the Terms & Conditions to create an account.';
    if (Object.keys(errors).length) {
      return res.status(400).json({ message: Object.values(errors)[0], errors });
    }

    const email_ = normEmail(email);
    if (await Customer.exists({ email: email_ })) {
      return res.status(409).json({ message: 'An account with this email already exists. Please sign in instead.', errors: { email: 'Email already registered' } });
    }

    let customer;
    try {
      customer = await Customer.create({
        name: name.trim().replace(/\s+/g, ' '),
        email: email_,
        mobile: String(mobile).trim(),
        passwordHash: await bcrypt.hash(password, BCRYPT_COST),
        termsAcceptedAt: new Date(),
        lastLoginAt: new Date()
      });
    } catch (e) {
      if (e.code === 11000) {
        return res.status(409).json({ message: 'An account with this email already exists. Please sign in instead.' });
      }
      throw e;
    }

    const session = await createSession(req, res, customer._id, !!rememberMe);
    notify('registration', { customerId: customer._id }); // fire-and-forget; outcome is recorded
    const otpResult = await sendVerificationOtp(customer);
    customer.verificationEmailStatus = otpResult.emailStatus; // the screen shows whether the email really went out
    const payload = {
      ...sessionPayload(customer, session),
      verification: await getVerificationStatus(customer)
    };
    res.status(201).json(payload);
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ message: 'Could not create your account. Please try again.' });
  }
});

// ---------------------------------------------------------------- LOGIN
router.post('/login', requireJson, ipLimiter('login', 20, 15), async (req, res) => {
  try {
    const { email, password, rememberMe } = req.body || {};
    if (!email || !password || typeof password !== 'string') {
      return res.status(400).json({ message: 'Please enter your email and password.' });
    }
    const customer = await Customer.findOne({ email: normEmail(email) }).select('+passwordHash');

    if (customer?.lockedUntil && customer.lockedUntil > new Date()) {
      const mins = Math.ceil((customer.lockedUntil - Date.now()) / 60000);
      return res.status(429).json({ code: 'ACCOUNT_LOCKED', message: `Too many failed attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'} or reset your password.` });
    }

    const ok = await bcrypt.compare(password.slice(0, 200), customer?.passwordHash || DUMMY_HASH);
    if (!customer || !ok || !customer.isActive) {
      if (customer && !ok) {
        const failed = (customer.failedLoginCount || 0) + 1;
        await Customer.updateOne({ _id: customer._id }, {
          $set: {
            failedLoginCount: failed >= MAX_FAILED_LOGINS ? 0 : failed,
            lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60000) : null
          }
        });
      }
      const inactive = customer && ok && !customer.isActive;
      return res.status(401).json({ message: inactive ? 'This account has been deactivated. Please contact support.' : 'Incorrect email or password.' });
    }

    await Customer.updateOne({ _id: customer._id }, { $set: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
    const session = await createSession(req, res, customer._id, !!rememberMe);
    loginAlert(req, customer._id, session); // fire-and-forget: never delays or breaks the sign-in
    const verification = await getVerificationStatus(customer);
    res.json({ ...sessionPayload(customer, session), verification });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ message: 'Could not sign you in. Please try again.' });
  }
});

// Sign-in alert email for every interactive sign-in (this route only - session restore, page refresh and
// /session checks never send one). A browser/device not seen before on this account gets the 'new device' alert.
async function loginAlert(req, customerId, session) {
  try {
    const ua = String(req.headers['user-agent'] || '');
    const hash = deviceHash(ua);
    const dev = describeDevice(ua);
    const now = new Date();
    // Atomic: only one request can add an unseen device, so it is 'new' exactly once
    const added = await Customer.updateOne({ _id: customerId, 'knownDevices.hash': { $ne: hash } }, { $push: { knownDevices: { $each: [{ hash, label: dev.label, firstSeenAt: now, lastSeenAt: now }], $slice: -20 } } });
    const isNew = added.modifiedCount === 1;
    if (!isNew) await Customer.updateOne({ _id: customerId, 'knownDevices.hash': hash }, { $set: { 'knownDevices.$.lastSeenAt': now } });
    await notify(isNew ? 'login_new_device' : 'login_alert', {
      customerId, inApp: false, dedupeKey: `login:${session._id}`,
      extra: { device: dev, when: formatIST(now) }
    });
  } catch (e) { console.error('[login-alert]', e.message); }
}

// ---------------------------------------------------------------- SESSION
// Page-load check used by the website: always 200 so logged-out visitors don't get a console error.
router.get('/session', async (req, res) => {
  if (!req.customer) {
    return res.json({ authenticated: false, code: req.customerSessionExpired ? 'SESSION_EXPIRED' : 'AUTH_REQUIRED' });
  }
  res.json({
    authenticated: true,
    ...sessionPayload(req.customer, req.customerSession),
    verification: await getVerificationStatus(req.customer)
  });
});

router.get('/me', async (req, res) => {
  if (!req.customer) {
    return res.status(401).json({
      code: req.customerSessionExpired ? 'SESSION_EXPIRED' : 'AUTH_REQUIRED',
      message: 'Not signed in'
    });
  }
  res.json({
    ...sessionPayload(req.customer, req.customerSession),
    verification: await getVerificationStatus(req.customer)
  });
});

router.post('/logout', requireCustomer, requireCsrf, async (req, res) => {
  await Session.deleteOne({ _id: req.customerSession._id });
  clearSessionCookie(res);
  res.json({ message: 'Signed out successfully' });
});

router.post('/logout-all', requireCustomer, requireCsrf, async (req, res) => {
  const { deletedCount } = await Session.deleteMany({ customerId: req.customer._id });
  clearSessionCookie(res);
  res.json({ message: `Signed out of ${deletedCount} session${deletedCount === 1 ? '' : 's'}` });
});

// ---------------------------------------------------------------- EMAIL VERIFICATION (6-digit OTP)
// Strictly requires an authenticated session + CSRF token so OTP verification can never activate
// an attacker-chosen password on an unauthenticated account or enumerate email addresses.
const verifyAccountLimit = rateLimit({ name: 'verify-email-account', max: 20, windowMs: 15 * 60000, key: (r) => r.customer.id });
router.post('/verify-email', requireJson, requireCustomer, requireCsrf, ipLimiter('verify-email', 40, 15), verifyAccountLimit, async (req, res) => {
  try {
    const result = await verifyEmailOtp(req.customer, req.body?.otp);
    if (!result.ok) {
      return res.status(result.status || 400).json({
        code: result.code,
        attemptsRemaining: result.attemptsRemaining,
        message: result.message
      });
    }
    notify('welcome', { customerId: result.customer._id, dedupeKey: `welcome:${result.customer._id}` }); // once per account
    res.json({
      message: 'Your email address is verified. You can now book repairs.',
      verified: true,
      customer: result.customer.toPublic(),
      verification: await getVerificationStatus(result.customer)
    });
  } catch (err) {
    console.error('Verify email OTP error:', err);
    res.status(500).json({ message: 'Could not verify your email. Please try again.' });
  }
});

// Signed-in customers can request / resend a fresh 6-digit OTP (account + IP rate limited, 60s minimum interval)
const resendAccountLimit = rateLimit({ name: 'resend-verification', max: 5, windowMs: 15 * 60000, key: (r) => r.customer.id });
const resendIpLimit = ipLimiter('resend-verification-ip', 25, 15);
async function handleSendVerificationOtp(req, res) {
  try {
    if (req.customer.emailVerified) {
      return res.json({
        message: 'Your email address is already verified.',
        alreadyVerified: true,
        verification: await getVerificationStatus(req.customer)
      });
    }
    const result = await sendVerificationOtp(req.customer, { enforceCooldown: true, enforceHourlyCap: true });
    if (result.rateLimited) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      return res.status(429).json({
        code: result.code,
        retryAfterSeconds: result.retryAfterSeconds,
        message: result.message
      });
    }
    // Only claim the email was sent when the mail server accepted it
    const message = result.emailStatus === 'sent'
      ? `We sent a new 6-digit verification code to ${req.customer.email}. It expires in ${result.expiresInMinutes} minutes.`
      : result.emailStatus === 'not_configured'
        ? 'Email sending is not set up on this server, so no email was sent. Please contact us.'
        : `We couldn't send the verification code to ${req.customer.email} right now. Please try again in a minute.`;
    res.json({
      message,
      emailStatus: result.emailStatus,
      resendAfterSeconds: result.resendAfterSeconds,
      expiresInMinutes: result.expiresInMinutes,
      verification: await getVerificationStatus(req.customer)
    });
  } catch (err) {
    console.error('Resend verification OTP error:', err);
    res.status(500).json({ message: 'Could not send the verification code. Please try again.' });
  }
}
router.post('/resend-verification', requireCustomer, requireCsrf, resendIpLimit, resendAccountLimit, handleSendVerificationOtp);
router.post('/request-otp', requireCustomer, requireCsrf, resendIpLimit, resendAccountLimit, handleSendVerificationOtp);

// ---------------------------------------------------------------- FORGOT / RESET PASSWORD
const GENERIC_FORGOT = 'If an account exists for that email, we have sent a password reset link. It expires in 30 minutes.';

router.post('/forgot-password', requireJson, ipLimiter('forgot', 5, 15), async (req, res) => {
  try {
    const email = normEmail(req.body?.email);
    if (!isValidEmail(email)) return res.status(400).json({ message: 'Please enter a valid email address.' });

    const customer = await Customer.findOne({ email, isActive: true });
    const response = { message: GENERIC_FORGOT };

    if (customer) {
      // Invalidate any earlier unused links so only the newest one works
      await PasswordResetToken.updateMany({ customerId: customer._id, usedAt: null }, { $set: { usedAt: new Date() } });
      const token = crypto.randomBytes(32).toString('base64url');
      await PasswordResetToken.create({
        customerId: customer._id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + RESET_TTL_MIN * 60000),
        requestedIp: req.ip || ''
      });
      const base = (process.env.APP_URL || process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
      const resetUrl = `${base}/reset-password?token=${token}`;
      await notify('password_reset', { customerId: customer._id, extra: { resetUrl } });

      const devMode = process.env.NODE_ENV !== 'production';
      if (devMode && !isEmailConfigured()) {
        // Local development only: SMTP isn't configured, so surface the link in the server log
        console.log(`\n[DEV] Password reset link for ${email} (email not configured):\n${resetUrl}\n`);
      }
      // Automated test hook - only honoured outside production when explicitly enabled
      if (devMode && process.env.DEV_EXPOSE_RESET_TOKEN === '1') response.devResetToken = token;
    }
    res.json(response);
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ message: 'Could not process the request. Please try again.' });
  }
});

router.get('/reset-password/validate', ipLimiter('reset-validate', 30, 15), async (req, res) => {
  const token = String(req.query.token || '');
  const rec = token && await PasswordResetToken.findOne({ tokenHash: hashToken(token), usedAt: null, expiresAt: { $gt: new Date() } }).lean();
  if (!rec) return res.status(400).json({ valid: false, message: 'This reset link is invalid, has expired, or was already used.' });
  res.json({ valid: true, expiresAt: rec.expiresAt });
});

router.post('/reset-password', requireJson, ipLimiter('reset', 10, 15), async (req, res) => {
  try {
    const { token, password, confirmPassword } = req.body || {};
    const pw = passwordProblem(password);
    if (pw) return res.status(400).json({ message: pw, errors: { password: pw } });
    if (password !== confirmPassword) return res.status(400).json({ message: 'Passwords do not match.', errors: { confirmPassword: 'Passwords do not match.' } });
    if (!token || typeof token !== 'string') return res.status(400).json({ message: 'Reset link is invalid.' });

    // Atomically consume the token: only one request can ever flip usedAt from null
    const rec = await PasswordResetToken.findOneAndUpdate(
      { tokenHash: hashToken(token), usedAt: null, expiresAt: { $gt: new Date() } },
      { $set: { usedAt: new Date() } },
      { returnDocument: 'after' }
    );
    if (!rec) return res.status(400).json({ message: 'This reset link is invalid, has expired, or was already used. Please request a new one.' });

    const customer = await Customer.findById(rec.customerId);
    if (!customer || !customer.isActive) return res.status(400).json({ message: 'This account is not available.' });

    customer.passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    customer.passwordChangedAt = new Date();
    customer.failedLoginCount = 0;
    customer.lockedUntil = null;
    await customer.save();

    // Invalidate every existing session, outstanding reset links, and active verification OTPs
    await Promise.all([
      Session.deleteMany({ customerId: customer._id }),
      PasswordResetToken.updateMany({ customerId: customer._id, usedAt: null }, { $set: { usedAt: new Date() } }),
      invalidateVerificationChallenges(customer._id, 'password_reset')
    ]);
    clearSessionCookie(res);
    notify('password_changed', { customerId: customer._id });
    res.json({ message: 'Your password has been reset. Please sign in with your new password.' });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ message: 'Could not reset your password. Please try again.' });
  }
});

export default router;
