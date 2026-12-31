import mongoose from 'mongoose';

// Single-use, expiring email verification OTP challenges.
// Only the unique challenge tokenHash and HMAC-SHA256 keyed codeDigest are stored (never plaintext OTPs).
const emailVerificationTokenSchema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
  email: { type: String, required: true },       // the address being verified (a later email change invalidates it)
  purpose: { type: String, enum: ['email_verification'], default: 'email_verification' },
  challengeId: { type: String, default: '' },
  tokenHash: { type: String, required: true },
  codeDigest: { type: String, default: undefined },
  attempts: { type: Number, default: 0 },
  maxAttempts: { type: Number, default: 5 },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
  invalidatedReason: { type: String, default: '' }
}, { timestamps: true });

emailVerificationTokenSchema.index({ tokenHash: 1 }, { unique: true });
emailVerificationTokenSchema.index({ customerId: 1 });
emailVerificationTokenSchema.index({ customerId: 1, purpose: 1, createdAt: -1 });
// Remove used/expired records one day after expiry
emailVerificationTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export default mongoose.model('EmailVerificationToken', emailVerificationTokenSchema);
