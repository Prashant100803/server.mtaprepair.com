// Public appointment availability (no personal data).
import express from 'express';
import { rateLimit } from '../middleware/rateLimit.js';
import { getCalendar, getDayAvailability, isValidDateString, nowLocal, getAvailabilityConfig } from '../services/availabilityService.js';

const router = express.Router();
router.use(rateLimit({ name: 'availability', max: 240, windowMs: 60 * 1000 }));

router.get('/calendar', async (req, res) => {
  try {
    const today = nowLocal().date;
    const from = isValidDateString(req.query.from) && req.query.from >= today ? req.query.from : today;
    const config = await getAvailabilityConfig();
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 35, 1), Math.min(62, config.bookingWindowDays + 1));
    res.json(await getCalendar(from, days));
  } catch (err) {
    console.error('Calendar error:', err);
    res.status(500).json({ message: 'Could not load availability.' });
  }
});

router.get('/day', async (req, res) => {
  try {
    if (!isValidDateString(req.query.date)) return res.status(400).json({ message: 'Please provide a valid date (YYYY-MM-DD).' });
    const day = await getDayAvailability(req.query.date);
    // Customers only need availability, not exact booking counts
    res.json({
      date: day.date,
      closedReason: day.closedReason,
      slots: day.slots.map(({ startTime, endTime, label, available, reason, remaining }) => ({
        startTime, endTime, label, available, reason, fewLeft: available && remaining <= 1
      }))
    });
  } catch (err) {
    console.error('Day availability error:', err);
    res.status(500).json({ message: 'Could not load time slots.' });
  }
});

export default router;
