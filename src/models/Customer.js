import mongoose from 'mongoose';

// Customer accounts. Deliberately a separate collection from AdminUser: customer auth can never
// produce an admin identity, and `role` is fixed to 'customer' and immutable.
const customerSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 70 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
  mobile: { type: String, required: true, trim: true, match: /^[6-9]\d{9}$/ },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['customer'], default: 'customer', immutable: true },
  isActive: { type: Boolean, default: true },
  emailVerified: { type: Boolean, default: false },
  emailVerifiedAt: { type: Date, default: null },
  // Outcome of the last verification email: 'sent' (accepted by the mail server), 'failed', 'not_configured' or '' (unknown)
  verificationEmailStatus: { type: String, default: '' },
  termsAcceptedAt: { type: Date, required: true },
  lastLoginAt: { type: Date, default: null },
  passwordChangedAt: { type: Date, default: null },
  failedLoginCount: { type: Number, default: 0 },
  lockedUntil: { type: Date, default: null },
  // Devices this account has signed in from (hash of browser + system + device type) - for new-device alerts
  knownDevices: { type: [{ hash: String, label: String, firstSeenAt: Date, lastSeenAt: Date, _id: false }], default: [], select: false }
}, { timestamps: true });

customerSchema.index({ email: 1 }, { unique: true });
customerSchema.index({ mobile: 1 });
customerSchema.index({ createdAt: -1 });

customerSchema.methods.toPublic = function () {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    mobile: this.mobile,
    role: this.role,
    emailVerified: this.emailVerified,
    verificationEmailStatus: this.verificationEmailStatus || '',
    createdAt: this.createdAt
  };
};

export default mongoose.model('Customer', customerSchema);
