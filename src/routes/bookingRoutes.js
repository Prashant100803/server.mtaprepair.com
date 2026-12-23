import express from 'express';
import Booking from '../models/Booking.js';
import { protectAdmin } from '../middleware/auth.js';
import { requireCustomer, requireCsrf } from '../middleware/customerAuth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { statusFilter, canTransition, groupOf, holdsSlot } from '../services/bookingStatus.js';
import { createCustomerBooking, customerBookingView } from '../services/bookingService.js';
import { getAvailabilityConfig, releaseSlot } from '../services/availabilityService.js';
import { notify } from '../services/notificationService.js';
import { emitToCustomer } from '../services/realtime.js';
import { requireVerifiedEmail } from '../services/emailVerification.js';

const router = express.Router();

// CREATE Booking - customers must be signed in (session cookie + CSRF token). Price, availability
// and slot reservation are all decided server-side; see services/bookingService.js.
router.post('/', requireCustomer, requireCsrf, requireVerifiedEmail, rateLimit({ name: 'book', max: 15, windowMs: 60 * 60000, key: (r) => r.customer.id }), async (req, res) => {
  try {
    const { booking, duplicate } = await createCustomerBooking(req.customer, req.body || {}, { ip: req.ip });
    res.status(duplicate ? 200 : 201).json({
      duplicate,
      message: duplicate ? 'This booking was already placed.' : 'Booking placed successfully!',
      booking: customerBookingView(booking, await getAvailabilityConfig())
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message, code: err.code, errors: err.errors });
    console.error('Booking creation error:', err);
    res.status(500).json({ message: 'Could not place your booking. Please try again.' });
  }
});

// ADMIN: Get Dashboard Stats Overview
router.get('/stats/overview', protectAdmin, async (req, res) => {
  try {
    const total = await Booking.countDocuments();
    const [pending, confirmed, inProgress, completed, cancelled, rejected] = await Promise.all(
      ['Pending', 'Confirmed', 'In Progress', 'Completed', 'Cancelled', 'Rejected'].map((s) =>
        Booking.countDocuments(statusFilter(s))
      )
    );

    // Calculate revenue
    const revenueAggregation = await Booking.aggregate([
      { $match: statusFilter('Completed') },
      { $group: { _id: null, totalRevenue: { $sum: '$price' } } }
    ]);
    const totalRevenue = revenueAggregation.length > 0 ? revenueAggregation[0].totalRevenue : 0;

    // Recent 5 bookings
    const recentBookings = await Booking.find().sort({ createdAt: -1 }).limit(5);

    res.json({
      total,
      pending,
      rejected,
      confirmed,
      inProgress,
      completed,
      cancelled,
      totalRevenue,
      recentBookings
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ADMIN: Get all bookings (with search, filter, pagination)
router.get('/', protectAdmin, async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    let { search } = req.query;
    const filter = {};

    if (status && status !== 'All') {
      Object.assign(filter, statusFilter(status));
    }

    if (search) {
      // Escape regex metacharacters so input like "(" doesn't throw an invalid-regex 500
      search = String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { bookingId: { $regex: search, $options: 'i' } },
        { customerName: { $regex: search, $options: 'i' } },
        { mobile: { $regex: search, $options: 'i' } },
        { 'model.name': { $regex: search, $options: 'i' } },
        { 'brand.name': { $regex: search, $options: 'i' } }
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);
    const total = await Booking.countDocuments(filter);
    const bookings = await Booking.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(limit));

    res.json({
      bookings,
      total,
      page: Number(page),
      pages: Math.ceil(total / Number(limit))
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ADMIN: Update booking status & notes
router.put('/:id', protectAdmin, async (req, res) => {
  try {
    const { status, technicianNotes, price } = req.body;
    const booking = await Booking.findById(req.params.id);

    if (!booking) {
      return res.status(404).json({ message: 'Booking not found' });
    }

    const previousStatus = booking.status;
    if (status && status !== previousStatus) {
      if (!canTransition(previousStatus, status)) {
        return res.status(409).json({
          message: `Can't change a ${groupOf(previousStatus)} booking to ${groupOf(status)}.`
        });
      }
      booking.status = status;
      booking.statusHistory.push({
        status, title: `Status changed to ${status}`, description: 'Updated by admin',
        updatedBy: req.admin?.username || 'Admin', role: 'Admin', timestamp: new Date()
      });
      if (groupOf(status) === 'Cancelled') {
        booking.cancellation = { reason: 'Cancelled by Mtap', by: 'Admin', at: new Date() };
      }
    }
    if (technicianNotes !== undefined) booking.technicianNotes = String(technicianNotes).slice(0, 2000);
    if (price !== undefined) {
      const p = Number(price);
      if (!Number.isFinite(p) || p < 0) return res.status(400).json({ message: 'Price must be a positive number.' });
      booking.price = p;
    }

    await booking.save();

    // Keep slot counters and the customer's dashboard in sync with admin status edits
    if (status && status !== previousStatus) {
      if (holdsSlot(previousStatus) && !holdsSlot(status)) await releaseSlot(booking.slot?.date, booking.slot?.startTime);
      if (booking.customerId) {
        const type = { Confirmed: 'booking_approved', 'In Progress': 'booking_in_progress', Completed: 'service_completed', Cancelled: 'booking_cancelled', Rejected: 'booking_rejected' }[groupOf(status)];
        if (type && groupOf(previousStatus) !== groupOf(status)) {
          notify(type, { customerId: booking.customerId, booking, extra: { by: 'Admin', reason: 'Updated by Mtap' } });
        }
        emitToCustomer(booking.customerId, 'customer:booking-updated', { bookingId: booking.bookingId, status: groupOf(booking.status) });
      }
    }
    res.json(booking);
  } catch (error) {
    if (error.name === 'ValidationError') return res.status(400).json({ message: error.message });
    res.status(500).json({ message: 'Could not update the booking.' });
  }
});

// ADMIN: Delete booking
router.delete('/:id', protectAdmin, async (req, res) => {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found' });
    }

    await booking.deleteOne();
    if (holdsSlot(booking.status)) await releaseSlot(booking.slot?.date, booking.slot?.startTime);
    res.json({ message: 'Booking deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
