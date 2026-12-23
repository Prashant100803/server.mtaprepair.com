import express from 'express';
import ContactInquiry from '../models/ContactInquiry.js';
import { protectAdmin } from '../middleware/auth.js';
import { validateContactInput } from '../middleware/validation.js';
import { requireJson } from '../middleware/customerAuth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { issueFormToken, checkFormToken } from '../utils/formToken.js';

const router = express.Router();

// ---------------------------------------------------------------- SPAM PROTECTION
// Layers (all free, no third-party CAPTCHA):
//  1. JSON-only body       -> blocks cross-site HTML form posts
//  2. Per-IP rate limits   -> 10 per 15 min, 30 per day (generous: mobile networks share IPs)
//  3. Honeypot field       -> hidden "website" input that only bots fill; silently discarded
//  4. Signed form token    -> must come from a rendered form, >= 3 s fill time, single use
//  5. Content rules        -> length caps, at most 2 links, no links in name/subject
//  6. Per-contact caps     -> same message within 24 h ignored; max 3 inquiries/day per phone or email
const contactBurstLimit = rateLimit({ name: 'contact-burst', max: 10, windowMs: 15 * 60000 });
const contactDailyLimit = rateLimit({ name: 'contact-daily', max: 30, windowMs: 24 * 60 * 60000 });
const formTokenLimit = rateLimit({ name: 'contact-token', max: 60, windowMs: 15 * 60000 });
const THANK_YOU = 'Thank you! Your message has been sent. Our team will contact you shortly.';
// Each alternative consumes a whole link, so "https://a.com/x" counts once
const LINK_SRC = String.raw`(https?:\/\/\S+|www\.\S+|\b[a-z0-9-]+\.(?:com|net|org|ru|cn|xyz|top|info|biz|io|co)\b)`;
const countLinks = (text) => (text.match(new RegExp(LINK_SRC, 'gi')) || []).length;
const DAY_MS = 24 * 60 * 60000;

router.get('/form-token', formTokenLimit, (req, res) => {
  res.json({ token: issueFormToken('contact') });
});

const spamGuard = (req, res, next) => {
  const body = req.body || {};
  // Honeypot: real visitors never see this field. Pretend success so bots don't adapt.
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    console.warn('[contact] honeypot triggered - submission discarded');
    return res.status(201).json({ message: THANK_YOU });
  }
  const tokenState = checkFormToken(body.formToken, 'contact');
  if (tokenState === 'too_fast') {
    return res.status(400).json({ code: 'TOO_FAST', message: 'That was quick! Please take a moment to check your message, then send it again.' });
  }
  if (tokenState !== 'ok') {
    return res.status(400).json({ code: 'FORM_EXPIRED', message: 'This form has expired. Please refresh the page and try again.' });
  }
  const message = String(body.message || '');
  const subject = String(body.subject || '');
  const name = String(body.name || '');
  if (message.length > 2000) return res.status(400).json({ message: 'Please keep your message under 2000 characters.', errors: { message: 'Max 2000 characters' } });
  if (subject.length > 100) return res.status(400).json({ message: 'Subject is too long.', errors: { subject: 'Max 100 characters' } });
  if (countLinks(message) > 2 || countLinks(name) > 0 || countLinks(subject) > 0) {
    return res.status(400).json({ message: 'Please remove the web links from your message (at most 2 allowed).', errors: { message: 'Too many links' } });
  }
  next();
};

// CREATE Contact inquiry (Public) with spam protection + strict backend validation
router.post('/', requireJson, contactBurstLimit, contactDailyLimit, spamGuard, validateContactInput, async (req, res) => {
  try {
    const { name, email, phone, subject, message } = req.body;
    const cleanEmail = email.trim().toLowerCase();
    const cleanMessage = message.trim();
    const since = new Date(Date.now() - DAY_MS);
    const sameSender = { createdAt: { $gte: since }, $or: [{ email: cleanEmail }, { phone }] };

    // Same message re-sent (double click, impatient retry, copy-paste spam) -> acknowledge, don't store again
    if (await ContactInquiry.exists({ ...sameSender, message: cleanMessage })) {
      return res.status(200).json({ message: 'We already have this message - our team will contact you shortly.', duplicate: true });
    }
    if ((await ContactInquiry.countDocuments(sameSender)) >= 3) {
      return res.status(429).json({ code: 'RATE_LIMITED', message: 'We have already received several messages from you today. Our team will be in touch - for anything urgent please call us.' });
    }

    const inquiry = new ContactInquiry({
      name: name.trim(),
      email: cleanEmail,
      phone: phone.trim(),
      subject: (subject || 'General Inquiry').trim(),
      message: cleanMessage
    });

    await inquiry.save();
    res.status(201).json({ message: THANK_YOU, inquiryId: inquiry._id });
  } catch (error) {
    console.error('Contact inquiry error:', error);
    res.status(500).json({ message: 'Could not send your message. Please try again or call us.' });
  }
});

// GET all contact inquiries (Admin)
router.get('/', protectAdmin, async (req, res) => {
  try {
    const inquiries = await ContactInquiry.find().sort({ createdAt: -1 });
    res.json(inquiries);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// UPDATE inquiry status (Admin)
router.put('/:id', protectAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    const inquiry = await ContactInquiry.findById(req.params.id);
    if (!inquiry) return res.status(404).json({ message: 'Inquiry not found' });
    if (status) inquiry.status = status;
    await inquiry.save();
    res.json(inquiry);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// DELETE inquiry (Admin)
router.delete('/:id', protectAdmin, async (req, res) => {
  try {
    await ContactInquiry.findByIdAndDelete(req.params.id);
    res.json({ message: 'Inquiry deleted' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
