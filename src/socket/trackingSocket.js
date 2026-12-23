import { tokenIssuedBeforePasswordChange } from '../middleware/auth.js';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config/env.js';
import Booking from '../models/Booking.js';
import Technician from '../models/Technician.js';
import AdminUser from '../models/AdminUser.js';
import { phoneMatchesBooking, findBookingByRef, isTrackingActive, isValidServiceCoordinate, customerPointOf } from '../utils/bookingAccess.js';
import { parseCookies, resolveSession, SESSION_COOKIE } from '../middleware/customerAuth.js';
import TechnicianLocation from '../models/TechnicianLocation.js';
import AuditLog from '../models/AuditLog.js';
import { calculateDistanceKm, estimateEtaMinutes, getRoadRoute } from '../services/routingService.js';
import { isLiveTrackingEnabled } from '../config/features.js';

// Resolve who is connecting from the optional JWT in the handshake (socket.handshake.auth.token).
// Customers connect without a token; admins and technicians pass their login token.
async function identifySocketUser(token) {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.role === 'technician') {
      const tech = await Technician.findById(decoded.id).select('technicianId isActive passwordChangedAt');
      return tech?.isActive && !tokenIssuedBeforePasswordChange(decoded, tech) ? { role: 'technician', technicianId: tech.technicianId } : null;
    }
    const admin = await AdminUser.findById(decoded.id).select('_id passwordChangedAt');
    return admin && !tokenIssuedBeforePasswordChange(decoded, admin) ? { role: 'admin' } : null;
  } catch {
    return null;
  }
}

