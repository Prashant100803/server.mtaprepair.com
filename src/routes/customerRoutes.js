// Authenticated customer API. Every query is scoped to req.customer._id, so a customer can only
// ever read or change their own profile, addresses, bookings and notifications.
import express from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import Customer from '../models/Customer.js';
import Session from '../models/Session.js';
import Address from '../models/Address.js';
import Booking from '../models/Booking.js';
import Notification from '../models/Notification.js';
import { requireCustomer, requireCsrf } from '../middleware/customerAuth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { isValidEmail, isValidCustomerName, isValidIndianMobile } from '../middleware/validation.js';
import { passwordProblem } from './customerAuthRoutes.js';
import { notify } from '../services/notificationService.js';
import { STATUS_GROUPS, DISPLAY_STATUSES, groupOf, statusFilter } from '../services/bookingStatus.js';
import { getAvailabilityConfig, nowLocal } from '../services/availabilityService.js';
import { requireVerifiedEmail, sendVerificationOtp, invalidateVerificationChallenges } from '../services/emailVerification.js';
import {
  createCustomerBooking, customerBookingView, cancelBooking, rescheduleBooking
} from '../services/bookingService.js';

const router = express.Router();
router.use(requireCustomer, requireCsrf);

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sendError = (res, err, fallback) => {
  if (err.status) return res.status(err.status).json({ message: err.message, code: err.code, errors: err.errors });
  console.error(fallback, err);
  res.locals.error = err; // picked up by the 5xx recorder
  res.status(500).json({ message: fallback });
};

// ================================================================= PROFILE
router.get('/profile', (req, res) => res.json({ customer: req.customer.toPublic() }));

router.put('/profile', rateLimit({ name: 'profile', max: 20, windowMs: 15 * 60000, key: (r) => r.customer.id }), async (req, res) => {
  try {
    const { name, email, mobile, currentPassword } = req.body || {};
    const customer = await Customer.findById(req.customer._id).select('+passwordHash');
    const updates = {};
    const errors = {};

    if (name !== undefined && name !== customer.name) {
      if (!isValidCustomerName(name)) errors.name = 'Please enter a valid full name.';
      else updates.name = name.trim().replace(/\s+/g, ' ');
    }
    const newEmail = email !== undefined ? String(email).trim().toLowerCase() : customer.email;
    const newMobile = mobile !== undefined ? String(mobile).trim() : customer.mobile;
    if (newEmail !== customer.email) {
      if (!isValidEmail(newEmail)) errors.email = 'Please enter a valid email address.';
      else updates.email = newEmail;
    }
    if (newMobile !== customer.mobile) {
      if (!isValidIndianMobile(newMobile)) errors.mobile = 'Please enter a valid 10-digit mobile number.';
      else updates.mobile = newMobile;
    }
    if (Object.keys(errors).length) return res.status(400).json({ message: Object.values(errors)[0], errors });

    // Sensitive fields (login email, contact mobile) require re-entering the current password
    if (updates.email || updates.mobile) {
      if (!currentPassword || !(await bcrypt.compare(String(currentPassword), customer.passwordHash))) {
        return res.status(403).json({ code: 'REAUTH_REQUIRED', message: 'Please enter your current password to change your email or mobile number.', errors: { currentPassword: 'Current password is incorrect' } });
      }
      if (updates.email && await Customer.exists({ email: updates.email, _id: { $ne: customer._id } })) {
        return res.status(409).json({ message: 'That email is already used by another account.', errors: { email: 'Email already in use' } });
      }
      if (updates.email) { updates.emailVerified = false; updates.emailVerifiedAt = null; }
    }

    if (!Object.keys(updates).length) return res.json({ customer: customer.toPublic(), message: 'No changes to save.' });
    Object.assign(customer, updates);
    await customer.save();
    // A changed email address must be verified again before the next booking
    let emailStatus = '';
    if (updates.email) { emailStatus = (await sendVerificationOtp(customer)).emailStatus; customer.verificationEmailStatus = emailStatus; }
    const msg = !updates.email ? 'Profile updated successfully.'
      : emailStatus === 'sent' ? 'Profile updated. Please verify your new email address - we sent you a 6-digit verification code.'
        : 'Profile updated, but we could not send the verification code. Use "Resend OTP" to try again.';
    res.json({ customer: customer.toPublic(), message: msg });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ message: 'That email is already used by another account.' });
    sendError(res, err, 'Could not update your profile.');
  }
});

