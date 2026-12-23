import mongoose from 'mongoose';

export const NOTIFICATION_TYPES = [
  'registration',
  'email_verification',
  'booking_received',
  'booking_approved',
  'booking_rejected',
  'booking_cancelled',
  'booking_rescheduled',
  'booking_in_progress',
  'service_completed',
  'password_reset',
  'password_changed',
  'welcome',
  'technician_assigned',
  'payment_receipt',
  'login_alert',
  'login_new_device'
];

const notificationSchema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
  type: { type: String, enum: NOTIFICATION_TYPES, required: true },
  title: { type: String, required: true, maxlength: 140 },
  message: { type: String, required: true, maxlength: 1000 },
  bookingId: { type: String, default: null },
  readAt: { type: Date, default: null },
  // Email delivery is tracked honestly: 'sent' only when the SMTP server accepted the message.
  email: {
    status: { type: String, enum: ['pending', 'sent', 'failed', 'not_configured', 'skipped', 'rate_limited'], default: 'pending' },
    to: { type: String, default: '' },
    messageId: { type: String, default: '' },
    error: { type: String, default: '' },
    attemptedAt: { type: Date, default: null }
  }
}, { timestamps: true });

notificationSchema.index({ customerId: 1, createdAt: -1 });
notificationSchema.index({ customerId: 1, readAt: 1 });

export default mongoose.model('Notification', notificationSchema);