export function initializeTrackingSocket(io) {
  io.use(async (socket, next) => {
    socket.data.user = await identifySocketUser(socket.handshake.auth?.token);
    // Signed-in website customers are identified by their HttpOnly session cookie
    try {
      const raw = parseCookies(socket.handshake.headers.cookie || '')[SESSION_COOKIE];
      const resolved = raw ? await resolveSession(raw) : null;
      if (resolved) socket.data.customerId = resolved.customer._id.toString();
    } catch { /* treat as anonymous */ }
    next(); // anonymous customers are allowed to connect; each event enforces its own access rules
  });

  io.on('connection', (socket) => {
    const user = () => socket.data.user;
    // Private room for a signed-in customer's booking status + notification updates
    if (socket.data.customerId) socket.join(`customer:${socket.data.customerId}`);

    // Join room for a specific booking. Customers must prove ownership with the registered mobile;
    // admins, and the technician assigned to the booking, may join with their token.
    socket.on('booking:join', async ({ bookingId, phone } = {}) => {
      try {
        if (!bookingId) return;
        const booking = await findBookingByRef(Booking, bookingId);
        if (!booking) return;

        const u = user();
        const allowed =
          u?.role === 'admin' ||
          (u?.role === 'technician' && booking.technician?.technicianId === u.technicianId) ||
          phoneMatchesBooking(booking, phone);

        if (allowed) socket.join(`booking:${booking.bookingId}`);
        else socket.emit('booking:join-denied', { message: 'Verification failed for this booking.' });
      } catch (err) {
        console.error('[Socket.IO] booking:join error:', err.message);
      }
    });

    // Join room for Admin Fleet Radar (admins only: it broadcasts customer names and locations)
    socket.on('admin:join', () => {
      if (user()?.role === 'admin') socket.join('admin:radar');
      else socket.emit('admin:join-denied', { message: 'Admin authentication required.' });
    });

    // Technician streams live GPS updates (authenticated technicians only)
    socket.on('technician:location-update', async (payload = {}) => {
      try {
        const u = user();
        if (u?.role !== 'technician') return;
        if (!isLiveTrackingEnabled()) return; // live tracking switched off: positions are not accepted

        // Identity comes from the verified token, never from the client payload
        const technicianId = u.technicianId;
        const {
          bookingId,
          latitude,
          longitude,
          accuracy = 5,
          speed = 0,
          heading = 0,
          batteryLevel
        } = payload;
        // Battery is reported only when the device provides it (never an assumed value)
        const battery = Number.isFinite(Number(batteryLevel)) && batteryLevel !== null && batteryLevel !== '' ? Math.min(100, Math.max(0, Number(batteryLevel))) : null;

        if (latitude === undefined || longitude === undefined) return;

        const lat = Number(latitude);
        const lng = Number(longitude);

        // Sanity check coordinates (India boundary roughly 6°N - 37°N, 68°E - 98°E)
        if (!isValidServiceCoordinate(lat, lng)) {
          console.warn(`[Socket.IO] Suspicious GPS coordinates ignored: lat=${lat}, lng=${lng}`);
          return;
        }

        // A refused update must have no effect: check the booking before saving anything
        const booking = bookingId ? await findBookingByRef(Booking, bookingId) : null;
        if (bookingId && (!booking || booking.technician?.technicianId !== technicianId || !isTrackingActive(booking))) return;

        // 1. Update Technician Profile in DB
        if (technicianId) {
          await Technician.findOneAndUpdate(
            { technicianId },
            {
              currentLocation: {
                latitude: lat,
                longitude: lng,
                accuracy: Number(accuracy),
                speed: Number(speed),
                heading: Number(heading),
                updatedAt: new Date()
              }
            }
          );
        }

        // 2. If connected to a booking, update journey status & calculate real road metrics
        if (booking) {

          // Only the assigned technician may move a booking's live journey
          if (booking && booking.technician?.technicianId === technicianId && isTrackingActive(booking)) {
            // Distance/ETA only when the customer's real location is known (no invented destination)
            const cust = customerPointOf(booking);
            const distKm = cust ? calculateDistanceKm(lat, lng, cust.lat, cust.lng) : null;
            const eta = distKm === null ? null : estimateEtaMinutes(distKm);

            booking.liveJourney.currentLocation = {
              latitude: lat,
              longitude: lng,
              accuracy: Number(accuracy),
              speed: Number(speed),
              heading: Number(heading),
              recordedAt: new Date()
            };
            booking.liveJourney.distanceKm = distKm;
            booking.liveJourney.etaMinutes = eta;
            booking.liveJourney.batteryLevel = battery;

            // Proximity threshold: Within 250 meters triggers NEARBY status
            if (distKm !== null && distKm <= 0.25 && ['Technician On The Way', 'EN_ROUTE', 'Technician Started Journey'].includes(booking.status)) {
              booking.status = 'Technician Nearby';
              booking.statusHistory.push({
                status: 'Technician Nearby',
                title: 'Technician is Arriving',
                description: `Technician is within 250m of your doorstep. Please keep the device ready.`,
                updatedBy: 'GPS Engine',
                role: 'System',
                timestamp: new Date()
              });

              // Notify customer of proximity
              io.to(`booking:${booking.bookingId}`).emit('booking:status-updated', {
                bookingId: booking.bookingId,
                status: 'Technician Nearby',
                title: 'Technician is Arriving',
                description: 'Technician is within 250m of your doorstep.'
              });
            }

            await booking.save();

            // Save historical location point in background
            TechnicianLocation.create({
              technicianId: technicianId || booking.technician?.technicianId || 'TECH-001',
              bookingId: booking.bookingId,
              latitude: lat,
              longitude: lng,
              accuracy: Number(accuracy),
              speed: Number(speed),
              heading: Number(heading),
              recordedAt: new Date()
            }).catch(e => console.error('Error logging technician location:', e.message));

            // Emit live location to customer room
            const locationUpdateEvent = {
              bookingId: booking.bookingId,
              technicianId: technicianId || booking.technician?.technicianId,
              latitude: lat,
              longitude: lng,
              accuracy: Number(accuracy),
              speed: Number(speed),
              heading: Number(heading),
              distanceKm: distKm,
              etaMinutes: eta,
              status: booking.status,
              batteryLevel: battery,
              recordedAt: new Date().toISOString()
            };

            io.to(`booking:${booking.bookingId}`).emit('technician:location', locationUpdateEvent);

            // Emit to admin radar
            io.to('admin:radar').emit('admin:technician-update', locationUpdateEvent);
          }
        }
      } catch (err) {
        console.error('[Socket.IO] Error processing location update:', err.message);
      }
    });

    socket.on('disconnect', () => {
      // console.log(`[Socket.IO] Client disconnected: ${socket.id}`);
    });
  });

  return io;
}