router.put('/password', rateLimit({ name: 'pwchange', max: 10, windowMs: 15 * 60000, key: (r) => r.customer.id }), async (req, res) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body || {};
    const customer = await Customer.findById(req.customer._id).select('+passwordHash');
    if (!currentPassword || !(await bcrypt.compare(String(currentPassword), customer.passwordHash))) {
      return res.status(403).json({ message: 'Current password is incorrect.', errors: { currentPassword: 'Current password is incorrect' } });
    }
    const problem = passwordProblem(newPassword);
    if (problem) return res.status(400).json({ message: problem, errors: { newPassword: problem } });
    if (newPassword !== confirmPassword) return res.status(400).json({ message: 'Passwords do not match.', errors: { confirmPassword: 'Passwords do not match' } });
    if (await bcrypt.compare(newPassword, customer.passwordHash)) {
      return res.status(400).json({ message: 'New password must be different from the current one.', errors: { newPassword: 'Choose a different password' } });
    }

    customer.passwordHash = await bcrypt.hash(newPassword, 12);
    customer.passwordChangedAt = new Date();
    await customer.save();
    // Sign out every other device and invalidate any open verification OTPs; keep this session
    await Promise.all([
      Session.deleteMany({ customerId: customer._id, _id: { $ne: req.customerSession._id } }),
      invalidateVerificationChallenges(customer._id, 'password_changed')
    ]);
    notify('password_changed', { customerId: customer._id });
    res.json({ message: 'Password changed. Other devices have been signed out.' });
  } catch (err) {
    sendError(res, err, 'Could not change your password.');
  }
});

// ================================================================= ADDRESSES
const addressInput = (body) => {
  const errors = {};
  const a = {
    label: String(body.label || 'Home').trim().slice(0, 30),
    fullAddress: String(body.fullAddress || '').trim().slice(0, 300),
    landmark: String(body.landmark || '').trim().slice(0, 120),
    area: String(body.area || '').trim().slice(0, 120),
    city: String(body.city || '').trim().slice(0, 60),
    state: String(body.state || '').trim().slice(0, 60),
    pincode: String(body.pincode || '').trim()
  };
  if (a.fullAddress.length < 5) errors.fullAddress = 'Please enter the complete address.';
  if (a.city.length < 2) errors.city = 'Please enter the city.';
  if (a.state.length < 2) errors.state = 'Please enter the state.';
  if (!/^[1-9]\d{5}$/.test(a.pincode)) errors.pincode = 'Please enter a valid 6-digit PIN code.';
  return { a, errors };
};

router.get('/addresses', async (req, res) => {
  const addresses = await Address.find({ customerId: req.customer._id }).sort({ isDefault: -1, createdAt: -1 }).lean();
  res.json({ addresses });
});

router.post('/addresses', async (req, res) => {
  try {
    const { a, errors } = addressInput(req.body || {});
    if (Object.keys(errors).length) return res.status(400).json({ message: Object.values(errors)[0], errors });
    const count = await Address.countDocuments({ customerId: req.customer._id });
    if (count >= 10) return res.status(400).json({ message: 'You can save up to 10 addresses.' });
    const makeDefault = count === 0 || req.body.isDefault === true;
    if (makeDefault) await Address.updateMany({ customerId: req.customer._id }, { $set: { isDefault: false } });
    const address = await Address.create({ ...a, customerId: req.customer._id, isDefault: makeDefault });
    res.status(201).json({ address });
  } catch (err) {
    sendError(res, err, 'Could not save the address.');
  }
});

