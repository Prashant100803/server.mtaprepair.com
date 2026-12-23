import mongoose from 'mongoose';

const addressSchema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
  label: { type: String, default: 'Home', trim: true, maxlength: 30 },
  fullAddress: { type: String, required: true, trim: true, maxlength: 300 },
  landmark: { type: String, default: '', trim: true, maxlength: 120 },
  area: { type: String, default: '', trim: true, maxlength: 120 },
  city: { type: String, required: true, trim: true, maxlength: 60 },
  state: { type: String, required: true, trim: true, maxlength: 60 },
  pincode: { type: String, required: true, match: /^[1-9]\d{5}$/ },
  coordinates: {
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null }
  },
  isDefault: { type: Boolean, default: false }
}, { timestamps: true });

addressSchema.index({ customerId: 1, createdAt: -1 });

export default mongoose.model('Address', addressSchema);
