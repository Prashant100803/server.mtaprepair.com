// Admin-only management API for customers, customer bookings and availability.
// Protected by the existing admin JWT (protectAdmin); customer sessions can never pass it.
import express from 'express';
import mongoose from 'mongoose';
import Customer from '../models/Customer.js';
import Session from '../models/Session.js';
import Address from '../models/Address.js';
import Booking from '../models/Booking.js';
import Settings from '../models/Settings.js';
import TimeSlot from '../models/TimeSlot.js';
import { protectAdmin } from '../middleware/auth.js';
import { DISPLAY_STATUSES, statusFilter, groupOf, ADMIN_ACTIONS } from '../services/bookingStatus.js';
import { applyAdminAction } from '../services/bookingService.js';
import {
  getAvailabilityConfig, getDayAvailability, isValidDateString, nowLocal, generateSlotGrid
} from '../services/availabilityService.js';

import ErrorEvent from '../models/ErrorEvent.js';
import { healthSnapshot, sentryEnabled } from '../services/monitoring.js';
import { isEmailConfigured } from '../services/emailService.js';
import EmailLog from '../models/EmailLog.js';

const router = express.Router();
router.use(protectAdmin);

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sendError = (res, err, fallback) => {
  if (err.status) return res.status(err.status).json({ message: err.message, code: err.code });
  console.error(fallback, err);
  res.locals.error = err; // picked up by the 5xx recorder
  res.status(500).json({ message: fallback });
};

// ----------------------------------------------------------------- STATS
router.get('/stats', async (req, res) => {
  try {
    const today = nowLocal().date;
    const startOfToday = new Date(`${today}T00:00:00+05:30`);
    const groupCounts = Object.fromEntries(await Promise.all(
      DISPLAY_STATUSES.map(async (g) => [g, await Booking.countDocuments(statusFilter(g))])
    ));
    const [totalCustomers, newCustomersToday, totalBookings, todaysAppointments, bookedToday] = await Promise.all([
      Customer.countDocuments(),
      Customer.countDocuments({ createdAt: { $gte: startOfToday } }),
      Booking.countDocuments(),
      Booking.countDocuments({ 'slot.date': today }),
      Booking.countDocuments({ createdAt: { $gte: startOfToday } })
    ]);
    res.json({ totalCustomers, newCustomersToday, totalBookings, todaysAppointments, bookedToday, byStatus: groupCounts });
  } catch (err) {
    sendError(res, err, 'Could not load stats.');
  }
});

// ----------------------------------------------------------------- CUSTOMERS
router.get('/customers', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const filter = {};
    if (req.query.search) {
      const rx = { $regex: escapeRegex(String(req.query.search).slice(0, 60)), $options: 'i' };
      filter.$or = [{ name: rx }, { email: rx }, { mobile: rx }];
    }
    if (req.query.status === 'active') filter.isActive = true;
    if (req.query.status === 'inactive') filter.isActive = false;

    const [total, customers] = await Promise.all([
      Customer.countDocuments(filter),
      Customer.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean()
    ]);
    const ids = customers.map((c) => c._id);
    const counts = await Booking.aggregate([
      { $match: { customerId: { $in: ids } } },
      { $group: { _id: '$customerId', bookings: { $sum: 1 }, lastBookingAt: { $max: '$createdAt' } } }
    ]);
    const byId = new Map(counts.map((c) => [String(c._id), c]));
    res.json({
      customers: customers.map((c) => ({
        id: c._id, name: c.name, email: c.email, mobile: c.mobile, isActive: c.isActive,
        createdAt: c.createdAt, lastLoginAt: c.lastLoginAt,
        bookings: byId.get(String(c._id))?.bookings || 0, lastBookingAt: byId.get(String(c._id))?.lastBookingAt || null
      })),
      total, page, pages: Math.max(1, Math.ceil(total / limit))
    });
  } catch (err) {
    sendError(res, err, 'Could not load customers.');
  }
});

