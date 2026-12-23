import mongoose from 'mongoose';

// One document per (date, startTime) appointment slot. Created lazily the first time a slot is
// reserved or overridden by an admin. `bookedCount` is only changed with atomic conditional
// updates ($inc guarded by bookedCount < capacity), which prevents overbooking under concurrency.
const timeSlotSchema = new mongoose.Schema({
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // business-local date (IST)
  startTime: { type: String, required: true, match: /^\d{2}:\d{2}$/ },
  endTime: { type: String, required: true, match: /^\d{2}:\d{2}$/ },
  capacity: { type: Number, required: true, min: 0 },
  bookedCount: { type: Number, default: 0, min: 0 },
  isBlocked: { type: Boolean, default: false },
  capacityOverridden: { type: Boolean, default: false },
  note: { type: String, default: '', maxlength: 200 }
}, { timestamps: true });

timeSlotSchema.index({ date: 1, startTime: 1 }, { unique: true });

export default mongoose.model('TimeSlot', timeSlotSchema);
