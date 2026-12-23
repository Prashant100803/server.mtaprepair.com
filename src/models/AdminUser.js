import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const adminUserSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  // Login tokens issued before this moment are rejected (set whenever the password changes)
  passwordChangedAt: { type: Date },
  role: { type: String, default: 'admin' },
  name: { type: String, default: 'Mtap Admin' }
}, { timestamps: true });

adminUserSchema.methods.comparePassword = async function(candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

export default mongoose.model('AdminUser', adminUserSchema);
