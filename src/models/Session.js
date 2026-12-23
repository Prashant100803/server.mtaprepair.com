import mongoose from 'mongoose';

// Server-side customer sessions. The browser only holds an opaque random token in an HttpOnly
// cookie; we store its SHA-256 hash, so a database leak does not yield usable session tokens.
const sessionSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
  csrfToken: { type: String, required: true },
  rememberMe: { type: Boolean, default: false },
  expiresAt: { type: Date, required: true },
  lastSeenAt: { type: Date, default: Date.now },
  userAgent: { type: String, default: '', maxlength: 400 },
  ip: { type: String, default: '' }
}, { timestamps: true });

sessionSchema.index({ tokenHash: 1 }, { unique: true });
sessionSchema.index({ customerId: 1 });
// MongoDB TTL monitor deletes sessions once expiresAt has passed
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('Session', sessionSchema);
