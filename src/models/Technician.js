import mongoose from 'mongoose';

const technicianSchema = new mongoose.Schema({
  technicianId: { 
    type: String, 
    required: true, 
    unique: true 
  },
  name: { 
    type: String, 
    required: [true, 'Technician name is required'],
    trim: true 
  },
  phone: { 
    type: String, 
    required: [true, 'Mobile number is required'],
    unique: true,
    trim: true,
    match: [/^[6-9]\d{9}$/, 'Please enter a valid 10-digit mobile number.']
  },
  email: { 
    type: String, 
    required: [true, 'Email is required'],
    unique: true,
    trim: true,
    lowercase: true 
  },
  password: { 
    type: String, 
    required: true 
  },
  // Login tokens issued before this moment are rejected (set whenever the password changes)
  passwordChangedAt: { type: Date },
  profileImage: { type: String, default: '' }, // a real photo uploaded by the admin, otherwise initials are shown
  verificationBadge: { 
    type: Boolean, 
    default: true 
  },
  specialization: { 
    type: String, 
    default: 'Apple & Android Certified Master Technician' 
  },
  experience: { 
    type: String, 
    default: '5+ Years Field Experience' 
  },
  rating: { type: Number, default: null }, // set only from real customer ratings
  totalRepairs: { type: Number, default: 0 }, // incremented on each completed service
  availabilityStatus: { 
    type: String, 
    enum: ['Available', 'On Job', 'Offline'],
    default: 'Available' 
  },
  currentLocation: {
    // Set only from a real GPS fix (no default position; older records may hold the former
    // placeholder 19.0657/72.8682, which utils/bookingAccess treats as unknown)
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
    accuracy: { type: Number, default: 10 },
    speed: { type: Number, default: 0 },
    heading: { type: Number, default: 0 },
    updatedAt: { type: Date, default: Date.now }
  },
  activeBookingId: { 
    type: String, 
    default: null 
  },
  isActive: { 
    type: Boolean, 
    default: true 
  }
}, { timestamps: true });

export default mongoose.model('Technician', technicianSchema);
