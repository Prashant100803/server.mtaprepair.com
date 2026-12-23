import mongoose from 'mongoose';

export const REPAIR_STATUSES = [
  // Standardized State Machine Enums
  'REQUESTED',
  'CONFIRMED',
  'TECHNICIAN_ASSIGNED',
  'ACCEPTED',
  'EN_ROUTE',
  'NEARBY',
  'ARRIVED',
  'REPAIR_IN_PROGRESS',
  'REPAIR_COMPLETED',
  'PAYMENT_CONFIRMED',
  'COMPLETED',
  'CANCELLED',
  'REJECTED',
  'RESCHEDULED',
  // Descriptive Titles
  'Booking Received',
  'Booking Confirmed',
  'Technician Assigned',
  'Technician Accepted Booking',
  'Technician Started Journey',
  'Technician On The Way',
  'Technician Nearby',
  'Technician Arrived',
  'Repair Inspection Started',
  'Repair Estimate Generated',
  'Customer Approved Estimate',
  'Repair In Progress',
  'Repair Completed',
  'Quality Check In Progress',
  'Quality Check Completed',
  'Payment Pending',
  'Payment Completed',
  'Service Completed',
  // Backward compatibility
  'Pending',
  'Confirmed',
  'In Progress',
  'Completed',
  'Cancelled',
  'Rejected'
];

const statusHistoryItemSchema = new mongoose.Schema({
  status: { type: String, required: true },
  title: { type: String, default: '' },
  description: { type: String, default: '' },
  updatedBy: { type: String, default: 'System' },
  role: { type: String, enum: ['System', 'Admin', 'Technician', 'Customer'], default: 'System' },
  timestamp: { type: Date, default: Date.now }
}, { _id: false });

