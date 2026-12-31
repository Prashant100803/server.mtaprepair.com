// Customer booking lifecycle: create (idempotent, server-priced, slot-reserved), cancel, reschedule,
// admin actions. Every state change is a conditional update on the current status, so two
// concurrent requests can never both succeed (e.g. double cancel releasing a slot twice).
import crypto from 'crypto';
import mongoose from 'mongoose';
import Booking from '../models/Booking.js';
import Address from '../models/Address.js';
import { computeQuote } from './pricingService.js';
import { reserveSlot, releaseSlot, getAvailabilityConfig, slotInstant, slotLabel } from './availabilityService.js';
import {
  STATUS_GROUPS, groupOf, ADMIN_ACTIONS, CUSTOMER_MODIFIABLE_GROUPS, holdsSlot
} from './bookingStatus.js';
import { notify } from './notificationService.js';
import { emitToAdmins, emitToCustomer } from './realtime.js';
import { isValidEmail, isValidCustomerName, isValidIndianMobile } from '../middleware/validation.js';

const httpError = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const statusesIn = (groups) => groups.flatMap((g) => STATUS_GROUPS[g]);

const BOOKING_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion
async function generateBookingId() {
  for (let i = 0; i < 10; i++) {
    const rand = Array.from(crypto.randomBytes(6), (b) => BOOKING_ID_ALPHABET[b % BOOKING_ID_ALPHABET.length]).join('');
    const id = `MTAP-${new Date().getFullYear()}-${rand}`;
    if (!(await Booking.exists({ bookingId: id }))) return id;
  }
  throw new Error('Could not generate a unique booking reference');
}

const formatDate = (date) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// Only accept media that our own upload endpoint produced (blocks arbitrary / javascript: URLs)
const safeUploadPath = (v) => (typeof v === 'string' && /^\/uploads\/[A-Za-z0-9._-]+$/.test(v) ? v : '');

// ------------------------------------------------------------------ serialisation
export function customerBookingView(b, config) {
  const group = groupOf(b.status);
  const cutoff = (config?.customerCancelCutoffMinutes ?? 120) * 60000;
  const startsAt = b.slot?.date && b.slot?.startTime ? slotInstant(b.slot.date, b.slot.startTime) : null;
  const beforeCutoff = startsAt ? startsAt.getTime() - Date.now() > cutoff : false;
  const modifiable = CUSTOMER_MODIFIABLE_GROUPS.includes(group);

  return {
    bookingId: b.bookingId,
    status: group,
    detailedStatus: b.status,
    service: { id: b.service?.id, name: b.service?.name },
    brand: { id: b.brand?.id, name: b.brand?.name },
    model: { id: b.model?.id, name: b.model?.name, image: b.model?.image || '' },
    serviceType: b.serviceType,
    slot: b.slot?.date ? { ...b.slot, label: slotLabel(b.slot.startTime, b.slot.endTime) } : null,
    startsAt,
    preferredDate: b.preferredDate,
    preferredTime: b.preferredTime,
    price: b.price,
    warranty: b.warranty,
    contact: { name: b.customerName, email: b.email, mobile: b.mobile },
    address: b.serviceType === 'Doorstep Repair' ? {
      fullAddress: b.address, area: b.area, landmark: b.location?.landmark || b.addressDetails?.landmark || '',
      city: b.location?.city || '', state: b.location?.state || '', pincode: b.location?.pincode || b.pincode || '',
      instructions: b.location?.instructions || ''
    } : null,
    problemDescription: b.problemDescription || '',
    technician: b.technician?.name ? { name: b.technician.name } : null,
    serviceOtp: modifiable || group === 'In Progress' ? b.serviceOtp?.code : undefined,
    cancellation: b.cancellation?.at ? b.cancellation : null,
    rejection: b.rejection?.at ? b.rejection : null,
    timeline: (b.statusHistory || []).map((h) => ({
      status: groupOf(h.status), title: h.title || h.status, description: h.description, by: h.role, at: h.timestamp
    })),
    canCancel: modifiable && beforeCutoff,
    canReschedule: modifiable && beforeCutoff,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt
  };
}

