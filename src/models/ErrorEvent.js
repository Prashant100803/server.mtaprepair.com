// One document per distinct error ("issue"), grouped by fingerprint, with an occurrence counter.
// Kept for 90 days after it was last seen.
import mongoose from 'mongoose';

const errorEventSchema = new mongoose.Schema({
  fingerprint: { type: String, required: true, unique: true },
  source: { type: String, enum: ['server', 'client', 'process'], required: true },
  message: { type: String, required: true },
  stack: { type: String, default: '' },
  method: { type: String, default: '' },
  path: { type: String, default: '' },
  status: { type: Number },
  url: { type: String, default: '' },        // page URL for browser errors (query string removed)
  userAgent: { type: String, default: '' },
  release: { type: String, default: '' },
  count: { type: Number, default: 1 },
  firstSeen: { type: Date, default: Date.now },
  lastSeen: { type: Date, default: Date.now },
  resolved: { type: Boolean, default: false },
  resolvedAt: { type: Date },
  lastAlertAt: { type: Date },
  lastAlertStatus: { type: String, default: '' }
}, { timestamps: false });

errorEventSchema.index({ resolved: 1, lastSeen: -1 });
errorEventSchema.index({ lastSeen: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export default mongoose.model('ErrorEvent', errorEventSchema);