router.put('/addresses/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Address not found.' });
    const { a, errors } = addressInput(req.body || {});
    if (Object.keys(errors).length) return res.status(400).json({ message: Object.values(errors)[0], errors });
    if (req.body.isDefault === true) await Address.updateMany({ customerId: req.customer._id }, { $set: { isDefault: false } });
    const address = await Address.findOneAndUpdate(
      { _id: req.params.id, customerId: req.customer._id },
      { $set: { ...a, ...(req.body.isDefault === true ? { isDefault: true } : {}) } },
      { returnDocument: 'after' }
    );
    if (!address) return res.status(404).json({ message: 'Address not found.' });
    res.json({ address });
  } catch (err) {
    sendError(res, err, 'Could not update the address.');
  }
});

router.delete('/addresses/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Address not found.' });
  const removed = await Address.findOneAndDelete({ _id: req.params.id, customerId: req.customer._id });
  if (!removed) return res.status(404).json({ message: 'Address not found.' });
  if (removed.isDefault) {
    const next = await Address.findOne({ customerId: req.customer._id }).sort({ createdAt: -1 });
    if (next) await Address.updateOne({ _id: next._id }, { $set: { isDefault: true } });
  }
  res.json({ message: 'Address removed.' });
});

// ================================================================= DASHBOARD
router.get('/dashboard', async (req, res) => {
  try {
    const customerId = req.customer._id;
    const today = nowLocal().date;
    const config = await getAvailabilityConfig();
    const counts = Object.fromEntries(await Promise.all(
      DISPLAY_STATUSES.map(async (g) => [g, await Booking.countDocuments({ customerId, ...statusFilter(g) })])
    ));
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const upcomingFilter = {
      customerId,
      status: { $in: [...STATUS_GROUPS.Pending, ...STATUS_GROUPS.Confirmed, ...STATUS_GROUPS['In Progress']] },
      'slot.date': { $gte: today }
    };
    const [upcomingCount, upcoming, recentBookings, notifications, unread] = await Promise.all([
      Booking.countDocuments(upcomingFilter),
      Booking.find(upcomingFilter).sort({ 'slot.date': 1, 'slot.startTime': 1 }).limit(3),
      Booking.find({ customerId }).sort({ updatedAt: -1 }).limit(8),
      Notification.find({ customerId }).sort({ createdAt: -1 }).limit(6).lean(),
      Notification.countDocuments({ customerId, readAt: null })
    ]);

    const activity = recentBookings
      .flatMap((b) => (b.statusHistory || []).map((h) => ({
        bookingId: b.bookingId, service: b.service?.name, status: groupOf(h.status), title: h.title || h.status,
        description: h.description, at: h.timestamp
      })))
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .slice(0, 8);

    res.json({
      stats: { total, upcoming: upcomingCount, completed: counts.Completed, cancelled: counts.Cancelled, rejected: counts.Rejected, pending: counts.Pending, confirmed: counts.Confirmed, inProgress: counts['In Progress'] },
      upcoming: upcoming.map((b) => customerBookingView(b, config)),
      activity,
      notifications: notifications.map((n) => ({ id: n._id, type: n.type, title: n.title, message: n.message, bookingId: n.bookingId, readAt: n.readAt, createdAt: n.createdAt })),
      unreadNotifications: unread
    });
  } catch (err) {
    sendError(res, err, 'Could not load your dashboard.');
  }
});