// ------------------------------------------------------------------ create
export function validateBookingRequest(body) {
  const errors = {};
  const key = String(body.idempotencyKey || '');
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) errors.idempotencyKey = 'Missing or invalid request key. Please refresh and try again.';
  if (!mongoose.isValidObjectId(body.modelId)) errors.modelId = 'Please select your device model.';
  if (!mongoose.isValidObjectId(body.serviceId)) errors.serviceId = 'Please select a repair service.';
  if (!['Doorstep Repair', 'Service Centre Visit'].includes(body.serviceType)) errors.serviceType = 'Please choose doorstep repair or service centre visit.';

  const c = body.contact || {};
  if (!isValidCustomerName(c.name)) errors['contact.name'] = 'Please enter a valid full name.';
  if (!isValidEmail(c.email)) errors['contact.email'] = 'Please enter a valid email address.';
  if (!isValidIndianMobile(String(c.mobile || '').trim())) errors['contact.mobile'] = 'Please enter a valid 10-digit mobile number.';

  if (body.serviceType === 'Doorstep Repair') {
    const l = body.location || {};
    if (str(l.fullAddress, 300).length < 5) errors['location.fullAddress'] = 'Please enter your complete address.';
    if (str(l.city, 60).length < 2) errors['location.city'] = 'Please enter your city.';
    if (str(l.state, 60).length < 2) errors['location.state'] = 'Please enter your state.';
    if (!/^[1-9]\d{5}$/.test(String(l.pincode || '').trim())) errors['location.pincode'] = 'Please enter a valid 6-digit PIN code.';
  }

  const s = body.slot || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || '')) || !/^\d{2}:\d{2}$/.test(String(s.startTime || ''))) {
    errors.slot = 'Please choose a date and time slot.';
  }
  return errors;
}

export async function createCustomerBooking(customer, body, { ip } = {}) {
  const errors = validateBookingRequest(body);
  if (Object.keys(errors).length) throw httpError(400, Object.values(errors)[0], { errors });

  const idempotencyKey = body.idempotencyKey;
  const existing = await Booking.findOne({ customerId: customer._id, idempotencyKey });
  if (existing) return { booking: existing, duplicate: true };

  const quote = await computeQuote(body.modelId, body.serviceId); // server-side price
  const doorstep = body.serviceType === 'Doorstep Repair';
  const l = body.location || {};
  const coords = l.coordinates && Number.isFinite(Number(l.coordinates.latitude)) && Number.isFinite(Number(l.coordinates.longitude))
    ? { latitude: Number(l.coordinates.latitude), longitude: Number(l.coordinates.longitude) }
    : undefined;

  const slot = await reserveSlot(body.slot.date, body.slot.startTime); // atomic, may throw 409

  try {
    const bookingId = await generateBookingId();
    const booking = await Booking.create({
      bookingId,
      customerId: customer._id,
      idempotencyKey,
      customerName: str(body.contact.name, 70),
      mobile: String(body.contact.mobile).trim(),
      email: str(body.contact.email, 254).toLowerCase(),
      address: doorstep ? str(l.fullAddress, 300) : 'Service Centre Visit',
      area: doorstep ? (str(l.area, 120) || str(l.city, 60)) : 'Service Centre',
      pincode: doorstep ? String(l.pincode).trim() : undefined,
      addressDetails: doorstep ? { landmark: str(l.landmark, 120), formattedAddress: str(l.fullAddress, 300) } : undefined,
      customerCoordinates: coords,
      location: doorstep ? {
        landmark: str(l.landmark, 120), city: str(l.city, 60), state: str(l.state, 60),
        pincode: String(l.pincode).trim(), instructions: str(l.instructions, 500)
      } : { instructions: str(l.instructions, 500) },
      preferredDate: formatDate(slot.date),
      preferredTime: slot.label,
      slot: { date: slot.date, startTime: slot.startTime, endTime: slot.endTime },
      serviceType: body.serviceType,
      brand: { id: quote.brand.id, name: quote.brand.name, slug: quote.brand.slug, logo: quote.brand.logo },
      model: { id: quote.model.id, name: quote.model.name, image: quote.model.image },
      service: { id: quote.service.id, name: quote.service.name },
      price: quote.price,
      warranty: quote.warranty,
      priceBreakdown: { source: quote.source, serviceBasePrice: quote.serviceBasePrice, computedAt: new Date() },
      problemDescription: str(body.problemDescription, 1000),
      devicePhoto: safeUploadPath(body.devicePhoto),
      deviceVideo: safeUploadPath(body.deviceVideo),
      status: 'Booking Received',
      statusHistory: [{
        status: 'Booking Received', title: 'Booking Received',
        description: `Booking placed for ${formatDate(slot.date)}, ${slot.label}.`,
        updatedBy: customer.name, role: 'Customer', timestamp: new Date()
      }]
    });

    if (doorstep && body.saveAddress) {
      const count = await Address.countDocuments({ customerId: customer._id });
      if (count < 10) {
        await Address.create({
          customerId: customer._id, label: str(l.label, 30) || 'Home', fullAddress: str(l.fullAddress, 300),
          landmark: str(l.landmark, 120), area: str(l.area, 120), city: str(l.city, 60), state: str(l.state, 60),
          pincode: String(l.pincode).trim(), coordinates: coords || {}, isDefault: count === 0
        }).catch((e) => console.warn('Save address failed:', e.message));
      }
    }

    notify('booking_received', { customerId: customer._id, booking });
    emitToAdmins('admin:new-booking', {
      bookingId: booking.bookingId, customerName: booking.customerName, service: booking.service?.name,
      device: `${booking.brand?.name} ${booking.model?.name}`, coordinates: booking.customerCoordinates, timestamp: new Date()
    });
    return { booking, duplicate: false };
  } catch (err) {
    await releaseSlot(slot.date, slot.startTime); // compensate the reservation
    if (err.code === 11000 && err.keyPattern?.idempotencyKey) {
      const dup = await Booking.findOne({ customerId: customer._id, idempotencyKey });
      if (dup) return { booking: dup, duplicate: true };
    }
    throw err;
  }
}

