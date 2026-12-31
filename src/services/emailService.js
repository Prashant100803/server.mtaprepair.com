// Email delivery via SMTP (nodemailer). Configure with environment variables:
//   SMTP_HOST, SMTP_PORT, SMTP_SECURE ('true' for port 465), SMTP_USER, SMTP_PASS, MAIL_FROM
// When SMTP is not configured, nothing is sent and the result says so ('not_configured') -
// callers record that status; we never report an email as delivered unless the SMTP server
// accepted it.
//
// Tests (never production): EMAIL_TRANSPORT=mock writes every email to the JSON-lines file
// MAIL_MOCK_OUTBOX instead of sending it; EMAIL_MOCK_FAIL=<n> makes the first n attempts fail with a
// temporary SMTP error (to test retries).
import fs from 'fs';
import nodemailer from 'nodemailer';

let transporter = null;

const isMock = () => process.env.EMAIL_TRANSPORT === 'mock' && process.env.NODE_ENV !== 'production';
export const isEmailConfigured = () => isMock() || Boolean(process.env.SMTP_HOST && process.env.MAIL_FROM);

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000
    });
  }
  return transporter;
}

export const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Brand-styled, responsive HTML email (table layout: works in Gmail, Outlook and phone mail apps).
// All dynamic values in bodyHtml must already be escaped by the caller; details/preheader are escaped here.
//   details: [[label, value], ...] shown as a neat table (booking, device, receipt...)
//   tone:    'alert' adds a red security strip (login alerts, password changes)
const FONT = "font-family:'Plus Jakarta Sans',Arial,Helvetica,sans-serif";
export function renderEmail({ heading, bodyHtml, otpCode = '', otpExpiresMinutes = 10, otpWarning = '', ctaText, ctaUrl, showLink = false, details = null, preheader = '', tone = 'normal', afterHtml = '' }) {
  const otpBlock = otpCode
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0 18px;border:2px solid #000;border-radius:16px;background:#FFF9D2">
        <tr><td align="center" style="padding:20px 16px;${FONT}">
          <div style="font-size:11px;font-weight:800;letter-spacing:1.6px;text-transform:uppercase;color:#433E40;margin-bottom:8px">Verification Code</div>
          <div style="font-size:32px;font-weight:900;letter-spacing:8px;color:#000;font-family:'Courier New',Courier,monospace;line-height:1.2">${escapeHtml(otpCode)}</div>
          <div style="font-size:12px;font-weight:700;color:#433E40;margin-top:8px">Valid for ${escapeHtml(otpExpiresMinutes)} minutes</div>
        </td></tr>
      </table>`
      + (otpWarning
        ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;border:1px solid #FECACA;border-radius:12px;background:#FEF2F2">
            <tr><td style="padding:12px 14px;font-size:13px;line-height:1.5;color:#7F1D1D;${FONT}">${escapeHtml(otpWarning)}</td></tr>
          </table>`
        : '')
    : '';
  const cta = ctaUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 8px"><tr><td style="border-radius:12px;background:#F9C935"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:13px 24px;color:#000;text-decoration:none;font-weight:800;font-size:15px;${FONT}">${escapeHtml(ctaText || 'Open')}</a></td></tr></table>`
      + (showLink ? `<p style="font-size:12px;line-height:1.5;color:#635E60;margin:10px 0 0;word-break:break-all;${FONT}">If the button doesn't work, copy this link into your browser:<br><a href="${escapeHtml(ctaUrl)}" style="color:#000">${escapeHtml(ctaUrl)}</a></p>` : '')
    : '';
  const rows = Array.isArray(details) ? details.filter((d) => d && d[1] !== undefined && d[1] !== null && String(d[1]) !== '') : [];
  const table = rows.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 4px;border:1px solid #E7E6E6;border-radius:12px;border-collapse:separate;overflow:hidden">${rows.map(([k, v], i) =>
      `<tr><td style="padding:10px 14px;font-size:13px;color:#635E60;${i ? 'border-top:1px solid #F0EFEF;' : ''}width:38%;vertical-align:top;${FONT}">${escapeHtml(k)}</td><td style="padding:10px 14px;font-size:13px;color:#000;font-weight:700;${i ? 'border-top:1px solid #F0EFEF;' : ''}word-break:break-word;${FONT}">${escapeHtml(v)}</td></tr>`).join('')}</table>`
    : '';
  const site = String(process.env.APP_URL || process.env.CLIENT_URL || '').replace(/\/+$/, '');
  const siteLink = /^https?:\/\//.test(site) ? `<a href="${escapeHtml(site)}" style="color:#8A8587;text-decoration:underline">${escapeHtml(site.replace(/^https?:\/\//, ''))}</a>` : '';
  const strip = tone === 'alert' ? '#C81E1E' : '#F9C935';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background:#F5F5F5;${FONT};color:#000">
<span style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;overflow:hidden">${escapeHtml(preheader || heading)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F5F5"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
    <tr><td style="background:#000;border-radius:18px 18px 0 0;padding:18px 24px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="background:#F9C935;border-radius:10px;width:34px;height:34px;text-align:center;vertical-align:middle;font-weight:900;font-size:18px;color:#000;${FONT}">M</td>
        <td style="padding-left:10px;${FONT}"><div style="color:#fff;font-weight:900;font-size:19px;letter-spacing:-0.3px;line-height:1">Mtap</div><div style="color:#F9C935;font-size:10px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;margin-top:3px">Mobile Repair</div></td>
      </tr></table>
    </td></tr>
    <tr><td style="height:4px;background:${strip};line-height:4px;font-size:0">&nbsp;</td></tr>
    <tr><td style="background:#fff;border-radius:0 0 18px 18px;padding:28px 24px;border:1px solid #E7E6E6;border-top:0">
      <h1 style="font-size:21px;line-height:1.3;margin:0 0 14px;color:#000;${FONT}">${escapeHtml(heading)}</h1>
      <div style="font-size:15px;line-height:1.65;color:#272324;${FONT}">${bodyHtml}</div>
      ${otpBlock}
      ${table}
      ${cta}
      ${afterHtml ? `<div style="font-size:13px;line-height:1.6;color:#433E40;margin-top:18px;${FONT}">${afterHtml}</div>` : ''}
    </td></tr>
    <tr><td style="padding:16px 8px;font-size:11px;line-height:1.7;color:#8A8587;text-align:center;${FONT}">
      You are receiving this because you have an Mtap account. Need help? Just reply to this email.<br>
      Mtap - doorstep smartphone repair${siteLink ? ` · ${siteLink}` : ''}
    </td></tr>
  </table>
</td></tr></table></body></html>`;
}

let mockFailuresLeft = null;
// Temporary SMTP problems worth retrying (connection drops, timeouts, "try again later" codes)
const TRANSIENT_CODES = new Set(['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNRESET', 'EDNS', 'ECONNREFUSED']);
const isTransient = (err) => TRANSIENT_CODES.has(err?.code) || [421, 450, 451, 452, 454].includes(Number(err?.responseCode));

export async function sendEmail({ to, subject, html, text }) {
  if (!to) return { status: 'skipped', error: 'No recipient address' };
  if (!isEmailConfigured()) {
    return { status: 'not_configured', error: 'SMTP is not configured (set SMTP_HOST, MAIL_FROM, ...)' };
  }
  if (isMock()) {
    if (mockFailuresLeft === null) mockFailuresLeft = Number(process.env.EMAIL_MOCK_FAIL || 0);
    if (mockFailuresLeft > 0) { mockFailuresLeft--; return { status: 'failed', error: 'Mock temporary failure (421)', transient: true }; }
    const messageId = `<mock-${Date.now()}-${Math.random().toString(36).slice(2)}@mtap.test>`;
    try {
      if (process.env.MAIL_MOCK_OUTBOX) fs.appendFileSync(process.env.MAIL_MOCK_OUTBOX, JSON.stringify({ to, subject, html, text, messageId, at: new Date().toISOString() }) + '\n');
    } catch (err) {
      return { status: 'failed', error: `Mock outbox not writable: ${err.code || err.message}` };
    }
    return { status: 'sent', messageId };
  }
  try {
    const info = await getTransporter().sendMail({ from: process.env.MAIL_FROM, to, subject, html, text });
    // `accepted` lists recipients the SMTP server accepted; that is the strongest guarantee SMTP gives
    const accepted = Array.isArray(info.accepted) && info.accepted.length > 0;
    return accepted
      ? { status: 'sent', messageId: info.messageId || '', response: String(info.response || '').slice(0, 200) }
      : { status: 'failed', error: `Rejected by SMTP server: ${(info.rejected || []).join(', ')}` };
  } catch (err) {
    return { status: 'failed', error: err.message, transient: isTransient(err) };
  }
}