router.get('/customers/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Customer not found.' });
    const customer = await Customer.findById(req.params.id).lean();
    if (!customer) return res.status(404).json({ message: 'Customer not found.' });
    const [addresses, bookings, activeSessions] = await Promise.all([
      Address.find({ customerId: customer._id }).lean(),
      Booking.find({ customerId: customer._id }).sort({ createdAt: -1 }).limit(50)
        .select('bookingId service model brand status slot preferredDate preferredTime price createdAt').lean(),
      Session.countDocuments({ customerId: customer._id, expiresAt: { $gt: new Date() } })
    ]);
    res.json({
      customer: {
        id: customer._id, name: customer.name, email: customer.email, mobile: customer.mobile, isActive: customer.isActive,
        emailVerified: customer.emailVerified, createdAt: customer.createdAt, lastLoginAt: customer.lastLoginAt, activeSessions
      },
      addresses,
      bookings: bookings.map((b) => ({ ...b, displayStatus: groupOf(b.status) }))
    });
  } catch (err) {
    sendError(res, err, 'Could not load the customer.');
  }
});

router.patch('/customers/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Customer not found.' });
    if (typeof req.body?.isActive !== 'boolean') return res.status(400).json({ message: 'isActive (true/false) is required.' });
    const customer = await Customer.findByIdAndUpdate(req.params.id, { $set: { isActive: req.body.isActive } }, { returnDocument: 'after' });
    if (!customer) return res.status(404).json({ message: 'Customer not found.' });
    if (!customer.isActive) await Session.deleteMany({ customerId: customer._id }); // force sign-out
    res.json({ message: customer.isActive ? 'Customer re-activated.' : 'Customer deactivated and signed out.', customer: customer.toPublic() });
  } catch (err) {
    sendError(res, err, 'Could not update the customer.');
  }
});

// ----------------------------------------------------------------- BOOKING ACTIONS
router.get('/bookings/:bookingId', async (req, res) => {
  const booking = await Booking.findOne({ bookingId: String(req.params.bookingId).slice(0, 40) }).lean();
  if (!booking) return res.status(404).json({ message: 'Booking not found.' });
  res.json({ booking: { ...booking, displayStatus: groupOf(booking.status) }, allowedActions: allowedActions(booking) });
});

const allowedActions = (booking) =>
  Object.entries(ADMIN_ACTIONS)
    .filter(([name, def]) => def.from.includes(groupOf(booking.status)) && (name !== 'reschedule' || booking.slot?.date))
    .map(([name]) => name);

router.post('/bookings/:bookingId/actions', async (req, res) => {
  try {
    const booking = await Booking.findOne({ bookingId: String(req.params.bookingId).slice(0, 40) });
    if (!booking) return res.status(404).json({ message: 'Booking not found.' });
    const { action, reason, date, startTime } = req.body || {};
    if (action === 'reschedule' && !booking.slot?.date) {
      return res.status(409).json({ message: 'This legacy booking has no reserved slot to reschedule. Update its date with the status editor instead.' });
    }
    const updated = await applyAdminAction(booking, {
      action, reason, date, startTime, adminName: req.admin?.username || 'Admin'
    });
    const done = { approve: 'approved', reject: 'rejected', start: 'marked in progress', complete: 'marked completed', cancel: 'cancelled', reschedule: 'rescheduled' };
    res.json({ message: `Booking ${done[action]}.`, booking: { ...updated.toObject(), displayStatus: groupOf(updated.status) }, allowedActions: allowedActions(updated) });
  } catch (err) {
    sendError(res, err, 'Could not update the booking.');
  }
});

// ----------------------------------------------------------------- AVAILABILITY
router.get('/availability', async (req, res) => {
  const config = await getAvailabilityConfig();
  res.json({ config, slotGrid: generateSlotGrid(config) });
});

