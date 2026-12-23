// Loads the published theme configuration (cached briefly) and builds the public payload.
// Any failure (database down, damaged document) falls back to the original theme, never an error page.
import ThemeConfig from '../models/ThemeConfig.js';
import { defaultThemeConfig } from '../config/themes.js';
import { publicPayload, sanitizeConfig } from './themeEngine.js';

const CACHE_MS = 15000;
let cached = null;
let cachedAt = 0;

// THEMES_DISABLED=true in the server environment switches every theme off, even without the database
export const themesDisabledByEnv = () => String(process.env.THEMES_DISABLED || '').trim().toLowerCase() === 'true';

export function invalidateThemeCache() { cachedAt = 0; }

async function publishedConfig() {
  if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
  const doc = await ThemeConfig.findOne({ key: 'site' }).lean();
  const stored = doc?.published;
  // Re-validate what is stored; if it is unusable, use the safe defaults (original theme)
  cached = stored ? (sanitizeConfig(stored, defaultThemeConfig()).config) : defaultThemeConfig();
  cachedAt = Date.now();
  return cached;
}

export async function activeThemePayload(nowMs = Date.now()) {
  try {
    if (themesDisabledByEnv()) return publicPayload(null, nowMs, { envDisabled: true });
    return publicPayload(await publishedConfig(), nowMs);
  } catch {
    return publicPayload(null, nowMs); // original theme
  }
}
