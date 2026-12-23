import mongoose from 'mongoose';

// Single-use, expiring email verification tokens. Only the SHA-256 hash of the token is stored.
const emailVerificationTokenSchema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
  email: { type: String, required: true },       // the address being verified (a later email change invalidates it)
  tokenHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null }
}, { timestamps: true });

emailVerificationTokenSchema.index({ tokenHash: 1 }, { unique: true });
emailVerificationTokenSchema.index({ customerId: 1 });
// Remove used/expired tokens one day after expiry
emailVerificationTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export default mongoose.model('EmailVerificationToken', emailVerificationTokenSchema);