const bookingSchema = new mongoose.Schema({
  bookingId: { type: String, required: true, unique: true, index: true },
  repairId: { type: String, index: true }, // Alias for bookingId e.g. MTAP-2026-XXXX
  customerName: { 
    type: String, 
    required: [true, 'Customer name is required'], 
    trim: true,
    minlength: [2, 'Name must be at least 2 characters']
  },
  mobile: { 
    type: String, 
    required: [true, 'Mobile number is required'], 
    trim: true,
    match: [/^[6-9]\d{9}$/, 'Please enter a valid 10-digit mobile number.']
  },
  email: { 
    type: String, 
    default: '', 
    trim: true,
    lowercase: true,
    validate: {
      validator: function(v) {
        if (!v || v === '') return true;
        if (v.includes('..')) return false;
        return /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/.test(v);
      },
      message: 'Please enter a valid email address.'
    }
  },
  address: { type: String, required: true },
  area: { type: String, required: true },
  pincode: { type: String, default: '400050' }, // Mumbai
  addressDetails: {
    flatNo: { type: String, default: '' },
    buildingName: { type: String, default: '' },
    floor: { type: String, default: '' },
    landmark: { type: String, default: '' },
    formattedAddress: { type: String, default: '' }
  },
  // Only set when the customer pins their location. No default: an invented point would produce
  // wrong navigation, distance and ETA. (Older records may hold the former default 19.0596/72.8295,
  // which utils/bookingAccess.coordsOf treats as "unknown".)
  customerCoordinates: {
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
    accuracy: { type: Number, default: 5 }
  },
  // Service Handover OTP
  serviceOtp: {
    code: { type: String, default: () => Math.floor(1000 + Math.random() * 9000).toString() },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 24 * 60 * 60 * 1000) },
    isVerified: { type: Boolean, default: false },
    verifiedAt: { type: Date, default: null }
  },
  preferredDate: { type: String, required: true },
  preferredTime: { type: String, required: true },
  serviceType: {
    type: String,
    enum: ['Doorstep Repair', 'Service Centre Visit'],
    default: 'Doorstep Repair'
  },
  brand: {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'Brand' },
    name: { type: String, required: true },
    slug: { type: String, default: '' },
    logo: { type: String, default: '' }
  },
  model: {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'DeviceModel' },
    name: { type: String, required: true },
    image: { type: String, default: '' }
  },
  service: {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'RepairService' },
    name: { type: String, required: true }
  },
  price: { type: Number, required: true },
  warranty: { type: String, default: '6 Months Assured' },
  problemDescription: { type: String, default: '' },
  devicePhoto: { type: String, default: '' },
  deviceVideo: { type: String, default: '' },
  status: {
    type: String,
    enum: REPAIR_STATUSES,
    default: 'Booking Received'
  },
  
  // Technician Assignment
  technician: {
    technicianId: { type: String, default: null },
    name: { type: String, default: null },
    phone: { type: String, default: null },
    profileImage: { type: String, default: null },
    verificationBadge: { type: Boolean, default: true },
    specialization: { type: String, default: '' },
    rating: { type: Number, default: null },
    assignedAt: { type: Date, default: null },
    acceptedAt: { type: Date, default: null }
  },

  // 17-Step Status Timeline Log
  statusHistory: [statusHistoryItemSchema],

  // Live GPS Journey
  liveJourney: {
    isActive: { type: Boolean, default: false },
    startedAt: { type: Date, default: null },
    arrivedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    originLocation: {
      latitude: { type: Number, default: null },
      longitude: { type: Number, default: null },
      recordedAt: { type: Date, default: Date.now }
    },
    currentLocation: {
      latitude: { type: Number, default: null },
      longitude: { type: Number, default: null },
      accuracy: { type: Number, default: 10 },
      speed: { type: Number, default: 0 },
      heading: { type: Number, default: 0 },
      recordedAt: { type: Date, default: Date.now }
    },
    etaMinutes: { type: Number, default: null },  // real values only (null = unknown)
    distanceKm: { type: Number, default: null },
    routePolyline: [{
      lat: { type: Number, required: true },
      lng: { type: Number, required: true }
    }],
    turnByTurnUrl: { type: String, default: '' },
    batteryLevel: { type: Number, default: null }, // only a real device reading
    isMockDetected: { type: Boolean, default: false }
  },

  // Repair Inspection & Estimate
  estimate: {
    isGenerated: { type: Boolean, default: false },
    partsCost: { type: Number, default: 0 },
    serviceCost: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    totalCost: { type: Number, default: 0 },
    notes: { type: String, default: '' },
    isApprovedByCustomer: { type: Boolean, default: false },
    generatedAt: { type: Date, default: null },
    approvedAt: { type: Date, default: null }
  },

  // Quality Check
  qualityCheck: {
    isCompleted: { type: Boolean, default: false },
    displayTouchPassed: { type: Boolean, default: true },
    cameraPassed: { type: Boolean, default: true },
    audioSpeakerPassed: { type: Boolean, default: true },
    chargingPassed: { type: Boolean, default: true },
    networkWifiPassed: { type: Boolean, default: true },
    notes: { type: String, default: 'All hardware diagnostics passed inspection checklist.' },
    completedAt: { type: Date, default: null }
  },

  // Payment
  payment: {
    status: {
      type: String,
      enum: ['Pending', 'Completed', 'Cash on Delivery', 'Paid Online'],
      default: 'Pending'
    },
    method: { type: String, default: 'UPI / Cash' },
    amount: { type: Number, default: 0 },
    transactionId: { type: String, default: '' },
    paidAt: { type: Date, default: null }
  },

  technicianNotes: { type: String, default: '' },
  whatsappNotificationSent: { type: Boolean, default: false },

  // ---- Customer account booking system (additive; legacy bookings simply lack these) ----
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null },
  // Client-generated key per booking attempt: repeated clicks / network retries return the same booking
  idempotencyKey: { type: String, default: undefined },
  // Reserved appointment slot (business-local date, IST)
  slot: {
    date: { type: String, default: null },
    startTime: { type: String, default: null },
    endTime: { type: String, default: null }
  },
  location: {
    landmark: { type: String, default: '' },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    pincode: { type: String, default: '' },
    instructions: { type: String, default: '' }
  },
  priceBreakdown: {
    source: { type: String, enum: ['model_pricing', 'service_base_price', 'legacy_client'], default: 'legacy_client' },
    serviceBasePrice: { type: Number, default: null },
    computedAt: { type: Date, default: null }
  },
  cancellation: {
    reason: { type: String, default: '' },
    by: { type: String, enum: ['', 'Customer', 'Admin'], default: '' },
    at: { type: Date, default: null }
  },
  rejection: {
    reason: { type: String, default: '' },
    at: { type: Date, default: null }
  },
  rescheduleHistory: [{
    _id: false,
    from: { date: String, startTime: String },
    to: { date: String, startTime: String },
    by: { type: String, enum: ['Customer', 'Admin'] },
    reason: { type: String, default: '' },
    at: { type: Date, default: Date.now }
  }]
}, { timestamps: true });

bookingSchema.index({ customerId: 1, createdAt: -1 });
bookingSchema.index({ 'slot.date': 1, 'slot.startTime': 1 });
bookingSchema.index({ status: 1 });
// Unique per customer + key; partial so legacy bookings without a key are unaffected
bookingSchema.index(
  { customerId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

// Ensure repairId matches bookingId
bookingSchema.pre('save', function() {
  if (!this.repairId && this.bookingId) {
    this.repairId = this.bookingId;
  }
});

export default mongoose.model('Booking', bookingSchema);
