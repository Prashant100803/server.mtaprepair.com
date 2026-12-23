import express from 'express';
import bcrypt from 'bcryptjs';
import Technician from '../models/Technician.js';
import TechnicianLocation from '../models/TechnicianLocation.js';
import Booking from '../models/Booking.js';
import { protectTechnician, protectAdmin } from '../middleware/auth.js';
import { getRoadRoute, calculateDistanceKm, estimateEtaMinutes } from '../services/routingService.js';
import { phoneMatchesBooking, findBookingByRef, isTrackingActive, isValidServiceCoordinate, canShareTechnicianLocation, customerPointOf, technicianPointOf, journeyPointOf, publicBookingCoords, publicTechnicianCoords } from '../utils/bookingAccess.js';
import { staffPasswordProblem } from '../utils/passwordPolicy.js';
import { isLiveTrackingEnabled, requireLiveTracking } from '../config/features.js';
import { notify } from '../services/notificationService.js';

const router = express.Router();

const NOT_FOUND_MSG = 'No booking matches this Repair ID and mobile number. Please check both and try again.';

// -------------------------------------------------------------
// 1. TECHNICIAN GPS STREAM: Post Live Coordinates
// -------------------------------------------------------------
router.post('/location', protectTechnician, requireLiveTracking, async (req, res) => {
  try {
    const { bookingId, latitude, longitude, accuracy = 5, speed = 0, heading = 0 } = req.body;

    if (latitude === undefined || longitude === undefined) {
      return res.status(400).json({ message: 'Latitude and Longitude are required' });
    }

    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!isValidServiceCoordinate(lat, lng)) {
      return res.status(400).json({ message: 'Invalid GPS coordinates.' });
    }

    // Permission and tracking-state checks happen BEFORE anything is saved, so a refused request has no effect
    let booking = null;
    const targetBookingId = bookingId || req.technician.activeBookingId;

    if (targetBookingId) {
      booking = await Booking.findOne({
        $or: [{ bookingId: targetBookingId }, { repairId: targetBookingId }]
      });

      // A technician may only stream location into a booking assigned to them
      if (booking && booking.technician?.technicianId !== req.technician.technicianId) {
        return res.status(403).json({ message: 'This booking is not assigned to you' });
      }
      // Tracking ends when the booking is completed, cancelled or rejected
      if (booking && !isTrackingActive(booking)) {
        return res.status(409).json({ code: 'TRACKING_ENDED', message: 'Live tracking has ended for this booking.' });
      }
    }

    // 1. Update Technician Profile Current Location
    await Technician.findByIdAndUpdate(req.technician._id, {
      currentLocation: {
        latitude: lat,
        longitude: lng,
        accuracy: Number(accuracy),
        speed: Number(speed),
        heading: Number(heading),
        updatedAt: new Date()
      }
    });

    // 2. If associated with an active booking, update booking's live journey
    if (targetBookingId) {

      if (booking) {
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

        // Auto update status to "Technician On The Way" if "Technician Started Journey"
        if (booking.status === 'Technician Started Journey') {
          booking.status = 'Technician On The Way';
          booking.statusHistory.push({
            status: 'Technician On The Way',
            title: 'Technician En Route',
            description: `Technician is actively en route. Distance: ${distKm} km, ETA: ~${eta} mins.`,
            updatedBy: req.technician.name,
            role: 'Technician',
            timestamp: new Date()
          });
        }

        await booking.save();

        // 3. Log telemetry point
        await TechnicianLocation.create({
          technicianId: req.technician.technicianId,
          bookingId: booking.bookingId,
          latitude: lat,
          longitude: lng,
          accuracy: Number(accuracy),
          speed: Number(speed),
          heading: Number(heading),
          recordedAt: new Date()
        });
      }
    }

    res.json({
      success: true,
      timestamp: new Date(),
      etaMinutes: booking?.liveJourney?.etaMinutes ?? null,
      distanceKm: booking?.liveJourney?.distanceKm ?? null
    });
  } catch (error) {
    console.error('GPS telemetry update failed:', error);
    res.status(500).json({ message: 'Failed to record GPS telemetry' });
  }
});