// ================================================================= BOOKINGS
router.get('/bookings', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const filter = { customerId: req.customer._id };
    if (req.query.status && DISPLAY_STATUSES.includes(req.query.status)) Object.assign(filter, statusFilter(req.query.status));
    if (req.query.search) {
      const rx = { $regex: escapeRegex(String(req.query.search).slice(0, 60)), $options: 'i' };
      filter.$or = [{ bookingId: rx }, { 'service.name': rx }, { 'model.name': rx }, { 'brand.name': rx }];
    }
    const config = await getAvailabilityConfig();
    const [total, bookings] = await Promise.all([
      Booking.countDocuments(filter),
      Booking.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
    ]);
    res.json({ bookings: bookings.map((b) => customerBookingView(b, config)), total, page, pages: Math.max(1, Math.ceil(total / limit)), limit });
  } catch (err) {
    sendError(res, err, 'Could not load your bookings.');
  }
});

const findOwnBooking = (req) =>
  Booking.findOne({ bookingId: String(req.params.bookingId || '').slice(0, 40), customerId: req.customer._id });

router.get('/bookings/:bookingId', async (req, res) => {
  const booking = await findOwnBooking(req);
  // 404 (not 403) for other customers' bookings, so IDs can't be probed
  if (!booking) return res.status(404).json({ message: 'Booking not found.' });
  res.json({ booking: customerBookingView(booking, await getAvailabilityConfig()) });
});

router.post('/bookings', requireVerifiedEmail, rateLimit({ name: 'book', max: 15, windowMs: 60 * 60000, key: (r) => r.customer.id }), async (req, res) => {
  try {
    const { booking, duplicate } = await createCustomerBooking(req.customer, req.body || {}, { ip: req.ip });
    res.status(duplicate ? 200 : 201).json({
      duplicate,
      message: duplicate ? 'This booking was already placed.' : 'Booking placed successfully!',
      booking: customerBookingView(booking, await getAvailabilityConfig())
    });
  } catch (err) {
    sendError(res, err, 'Could not place your booking. Please try again.');
  }
});

router.post('/bookings/:bookingId/cancel', async (req, res) => {
  try {
    const booking = await findOwnBooking(req);
    if (!booking) return res.status(404).json({ message: 'Booking not found.' });
    const updated = await cancelBooking(booking, { by: 'Customer', actorName: req.customer.name, reason: req.body?.reason, enforceCutoff: true });
    res.json({ message: 'Booking cancelled.', booking: customerBookingView(updated, await getAvailabilityConfig()) });
  } catch (err) {
    sendError(res, err, 'Could not cancel the booking.');
  }
});

router.post('/bookings/:bookingId/reschedule', async (req, res) => {
  try {
    const booking = await findOwnBooking(req);
    if (!booking) return res.status(404).json({ message: 'Booking not found.' });
    const { date, startTime, reason } = req.body || {};
    const updated = await rescheduleBooking(booking, { by: 'Customer', actorName: req.customer.name, date, startTime, reason, enforceCutoff: true });
    res.json({ message: 'Booking rescheduled.', booking: customerBookingView(updated, await getAvailabilityConfig()) });
  } catch (err) {
    sendError(res, err, 'Could not reschedule the booking.');
  }
});

// ================================================================= NOTIFICATIONS
router.get('/notifications', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
  const filter = { customerId: req.customer._id };
  const [items, total, unread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ ...filter, readAt: null })
  ]);
  res.json({
    notifications: items.map((n) => ({ id: n._id, type: n.type, title: n.title, message: n.message, bookingId: n.bookingId, readAt: n.readAt, createdAt: n.createdAt, emailStatus: n.email?.status })),
    total, unread, page, pages: Math.max(1, Math.ceil(total / limit))
  });
});

router.post('/notifications/read-all', async (req, res) => {
  await Notification.updateMany({ customerId: req.customer._id, readAt: null }, { $set: { readAt: new Date() } });
  res.json({ message: 'All notifications marked as read.' });
});

router.post('/notifications/:id/read', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Notification not found.' });
  await Notification.updateOne({ _id: req.params.id, customerId: req.customer._id, readAt: null }, { $set: { readAt: new Date() } });
  res.json({ message: 'Marked as read.' });
});

export default router;
