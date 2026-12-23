import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import Technician from '../models/Technician.js';
import Booking from '../models/Booking.js';
import AuditLog from '../models/AuditLog.js';
import { protectTechnician } from '../middleware/auth.js';
import { getRoadRoute, calculateDistanceKm, estimateEtaMinutes } from '../services/routingService.js';

const router = express.Router();
import { JWT_SECRET } from '../config/env.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { coordsOf, technicianPointOf, customerPointOf, publicBookingCoords } from '../utils/bookingAccess.js';

// Slow down password guessing on the technician terminal (per client IP)
const technicianLoginLimit = rateLimit({ name: 'technician-login', max: 10, windowMs: 15 * 60000 });
// Compared against when no account matches, so response time doesn't reveal which logins exist
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);
import { notify } from '../services/notificationService.js';
import { emitToCustomer } from '../services/realtime.js';
import { isLiveTrackingEnabled } from '../config/features.js';

// Ownership guard: a technician may only view/act on bookings assigned to them. An unassigned
// booking may only be viewed or accepted (which assigns it to the accepting technician).
// Each technician step is only allowed from the statuses at which the technician app offers it,
// so steps can't be skipped (e.g. starting a repair without the customer's service code) and
// finished/cancelled bookings can't be changed.
const STEP_ALLOWED_FROM = {
  accept: ['Technician Assigned'],
  reject: ['Technician Assigned', 'Technician Accepted Booking'],
  'start-journey': ['Technician Accepted Booking'],
  arrived: ['Technician Started Journey', 'Technician On The Way', 'Technician Nearby'],
  'verify-service-otp': ['Technician Arrived'],
  'start-inspection': ['Technician Arrived', 'Repair Inspection Started'],
  'generate-estimate': ['Repair Inspection Started', 'Repair Estimate Generated'],
  'start-repair': ['Repair Estimate Generated', 'Customer Approved Estimate'],
  'complete-repair': ['Repair In Progress'],
  'start-qc': ['Repair Completed'],
  'complete-qc': ['Repair Completed', 'Quality Check In Progress'],
  'complete-service': ['Quality Check Completed', 'Payment Pending']
};
const requireStep = (step) => (req, res, next) => {
  const status = req.booking?.status;
  if (!STEP_ALLOWED_FROM[step].includes(status)) {
    return res.status(409).json({ code: 'STEP_NOT_ALLOWED', message: `This step isn't available while the booking is "${status}".` });
  }
  // The inspection can only begin after the customer's service code was verified at the door
  if (step === 'start-inspection' && !req.booking.serviceOtp?.isVerified) {
    return res.status(409).json({ code: 'OTP_REQUIRED', message: 'Verify the customer\'s service code first.' });
  }
  next();
};

const ensureBookingAccess = async (req, res, next) => {
  try {
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });
    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    const assignedTo = booking.technician?.technicianId || null;
    const mine = req.technician.technicianId;
    const isViewOrAccept = req.method === 'GET' || req.path.endsWith('/accept');

    if (assignedTo ? assignedTo !== mine : !isViewOrAccept) {
      return res.status(403).json({ message: 'This booking is not assigned to you' });
    }
    req.booking = booking;
    next();
  } catch (error) {
    res.status(500).json({ message: 'Failed to verify booking access' });
  }
};

// Helper to push status history
const addStatusHistory = (booking, status, title, description, updatedBy, role = 'Technician') => {
  booking.status = status;
  booking.statusHistory.push({
    status,
    title: title || status,
    description: description || `Status updated to ${status}`,
    updatedBy: updatedBy || 'Technician',
    role,
    timestamp: new Date()
  });
};

