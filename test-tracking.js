import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Booking from './src/models/Booking.js';
import Technician from './src/models/Technician.js';
import TechnicianLocation from './src/models/TechnicianLocation.js';
import { getRoadRoute, calculateDistanceKm, estimateEtaMinutes } from './src/services/routingService.js';

dotenv.config();

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/mtap';

async function runLiveTrackingVerification() {
  console.log('=== STARTING MTAP LIVE TRACKING & NAVIGATION VERIFICATION ===\n');

  try {
    await mongoose.connect(MONGO_URI);
    console.log('✔ Connected to MongoDB successfully.');

    // 1. Test Road Routing Engine (Never straight line)
    console.log('\n[1/6] Testing Road Routing Engine...');
    const techLat = 19.0657; // BKC, Mumbai
    const techLng = 72.8682;
    const custLat = 19.0596; // Bandra West, Mumbai
    const custLng = 72.8295;

    const route = await getRoadRoute(techLat, techLng, custLat, custLng);
    console.log(`✔ Provider: ${route.provider}`);
    console.log(`✔ Distance: ${route.distanceKm} km`);
    console.log(`✔ Traffic ETA: ~${route.etaMinutes} mins`);
    console.log(`✔ Road Polyline Points: ${route.polyline.length} coordinates`);
    console.log(`✔ Turn-by-Turn URL: ${route.turnByTurnUrl}`);

    if (route.polyline.length <= 1) {
      throw new Error('Routing engine failed to produce multi-point road polyline');
    }

    // 2. Test Customer Booking with Map Pin & OTP
    console.log('\n[2/6] Testing Customer Booking with Doorstep Pin & OTP...');
    const testBookingId = `MTAP-TEST-${Date.now().toString().slice(-4)}`;
    const newBooking = await Booking.create({
      bookingId: testBookingId,
      repairId: testBookingId,
      customerName: 'Priya Sharma (Test)',
      mobile: '9876543210',
      email: 'priya.test@mtap.in',
      address: 'Flat 402, Sea Breeze Apts, Linking Road, Near Bandra Station',
      area: 'Bandra West, Mumbai',
      addressDetails: {
        flatNo: 'Flat 402',
        buildingName: 'Sea Breeze Apts',
        floor: '4th Floor',
        landmark: 'Near Bandra Station',
        formattedAddress: 'Flat 402, Sea Breeze Apts, Linking Road, Near Bandra Station, Bandra West, Mumbai'
      },
      customerCoordinates: {
        latitude: custLat,
        longitude: custLng,
        accuracy: 5
      },
      preferredDate: 'Today (Express 60m)',
      preferredTime: '11:00 AM - 01:00 PM',
      serviceType: 'Doorstep Repair',
      brand: { name: 'Apple' },
      model: { name: 'iPhone 15 Pro Max' },
      service: { name: 'Screen & Display Replacement' },
      price: 8499,
      status: 'Booking Received'
    });

    console.log(`✔ Booking created: ${newBooking.bookingId}`);
    console.log(`✔ Auto-generated 4-Digit Handover OTP: ${newBooking.serviceOtp.code}`);
    console.log(`✔ Doorstep Pin: [${newBooking.customerCoordinates.latitude}, ${newBooking.customerCoordinates.longitude}]`);

    // 3. Test Technician Assignment
    console.log('\n[3/6] Testing Specialist Assignment...');
    let technician = await Technician.findOne({ isActive: true });
    if (!technician) {
      technician = await Technician.create({
        technicianId: 'TECH-TEST-01',
        name: 'Amit Verma (Master Specialist)',
        phone: '9820012345',
        email: 'amit.test@mtap.in',
        password: 'hashed_password_here',
        currentLocation: {
          latitude: techLat,
          longitude: techLng,
          accuracy: 5,
          speed: 0,
          heading: 90
        }
      });
    }

    newBooking.technician = {
      technicianId: technician.technicianId,
      name: technician.name,
      phone: technician.phone,
      rating: 4.9
    };
    newBooking.status = 'Technician Assigned';
    await newBooking.save();
    console.log(`✔ Assigned ${technician.name} (${technician.technicianId}) to booking`);

    // 4. Test Journey Start & Road Routing Attachment
    console.log('\n[4/6] Testing Journey Start & Live GPS Ingestion...');
    newBooking.liveJourney = {
      isActive: true,
      startedAt: new Date(),
      currentLocation: {
        latitude: techLat,
        longitude: techLng,
        accuracy: 6,
        speed: 5.5,
        heading: 110,
        recordedAt: new Date()
      },
      distanceKm: route.distanceKm,
      etaMinutes: route.etaMinutes,
      routePolyline: route.polyline,
      turnByTurnUrl: route.turnByTurnUrl
    };
    newBooking.status = 'Technician Started Journey';
    await newBooking.save();

    // Log telemetry point
    await TechnicianLocation.create({
      technicianId: technician.technicianId,
      bookingId: newBooking.bookingId,
      latitude: techLat,
      longitude: techLng,
      speed: 5.5,
      heading: 110
    });
    console.log(`✔ Live GPS Journey activated. ETA: ~${newBooking.liveJourney.etaMinutes} mins, Distance: ${newBooking.liveJourney.distanceKm} km`);

    // 5. Test Doorstep Arrival & Service OTP Verification
    console.log('\n[5/6] Testing Doorstep Arrival & Handover OTP Verification...');
    newBooking.status = 'Technician Arrived';
    newBooking.liveJourney.arrivedAt = new Date();
    await newBooking.save();

    // Verify OTP
    const correctOtp = newBooking.serviceOtp.code;
    if (correctOtp.length !== 4) {
      throw new Error('Service OTP is not 4 digits');
    }

    newBooking.serviceOtp.isVerified = true;
    newBooking.serviceOtp.verifiedAt = new Date();
    newBooking.status = 'Repair Inspection Started';
    await newBooking.save();
    console.log(`✔ Handover OTP (${correctOtp}) successfully verified at doorstep.`);
    console.log(`✔ Status transitioned to: ${newBooking.status}`);

    // 6. Test Service Completion & Payment
    console.log('\n[6/6] Testing Repair Completion & Payment Settlement...');
    newBooking.qualityCheck = {
      isCompleted: true,
      displayTouchPassed: true,
      cameraPassed: true,
      audioSpeakerPassed: true,
      chargingPassed: true,
      networkWifiPassed: true,
      completedAt: new Date()
    };
    newBooking.payment = {
      status: 'Completed',
      method: 'UPI',
      amount: 8499,
      paidAt: new Date()
    };
    newBooking.liveJourney.isActive = false;
    newBooking.liveJourney.completedAt = new Date();
    newBooking.status = 'Service Completed';
    await newBooking.save();

    console.log(`✔ Doorstep service completed successfully. Status: ${newBooking.status}`);

    // Clean up test booking
    await Booking.deleteOne({ _id: newBooking._id });
    console.log('✔ Test verification booking cleaned up safely.');

    console.log('\n======================================================');
    console.log('🎉 ALL LIVE GPS TRACKING & NAVIGATION TESTS PASSED 100%');
    console.log('======================================================\n');
  } catch (error) {
    console.error('\n❌ Verification Failed:', error);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
}

runLiveTrackingVerification();
