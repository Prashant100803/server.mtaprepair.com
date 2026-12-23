import mongoose from 'mongoose';

const repairServiceSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  description: { type: String, required: true },
  icon: { type: String, default: 'Wrench' },
  image: { type: String, default: '' },
  basePrice: { type: Number, default: 999 },
  warranty: { type: String, default: '6 Months Warranty' },
  estimatedTime: { type: String, default: '30-45 Mins' },
  highlights: [{ type: String }],
  isActive: { type: Boolean, default: true },
  order: { type: Number, default: 0 }
}, { timestamps: true });

export default mongoose.model('RepairService', repairServiceSchema);