router.put('/availability', async (req, res) => {
  try {
    const b = req.body || {};
    const errors = [];
    const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
    const update = {};
    if (b.openTime !== undefined) hhmm.test(b.openTime) ? (update['availability.openTime'] = b.openTime) : errors.push('Opening time must be HH:MM.');
    if (b.closeTime !== undefined) hhmm.test(b.closeTime) ? (update['availability.closeTime'] = b.closeTime) : errors.push('Closing time must be HH:MM.');
    const num = (key, min, max, label) => {
      if (b[key] === undefined) return;
      const v = Number(b[key]);
      Number.isInteger(v) && v >= min && v <= max ? (update[`availability.${key}`] = v) : errors.push(`${label} must be between ${min} and ${max}.`);
    };
    num('slotMinutes', 30, 480, 'Slot length');
    num('capacityPerSlot', 0, 100, 'Capacity per slot');
    num('bookingWindowDays', 1, 180, 'Booking window');
    num('minLeadMinutes', 0, 2880, 'Minimum notice');
    num('customerCancelCutoffMinutes', 0, 2880, 'Cancellation cut-off');
    if (b.closedWeekdays !== undefined) {
      Array.isArray(b.closedWeekdays) && b.closedWeekdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        ? (update['availability.closedWeekdays'] = [...new Set(b.closedWeekdays)])
        : errors.push('Closed weekdays must be numbers 0-6.');
    }
    if (b.closedDates !== undefined) {
      Array.isArray(b.closedDates) && b.closedDates.every(isValidDateString)
        ? (update['availability.closedDates'] = [...new Set(b.closedDates)].sort())
        : errors.push('Closed dates must be YYYY-MM-DD.');
    }
    const current = await getAvailabilityConfig();
    const open = update['availability.openTime'] || current.openTime;
    const close = update['availability.closeTime'] || current.closeTime;
    const len = update['availability.slotMinutes'] || current.slotMinutes;
    const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    if (mins(close) - mins(open) < len) errors.push('Business hours must fit at least one slot.');
    if (errors.length) return res.status(400).json({ message: errors[0], errors });

    await Settings.findOneAndUpdate({}, { $set: update }, { upsert: true, returnDocument: 'after' });
    const config = await getAvailabilityConfig();
    res.json({ message: 'Availability updated.', config, slotGrid: generateSlotGrid(config) });
  } catch (err) {
    sendError(res, err, 'Could not update availability.');
  }
});

router.get('/availability/slots', async (req, res) => {
  if (!isValidDateString(req.query.date)) return res.status(400).json({ message: 'Valid date (YYYY-MM-DD) required.' });
  const day = await getDayAvailability(req.query.date);
  const docs = await TimeSlot.find({ date: req.query.date }).lean();
  const byStart = new Map(docs.map((d) => [d.startTime, d]));
  res.json({
    ...day,
    slots: day.slots.map((s) => ({ ...s, isBlocked: !!byStart.get(s.startTime)?.isBlocked, capacityOverridden: !!byStart.get(s.startTime)?.capacityOverridden, note: byStart.get(s.startTime)?.note || '' }))
  });
});

router.put('/availability/slots', async (req, res) => {
  try {
    const { date, startTime, isBlocked, capacity, note, resetCapacity } = req.body || {};
    if (!isValidDateString(date)) return res.status(400).json({ message: 'Valid date required.' });
    const config = await getAvailabilityConfig();
    const gridSlot = generateSlotGrid(config).find((s) => s.startTime === startTime);
    if (!gridSlot) return res.status(400).json({ message: 'That time is not a slot under current business hours.' });

    const set = {};
    if (typeof isBlocked === 'boolean') set.isBlocked = isBlocked;
    if (resetCapacity === true) {
      set.capacity = config.capacityPerSlot;
      set.capacityOverridden = false;
    } else if (capacity !== undefined) {
      const c = Number(capacity);
      if (!Number.isInteger(c) || c < 0 || c > 100) return res.status(400).json({ message: 'Capacity must be 0-100.' });
      set.capacity = c;
      set.capacityOverridden = true;
    }
    if (note !== undefined) set.note = String(note).slice(0, 200);
    if (!Object.keys(set).length) return res.status(400).json({ message: 'Nothing to update.' });

    const doc = await TimeSlot.findOneAndUpdate(
      { date, startTime },
      { $set: set, $setOnInsert: { endTime: gridSlot.endTime, bookedCount: 0, ...(set.capacity === undefined ? { capacity: config.capacityPerSlot } : {}) } },
      { upsert: true, returnDocument: 'after' }
    );
    res.json({
      message: 'Slot updated.',
      slot: doc,
      warning: doc.capacityOverridden && doc.bookedCount > doc.capacity ? `This slot already has ${doc.bookedCount} bookings; existing bookings are kept.` : undefined
    });
  } catch (err) {
    sendError(res, err, 'Could not update the slot.');
  }
});

