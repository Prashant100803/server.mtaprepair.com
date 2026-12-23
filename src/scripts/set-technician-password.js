// Set or reset technician terminal passwords from the command line.
//   npm run tech:password -- TECH-101           -> random password for one technician (printed once)
//   npm run tech:password -- 9876543210         -> same, by mobile number (or email)
//   npm run tech:password -- --all              -> new random password for EVERY technician
//   TECH_NEW_PASSWORD='...' npm run tech:password -- TECH-101   -> set a password you choose
// Changing a password signs that technician out of every device.
import '../config/env.js';
import crypto from 'crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import Technician from '../models/Technician.js';
import { staffPasswordProblem } from '../utils/passwordPolicy.js';

const target = (process.argv[2] || '').trim();
if (!target) {
  console.error('Usage: npm run tech:password -- <TECH-ID | mobile | email | --all>');
  process.exit(1);
}
const provided = process.env.TECH_NEW_PASSWORD;
if (provided !== undefined) {
  if (target === '--all') { console.error('TECH_NEW_PASSWORD cannot be used with --all (each technician needs their own password).'); process.exit(1); }
  const problem = staffPasswordProblem(provided);
  if (problem) { console.error(problem); process.exit(1); }
}
const randomPassword = () => crypto.randomBytes(9).toString('base64url') + String(crypto.randomInt(10));

await mongoose.connect(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/mtap');
const filter = target === '--all' ? {} : { $or: [{ technicianId: target.toUpperCase() }, { phone: target }, { email: target.toLowerCase() }] };
const techs = await Technician.find(filter);
if (!techs.length) {
  console.error(`No technician found for "${target}".`);
  await mongoose.disconnect();
  process.exit(1);
}
for (const tech of techs) {
  const password = provided || randomPassword();
  tech.password = await bcrypt.hash(password, 12);
  tech.passwordChangedAt = new Date();
  await tech.save();
  console.log(`${tech.technicianId}  ${tech.name.padEnd(20)}  mobile ${tech.phone}  ->  ${provided ? '(password you chose)' : password}`);
}
await mongoose.disconnect();
console.log(`\nUpdated ${techs.length} technician(s). They have been signed out everywhere and must sign in with the new password.`);
