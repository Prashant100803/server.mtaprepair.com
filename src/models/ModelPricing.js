import mongoose from 'mongoose';

const modelPricingSchema = new mongoose.Schema({
  modelId: { type: mongoose.Schema.Types.ObjectId, ref: 'DeviceModel', required: true },
  serviceId: { type: mongoose.Schema.Types.ObjectId, ref: 'RepairService', required: true },
  price: { type: Number, required: true },
  originalPrice: { type: Number, default: 0 },
  discountPercent: { type: Number, default: 0 },
  warranty: { type: String, default: '6 Months Assured' },
  turnaroundTime: { type: String, default: '30-45 Mins' },
  isAvailable: { type: Boolean, default: true },
  notes: { type: String, default: '' }
}, { timestamps: true });

modelPricingSchema.index({ modelId: 1, serviceId: 1 }, { unique: true });

export default mongoose.model('ModelPricing', modelPricingSchema);
