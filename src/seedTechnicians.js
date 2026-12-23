import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import dotenv from 'dotenv';
import Technician from './models/Technician.js';
import Booking from './models/Booking.js';

dotenv.config();
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/mtap';

async function seedTechnicians() {
  await mongoose.connect(MONGO_URI);
  console.log('Connected to MongoDB for seeding technicians...');

  // Placeholder only - every NEW technician below gets its own random password (printed once).
  const passwordHash = '';

  const defaultTechnicians = [
    {
      technicianId: 'TECH-101',
      name: 'Amit Sharma',
      phone: '9876543210',
      email: 'amit.tech@mtap.in',
      password: passwordHash,
      verificationBadge: true,
      specialization: 'Apple & Android Display & Motherboard Specialist',
      experience: '6+ Years Field Experience',
      availabilityStatus: 'Available',
      currentLocation: {
        latitude: 19.0657, // BKC, Bandra East, Mumbai
        longitude: 72.8682,
        accuracy: 5,
        speed: 18,
        heading: 45,
        updatedAt: new Date()
      }
    },
    {
      technicianId: 'TECH-102',
      name: 'Vikram Singh',
      phone: '9811223344',
      email: 'vikram.tech@mtap.in',
      password: passwordHash,
      verificationBadge: true,
      specialization: 'Battery & Micro-soldering Expert (Samsung / OnePlus / Pixel)',
      experience: '5+ Years Experience',
      availabilityStatus: 'Available',
      currentLocation: {
        latitude: 19.1363, // Andheri West (Lokhandwala), Mumbai
        longitude: 72.8277,
        accuracy: 8,
        speed: 0,
        heading: 90,
        updatedAt: new Date()
      }
    }
  ];

  for (const tech of defaultTechnicians) {
    const existing = await Technician.findOne({ technicianId: tech.technicianId });
    if (!existing) {
      const initialPassword = crypto.randomBytes(9).toString('base64url') + '7';
      await Technician.create({ ...tech, password: await bcrypt.hash(initialPassword, 12), passwordChangedAt: new Date() });
      console.log(`Created technician: ${tech.name} (${tech.technicianId}) - Phone: ${tech.phone} | Password (shown once): ${initialPassword}`);
    } else {
      existing.currentLocation = tech.currentLocation;
      await existing.save();
      console.log(`Updated technician ${tech.technicianId} to Mumbai coordinates.`);
    }
  }

  // Create an active demo booking if none exists for instant live tracking verification
  const existingActive = await Booking.findOne({ bookingId: 'MTAP-2026-LIVE' });
  // Demo booking only on request (it is sample data, not a real customer): node src/seedTechnicians.js --with-demo-booking
  if (!existingActive && process.argv.includes('--with-demo-booking')) {
    await Booking.create({
      bookingId: 'MTAP-2026-LIVE',
      repairId: 'MTAP-2026-LIVE',
      customerName: 'Rahul Verma',
      mobile: '9876543210',
      email: 'rahul.verma@example.com',
      address: 'Flat 402, Sea Breeze Apartments, Linking Road, Bandra West',
      area: 'Bandra West, Mumbai',
      pincode: '400050',
      customerCoordinates: {
        latitude: 19.0596, // Bandra West, Mumbai
        longitude: 72.8295
      },
      preferredDate: '2026-11-12',
      preferredTime: '02:00 PM - 04:00 PM',
      serviceType: 'Doorstep Repair',
      brand: {
        name: 'Apple',
        slug: 'apple',
        logo: '/assets/brands/apple.svg'
      },
      model: {
        name: 'iPhone 15 Pro',
        image: 'https://images.unsplash.com/photo-1695048133142-1a20484d2569?auto=format&fit=crop&q=80&w=400'
      },
      service: {
        name: 'Screen / Display Replacement'
      },
      price: 6499,
      warranty: '6 Months Assured Replacement Warranty',
      problemDescription: 'Display touch cracked on upper right corner, screen flickers intermittently.',
      status: 'Technician Started Journey',
      technician: {
        technicianId: 'TECH-101',
        name: 'Amit Sharma',
        phone: '9876543210',
        verificationBadge: true,
        specialization: 'Apple Certified Master Technician',
        assignedAt: new Date(Date.now() - 30 * 60 * 1000),
        acceptedAt: new Date(Date.now() - 25 * 60 * 1000)
      },
      liveJourney: {
        isActive: true,
        startedAt: new Date(Date.now() - 10 * 60 * 1000),
        currentLocation: {
          latitude: 19.0657, // BKC, Mumbai
          longitude: 72.8682,
          accuracy: 5,
          speed: 22,
          heading: 30,
          recordedAt: new Date()
        },
        etaMinutes: 14,
        distanceKm: 3.8
      },
      statusHistory: [
        {
          status: 'Booking Received',
          title: 'Booking Received',
          description: 'Doorstep service appointment registered successfully.',
          updatedBy: 'System',
          role: 'System',
          timestamp: new Date(Date.now() - 45 * 60 * 1000)
        },
        {
          status: 'Booking Confirmed',
          title: 'Booking Confirmed',
          description: 'Appointment slot verified by Mtap Operations.',
          updatedBy: 'Admin',
          role: 'Admin',
          timestamp: new Date(Date.now() - 35 * 60 * 1000)
        },
        {
          status: 'Technician Assigned',
          title: 'Technician Assigned',
          description: 'Assigned Amit Sharma (Apple Certified Specialist).',
          updatedBy: 'Admin',
          role: 'Admin',
          timestamp: new Date(Date.now() - 30 * 60 * 1000)
        },
        {
          status: 'Technician Accepted Booking',
          title: 'Booking Accepted',
          description: 'Technician accepted job and pre-tested replacement parts.',
          updatedBy: 'Amit Sharma',
          role: 'Technician',
          timestamp: new Date(Date.now() - 25 * 60 * 1000)
        },
        {
          status: 'Technician Started Journey',
          title: 'Technician On The Way',
          description: 'Amit Sharma departed for your location. Live GPS tracking active.',
          updatedBy: 'Amit Sharma',
          role: 'Technician',
          timestamp: new Date(Date.now() - 10 * 60 * 1000)
        }
      ]
    });
    console.log('Created live demo booking: MTAP-2026-LIVE');
  }

  console.log('Technician seeding completed.');
  process.exit(0);
}

seedTechnicians().catch(err => {
  console.error('Seed error:', err);
  process.exit(1);
});
