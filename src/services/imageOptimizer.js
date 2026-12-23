// Non-destructive image optimisation for /uploads.
// For each uploaded PNG/JPEG we write a sibling "<file>.opt.webp" (max 1920 px wide, WebP q78).
// The original file and every database reference stay exactly as they are; browsers that accept
// WebP are simply served the smaller copy (see serveOptimizedUploads).
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

// SHARP_CONCURRENCY caps the image library's worker threads (default: one per CPU core). Hosts that
// count threads against a small limit (e.g. Hostinger web hosting) should set SHARP_CONCURRENCY=1.
if (Number(process.env.SHARP_CONCURRENCY) > 0) sharp.concurrency(Math.floor(Number(process.env.SHARP_CONCURRENCY)));

export const OPTIMIZABLE = /\.(png|jpe?g)$/i;
export const optimizedPathFor = (file) => `${file}.opt.webp`;

/** @returns {Promise<{status:'created'|'exists'|'skipped'|'not_smaller'|'failed', before?:number, after?:number}>} */
export async function optimizeImage(file) {
  try {
    if (!OPTIMIZABLE.test(file)) return { status: 'skipped' };
    const target = optimizedPathFor(file);
    if (fs.existsSync(target)) return { status: 'exists' };
    const before = fs.statSync(file).size;
    const buf = await sharp(file, { failOn: 'error' })
      .rotate() // respect camera orientation
      .resize({ width: 1920, withoutEnlargement: true })
      .webp({ quality: 78, effort: 5 })
      .toBuffer();
    if (buf.length >= before * 0.9) return { status: 'not_smaller', before, after: buf.length };
    fs.writeFileSync(target, buf);
    return { status: 'created', before, after: buf.length };
  } catch (err) {
    console.error('[images] optimisation failed for', path.basename(file), err.message);
    return { status: 'failed' };
  }
}

/** Express middleware for /uploads: serve the WebP copy when the browser supports it. */
export function serveOptimizedUploads(uploadDir) {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (!OPTIMIZABLE.test(req.path)) return next();
    res.setHeader('Vary', 'Accept');
    if (!/image\/webp/.test(req.get('accept') || '')) return next();
    const original = path.join(uploadDir, path.basename(req.path)); // basename: no path traversal
    const w = Number(req.query.w);
    if (VARIANT_WIDTHS.includes(w) && fs.existsSync(original)) {
      return ensureVariant(original, w).then((variant) => {
        if (!variant) return next();
        res.type('image/webp');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); // upload names are unique: never change
        res.sendFile(variant, { dotfiles: 'deny' });
      }).catch(next);
    }
    const optimized = optimizedPathFor(original);
    if (!fs.existsSync(optimized)) return next();
    res.type('image/webp');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); // upload names are unique: never change
    res.sendFile(optimized, { dotfiles: 'deny' });
  };
}

// Responsive variants for <img srcset>: /uploads/<file>?w=480|828|1200 (WebP, generated once, cached on disk).
// Only these widths are allowed so requests can't trigger unbounded image processing.
export const VARIANT_WIDTHS = [480, 828, 1200];
export const variantPathFor = (file, w) => `${file}.w${w}.webp`;
export async function ensureVariant(file, w) {
  const target = variantPathFor(file, w);
  if (fs.existsSync(target)) return target;
  try {
    const buf = await sharp(file, { failOn: 'error' }).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 72, effort: 4 }).toBuffer();
    fs.writeFileSync(target, buf);
    return target;
  } catch (err) {
    console.error('[images] variant failed for', path.basename(file), err.message);
    return null;
  }
}
