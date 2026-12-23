// Reliable customer email delivery on top of sendEmail():
//  - duplicates: an optional key is claimed once in EmailLog (unique index) - a second send is skipped
//  - sending limits (Hostinger mailboxes have hourly/daily caps): a burst over the per-minute budget WAITS for the
//    next free slot (nothing is lost); over the daily or per-recipient cap the email is held back and logged
//  - temporary SMTP failures are retried (2 more attempts, short back-off)
//  - every attempt is logged in EmailLog with the mail server's answer - never the body, links or tokens
import EmailLog from '../models/EmailLog.js';
import { sendEmail, isEmailConfigured } from './emailService.js';

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
const limits = () => ({
  perMinute: num(process.env.EMAIL_MAX_PER_MINUTE, 20),
  perDay: num(process.env.EMAIL_MAX_PER_DAY, 300),
  perRecipientHour: num(process.env.EMAIL_MAX_PER_RECIPIENT_HOUR, 15),
  loginAlertsPerHour: num(process.env.EMAIL_MAX_LOGIN_ALERTS_HOUR, 5),
  retryDelayMs: num(process.env.EMAIL_RETRY_DELAY_MS, 2000),
  windowMs: num(process.env.EMAIL_RATE_WINDOW_MS, 60000) // length of the 'per minute' window (shorter only in tests)
});

// Security emails still go out when the daily/minute budget is used up (they are rare and important)
const CRITICAL = new Set(['email_verification', 'password_reset', 'password_changed', 'login_new_device']);
const LOGIN_ALERTS = ['login_alert', 'login_new_device'];

/** Remove anything secret-looking from an error message before it is stored or printed */
export const safeError = (s) => String(s || '')
  .replace(/https?:\/\/\S+/g, '[link]')
  .replace(/[A-Za-z0-9_-]{32,}/g, '[redacted]')
  .slice(0, 300);

let minuteWindow = [];
async function overLimit(type, to, selfId) {
  const L = limits();
  const now = Date.now();
  if (!CRITICAL.has(type)) {
    const day = await EmailLog.countDocuments({ status: 'sent', sentAt: { $gt: new Date(now - 86400000) } });
    if (day >= L.perDay) return `daily limit of ${L.perDay} emails reached`;
  }
  const hourAgo = new Date(now - 3600000);
  // Count emails already sent AND those still being sent right now, so a burst can't slip past the limit
  const recent = { to, _id: { $ne: selfId }, status: { $in: ['sent', 'pending'] }, createdAt: { $gt: hourAgo } };
  if (LOGIN_ALERTS.includes(type)) {
    const n = await EmailLog.countDocuments({ ...recent, type: { $in: LOGIN_ALERTS } });
    if (n >= L.loginAlertsPerHour) return `more than ${L.loginAlertsPerHour} sign-in alerts to this address in an hour`;
  }
  const r = await EmailLog.countDocuments(recent);
  if (r >= L.perRecipientHour && !CRITICAL.has(type)) return `more than ${L.perRecipientHour} emails to this address in an hour`;
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Pace bursts: wait (up to 3 windows) for a free slot in the per-minute budget. Security emails never wait. */
async function takeSlot(type) {
  const L = limits();
  const deadline = Date.now() + L.windowMs * 3;
  for (;;) {
    const now = Date.now();
    minuteWindow = minuteWindow.filter((t) => now - t < L.windowMs);
    if (CRITICAL.has(type) || minuteWindow.length < L.perMinute) { minuteWindow.push(now); return true; }
    if (now > deadline) return false;
    await sleep(Math.max(50, minuteWindow[0] + L.windowMs - now + 10));
  }
}

/**
 * Claim the idempotency key (if any). Returns the log entry, or null when this email was already sent/queued.
 */
export async function claim({ key, type, to, customerId = null, bookingId = null, subject = '' }) {
  try {
    return await EmailLog.create({ key: key || undefined, type, to, customerId, bookingId, subject: String(subject).slice(0, 200) });
  } catch (e) {
    if (e.code === 11000) return null; // already sent (or being sent) - skip the duplicate
    throw e;
  }
}

/** Send one email for an already-claimed log entry: limits, retries, final status recorded. */
export async function deliver(log, { to, subject, html, text, type }) {
  if (!isEmailConfigured()) {
    await EmailLog.updateOne({ _id: log._id }, { $set: { status: 'not_configured', error: 'Email sending is not set up (SMTP)' } });
    return { status: 'not_configured', error: 'SMTP is not configured' };
  }
  const reason = await overLimit(type, to, log._id);
  if (reason) {
    await EmailLog.updateOne({ _id: log._id }, { $set: { status: 'rate_limited', error: `Not sent: ${reason}` } });
    console.warn(`[email] ${type}: not sent (${reason})`);
    return { status: 'rate_limited', error: reason };
  }
  if (!(await takeSlot(type))) {
    await EmailLog.updateOne({ _id: log._id }, { $set: { status: 'rate_limited', error: 'Not sent: sending limit per minute stayed full' } });
    return { status: 'rate_limited', error: 'per-minute limit' };
  }
  const L = limits();
  let result = null;
  let attempts = 0;
  for (; attempts < 3; ) {
    attempts++;
    result = await sendEmail({ to, subject, html, text });
    if (result.status !== 'failed' || !result.transient || attempts >= 3) break;
    await sleep(L.retryDelayMs * attempts);
  }
  await EmailLog.updateOne({ _id: log._id }, {
    $set: {
      status: result.status, attempts, messageId: result.messageId || '',
      error: result.status === 'sent' ? '' : safeError(result.error), sentAt: result.status === 'sent' ? new Date() : null
    }
  });
  if (result.status !== 'sent') console.warn(`[email] ${type}: ${result.status} after ${attempts} attempt(s)${result.error ? ` - ${safeError(result.error)}` : ''}`);
  return { ...result, attempts, error: result.error ? safeError(result.error) : undefined };
}
