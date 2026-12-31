// In-app notifications + matching emails. Every notification is stored first (so the customer
// always sees it in-app), then the email is attempted and its real outcome is recorded.
// Emails go through emailDelivery (duplicate protection, sending limits, retries, delivery log).
import Notification from '../models/Notification.js';
import Customer from '../models/Customer.js';
import { renderEmail, escapeHtml, isEmailConfigured } from './emailService.js';
import { claim, deliver } from './emailDelivery.js';
import { emitToCustomer } from './realtime.js';
import { formatIST } from './deviceInfo.js';

const appUrl = () => (process.env.APP_URL || process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

const bookingLine = (b) =>
  `${b.service?.name || 'Repair'} for ${b.brand?.name || ''} ${b.model?.name || ''}`.replace(/\s+/g, ' ').trim();

const slotText = (b) => (b.slot?.date ? `${b.preferredDate} (${b.preferredTime})` : `${b.preferredDate || ''} ${b.preferredTime || ''}`.trim());
const device = (b) => `${b.brand?.name || ''} ${b.model?.name || ''}`.replace(/\s+/g, ' ').trim();
const rupees = (n) => (Number.isFinite(Number(n)) && Number(n) > 0 ? `₹${Number(n).toLocaleString('en-IN')}` : '');
const bookingDetails = (b, more = []) => [
  ['Booking ID', b.bookingId],
  ['Service', b.service?.name || 'Repair'],
  ['Device', device(b)],
  ['Appointment', slotText(b)],
  ...more
];
// Shown under security emails: what to do if it wasn't the customer
const recoveryHtml = () => `<strong>Wasn't you?</strong> Reset your password straight away - this signs you out everywhere: <a href="${escapeHtml(`${appUrl()}/?auth=forgot`)}" style="color:#000;font-weight:700">secure account recovery</a>. Never share your password or verification codes with anyone; Mtap staff will never ask for them.`;

// Build title/message/email for each notification type
function compose(type, { customer, booking, extra = {} }) {
  const ref = booking?.bookingId;
  const dashboardUrl = `${appUrl()}/dashboard/bookings`;
  switch (type) {
    case 'registration':
      return {
        title: 'Welcome to Mtap',
        message: `Hi ${customer.name}, your Mtap account is ready. Verify your email address to start booking doorstep repairs.`,
        emailBody: 'Your Mtap account was created. We have sent you a separate email to verify your address - once verified, you can book doorstep repairs.',
        subject: 'Your Mtap account was created',
        cta: ['Go to my dashboard', `${appUrl()}/dashboard`]
      };
    case 'welcome':
      return {
        title: 'Your email is verified - welcome to Mtap',
        message: 'Your email address is verified. You can now book doorstep repairs and follow every booking from your dashboard.',
        emailBody: 'Your email address is verified and your Mtap account is ready. Book a doorstep repair in a minute - a verified technician comes to you, and you can follow every step from your dashboard.',
        subject: 'Welcome to Mtap - your account is verified',
        cta: ['Book a repair', `${appUrl()}/`]
      };
    case 'login_alert':
    case 'login_new_device':
      return {
        title: type === 'login_new_device' ? 'New device signed in to your account' : 'New sign-in to your account',
        message: `Signed in on ${extra.device?.label || 'a device'} at ${extra.when}.`,
        emailBody: type === 'login_new_device'
          ? 'Your Mtap account was just signed in to from a device we haven\'t seen before. If this was you, there is nothing to do.'
          : 'Your Mtap account was just signed in to. If this was you, there is nothing to do.',
        subject: type === 'login_new_device' ? 'New device sign-in to your Mtap account' : 'New sign-in to your Mtap account',
        details: [['Device', extra.device?.type], ['Browser', extra.device?.browser], ['System', extra.device?.os], ['Date & time', extra.when], ['Account', customer.email]],
        after: recoveryHtml(),
        tone: type === 'login_new_device' ? 'alert' : 'normal'
      };
    case 'booking_received':
      return {
        title: `Booking received - ${ref}`,
        message: `We received your booking for ${bookingLine(booking)} on ${slotText(booking)}. We'll confirm it shortly.`,
        emailBody: 'Thank you for booking with Mtap. We have received your request and will confirm it shortly.',
        subject: `Booking received: ${ref}`,
        details: bookingDetails(booking, [['Estimated price', rupees(booking?.estimate?.totalCost || booking?.price)], ['Status', 'Awaiting confirmation']]),
        cta: ['View booking', dashboardUrl]
      };
    case 'booking_approved':
      return {
        title: `Booking confirmed - ${ref}`,
        message: `Your booking for ${bookingLine(booking)} on ${slotText(booking)} has been confirmed.`,
        emailBody: 'Good news - your booking is confirmed. We\'ll let you know when a technician is assigned.',
        subject: `Booking confirmed: ${ref}`,
        details: bookingDetails(booking, [['Status', 'Confirmed']]),
        cta: ['View booking', dashboardUrl]
      };
    case 'technician_assigned':
      return {
        title: `Technician assigned - ${ref}`,
        message: `${extra.technicianName || 'A technician'} has been assigned to your booking ${ref}.`,
        emailBody: `${extra.technicianName || 'A verified technician'} has been assigned to your repair. You can follow their progress from your dashboard.`,
        subject: `Technician assigned: ${ref}`,
        details: bookingDetails(booking, [['Technician', extra.technicianName], ['Speciality', extra.specialization]]),
        cta: ['Track my repair', `${appUrl()}/track-repair?repairId=${encodeURIComponent(ref || '')}`]
      };
    case 'booking_rejected':
      return {
        title: `Booking could not be accepted - ${ref}`,
        message: `Unfortunately we couldn't accept your booking ${ref}. Reason: ${extra.reason || 'Not specified'}.`,
        subject: `Booking update: ${ref} was not accepted`,
        details: bookingDetails(booking, [['Reason', extra.reason || 'Not specified']]),
        cta: ['Book another slot', `${appUrl()}/dashboard`]
      };
    case 'booking_cancelled':
      return {
        title: `Booking cancelled - ${ref}`,
        message: `Booking ${ref} has been cancelled${extra.by === 'Admin' ? ' by Mtap' : ''}. Reason: ${extra.reason || 'Not specified'}.`,
        subject: `Booking cancelled: ${ref}`,
        details: bookingDetails(booking, [['Cancelled by', extra.by === 'Admin' ? 'Mtap' : 'You'], ['Reason', extra.reason || 'Not specified']]),
        cta: ['View my bookings', dashboardUrl]
      };
    case 'booking_rescheduled':
      return {
        title: `Booking rescheduled - ${ref}`,
        message: `Booking ${ref} has been moved to ${slotText(booking)}${extra.by === 'Admin' ? ' by Mtap' : ''}.`,
        subject: `Booking rescheduled: ${ref}`,
        details: bookingDetails(booking),
        cta: ['View booking', dashboardUrl]
      };
    case 'booking_in_progress':
      return {
        title: `Service in progress - ${ref}`,
        message: `Work on your ${bookingLine(booking)} has started.`,
        subject: `Service started: ${ref}`,
        details: bookingDetails(booking, [['Status', 'In progress']]),
        cta: ['Track progress', `${appUrl()}/track-repair?repairId=${encodeURIComponent(ref)}`]
      };
    case 'service_completed':
      return {
        title: `Repair completed - ${ref}`,
        message: `Your ${bookingLine(booking)} is complete. Thank you for choosing Mtap!`,
        emailBody: 'Your repair is complete. Thank you for choosing Mtap! The warranty terms for this repair are shown in your booking.',
        subject: `Repair completed: ${ref}`,
        details: bookingDetails(booking, [['Status', 'Completed']]),
        cta: ['View booking', dashboardUrl]
      };
    case 'payment_receipt':
      return {
        title: `Payment received - ${ref}`,
        message: `We received your payment of ${rupees(extra.amount) || 'the repair amount'} for booking ${ref}.`,
        emailBody: 'Thank you - we received your payment. Please keep this email as your payment receipt.',
        subject: `Payment receipt: ${ref}`,
        details: [['Booking ID', ref], ['Service', booking?.service?.name || 'Repair'], ['Device', booking ? device(booking) : ''], ['Amount paid', rupees(extra.amount)], ['Payment method', extra.method], ['Transaction ID', extra.transactionId], ['Paid on', extra.paidAt ? formatIST(new Date(extra.paidAt)) : '']],
        cta: ['View booking', dashboardUrl]
      };
    case 'email_verification': {
      const expiresMinutes = extra.expiresMinutes || 10;
      const supportEmail = extra.supportEmail || 'support@mtaprepair.com';
      const supportPhone = extra.supportPhone || '';
      const supportLine = supportPhone ? `${supportEmail} or ${supportPhone}` : supportEmail;
      return {
        title: 'Your Mtap verification code',
        message: `We sent a 6-digit verification code to your email address. It expires in ${expiresMinutes} minutes.`,
        subject: 'Your Mtap email verification code',
        otpCode: extra.otp,
        otpExpiresMinutes: expiresMinutes,
        otpWarning: 'Security warning: Never share this verification code with anyone. Mtap support staff and repair technicians will never ask you for this code. If you did not request this code, ignore this email.',
        emailBody: `Enter the 6-digit verification code below on the Mtap website to verify your email address (${customer.email}) and continue your booking. This code expires in ${expiresMinutes} minutes and can only be used once.`,
        after: `<strong>Need help?</strong> Contact Mtap Support at ${escapeHtml(supportLine)}.`,
        supportLine
      };
    }
    case 'password_reset':
      return {
        title: 'Password reset requested',
        message: 'A password reset link was sent to your email address. It expires in 30 minutes and can be used once.',
        subject: 'Reset your Mtap password',
        cta: ['Reset password', extra.resetUrl],
        emailBody: `We received a request to reset your Mtap password. This link expires in 30 minutes and can only be used once. If you didn't request it, you can ignore this email - your password will not change.`
      };
    case 'password_changed':
      return {
        title: 'Your password was changed',
        message: 'Your account password was changed and other devices were signed out. If this wasn\'t you, reset your password immediately.',
        subject: 'Your Mtap password was changed',
        details: [['Account', customer.email], ['Date & time', formatIST()]],
        after: recoveryHtml(),
        tone: 'alert'
      };
    default:
      throw new Error(`Unknown notification type: ${type}`);
  }
}

// Emails that must only ever go out once per booking (or per customer) - repeated triggers are ignored
const ONCE_PER_BOOKING = new Set(['booking_received', 'booking_approved', 'booking_rejected', 'booking_cancelled', 'booking_in_progress', 'service_completed', 'payment_receipt']);

/**
 * Create an in-app notification and attempt the matching email.
 * Options: inApp (store + push an in-app notification), email (send the email), dedupeKey (send once).
 * Never throws: notification failures must not break the action that triggered them.
 */
export async function notify(type, { customerId, booking = null, extra = {}, inApp = true, email = true, dedupeKey = null } = {}) {
  try {
    if (!customerId) return null;
    const customer = await Customer.findById(customerId).lean();
    if (!customer) return null;

    const c = compose(type, { customer, booking, extra });
    const key = dedupeKey || (ONCE_PER_BOOKING.has(type) && booking?.bookingId ? `${type}:${booking.bookingId}` : null);

    // Claim the email first: a duplicate trigger (double click, retried request) stops here
    let log = null;
    if (email) {
      log = await claim({ key, type, to: customer.email, customerId, bookingId: booking?.bookingId || null, subject: c.subject });
      if (!log) return { duplicate: true, email: { status: 'duplicate' } };
    }

    let doc = null;
    if (inApp) {
      doc = await Notification.create({
        customerId,
        type,
        title: c.title,
        message: c.message,
        bookingId: booking?.bookingId || null,
        // Without SMTP the outcome is known now: never show 'pending' for an email that cannot be sent
        email: { status: !email ? 'skipped' : isEmailConfigured() ? 'pending' : 'not_configured', to: customer.email }
      });
      emitToCustomer(customerId, 'customer:notification', {
        id: doc._id, type, title: c.title, message: c.message, bookingId: doc.bookingId, createdAt: doc.createdAt
      });
    }
    if (!email) return { notificationId: doc?._id || null, email: { status: 'skipped' } };

    const [ctaText, ctaUrl] = c.cta || [];
    const html = renderEmail({
      heading: c.title,
      preheader: c.message,
      bodyHtml: `<p style="margin:0 0 12px">Hi ${escapeHtml(customer.name)},</p><p style="margin:0">${escapeHtml(c.emailBody || c.message)}</p>`,
      otpCode: c.otpCode || '',
      otpExpiresMinutes: c.otpExpiresMinutes || 10,
      otpWarning: c.otpWarning || '',
      details: c.details,
      ctaText,
      ctaUrl,
      afterHtml: c.after || '',
      tone: c.tone || 'normal',
      showLink: type === 'password_reset'
    });
    const rows = (c.details || []).filter((d) => d && d[1]).map(([k, v]) => `${k}: ${v}`).join('\n');
    const otpText = c.otpCode ? `\n\nVerification Code: ${c.otpCode}\nExpires in ${c.otpExpiresMinutes || 10} minutes.` : '';
    const otpWarnText = c.otpWarning ? `\n\n${c.otpWarning}` : '';
    const supportText = c.supportLine ? `\n\nNeed help? Contact Mtap Support at ${c.supportLine}.` : '';
    const recoveryText = c.after && !c.supportLine ? `\n\nWasn't you? Reset your password: ${appUrl()}/?auth=forgot` : '';
    const text = `Hi ${customer.name},\n\n${c.emailBody || c.message}${otpText}${otpWarnText}${rows ? `\n\n${rows}` : ''}${ctaUrl ? `\n\n${ctaText}: ${ctaUrl}` : ''}${supportText}${recoveryText}\n\n- Mtap`;
    const result = await deliver(log, { to: customer.email, subject: c.subject, html, text, type });

    if (doc) {
      await Notification.updateOne({ _id: doc._id }, {
        $set: {
          'email.status': result.status,
          'email.messageId': result.messageId || '',
          'email.error': result.error || '',
          'email.attemptedAt': new Date()
        }
      });
    }
    return { notificationId: doc?._id || null, email: result };
  } catch (err) {
    console.error(`[notify] ${type} failed:`, err.message);
    return null;
  }
}
