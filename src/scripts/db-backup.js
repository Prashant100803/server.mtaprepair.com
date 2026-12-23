// Full logical backup of the MongoDB database to JSON files (Extended JSON keeps ObjectIds, dates etc.).
//   npm run db:backup                         -> server/backups/<timestamp>/ (database + uploaded files)
//   npm run db:backup -- --keep 14            -> also delete all but the newest 14 automatic backups
//   npm run db:backup -- D:\safe-place        -> custom folder (retention never touches custom folders)
//   --no-uploads                              -> database only
// Read-only: never modifies the database. Use alongside your host's own backups (e.g. Atlas snapshots).
import '../config/env.js';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { uploadsDir as getUploadsDir } from '../config/paths.js';

const { EJSON } = mongoose.mongo.BSON;
const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--keep');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupsRoot = path.resolve(here, '../../backups');
const outDir = path.resolve(positional[0] || path.join(backupsRoot, stamp));
const keep = opt('--keep') ? Math.max(1, parseInt(opt('--keep'), 10)) : null;

await mongoose.connect(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/mtap');
const db = mongoose.connection.db;
fs.mkdirSync(outDir, { recursive: true });

const manifest = { database: db.databaseName, createdAt: new Date().toISOString(), collections: {} };
for (const { name } of (await db.listCollections().toArray()).sort((a, b) => a.name.localeCompare(b.name))) {
  if (name.startsWith('system.')) continue;
  const docs = await db.collection(name).find({}).sort({ _id: 1 }).toArray();
  const indexes = await db.collection(name).indexes();
  const json = EJSON.stringify(docs, { relaxed: false });
  fs.writeFileSync(path.join(outDir, `${name}.json`), json);
  fs.writeFileSync(path.join(outDir, `${name}.indexes.json`), EJSON.stringify(indexes, { relaxed: false }));
  manifest.collections[name] = { count: docs.length, sha256: crypto.createHash('sha256').update(json).digest('hex') };
  console.log(`  ${name.padEnd(22)} ${docs.length} document(s)`);
}
// Uploaded files (customer photos, admin images). Derived WebP copies are skipped: npm run images:optimize recreates them.
if (!flag('--no-uploads')) {
  const uploadsDir = getUploadsDir(); // server/uploads, or UPLOAD_DIR when set
  const dest = path.join(outDir, 'uploads');
  fs.mkdirSync(dest, { recursive: true });
  manifest.uploads = {};
  for (const name of fs.readdirSync(uploadsDir)) {
    if (/\.(opt|w\d+)\.webp$/.test(name) || name.startsWith('.')) continue;
    const buf = fs.readFileSync(path.join(uploadsDir, name));
    fs.writeFileSync(path.join(dest, name), buf);
    manifest.uploads[name] = crypto.createHash('sha256').update(buf).digest('hex');
  }
  console.log(`  uploads                ${Object.keys(manifest.uploads).length} file(s)`);
}

fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
await mongoose.disconnect();
console.log(`\nBackup written to ${outDir}`);

// Retention: only for automatic backups in server/backups (timestamp-named folders)
if (keep && outDir.startsWith(backupsRoot)) {
  const old = fs.readdirSync(backupsRoot).filter((d) => /^\d{4}-\d{2}-\d{2}T/.test(d) && fs.existsSync(path.join(backupsRoot, d, 'manifest.json'))).sort();
  for (const d of old.slice(0, Math.max(0, old.length - keep))) {
    fs.rmSync(path.join(backupsRoot, d), { recursive: true, force: true });
    console.log(`  removed old backup ${d} (keeping newest ${keep})`);
  }
}
