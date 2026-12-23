// Set (or reset) an admin user's password from the command line.
//   npm run admin:password                       -> generates a strong random password for "admin" and prints it once
//   ADMIN_NEW_PASSWORD='...' npm run admin:password -- someuser   -> sets the given password (min 12 chars)
import '../config/env.js';
import crypto from 'crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import AdminUser from '../models/AdminUser.js';
import { staffPasswordProblem } from '../utils/passwordPolicy.js';

const username = (process.argv[2] || 'admin').toLowerCase();
const provided = process.env.ADMIN_NEW_PASSWORD;
if (provided !== undefined && (provided.length < 12 || staffPasswordProblem(provided))) {
  console.error('ADMIN_NEW_PASSWORD must be at least 12 characters and contain a letter and a number.');
  process.exit(1);
}
const password = provided || crypto.randomBytes(15).toString('base64url');

await mongoose.connect(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/mtap');
const admin = await AdminUser.findOne({ $or: [{ username }, { email: username }] });
if (!admin) {
  console.error(`No admin user "${username}" found.`);
  await mongoose.disconnect();
  process.exit(1);
}
admin.password = await bcrypt.hash(password, 12);
admin.passwordChangedAt = new Date(); // signs the admin out on every other device
await admin.save();
await mongoose.disconnect();
console.log(`Password updated for admin "${admin.username}". Existing admin sessions have been signed out.`);
if (!provided) console.log(`New password (shown once - store it in a password manager): ${password}`);
