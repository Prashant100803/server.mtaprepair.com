import mongoose from 'mongoose';

// Delivery log for customer emails. Stores WHAT was sent to whom and the mail server's answer -
// never the email body, links, tokens or passwords. Old entries expire after 180 days.
const emailLogSchema = new mongoose.Schema({
  // Optional idempotency key: the same key is only ever sent once (e.g. "booking_approved:MTAP-...")
  key: { type: String, default: undefined },
  type: { type: String, required: true, index: true },
  to: { type: String, required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null },
  bookingId: { type: String, default: null },
  subject: { type: String, default: '' },
  status: { type: String, enum: ['pending', 'sent', 'failed', 'not_configured', 'skipped', 'rate_limited'], default: 'pending', index: true },
  attempts: { type: Number, default: 0 },
  messageId: { type: String, default: '' },
  error: { type: String, default: '' },
  sentAt: { type: Date, default: null }
}, { timestamps: true });

emailLogSchema.index({ key: 1 }, { unique: true, partialFilterExpression: { key: { $type: 'string' } } });
emailLogSchema.index({ to: 1, createdAt: -1 });
emailLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 3600 });

export default mongoose.model('EmailLog', emailLogSchema);
