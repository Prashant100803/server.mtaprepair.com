// Checks the database in MONGO_URI (e.g. MongoDB Atlas): connection, TLS, version, permissions and
// what data is there. Read-only for your collections; uses a temporary collection to test writing.
// Never prints the connection string or password.   npm run db:check
process.env.MTAP_CHECK_ONLY = '1';
await import('../config/env.js');
const { default: mongoose } = await import('mongoose');

const uri = process.env.MONGO_URI || '';
if (!uri) { console.error('MONGO_URI is not set in server/.env'); process.exit(1); }
const host = (uri.match(/@([^/?]+)/) || uri.match(/\/\/([^/?]+)/) || [])[1] || '?';
console.log(`Target: ${uri.startsWith('mongodb+srv://') ? 'Atlas/SRV' : 'standard'} host ${host.replace(/:[^:]*$/, '')}`);
try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  const info = await db.admin().command({ buildInfo: 1 }).catch(() => ({}));
  console.log(`Connected: OK · database "${db.databaseName}" · MongoDB ${info.version || '?'} · TLS ${/tls=true|ssl=true/.test(uri) || uri.startsWith('mongodb+srv://') ? 'on' : 'off (local only)'}`);
  const tmp = db.collection('_mtap_connectivity_check');
  await tmp.insertOne({ at: new Date() });
  await tmp.drop();
  console.log('Write permission: OK (temporary test collection created and removed)');
  const cols = (await db.listCollections().toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.')).sort();
  if (!cols.length) console.log('Database is EMPTY - ready for a restore (npm run db:restore -- <backup> ' + db.databaseName + ').');
  else for (const c of cols) console.log(`  ${c.padEnd(22)} ${await db.collection(c).estimatedDocumentCount()} document(s)`);
  await mongoose.disconnect();
} catch (e) {
  console.error('Database check failed:', e.message.replace(uri, '<MONGO_URI>'));
  console.error('Atlas tips: add this machine\'s IP in Network Access, check the user/password and that the URI ends with /mtap');
  process.exit(1);
}