// 1. Technician Login
router.post('/login', technicianLoginLimit, async (req, res) => {
  try {
    const { identifier, password } = req.body || {};
    if (!identifier || !password || typeof identifier !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ message: 'Mobile/Email and password are required' });
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const technician = await Technician.findOne({
      $or: [
        { email: cleanIdentifier },
        { phone: identifier.trim() },
        { technicianId: identifier.trim().toUpperCase() }
      ]
    });

    // Same message whether the account exists or not; only reveal "inactive" to someone who knows the password
    const isMatch = await bcrypt.compare(password.slice(0, 200), technician?.password || DUMMY_HASH);
    if (!technician || !isMatch) {
      return res.status(401).json({ message: 'Invalid mobile/ID or password' });
    }

    if (!technician.isActive) {
      return res.status(403).json({ message: 'Technician account is inactive. Please contact MTap administrator.' });
    }

    const token = jwt.sign(
      { id: technician._id, role: 'technician', technicianId: technician.technicianId },
      JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({
      token,
      technician: {
        id: technician._id,
        technicianId: technician.technicianId,
        name: technician.name,
        email: technician.email,
        phone: technician.phone,
        profileImage: technician.profileImage,
        specialization: technician.specialization,
        experience: technician.experience,
        rating: technician.rating,
        totalRepairs: technician.totalRepairs,
        availabilityStatus: technician.availabilityStatus,
        activeBookingId: technician.activeBookingId
      }
    });
  } catch (error) {
    console.error('Technician login error:', error);
    res.status(500).json({ message: 'Server error during technician login' });
  }
});

// 2. Get Profile & Live State
router.get('/profile', protectTechnician, async (req, res) => {
  try {
    const tech = await Technician.findById(req.technician._id).select('-password');
    res.json(tech);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch technician profile' });
  }
});

// 3. Update Availability Status (Available / On Job / Offline)
router.put('/availability', protectTechnician, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['Available', 'On Job', 'Offline'].includes(status)) {
      return res.status(400).json({ message: 'Invalid availability status' });
    }

    req.technician.availabilityStatus = status;
    await req.technician.save();

    res.json({ 
      message: `Availability updated to ${status}`, 
      availabilityStatus: req.technician.availabilityStatus 
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update availability' });
  }
});

// 4. Get Technician Bookings (Assigned, Active, Today, Completed)
router.get('/bookings', protectTechnician, async (req, res) => {
  try {
    const techId = req.technician.technicianId;
    const bookings = await Booking.find({
      $or: [
        { 'technician.technicianId': techId },
        { status: 'Technician Assigned', 'technician.technicianId': null } // Unassigned pool if needed
      ]
    }).sort({ createdAt: -1 });

    res.json(bookings.map(publicBookingCoords));
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch assigned bookings' });
  }
});

// 5. Get Single Booking
router.get('/bookings/:bookingId', protectTechnician, ensureBookingAccess, async (req, res) => {
  try {
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) {
      return res.status(404).json({ message: 'Booking not found' });
    }

    res.json(booking);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching booking details' });
  }
});

// 6. Action: Accept Booking
router.post('/bookings/:bookingId/accept', protectTechnician, ensureBookingAccess, requireStep('accept'), async (req, res) => {
  try {
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    booking.technician.technicianId = req.technician.technicianId;
    booking.technician.name = req.technician.name;
    booking.technician.phone = req.technician.phone;
    booking.technician.profileImage = req.technician.profileImage;
    booking.technician.specialization = req.technician.specialization;
    booking.technician.rating = req.technician.rating;
    booking.technician.acceptedAt = new Date();

    addStatusHistory(
      booking,
      'Technician Accepted Booking',
      'Booking Accepted by Technician',
      `${req.technician.name} accepted your doorstep repair appointment.`,
      req.technician.name
    );

    req.technician.availabilityStatus = 'On Job';
    req.technician.activeBookingId = booking.bookingId;
    await Promise.all([booking.save(), req.technician.save()]);

    res.json({ message: 'Booking accepted successfully', booking });
  } catch (error) {
    res.status(500).json({ message: 'Failed to accept booking' });
  }
});