// ----------------------------------------------------------------- MONITORING (System Health)
// Customer email delivery log (what was sent to whom and the mail server's answer)
router.get('/email-logs', async (req, res) => {
  try {
    const since = new Date(Date.now() - 86400000);
    const [items, counts] = await Promise.all([
      EmailLog.find({}).sort({ createdAt: -1 }).limit(100).lean(),
      EmailLog.aggregate([{ $match: { createdAt: { $gt: since } } }, { $group: { _id: '$status', n: { $sum: 1 } } }])
    ]);
    res.json({
      configured: isEmailConfigured(),
      last24h: Object.fromEntries(counts.map((c) => [c._id, c.n])),
      items: items.map((e) => ({ id: e._id, type: e.type, to: e.to, subject: e.subject, bookingId: e.bookingId, status: e.status, attempts: e.attempts, error: e.error, createdAt: e.createdAt, sentAt: e.sentAt }))
    });
  } catch (err) { res.status(500).json({ message: 'Could not load the email log.' }); }
});

router.get('/monitoring', async (req, res) => {
  try {
    const showResolved = req.query.resolved === '1';
    const since24h = new Date(Date.now() - 24 * 60 * 60000);
    const [health, issues, open, last24h] = await Promise.all([
      healthSnapshot(),
      ErrorEvent.find(showResolved ? {} : { resolved: false }).sort({ lastSeen: -1 }).limit(100).lean(),
      ErrorEvent.countDocuments({ resolved: false }),
      ErrorEvent.countDocuments({ lastSeen: { $gte: since24h } })
    ]);
    res.json({
      health,
      integrations: {
        sentry: sentryEnabled(),
        alertEmail: !!(process.env.ALERT_EMAIL || '').trim(),
        smtp: isEmailConfigured()
      },
      summary: { openIssues: open, issuesSeenLast24h: last24h },
      issues: issues.map((e) => ({
        id: e._id, source: e.source, message: e.message, stack: e.stack, method: e.method, path: e.path, status: e.status,
        url: e.url, userAgent: e.userAgent, count: e.count, firstSeen: e.firstSeen, lastSeen: e.lastSeen,
        resolved: e.resolved, lastAlertStatus: e.lastAlertStatus
      }))
    });
  } catch (err) {
    sendError(res, err, 'Could not load system health.');
  }
});

router.post('/monitoring/errors/resolve-all', async (req, res) => {
  const r = await ErrorEvent.updateMany({ resolved: false }, { $set: { resolved: true, resolvedAt: new Date() } });
  res.json({ message: `${r.modifiedCount} issue(s) marked as resolved.` });
});

router.post('/monitoring/errors/:id/resolve', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Issue not found.' });
  const resolved = req.body?.resolved !== false;
  const doc = await ErrorEvent.findByIdAndUpdate(req.params.id, { $set: { resolved, resolvedAt: resolved ? new Date() : null } }, { returnDocument: 'after' });
  if (!doc) return res.status(404).json({ message: 'Issue not found.' });
  res.json({ message: resolved ? 'Marked as resolved. You will be alerted if it happens again.' : 'Re-opened.' });
});

export default router;
