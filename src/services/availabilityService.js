// Appointment slot generation, availability and atomic reservation.
//
// The business operates in India (Asia/Kolkata, UTC+05:30, no DST), so all slot dates/times are
// business-local and converted with a fixed offset - independent of the server's own timezone.
import Settings from '../models/Settings.js';
import TimeSlot from '../models/TimeSlot.js';

const IST_OFFSET_MIN = 330;

export const DEFAULT_AVAILABILITY = {
  openTime: '09:00',
  closeTime: '21:00',
  slotMinutes: 120,
  capacityPerSlot: 3,
  closedWeekdays: [],
  closedDates: [],
  bookingWindowDays: 30,
  minLeadMinutes: 60,
  customerCancelCutoffMinutes: 120
};

export async function getAvailabilityConfig() {
  const settings = await Settings.findOne().lean();
  return { ...DEFAULT_AVAILABILITY, ...(settings?.availability || {}) };
}

const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const toHHMM = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
const to12h = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${String(((h + 11) % 12) + 1).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
};
export const slotLabel = (start, end) => `${to12h(start)} - ${to12h(end)}`;

// Current business-local date (YYYY-MM-DD) and minutes since local midnight
export function nowLocal(now = new Date()) {
  const local = new Date(now.getTime() + IST_OFFSET_MIN * 60000);
  return {
    date: local.toISOString().slice(0, 10),
    minutes: local.getUTCHours() * 60 + local.getUTCMinutes()
  };
}

// Absolute instant (Date) for a business-local date + HH:MM
export function slotInstant(date, hhmm) {
  const [y, mo, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d, 0, 0) + (toMinutes(hhmm) - IST_OFFSET_MIN) * 60000);
}

export const isValidDateString = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

const addDays = (date, n) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

// The slot grid for a date according to business hours
export function generateSlotGrid(config) {
  const slots = [];
  const open = toMinutes(config.openTime);
  const close = toMinutes(config.closeTime);
  for (let t = open; t + config.slotMinutes <= close; t += config.slotMinutes) {
    slots.push({ startTime: toHHMM(t), endTime: toHHMM(t + config.slotMinutes) });
  }
  return slots;
}

// Why a whole date can't be booked (or null when it can)
export function dateClosedReason(date, config, now = new Date()) {
  if (!isValidDateString(date)) return 'Invalid date';
  const today = nowLocal(now).date;
  if (date < today) return 'Date is in the past';
  if (date > addDays(today, config.bookingWindowDays)) return `Bookings open up to ${config.bookingWindowDays} days ahead`;
  if ((config.closedDates || []).includes(date)) return 'Closed on this date';
  if ((config.closedWeekdays || []).includes(weekday(date))) return 'Closed on this day of the week';
  return null;
}

// Full availability for one date: grid merged with stored counters / admin overrides
export async function getDayAvailability(date, { config, now = new Date() } = {}) {
  config = config || (await getAvailabilityConfig());
  const closedReason = dateClosedReason(date, config, now);
  const grid = generateSlotGrid(config);
  const stored = closedReason === 'Invalid date' ? [] : await TimeSlot.find({ date }).lean();
  const byStart = new Map(stored.map((s) => [s.startTime, s]));
  const local = nowLocal(now);

  const slots = grid.map(({ startTime, endTime }) => {
    const doc = byStart.get(startTime);
    const capacity = doc?.capacityOverridden ? doc.capacity : config.capacityPerSlot;
    const booked = doc?.bookedCount || 0;
    let reason = closedReason;
    if (!reason && doc?.isBlocked) reason = 'Blocked';
    if (!reason && date === local.date && toMinutes(startTime) < local.minutes + config.minLeadMinutes) reason = 'Too soon';
    if (!reason && booked >= capacity) reason = 'Fully booked';
    return {
      startTime,
      endTime,
      label: slotLabel(startTime, endTime),
      capacity,
      booked,
      remaining: Math.max(0, capacity - booked),
      available: !reason,
      reason: reason || null
    };
  });

  return { date, closedReason, slots };
}

// Availability summary for a range of dates (calendar view)
export async function getCalendar(fromDate, days, { now = new Date() } = {}) {
  const config = await getAvailabilityConfig();
  const out = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(fromDate, i);
    const day = await getDayAvailability(date, { config, now });
    const availableSlots = day.slots.filter((s) => s.available).length;
    out.push({ date, availableSlots, closedReason: day.closedReason, isAvailable: availableSlots > 0 });
  }
  return { from: fromDate, days, timezone: 'Asia/Kolkata', dates: out };
}

/**
 * Atomically reserve one place in a slot. Returns the slot info, or throws an error with
 * `status` set (409 when full/unavailable). Concurrency safety comes from a single conditional
 * update: the increment only matches while bookedCount < capacity and the slot isn't blocked.
 */
export async function reserveSlot(date, startTime, { now = new Date() } = {}) {
  const config = await getAvailabilityConfig();
  const day = await getDayAvailability(date, { config, now });
  const slot = day.slots.find((s) => s.startTime === startTime);
  if (!slot) throw Object.assign(new Error('Selected time slot does not exist.'), { status: 400 });
  if (!slot.available) {
    throw Object.assign(new Error(`Selected time slot is unavailable (${slot.reason}). Please choose another slot.`), { status: 409, code: 'SLOT_UNAVAILABLE' });
  }

  // Ensure the counter document exists (unique index makes concurrent upserts safe)
  try {
    await TimeSlot.updateOne(
      { date, startTime },
      { $setOnInsert: { endTime: slot.endTime, capacity: config.capacityPerSlot, bookedCount: 0 } },
      { upsert: true }
    );
  } catch (e) {
    if (e.code !== 11000) throw e; // a concurrent request created it first - fine
  }

  const capacity = slot.capacity;
  const updated = await TimeSlot.findOneAndUpdate(
    { date, startTime, isBlocked: false, bookedCount: { $lt: capacity } },
    { $inc: { bookedCount: 1 } },
    { returnDocument: 'after' }
  );
  if (!updated) {
    throw Object.assign(new Error('That time slot was just booked by someone else. Please choose another slot.'), { status: 409, code: 'SLOT_FULL' });
  }
  return { date, startTime, endTime: slot.endTime, label: slot.label };
}

export async function releaseSlot(date, startTime) {
  if (!date || !startTime) return;
  await TimeSlot.updateOne({ date, startTime, bookedCount: { $gt: 0 } }, { $inc: { bookedCount: -1 } });
}