// 7. Action: Reject Booking
router.post('/bookings/:bookingId/reject', protectTechnician, ensureBookingAccess, requireStep('reject'), async (req, res) => {
  try {
    const { reason } = req.body;
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    booking.technician = {
      technicianId: null,
      name: null,
      phone: null,
      profileImage: null,
      verificationBadge: true,
      specialization: '',
      rating: null,
      assignedAt: null,
      acceptedAt: null
    };

    addStatusHistory(
      booking,
      'Booking Received',
      'Booking Re-queued for Assignment',
      `Technician declined: ${reason || 'Schedule conflict'}. Re-assigning another technician shortly.`,
      req.technician.name
    );

    req.technician.availabilityStatus = 'Available';
    req.technician.activeBookingId = null;
    await Promise.all([booking.save(), req.technician.save()]);

    res.json({ message: 'Booking declined and re-queued for dispatch', booking });
  } catch (error) {
    res.status(500).json({ message: 'Failed to reject booking' });
  }
});

// 8. Action: Start Journey (Activates Live GPS Tracking)
router.post('/bookings/:bookingId/start-journey', protectTechnician, ensureBookingAccess, requireStep('start-journey'), async (req, res) => {
  try {
    const { latitude, longitude } = req.body;
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    booking.liveJourney.isActive = true;
    booking.liveJourney.startedAt = new Date();
    
    // Real positions only: the GPS fix sent with this request, else the technician's last known fix.
    // With live tracking switched off (ENABLE_LIVE_TRACKING) no position is stored and no route requested.
    const live = isLiveTrackingEnabled();
    const tech = live ? (coordsOf({ latitude, longitude }) || technicianPointOf(req.technician)) : null;
    const cust = live ? customerPointOf(booking) : null;
    if (tech) {
      booking.liveJourney.currentLocation.latitude = tech.lat;
      booking.liveJourney.currentLocation.longitude = tech.lng;
      booking.liveJourney.currentLocation.recordedAt = new Date();
    }
    booking.liveJourney.routePolyline = [];
    booking.liveJourney.distanceKm = null;
    booking.liveJourney.etaMinutes = null;

    // Calculate real road route using Google Routes or OSRM road router (only with both real positions)
    if (tech && cust) try {
      const routeInfo = await getRoadRoute(tech.lat, tech.lng, cust.lat, cust.lng);
      booking.liveJourney.routePolyline = routeInfo.polyline;
      booking.liveJourney.distanceKm = routeInfo.distanceKm;
      booking.liveJourney.etaMinutes = routeInfo.etaMinutes;
      booking.liveJourney.turnByTurnUrl = routeInfo.turnByTurnUrl;
    } catch (routeErr) {
      console.warn('Road route computation failed on start-journey:', routeErr.message);
    }

    addStatusHistory(
      booking,
      'Technician Started Journey',
      'Technician On The Way',
      live ? `${req.technician.name} is on the way to your doorstep. You can now track live on the map.` : `${req.technician.name} is on the way to your doorstep.`,
      req.technician.name
    );

    req.technician.availabilityStatus = 'On Job';
    req.technician.activeBookingId = booking.bookingId;
    await Promise.all([booking.save(), req.technician.save()]);

    // Broadcast live event via Socket.IO
    if (req.io) {
      req.io.to(`booking:${booking.bookingId}`).emit('technician:journey-started', {
        bookingId: booking.bookingId,
        technician: {
          name: req.technician.name,
          phone: req.technician.phone,
          profileImage: req.technician.profileImage
        },
        liveJourney: booking.liveJourney,
        status: booking.status
      });

      req.io.to('admin:radar').emit('admin:technician-status-change', {
        technicianId: req.technician.technicianId,
        bookingId: booking.bookingId,
        status: 'Technician Started Journey',
        liveJourney: booking.liveJourney
      });
    }

    res.json({ message: live ? 'Journey started. Live GPS tracking is now active.' : 'Journey started.', booking });
  } catch (error) {
    console.error('Start journey error:', error);
    res.status(500).json({ message: 'Failed to start journey' });
  }
});

