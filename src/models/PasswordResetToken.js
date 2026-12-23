import mongoose from 'mongoose';

// Single-use, expiring password reset tokens. Only the SHA-256 hash of the token is stored.
const passwordResetTokenSchema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
  tokenHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
  requestedIp: { type: String, default: '' }
}, { timestamps: true });

passwordResetTokenSchema.index({ tokenHash: 1 }, { unique: true });
passwordResetTokenSchema.index({ customerId: 1 });
// Keep used/expired tokens for 1 day for auditing, then let MongoDB remove them
passwordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export default mongoose.model('PasswordResetToken', passwordResetTokenSchema);
