// Validate server/.env for production BEFORE deploying (prints problems, never prints values).
//   npm run check:env
process.env.MTAP_CHECK_ONLY = '1';
const { checkProductionEnvironment } = await import('../config/env.js');
const { errors, warnings } = checkProductionEnvironment();
const OPTIONAL = new Set(['ADMIN_URL', 'PARTNER_URL', 'API_URL', 'SENTRY_DSN']); // not set = optional
const RECOMMENDED = new Set(['APP_RELEASE', 'OTP_SECRET']);
const set = (k) => (
  process.env[k]
    ? 'set'
    : OPTIONAL.has(k)
      ? 'not set (optional)'
      : RECOMMENDED.has(k)
        ? 'not set (recommended for production)'
        : 'MISSING'
);
console.log('Production environment check (values are never printed):');
for (const k of ['NODE_ENV', 'MONGO_URI', 'JWT_SECRET', 'OTP_SECRET', 'APP_RELEASE', 'APP_URL', 'CLIENT_URL', 'ADMIN_URL', 'PARTNER_URL', 'API_URL', 'TRUST_PROXY', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'ALERT_EMAIL', 'SENTRY_DSN']) console.log(`  ${k.padEnd(12)} ${set(k)}`);
if (process.env.NODE_ENV !== 'production') warnings.unshift('NODE_ENV is not "production".');
for (const w of warnings) console.log(`  WARNING: ${w}`);
for (const e of errors) console.log(`  ERROR:   ${e}`);
console.log(errors.length ? '\nNOT ready for production.' : '\nNo blocking problems found.');
process.exit(errors.length ? 1 : 0);