// 9. Action: Arrived at Customer Location
router.post('/bookings/:bookingId/arrived', protectTechnician, ensureBookingAccess, requireStep('arrived'), async (req, res) => {
  try {
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    booking.liveJourney.arrivedAt = new Date();
    booking.liveJourney.etaMinutes = 0;
    booking.liveJourney.distanceKm = 0;

    addStatusHistory(
      booking,
      'Technician Arrived',
      'Technician Arrived at Location',
      `${req.technician.name} has arrived at your location. Please share your 4-digit Service OTP with the technician to begin inspection.`,
      req.technician.name
    );

    await booking.save();

    // Broadcast arrival via Socket.IO
    if (req.io) {
      req.io.to(`booking:${booking.bookingId}`).emit('technician:arrived', {
        bookingId: booking.bookingId,
        message: `${req.technician.name} has arrived at your doorstep!`,
        serviceOtpRequired: true,
        status: 'Technician Arrived'
      });
      req.io.to('admin:radar').emit('admin:technician-status-change', {
        technicianId: req.technician.technicianId,
        bookingId: booking.bookingId,
        status: 'Technician Arrived'
      });
    }

    res.json({ message: 'Marked arrived at doorstep', booking });
  } catch (error) {
    res.status(500).json({ message: 'Failed to record arrival' });
  }
});

// 9B. Action: Verify Customer Service OTP at Doorstep Handover
router.post('/bookings/:bookingId/verify-service-otp', protectTechnician, ensureBookingAccess, requireStep('verify-service-otp'), async (req, res) => {
  try {
    const { otp } = req.body;
    if (!otp) {
      return res.status(400).json({ message: 'Please enter the 4-digit Service OTP provided by the customer.' });
    }

    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    const cleanInputOtp = String(otp).trim();
    // Never fall back to a default code: without a stored code the visit can't be verified
    if (!booking.serviceOtp?.code) {
      return res.status(409).json({ message: 'This booking has no service code. Please ask the admin to re-assign it.' });
    }
    const correctOtp = String(booking.serviceOtp.code).trim();

    if (cleanInputOtp !== correctOtp) {
      return res.status(400).json({ 
        message: 'Invalid OTP code. Please ask customer to read the 4-digit code displayed on their tracking screen.' 
      });
    }

    booking.serviceOtp.isVerified = true;
    booking.serviceOtp.verifiedAt = new Date();
    booking.status = 'Repair Inspection Started';

    booking.statusHistory.push({
      status: 'Repair Inspection Started',
      title: 'Customer OTP Verified & Inspection Started',
      description: `Technician verified doorstep handover OTP (${cleanInputOtp}). Physical device diagnostics initiated.`,
      updatedBy: req.technician.name,
      role: 'Technician',
      timestamp: new Date()
    });

    await booking.save();

    // Log Audit Trail
    await AuditLog.create({
      action: 'SERVICE_OTP_VERIFIED',
      entityType: 'Booking',
      entityId: booking.bookingId,
      performedBy: req.technician.name,
      role: 'Technician',
      details: { verifiedOtp: cleanInputOtp }
    }).catch(err => console.error('AuditLog error:', err.message));

    // Broadcast OTP verification via Socket.IO
    if (req.io) {
      req.io.to(`booking:${booking.bookingId}`).emit('booking:status-updated', {
        bookingId: booking.bookingId,
        status: 'Repair Inspection Started',
        title: 'Device Handover Verified',
        description: 'Doorstep device verification completed. Diagnostics in progress.'
      });
    }

    res.json({
      success: true,
      message: 'Service OTP verified successfully! Diagnostics initiated.',
      booking
    });
  } catch (error) {
    console.error('OTP verification error:', error);
    res.status(500).json({ message: 'Failed to verify OTP' });
  }
});