// ------------------------------------------------------------------ cancel / reschedule
function historyEntry(status, title, description, updatedBy, role) {
  return { status, title, description, updatedBy, role, timestamp: new Date() };
}

const pushBookingUpdate = (booking) => {
  if (booking.customerId) {
    emitToCustomer(booking.customerId, 'customer:booking-updated', { bookingId: booking.bookingId, status: groupOf(booking.status) });
  }
  emitToAdmins('admin:booking-updated', { bookingId: booking.bookingId, status: booking.status });
};

export async function cancelBooking(booking, { by, actorName, reason, enforceCutoff }) {
  const group = groupOf(booking.status);
  const allowedGroups = by === 'Customer' ? CUSTOMER_MODIFIABLE_GROUPS : ADMIN_ACTIONS.cancel.from;
  if (!allowedGroups.includes(group)) throw httpError(409, `A ${group.toLowerCase()} booking can't be cancelled.`);

  if (enforceCutoff && booking.slot?.date) {
    const config = await getAvailabilityConfig();
    const startsAt = slotInstant(booking.slot.date, booking.slot.startTime);
    if (startsAt.getTime() - Date.now() <= config.customerCancelCutoffMinutes * 60000) {
      throw httpError(409, `Bookings can only be cancelled online up to ${Math.round(config.customerCancelCutoffMinutes / 60)} hours before the appointment. Please contact support.`);
    }
  }

  const cleanReason = str(reason, 300) || (by === 'Customer' ? 'Cancelled by customer' : '');
  if (by === 'Admin' && !cleanReason) throw httpError(400, 'Please provide a cancellation reason.');

  const updated = await Booking.findOneAndUpdate(
    { _id: booking._id, status: { $in: statusesIn(allowedGroups) } },
    {
      $set: { status: 'Cancelled', cancellation: { reason: cleanReason, by, at: new Date() } },
      $push: { statusHistory: historyEntry('Cancelled', 'Booking Cancelled', `Cancelled by ${by.toLowerCase()}: ${cleanReason}`, actorName, by) }
    },
    { returnDocument: 'after' }
  );
  if (!updated) throw httpError(409, 'This booking was updated by someone else. Please refresh and try again.');

  if (holdsSlot(booking.status)) await releaseSlot(booking.slot?.date, booking.slot?.startTime);
  notify('booking_cancelled', { customerId: updated.customerId, booking: updated, extra: { reason: cleanReason, by } });
  pushBookingUpdate(updated);
  return updated;
}

