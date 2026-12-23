// Create optimised WebP copies for every existing upload (originals are never modified).
//   npm run images:optimize
import path from 'path';
import fs from 'fs';
import { optimizeImage, OPTIMIZABLE, VARIANT_WIDTHS, ensureVariant } from '../services/imageOptimizer.js';
import { uploadsDir } from '../config/paths.js';

const dir = uploadsDir(); // server/uploads, or UPLOAD_DIR when set
let saved = 0;
for (const name of fs.readdirSync(dir)) {
  if (!OPTIMIZABLE.test(name)) continue;
  const r = await optimizeImage(path.join(dir, name));
  if (r.status === 'created') saved += r.before - r.after;
  if (['created', 'exists'].includes(r.status)) for (const w of VARIANT_WIDTHS) await ensureVariant(path.join(dir, name), w);
  console.log(`  ${name.padEnd(45)} ${r.status}${r.before ? `  ${Math.round(r.before / 1024)} KB -> ${Math.round(r.after / 1024)} KB` : ''}`);
}
console.log(`\nSaved ${Math.round(saved / 1024)} KB per visitor download. Originals untouched.`);