// 10. Action: Start Inspection
router.post('/bookings/:bookingId/start-inspection', protectTechnician, ensureBookingAccess, requireStep('start-inspection'), async (req, res) => {
  try {
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    addStatusHistory(
      booking,
      'Repair Inspection Started',
      'Diagnostic Inspection in Progress',
      `Technician has begun multi-point diagnostics on your ${booking.brand?.name} ${booking.model?.name}.`,
      req.technician.name
    );

    await booking.save();
    res.json({ message: 'Inspection started', booking });
  } catch (error) {
    res.status(500).json({ message: 'Failed to start inspection' });
  }
});

// 11. Action: Generate Repair Estimate
router.post('/bookings/:bookingId/generate-estimate', protectTechnician, ensureBookingAccess, requireStep('generate-estimate'), async (req, res) => {
  try {
    const { partsCost, serviceCost, discount = 0, notes } = req.body;
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    const pCost = Number(partsCost) || 0;
    const sCost = Number(serviceCost) || 0;
    const dCost = Number(discount) || 0;
    const total = Math.max(0, pCost + sCost - dCost);

    booking.estimate = {
      isGenerated: true,
      partsCost: pCost,
      serviceCost: sCost,
      discount: dCost,
      totalCost: total,
      notes: notes || 'Inspection verified component repair and warranty replacement.',
      isApprovedByCustomer: false,
      generatedAt: new Date(),
      approvedAt: null
    };

    addStatusHistory(
      booking,
      'Repair Estimate Generated',
      'Repair Estimate Ready for Review',
      `Diagnostic estimate of ₹${total} generated. Awaiting customer confirmation.`,
      req.technician.name
    );

    await booking.save();
    res.json({ message: 'Estimate generated', booking });
  } catch (error) {
    res.status(500).json({ message: 'Failed to generate estimate' });
  }
});

// 12. Action: Start Repair
router.post('/bookings/:bookingId/start-repair', protectTechnician, ensureBookingAccess, requireStep('start-repair'), async (req, res) => {
  try {
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    addStatusHistory(
      booking,
      'Repair In Progress',
      'Repair in Progress',
      `Technician is executing precision repair on your device with ESD-safe tools.`,
      req.technician.name
    );

    await booking.save();

    if (req.io) {
      req.io.to(`booking:${booking.bookingId}`).emit('booking:status-updated', {
        bookingId: booking.bookingId,
        status: 'Repair In Progress',
        title: 'Repair in Progress',
        description: 'Your repair is in progress.'
      });
    }

    res.json({ message: 'Repair started', booking });
  } catch (error) {
    res.status(500).json({ message: 'Failed to start repair' });
  }
});

// 13. Action: Complete Repair
router.post('/bookings/:bookingId/complete-repair', protectTechnician, ensureBookingAccess, requireStep('complete-repair'), async (req, res) => {
  try {
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    addStatusHistory(
      booking,
      'Repair Completed',
      'Hardware Repair Completed',
      `Component replacement and hardware repair completed successfully. Moving to quality check.`,
      req.technician.name
    );

    await booking.save();

    if (req.io) {
      req.io.to(`booking:${booking.bookingId}`).emit('booking:status-updated', {
        bookingId: booking.bookingId,
        status: 'Repair Completed',
        title: 'Hardware Repair Completed',
        description: 'Hardware repair finished. Running quality diagnostics.'
      });
    }

    res.json({ message: 'Repair marked complete', booking });
  } catch (error) {
    res.status(500).json({ message: 'Failed to complete repair' });
  }
});

// 14. Action: Start Quality Check
router.post('/bookings/:bookingId/start-qc', protectTechnician, ensureBookingAccess, requireStep('start-qc'), async (req, res) => {
  try {
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    addStatusHistory(
      booking,
      'Quality Check In Progress',
      'Quality Diagnostics Running',
      `Running 12-point post-repair diagnostic verification (Display, Touch, Sensors, Audio, Charging).`,
      req.technician.name
    );

    await booking.save();
    res.json({ message: 'Quality check started', booking });
  } catch (error) {
    res.status(500).json({ message: 'Failed to start QC' });
  }
});