// -------------------------------------------------------------
// 2. CUSTOMER TRACKING: Live Status & Location by Repair ID
// -------------------------------------------------------------
router.get('/route/:repairId', requireLiveTracking, async (req, res) => {
  try {
    const { repairId } = req.params;
    const booking = await findBookingByRef(Booking, repairId);

    if (!booking || !phoneMatchesBooking(booking, req.query.phone)) {
      return res.status(404).json({ message: NOT_FOUND_MSG });
    }

    if (!canShareTechnicianLocation(booking)) {
      return res.status(409).json({ code: 'TRACKING_INACTIVE', message: 'Live route is available only while the technician is on the way.' });
    }
    let tech = journeyPointOf(booking);
    if (booking.technician?.technicianId) {
      const doc = await Technician.findOne({ technicianId: booking.technician.technicianId });
      tech = technicianPointOf(doc) || tech;
    }
    const cust = customerPointOf(booking);
    if (!tech || !cust) {
      return res.status(409).json({ code: 'LOCATION_UNKNOWN', message: 'Route unavailable: technician or customer location is not known yet.' });
    }

    const routeData = await getRoadRoute(tech.lat, tech.lng, cust.lat, cust.lng);

    // Persist polyline to booking
    booking.liveJourney.routePolyline = routeData.polyline;
    booking.liveJourney.distanceKm = routeData.distanceKm;
    booking.liveJourney.etaMinutes = routeData.etaMinutes;
    booking.liveJourney.turnByTurnUrl = routeData.turnByTurnUrl;
    await booking.save();

    res.json(routeData);
  } catch (error) {
    console.error('Route calculation error:', error);
    res.status(500).json({ message: 'Failed to calculate road route' });
  }
});

router.get('/live/:repairId', async (req, res) => {
  try {
    const { repairId } = req.params;
    const phone = req.query.phone ? String(req.query.phone).trim() : '';

    // Privacy: this payload contains the customer's address and service OTP, so the registered
    // mobile number is mandatory. Not-found and mismatch share one response so booking IDs
    // can't be enumerated.
    if (!phone) {
      return res.status(400).json({ message: 'Please enter the 10-digit mobile number used for this booking.' });
    }

    const booking = await findBookingByRef(Booking, repairId);

    if (!booking || !phoneMatchesBooking(booking, phone)) {
      return res.status(404).json({ message: NOT_FOUND_MSG });
    }

    // Fetch live technician details if assigned
    // Technician position is shared only while they travel to / are at the door (privacy)
    // (never while live tracking is switched off - ENABLE_LIVE_TRACKING)
    const shareLocation = isLiveTrackingEnabled() && canShareTechnicianLocation(booking);
    let liveTechCoords = null;
    if (shareLocation) {
      const techDoc = booking.technician?.technicianId ? await Technician.findOne({ technicianId: booking.technician.technicianId }) : null;
      const fromTech = technicianPointOf(techDoc);
      const fromJourney = journeyPointOf(booking);
      const src = fromTech ? techDoc.currentLocation : fromJourney ? booking.liveJourney.currentLocation : null;
      const p = fromTech || fromJourney;
      if (p) liveTechCoords = { latitude: p.lat, longitude: p.lng, accuracy: src.accuracy, speed: src.speed, heading: src.heading };
    }
    const custPoint = customerPointOf(booking);

    // Return clean, customer-safe tracking payload
    res.json({
      repairId: booking.repairId || booking.bookingId,
      bookingId: booking.bookingId,
      customerName: booking.customerName,
      maskedMobile: booking.mobile.replace(/(\d{2})\d{6}(\d{2})/, '$1******$2'),
      device: {
        brand: booking.brand?.name,
        model: booking.model?.name,
        image: booking.model?.image
      },
      service: {
        name: booking.service?.name,
        warranty: booking.warranty
      },
      appointment: {
        date: booking.preferredDate,
        time: booking.preferredTime,
        address: booking.address,
        area: booking.area
      },
      status: booking.status,
      statusHistory: booking.statusHistory || [],
      technician: booking.technician?.name ? {
        name: booking.technician.name,
        phone: booking.technician.phone,
        profileImage: booking.technician.profileImage,
        verificationBadge: booking.technician.verificationBadge,
        specialization: booking.technician.specialization,
        rating: booking.technician.rating
      } : null,
      liveJourney: {
        isActive: shareLocation && (booking.liveJourney?.isActive || false),
        technicianLocation: liveTechCoords,
        customerCoordinates: custPoint ? { latitude: custPoint.lat, longitude: custPoint.lng } : null,
        // Real values only - null when unknown (the page then simply doesn't show them)
        etaMinutes: shareLocation ? (booking.liveJourney?.etaMinutes ?? null) : null,
        distanceKm: shareLocation ? (booking.liveJourney?.distanceKm ?? null) : null,
        routePolyline: shareLocation ? (booking.liveJourney?.routePolyline || []) : [],
        turnByTurnUrl: shareLocation ? (booking.liveJourney?.turnByTurnUrl || '') : '',
        batteryLevel: shareLocation ? (booking.liveJourney?.batteryLevel ?? null) : null,
        startedAt: booking.liveJourney?.startedAt,
        arrivedAt: booking.liveJourney?.arrivedAt
      },
      serviceOtp: {
        code: booking.serviceOtp?.code,
        isVerified: booking.serviceOtp?.isVerified || false,
        verifiedAt: booking.serviceOtp?.verifiedAt
      },
      estimate: booking.estimate?.isGenerated ? {
        isGenerated: booking.estimate.isGenerated,
        partsCost: booking.estimate.partsCost,
        serviceCost: booking.estimate.serviceCost,
        discount: booking.estimate.discount,
        totalCost: booking.estimate.totalCost,
        notes: booking.estimate.notes,
        isApprovedByCustomer: booking.estimate.isApprovedByCustomer,
        generatedAt: booking.estimate.generatedAt
      } : null,
      qualityCheck: booking.qualityCheck?.isCompleted ? booking.qualityCheck : null,
      payment: booking.payment,
      devicePhoto: booking.devicePhoto || '',
      deviceVideo: booking.deviceVideo || '',
      problemDescription: booking.problemDescription || '',
      createdAt: booking.createdAt
    });
  } catch (error) {
    console.error('Customer tracking error:', error);
    res.status(500).json({ message: 'Error retrieving tracking information' });
  }
});

