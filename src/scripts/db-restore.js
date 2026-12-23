// Restore a backup made by db-backup.js into a database.
//   npm run db:restore -- <backupFolder> <targetDatabaseName> [--uploads-to <folder>]
//   --uploads-to copies the backed-up uploaded files into <folder> (existing files are never overwritten)
// SAFETY: refuses to write into a database that already contains documents unless --into-non-empty
// is given, and never drops anything. Restore into a NEW database first, check it, then switch MONGO_URI.
import '../config/env.js';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';

const { EJSON } = mongoose.mongo.BSON;
const argv = process.argv.slice(2);
const uploadsTo = argv.includes('--uploads-to') ? argv[argv.indexOf('--uploads-to') + 1] : null;
const [folder, target] = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--uploads-to');
const allowNonEmpty = process.argv.includes('--into-non-empty');
if (!folder || !target) {
  console.error('Usage: npm run db:restore -- <backupFolder> <targetDatabaseName> [--into-non-empty]');
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));

await mongoose.connect(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/mtap');
const db = mongoose.connection.useDb(target, { useCache: false }).db;
let existing = 0;
for (const { name } of await db.listCollections().toArray()) existing += await db.collection(name).countDocuments();
if (existing > 0 && !allowNonEmpty) {
  console.error(`Refusing: database "${target}" already holds ${existing} document(s). Restore into a new database name.`);
  await mongoose.disconnect();
  process.exit(1);
}

let ok = true;
for (const [name, meta] of Object.entries(manifest.collections)) {
  const raw = fs.readFileSync(path.join(folder, `${name}.json`), 'utf8');
  if (crypto.createHash('sha256').update(raw).digest('hex') !== meta.sha256) {
    console.error(`  ${name}: checksum mismatch - backup file is damaged or was edited`);
    ok = false;
    continue;
  }
  const docs = EJSON.parse(raw, { relaxed: false });
  if (docs.length) await db.collection(name).insertMany(docs, { ordered: false });
  else await db.createCollection(name).catch(() => {});
  const idxFile = path.join(folder, `${name}.indexes.json`);
  if (fs.existsSync(idxFile)) {
    for (const ix of EJSON.parse(fs.readFileSync(idxFile, 'utf8'), { relaxed: false })) {
      if (ix.name === '_id_') continue;
      const { key, v, ns, ...opts } = ix;
      await db.collection(name).createIndex(key, opts).catch((e) => console.warn(`  ${name}: index ${ix.name} skipped (${e.message})`));
    }
  }
  const count = await db.collection(name).countDocuments();
  const match = count === meta.count;
  if (!match) ok = false;
  console.log(`  ${name.padEnd(22)} ${count}/${meta.count} ${match ? 'OK' : 'MISMATCH'}`);
}
if (uploadsTo && manifest.uploads) {
  fs.mkdirSync(uploadsTo, { recursive: true });
  let copied = 0, skipped = 0;
  for (const [name, sha] of Object.entries(manifest.uploads)) {
    const src = path.join(folder, 'uploads', name);
    const dst = path.join(uploadsTo, path.basename(name));
    const buf = fs.readFileSync(src);
    if (crypto.createHash('sha256').update(buf).digest('hex') !== sha) { console.error(`  upload ${name}: checksum mismatch`); ok = false; continue; }
    if (fs.existsSync(dst)) { skipped++; continue; }
    fs.writeFileSync(dst, buf);
    copied++;
  }
  console.log(`  uploads                ${copied} restored, ${skipped} already present (not overwritten)`);
}
await mongoose.disconnect();
console.log(ok ? `\nRestore into "${target}" complete and verified.` : '\nRestore finished WITH PROBLEMS - see above.');
process.exit(ok ? 0 : 1);
