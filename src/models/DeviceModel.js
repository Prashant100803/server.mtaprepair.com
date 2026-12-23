import mongoose from 'mongoose';

const deviceModelSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, lowercase: true, trim: true },
  brandId: { type: mongoose.Schema.Types.ObjectId, ref: 'Brand', required: true },
  brandName: { type: String, required: true },
  image: { type: String, default: '' },
  releaseYear: { type: Number, default: new Date().getFullYear() },
  series: { type: String, default: '' },
  isActive: { type: Boolean, default: true },
  featured: { type: Boolean, default: false },
  order: { type: Number, default: 0 }
}, { timestamps: true });

deviceModelSchema.index({ brandId: 1, slug: 1 }, { unique: true });

export default mongoose.model('DeviceModel', deviceModelSchema);
