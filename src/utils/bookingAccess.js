// Shared access checks for customer-facing booking data.

const last10Digits = (value) => String(value || '').replace(/\D/g, '').slice(-10);

// True only when a 10-digit phone was supplied and it matches the booking's registered mobile.
export const phoneMatchesBooking = (booking, phone) => {
  const supplied = last10Digits(phone);
  return supplied.length === 10 && !!booking?.mobile && supplied === last10Digits(booking.mobile);
};

export const findBookingByRef = (Booking, ref) => {
  const clean = String(ref || '').trim();
  return Booking.findOne({ $or: [{ repairId: clean }, { bookingId: clean }] });
};

import { groupOf, TERMINAL_GROUPS } from '../services/bookingStatus.js';

// Live tracking ends once a booking is completed, cancelled or rejected: no more location
// updates are stored or broadcast for it.
export const isTrackingActive = (booking) => !!booking && !TERMINAL_GROUPS.includes(groupOf(booking.status));

// Rough bounding box for India; rejects NaN, swapped or spoofed coordinates.
export const isValidServiceCoordinate = (lat, lng) =>
  Number.isFinite(lat) && Number.isFinite(lng) && lat >= 6 && lat <= 38 && lng >= 65 && lng <= 99;

// A real coordinate pair or null (never a made-up default location)
// Records created before 2026-12-21 got placeholder positions from former schema defaults.
// For those records only, the placeholder points mean "unknown". Newer records never receive
// defaults, so a customer who picks the same area preset in the map picker keeps their real choice.
const LEGACY_CUTOFF = new Date('2026-12-21T00:00:00Z');
const LEGACY_PLACEHOLDER_POINTS = [[19.0596, 72.8295], [19.076, 72.8777], [19.0657, 72.8682]];
export const isLegacyRecord = (doc) => !doc?.createdAt || new Date(doc.createdAt) < LEGACY_CUTOFF;
export const coordsOf = (o, { legacy = false } = {}) => {
  const lat = Number(o?.latitude);
  const lng = Number(o?.longitude);
  if (!o || o.latitude == null || o.longitude == null || !isValidServiceCoordinate(lat, lng)) return null;
  if (legacy && LEGACY_PLACEHOLDER_POINTS.some(([a, b]) => a === lat && b === lng)) return null;
  return { lat, lng };
};
// Customer's pinned location / technician's GPS fix, or null when unknown
export const customerPointOf = (booking) => coordsOf(booking?.customerCoordinates, { legacy: isLegacyRecord(booking) });
export const technicianPointOf = (tech) => coordsOf(tech?.currentLocation, { legacy: isLegacyRecord(tech) });
export const journeyPointOf = (booking) => coordsOf(booking?.liveJourney?.currentLocation, { legacy: isLegacyRecord(booking) });

// API output: replace placeholder positions with null so screens never draw invented points
export function publicBookingCoords(b) {
  const o = typeof b?.toObject === 'function' ? b.toObject() : { ...b };
  const c = customerPointOf(b);
  o.customerCoordinates = c ? { ...(o.customerCoordinates || {}), latitude: c.lat, longitude: c.lng } : null;
  if (o.liveJourney) {
    const j = journeyPointOf(b);
    o.liveJourney = { ...o.liveJourney, currentLocation: j ? { ...o.liveJourney.currentLocation, latitude: j.lat, longitude: j.lng } : null };
  }
  return o;
}
export function publicTechnicianCoords(t) {
  const o = typeof t?.toObject === 'function' ? t.toObject() : { ...t };
  const p = technicianPointOf(t);
  o.currentLocation = p ? { ...(o.currentLocation || {}), latitude: p.lat, longitude: p.lng } : null;
  return o;
}

// The technician's position is shown to the customer only while they are travelling to / at the door.
// Before the journey and after the visit (or for finished bookings) it stays private.
export const LOCATION_SHARE_STATUSES = ['Technician Started Journey', 'Technician On The Way', 'Technician Nearby', 'Technician Arrived', 'EN_ROUTE', 'NEARBY', 'ARRIVED'];
export const canShareTechnicianLocation = (booking) => !!booking && LOCATION_SHARE_STATUSES.includes(booking.status);