// -------------------------------------------------------------
// 3. CUSTOMER ACTION: Approve Repair Estimate
// -------------------------------------------------------------
router.post('/approve-estimate/:repairId', async (req, res) => {
  try {
    const { repairId } = req.params;
    const { phone } = req.body;

    const booking = await findBookingByRef(Booking, repairId);

    if (!booking || !phoneMatchesBooking(booking, phone)) {
      return res.status(404).json({ message: NOT_FOUND_MSG });
    }

    if (!booking.estimate || !booking.estimate.isGenerated) {
      return res.status(400).json({ message: 'No estimate has been generated yet for this repair.' });
    }
    // Only an estimate that is waiting for the customer can be approved (never re-open a finished repair)
    if (booking.status !== 'Repair Estimate Generated') {
      return res.status(409).json({ code: 'STEP_NOT_ALLOWED', message: 'This estimate is not awaiting your approval.' });
    }

    booking.estimate.isApprovedByCustomer = true;
    booking.estimate.approvedAt = new Date();
    booking.status = 'Customer Approved Estimate';

    booking.statusHistory.push({
      status: 'Customer Approved Estimate',
      title: 'Estimate Approved by Customer',
      description: `Customer approved repair estimate of ₹${booking.estimate.totalCost}. Proceeding with repair.`,
      updatedBy: booking.customerName,
      role: 'Customer',
      timestamp: new Date()
    });

    await booking.save();
    res.json({ message: 'Estimate approved successfully', estimate: booking.estimate });
  } catch (error) {
    res.status(500).json({ message: 'Failed to approve estimate' });
  }
});

