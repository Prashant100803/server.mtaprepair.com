// Checks the SMTP settings in server/.env and sends one real test email. Never prints passwords.
//   npm run email:check -- you@example.com
process.env.MTAP_CHECK_ONLY = '1';
await import('../config/env.js');
const { default: nodemailer } = await import('nodemailer');

const to = process.argv[2];
const need = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM'];
const missing = need.filter((k) => !process.env[k]);
console.log('SMTP settings:', need.map((k) => `${k}=${process.env[k] ? 'set' : 'MISSING'}`).join(' '));
if (missing.length) { console.error('Fill in the missing values in server/.env first.'); process.exit(1); }
if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) { console.error('Usage: npm run email:check -- your@email.address'); process.exit(1); }

const t = nodemailer.createTransport({
  host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT), secure: process.env.SMTP_SECURE === 'true',
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }, connectionTimeout: 15000
});
try {
  await t.verify();
  console.log('1/2 Connected and logged in to the SMTP server: OK');
  const info = await t.sendMail({
    from: process.env.MAIL_FROM, to, subject: 'Mtap email test',
    text: 'This is a test email from your Mtap website. If you received it, email sending works.'
  });
  const ok = (info.accepted || []).length > 0;
  console.log(`2/2 Test email ${ok ? 'ACCEPTED' : 'REJECTED'} by the SMTP server (message id ${info.messageId}).`);
  console.log(ok ? 'Now check the inbox (and spam folder) of ' + to + '.' : 'Rejected: ' + (info.rejected || []).join(', '));
  process.exit(ok ? 0 : 1);
} catch (e) {
  console.error('SMTP check failed:', e.message.replace(process.env.SMTP_PASS || '\u0000', '***'));
  process.exit(1);
}
