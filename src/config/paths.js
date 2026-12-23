// Where uploaded files live. Default: server/uploads (unchanged). On hosts that replace the app folder
// on every deploy (e.g. Hostinger web hosting deploying from GitHub), set UPLOAD_DIR to a folder
// outside the app so customer photos/videos survive redeploys. Read when first used, after .env is loaded.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const DEFAULT_UPLOADS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../uploads');

export function uploadsDir() {
  const dir = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : DEFAULT_UPLOADS;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}