// -------------------------------------------------------------
// 4. ADMIN: Live GPS Fleet Tracking Map
// -------------------------------------------------------------
router.get('/admin/live-map', protectAdmin, requireLiveTracking, async (req, res) => {
  try {
    const technicians = await Technician.find({ isActive: true }).select('-password');
    const activeJourneys = await Booking.find({
      'liveJourney.isActive': true
    }).select('bookingId repairId customerName mobile address area liveJourney customerCoordinates technician status brand model createdAt');

    // Placeholder positions from older records are sent as null so the radar never shows invented points
    res.json({
      technicians: technicians.map(publicTechnicianCoords),
      activeJourneys: activeJourneys.map(publicBookingCoords)
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to load live tracking map data' });
  }
});

// -------------------------------------------------------------
// 5. ADMIN: Assign Technician to Booking
// -------------------------------------------------------------
router.post('/admin/assign-technician', protectAdmin, async (req, res) => {
  try {
    const { bookingId, technicianId } = req.body;
    if (!bookingId || !technicianId) {
      return res.status(400).json({ message: 'Booking ID and Technician ID are required' });
    }

    const [booking, technician] = await Promise.all([
      Booking.findOne({ $or: [{ bookingId }, { repairId: bookingId }] }),
      Technician.findOne({ technicianId })
    ]);

    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (!technician) return res.status(404).json({ message: 'Technician not found' });

    booking.technician = {
      technicianId: technician.technicianId,
      name: technician.name,
      phone: technician.phone,
      profileImage: technician.profileImage,
      verificationBadge: technician.verificationBadge,
      specialization: technician.specialization,
      rating: technician.rating,
      assignedAt: new Date(),
      acceptedAt: null
    };

    booking.status = 'Technician Assigned';
    booking.statusHistory.push({
      status: 'Technician Assigned',
      title: 'Technician Assigned to Repair',
      description: `Assigned technician ${technician.name} (${technician.phone}) to your booking.`,
      updatedBy: req.admin.username || 'Admin',
      role: 'Admin',
      timestamp: new Date()
    });

    await booking.save();
    if (booking.customerId) {
      notify('technician_assigned', {
        customerId: booking.customerId, booking,
        dedupeKey: `technician_assigned:${booking.bookingId}:${technician.technicianId}`, // re-assigning someone else emails again
        extra: { technicianName: technician.name, specialization: technician.specialization }
      });
    }

    res.json({ message: `Assigned ${technician.name} successfully`, booking });
  } catch (error) {
    res.status(500).json({ message: 'Failed to assign technician' });
  }
});

// -------------------------------------------------------------
// 6. ADMIN: Technician CRUD Management
// -------------------------------------------------------------
router.get('/admin/technicians', protectAdmin, async (req, res) => {
  try {
    const technicians = await Technician.find().select('-password').sort({ createdAt: -1 });
    res.json(technicians);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch technicians' });
  }
});

router.post('/admin/technicians', protectAdmin, async (req, res) => {
  try {
    const { name, phone, email, password, specialization, experience, profileImage } = req.body;

    if (!name || !phone || !email || !password) {
      return res.status(400).json({ message: 'Name, phone, email, and password are required' });
    }
    const pwProblem = staffPasswordProblem(password);
    if (pwProblem) return res.status(400).json({ message: pwProblem });

    const cleanPhone = phone.replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      return res.status(400).json({ message: 'Valid 10-digit mobile number required' });
    }

    const existing = await Technician.findOne({
      $or: [{ email: email.toLowerCase() }, { phone: cleanPhone }]
    });

    if (existing) {
      return res.status(400).json({ message: 'A technician with this email or mobile already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    // Next free ID after the highest existing one (a count-based ID could collide after a deletion)
    const ids = await Technician.find({}, 'technicianId').lean();
    const maxNum = ids.reduce((m, t) => Math.max(m, parseInt(String(t.technicianId).replace(/\D/g, ''), 10) || 0), 100);
    const technicianId = `TECH-${String(maxNum + 1).padStart(3, '0')}`;

    const newTech = await Technician.create({
      technicianId,
      name: name.trim(),
      phone: cleanPhone,
      email: email.trim().toLowerCase(),
      password: hashedPassword,
      passwordChangedAt: new Date(),
      specialization: specialization || 'Mobile Hardware & Display Specialist',
      experience: experience || '4+ Years Field Experience',
      profileImage: profileImage || '',
      availabilityStatus: 'Available'
    });

    const { password: _omit, ...safeTech } = newTech.toObject();
    res.status(201).json({ message: 'Technician created successfully', technician: safeTech });
  } catch (error) {
    res.status(500).json({ message: error.message || 'Failed to create technician' });
  }
});

router.put('/admin/technicians/:id', protectAdmin, async (req, res) => {
  try {
    const tech = await Technician.findById(req.params.id);
    if (!tech) return res.status(404).json({ message: 'Technician not found' });

    const { name, specialization, experience, availabilityStatus, isActive, profileImage, password } = req.body;

    if (name) tech.name = name.trim();
    if (specialization) tech.specialization = specialization;
    if (experience) tech.experience = experience;
    if (availabilityStatus) tech.availabilityStatus = availabilityStatus;
    if (isActive !== undefined) tech.isActive = isActive;
    if (profileImage) tech.profileImage = profileImage;
    if (password) {
      const pwProblem = staffPasswordProblem(password);
      if (pwProblem) return res.status(400).json({ message: pwProblem });
      tech.password = await bcrypt.hash(password, 12);
      tech.passwordChangedAt = new Date(); // signs the technician out everywhere
    }

    await tech.save();
    const { password: _omit, ...safeTech } = tech.toObject();
    res.json({ message: 'Technician updated successfully', technician: safeTech });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update technician' });
  }
});

export default router;
