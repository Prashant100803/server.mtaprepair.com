import mongoose from 'mongoose';

const settingsSchema = new mongoose.Schema({
  websiteName: { type: String, default: 'Mtap' },
  tagline: { type: String, default: 'Doorstep Mobile Repair Services' },
  businessPhone: { type: String, default: '+91 98765 43210' },
  businessWhatsApp: { type: String, default: '+919876543210' },
  businessEmail: { type: String, default: 'support@mtap.in' },
  workingHours: { type: String, default: 'Mon - Sun: 9:00 AM – 9:00 PM' },
  serviceArea: { type: String, default: 'Major Metros & Surrounding Localities' },
  doorstepEnabled: { type: Boolean, default: true },
  serviceCentreEnabled: { type: Boolean, default: true },
  websiteLogo: { type: String, default: '' },
  
  // Hero section customizable fields
  heroHeading: { type: String, default: 'Your Phone Deserves Expert Care.' },
  heroDescription: { type: String, default: 'Professional smartphone repairs, quality replacement parts, and convenient service right at your doorstep.' },
  heroImage: { type: String, default: '/images/doorstep-technician.jpg' },
  heroTrustIndicators: {
    type: [String],
    default: ['Doorstep Service', 'Quality Parts', 'Warranty Assured']
  },
  
  // About section customizable fields
  aboutHeading: { type: String, default: 'Technology Deserves Better Care.' },
  aboutImage: { type: String, default: '' },
  aboutDescription: { 
    type: String, 
    default: 'Mtap is focused on making smartphone repair simple, convenient, and reliable. We aim to provide professional repair solutions with transparent pricing, quality components, and customer-focused service.' 
  },
  aboutPoints: {
    type: [String],
    default: [
      'Certified technicians with 5+ years hands-on micro-soldering experience',
      'Rigorous 40-point post-repair quality & sensor diagnostic inspection',
      'Up to 1 year hassle-free doorstep replacement warranty',
      'Zero advance fees — pay securely only after 100% satisfaction'
    ]
  },
  
  // Footer & Social
  footerText: { type: String, default: 'Mtap – The trusted doorstep smartphone repair partner.' },
  socialFacebook: { type: String, default: 'https://facebook.com/mtap' },
  socialInstagram: { type: String, default: 'https://instagram.com/mtap' },
  socialTwitter: { type: String, default: 'https://twitter.com/mtap' },

  // Appointment availability (all times are business-local, Asia/Kolkata)
  availability: {
    openTime: { type: String, default: '09:00', match: /^\d{2}:\d{2}$/ },
    closeTime: { type: String, default: '21:00', match: /^\d{2}:\d{2}$/ },
    slotMinutes: { type: Number, default: 120, min: 30, max: 480 },
    capacityPerSlot: { type: Number, default: 3, min: 0, max: 100 },
    closedWeekdays: { type: [Number], default: [] }, // 0 = Sunday ... 6 = Saturday
    closedDates: { type: [String], default: [] },    // 'YYYY-MM-DD' holidays
    bookingWindowDays: { type: Number, default: 30, min: 1, max: 180 },
    minLeadMinutes: { type: Number, default: 60, min: 0, max: 2880 },
    customerCancelCutoffMinutes: { type: Number, default: 120, min: 0, max: 2880 }
  }
}, { timestamps: true });

export default mongoose.model('Settings', settingsSchema);