// 15. Action: Complete Quality Check
router.post('/bookings/:bookingId/complete-qc', protectTechnician, ensureBookingAccess, requireStep('complete-qc'), async (req, res) => {
  try {
    const { checklist, notes } = req.body;
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    booking.qualityCheck = {
      isCompleted: true,
      displayTouchPassed: checklist?.displayTouchPassed ?? true,
      cameraPassed: checklist?.cameraPassed ?? true,
      audioSpeakerPassed: checklist?.audioSpeakerPassed ?? true,
      chargingPassed: checklist?.chargingPassed ?? true,
      networkWifiPassed: checklist?.networkWifiPassed ?? true,
      notes: notes || 'All multi-point diagnostics verified and approved.',
      completedAt: new Date()
    };

    addStatusHistory(
      booking,
      'Quality Check Completed',
      'Quality Check Passed',
      `Your device passed the technician's functionality checks.`,
      req.technician.name
    );

    await booking.save();
    res.json({ message: 'Quality check verified and completed', booking });
  } catch (error) {
    res.status(500).json({ message: 'Failed to complete QC' });
  }
});

// 16. Action: Complete Service & Payment
router.post('/bookings/:bookingId/complete-service', protectTechnician, ensureBookingAccess, requireStep('complete-service'), async (req, res) => {
  try {
    const { paymentMethod = 'UPI / Cash', amount, transactionId = '' } = req.body;
    const booking = await Booking.findOne({
      $or: [{ bookingId: req.params.bookingId }, { repairId: req.params.bookingId }]
    });

    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    const finalAmount = amount || booking.estimate?.totalCost || booking.price;

    booking.payment = {
      status: 'Completed',
      method: paymentMethod,
      amount: finalAmount,
      transactionId,
      paidAt: new Date()
    };

    booking.liveJourney.isActive = false;
    booking.liveJourney.completedAt = new Date();

    addStatusHistory(
      booking,
      'Service Completed',
      'Doorstep Service Completed Successfully',
      `Your device has been handed back. The warranty terms for this repair are shown in your booking.`,
      req.technician.name
    );

    // Free up technician
    req.technician.availabilityStatus = 'Available';
    req.technician.activeBookingId = null;
    req.technician.totalRepairs = (req.technician.totalRepairs || 0) + 1;

    await Promise.all([booking.save(), req.technician.save()]);

    // Customer-account bookings: in-app + email "service completed" notification
    if (booking.customerId) {
      notify('service_completed', { customerId: booking.customerId, booking });
      if (booking.payment?.status === 'Completed' && Number(booking.payment.amount) > 0) {
        notify('payment_receipt', { customerId: booking.customerId, booking, extra: { amount: booking.payment.amount, method: booking.payment.method, transactionId: booking.payment.transactionId, paidAt: booking.payment.paidAt } });
      }
      emitToCustomer(booking.customerId, 'customer:booking-updated', { bookingId: booking.bookingId, status: 'Completed' });
    }

    if (req.io) {
      req.io.to(`booking:${booking.bookingId}`).emit('booking:status-updated', {
        bookingId: booking.bookingId,
        status: 'Service Completed',
        title: 'Doorstep Service Completed',
        description: 'Payment collected. Warranty card issued.'
      });
      req.io.to('admin:radar').emit('admin:technician-status-change', {
        technicianId: req.technician.technicianId,
        bookingId: null,
        status: 'Service Completed'
      });
    }

    res.json({ message: 'Doorstep service completed successfully', booking });
  } catch (error) {
    res.status(500).json({ message: 'Failed to complete service' });
  }
});

export default router;
