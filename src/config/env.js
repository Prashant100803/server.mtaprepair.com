// Load .env before anything reads process.env. Import this module first wherever env vars are needed:
// ES module imports are evaluated before the importing file's own code, so calling dotenv.config()
// in index.js body is too late for modules that read process.env at import time.
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { apiSharesStorefrontDomain } from './sites.js';

// MTAP_ENV_FILE lets checks/scripts use another settings file in server/, e.g. MTAP_ENV_FILE=.env.production
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: path.resolve(serverDir, process.env.MTAP_ENV_FILE || '.env') });

const KNOWN_PUBLIC_SECRETS = new Set([
  'mtap_super_secret_jwt_key_2026_premium_mobile_repair',
  'your_super_strong_random_jwt_secret_key_mtap_2026'
]);

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || KNOWN_PUBLIC_SECRETS.has(process.env.JWT_SECRET) || /^CHANGE_ME/i.test(process.env.JWT_SECRET)) {
  console.error(
    'FATAL: JWT_SECRET is missing, too short, or a publicly known example value.\n' +
    'Set a long random JWT_SECRET in server/.env, e.g. generate one with:\n' +
    '  node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"'
  );
  process.exit(1);
}

if (process.env.OTP_SECRET !== undefined && process.env.OTP_SECRET !== '') {
  if (process.env.OTP_SECRET.length < 32 || KNOWN_PUBLIC_SECRETS.has(process.env.OTP_SECRET) || /^CHANGE_ME/i.test(process.env.OTP_SECRET)) {
    console.error(
      'FATAL: OTP_SECRET is too short or a placeholder value.\n' +
      'Set an independent >=32-character OTP_SECRET (or leave unset only while migrating), e.g. generate one with:\n' +
      '  node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"'
    );
    process.exit(1);
  }
}

export const JWT_SECRET = process.env.JWT_SECRET;
export const OTP_SECRET = process.env.OTP_SECRET || '';

// ---------------------------------------------------------------- production checks
// Problems that would make a live site insecure or broken stop the server with a clear message.
// Missing optional services only produce warnings.
const isLocalUrl = (u) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(u);
export function checkProductionEnvironment(env = process.env) {
  const errors = [];
  const warnings = [];
  if (!env.MONGO_URI) errors.push('MONGO_URI is not set (production must not fall back to a local database).');
  else if (/<password>|<username>|CHANGE_ME/i.test(env.MONGO_URI)) errors.push('MONGO_URI still contains a placeholder.');
  const appUrl = env.APP_URL || env.CLIENT_URL || '';
  if (!appUrl) errors.push('APP_URL is not set (needed for CORS, email links, sitemap).');
  else if (!/^https:\/\//i.test(appUrl) && !isLocalUrl(appUrl)) errors.push(`APP_URL must use https:// in production (got ${appUrl}). Customer login cookies are HTTPS-only.`);
  for (const k of ['ADMIN_URL', 'PARTNER_URL', 'API_URL']) {
    if (env[k] && !/^https:\/\//i.test(env[k]) && !isLocalUrl(env[k])) errors.push(`${k} must use https:// in production (got ${env[k]}).`);
  }
  if (!apiSharesStorefrontDomain(env)) warnings.push(`API_URL (${env.API_URL}) is not under the storefront's domain (${appUrl}): customers can't stay signed in if the storefront is built with VITE_API_URL pointing there. Use api.<storefront domain>, or let the storefront forward /api itself.`);
  const placeholders = ['APP_URL', 'CLIENT_URL', 'ADMIN_URL', 'PARTNER_URL', 'API_URL', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'ALERT_EMAIL', 'JWT_SECRET', 'OTP_SECRET', 'APP_RELEASE'].filter((k) => /CHANGE_ME/i.test(env[k] || ''));
  if (placeholders.length) errors.push(`Placeholder values still present: ${placeholders.join(', ')}.`);
  if (env.OTP_SECRET) {
    if (env.OTP_SECRET.length < 32 || KNOWN_PUBLIC_SECRETS.has(env.OTP_SECRET)) errors.push('OTP_SECRET must be at least 32 characters and not a public example secret.');
    else if (env.JWT_SECRET && env.OTP_SECRET === env.JWT_SECRET) warnings.push('OTP_SECRET matches JWT_SECRET: set an independent secret for email OTP hashing.');
  }
  if (env.DEV_EXPOSE_RESET_TOKEN === '1') warnings.push('DEV_EXPOSE_RESET_TOKEN=1 is ignored in production.');
  if (!env.SMTP_HOST || !env.MAIL_FROM) warnings.push('SMTP is not configured: booking emails and password-reset emails will NOT be sent.');
  if (!env.ALERT_EMAIL) warnings.push('ALERT_EMAIL is not set: no email alerts for new errors.');
  if (!env.TRUST_PROXY) warnings.push('TRUST_PROXY is not set: if you run behind Nginx/a load balancer set TRUST_PROXY=1 so rate limits see real visitor IPs.');
  if (!env.SENTRY_DSN) warnings.push('SENTRY_DSN is not set: only built-in error monitoring is active (optional).');
  return { errors, warnings };
}

// Check-only tools (email:check, db:check, check:env) report problems instead of stopping
if (process.env.NODE_ENV === 'production' && process.env.MTAP_CHECK_ONLY !== '1') {
  const { errors, warnings } = checkProductionEnvironment();
  for (const w of warnings) console.warn(`[config] WARNING: ${w}`);
  if (errors.length) {
    console.error(`FATAL: production configuration problems:\n  - ${errors.join('\n  - ')}\nSee ENVIRONMENT-SETUP.md.`);
    process.exit(1);
  }
}
