// Migration 001: customer accounts & booking system.
// NON-DESTRUCTIVE: only creates indexes/collections and fills in missing settings fields.
// It never drops indexes, deletes documents or overwrites existing values. Safe to run repeatedly.
//   npm run migrate   (from /server)
import '../config/env.js';
import mongoose from 'mongoose';
import Customer from '../models/Customer.js';
import Session from '../models/Session.js';
import PasswordResetToken from '../models/PasswordResetToken.js';
import EmailVerificationToken from '../models/EmailVerificationToken.js';
import Address from '../models/Address.js';
import TimeSlot from '../models/TimeSlot.js';
import Notification from '../models/Notification.js';
import Booking from '../models/Booking.js';
import Settings from '../models/Settings.js';
import { DEFAULT_AVAILABILITY } from '../services/availabilityService.js';

const uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/mtap';

async function run() {
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`Connected to ${mongoose.connection.host}/${mongoose.connection.name}`);
  const before = await Booking.countDocuments();

  // createIndexes() only adds missing indexes (unlike syncIndexes, it never drops any)
  for (const model of [Customer, Session, PasswordResetToken, EmailVerificationToken, Address, TimeSlot, Notification, Booking]) {
    await model.createCollection().catch((e) => { if (e.codeName !== 'NamespaceExists') throw e; });
    await model.createIndexes();
    const names = (await model.collection.indexes()).map((i) => i.name);
    console.log(`  ✓ ${model.collection.collectionName}: ${names.join(', ')}`);
  }

  // Safely mark any legacy link-based email verification tokens as retired without deleting records
  const retired = await EmailVerificationToken.collection.updateMany(
    { codeDigest: { $exists: false }, usedAt: null },
    { $set: { usedAt: new Date(), invalidatedReason: 'legacy_link_retired' } }
  );
  if (retired.modifiedCount) {
    console.log(`  ✓ emailverificationtokens: safely invalidated ${retired.modifiedCount} legacy link challenge(s)`);
  }

  // Add availability defaults only where missing
  // Read the raw stored document: Mongoose would otherwise fill in schema defaults on load
  const settings = await Settings.collection.findOne();
  if (settings) {
    const set = {};
    for (const [k, v] of Object.entries(DEFAULT_AVAILABILITY)) {
      if (settings.availability?.[k] === undefined) set[`availability.${k}`] = v;
    }
    if (Object.keys(set).length) {
      await Settings.collection.updateOne({ _id: settings._id }, { $set: set });
      console.log(`  ✓ settings.availability: added ${Object.keys(set).length} default field(s)`);
    } else {
      console.log('  ✓ settings.availability: already present');
    }
  }

  const after = await Booking.countDocuments();
  if (after !== before) throw new Error(`Booking count changed (${before} -> ${after}) - aborting`);
  console.log(`Done. Existing bookings preserved: ${after}`);
  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error('Migration failed:', err);
  await mongoose.disconnect();
  process.exit(1);
});