export async function rescheduleBooking(booking, { by, actorName, date, startTime, reason, enforceCutoff }) {
  const group = groupOf(booking.status);
  const allowedGroups = by === 'Customer' ? CUSTOMER_MODIFIABLE_GROUPS : ADMIN_ACTIONS.reschedule.from;
  if (!allowedGroups.includes(group)) throw httpError(409, `A ${group.toLowerCase()} booking can't be rescheduled.`);
  if (booking.slot?.date === date && booking.slot?.startTime === startTime) throw httpError(400, 'Please choose a different date or time.');

  if (enforceCutoff && booking.slot?.date) {
    const config = await getAvailabilityConfig();
    if (slotInstant(booking.slot.date, booking.slot.startTime).getTime() - Date.now() <= config.customerCancelCutoffMinutes * 60000) {
      throw httpError(409, 'This appointment is too close to reschedule online. Please contact support.');
    }
  }

  const newSlot = await reserveSlot(date, startTime); // atomic; throws 409 if unavailable
  // Customer reschedules need re-approval; admin reschedules keep the current status
  const newStatus = by === 'Customer' && group === 'Confirmed' ? 'Booking Received' : booking.status;

  const updated = await Booking.findOneAndUpdate(
    {
      _id: booking._id,
      status: { $in: statusesIn(allowedGroups) },
      'slot.date': booking.slot?.date ?? null,
      'slot.startTime': booking.slot?.startTime ?? null
    },
    {
      $set: {
        status: newStatus,
        slot: { date: newSlot.date, startTime: newSlot.startTime, endTime: newSlot.endTime },
        preferredDate: formatDate(newSlot.date),
        preferredTime: newSlot.label
      },
      $push: {
        rescheduleHistory: {
          from: { date: booking.slot?.date, startTime: booking.slot?.startTime },
          to: { date: newSlot.date, startTime: newSlot.startTime }, by, reason: str(reason, 300), at: new Date()
        },
        statusHistory: historyEntry(newStatus, 'Booking Rescheduled',
          `Moved to ${formatDate(newSlot.date)}, ${newSlot.label}${by === 'Admin' ? ' by Mtap' : ''}${newStatus !== booking.status ? ' (awaiting re-confirmation)' : ''}.`,
          actorName, by)
      }
    },
    { returnDocument: 'after' }
  );
  if (!updated) {
    await releaseSlot(newSlot.date, newSlot.startTime);
    throw httpError(409, 'This booking was updated by someone else. Please refresh and try again.');
  }

  await releaseSlot(booking.slot?.date, booking.slot?.startTime);
  notify('booking_rescheduled', { customerId: updated.customerId, booking: updated, extra: { by } });
  pushBookingUpdate(updated);
  return updated;
}

// ------------------------------------------------------------------ admin actions
export async function applyAdminAction(booking, { action, reason, date, startTime, adminName }) {
  const def = ADMIN_ACTIONS[action];
  if (!def) throw httpError(400, 'Unknown action.');

  if (action === 'cancel') return cancelBooking(booking, { by: 'Admin', actorName: adminName, reason });
  if (action === 'reschedule') return rescheduleBooking(booking, { by: 'Admin', actorName: adminName, date, startTime, reason });

  const group = groupOf(booking.status);
  if (!def.from.includes(group)) {
    throw httpError(409, `Can't ${action} a booking that is ${group.toLowerCase()}. Allowed from: ${def.from.join(', ')}.`);
  }
  const cleanReason = str(reason, 300);
  if (def.needsReason && !cleanReason) throw httpError(400, 'Please provide a reason.');

  const titles = {
    approve: ['Booking Confirmed', 'Your booking has been confirmed by Mtap.'],
    reject: ['Booking Rejected', `Booking could not be accepted: ${cleanReason}`],
    start: ['Service In Progress', 'Work on your device has started.'],
    complete: ['Service Completed', 'Your repair has been completed.']
  }[action];

  const set = { status: def.status };
  if (action === 'reject') set.rejection = { reason: cleanReason, at: new Date() };

  const updated = await Booking.findOneAndUpdate(
    { _id: booking._id, status: { $in: statusesIn(def.from) } },
    { $set: set, $push: { statusHistory: historyEntry(def.status, titles[0], titles[1], adminName, 'Admin') } },
    { returnDocument: 'after' }
  );
  if (!updated) throw httpError(409, 'This booking was updated by someone else. Please refresh and try again.');

  if (action === 'reject') await releaseSlot(booking.slot?.date, booking.slot?.startTime);
  notify(def.notify, { customerId: updated.customerId, booking: updated, extra: { reason: cleanReason } });
  pushBookingUpdate(updated);
  return updated;
}
