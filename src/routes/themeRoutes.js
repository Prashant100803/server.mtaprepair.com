// Festival & theme management.
//   Public (read-only):  GET /api/theme/active - the theme visitors should see right now
//   Admin (signed in):   /api/admin/themes - draft, publish, restore original, emergency switch-off, history
import express from 'express';
import ThemeConfig from '../models/ThemeConfig.js';
import AuditLog from '../models/AuditLog.js';
import { protectAdmin } from '../middleware/auth.js';
import { THEMES, EFFECT_KEYS, defaultThemeConfig } from '../config/themes.js';
import { sanitizeConfig, publicPayload, upcoming, contrastRatio, textColorFor, MIN_CONTRAST } from '../services/themeEngine.js';
import { activeThemePayload, invalidateThemeCache, themesDisabledByEnv } from '../services/themeService.js';

export const publicThemeRouter = express.Router();

publicThemeRouter.get('/active', async (req, res) => {
  res.json(await activeThemePayload());
});

export const adminThemeRouter = express.Router();
adminThemeRouter.use(protectAdmin);

async function loadDoc() {
  let doc = await ThemeConfig.findOne({ key: 'site' });
  if (!doc) {
    const d = defaultThemeConfig();
    doc = await ThemeConfig.findOneAndUpdate({ key: 'site' }, { $setOnInsert: { key: 'site', draft: d, published: d, version: 0 } }, { upsert: true, returnDocument: 'after' });
  }
  return doc;
}

const who = (req) => req.admin?.username || 'admin';
const audit = (req, action, details) => AuditLog.create({ action, entityType: 'System', entityId: 'theme', performedBy: who(req), role: 'Admin', details, ipAddress: req.ip || '' }).catch(() => {});
const summary = (c) => ({ autoMode: c.autoMode, manualTheme: c.manualTheme, emergencyDisable: c.emergencyDisable, events: c.events.length, enabledEvents: c.events.filter((e) => e.enabled).length });

async function state(doc) {
  const now = Date.now();
  const published = sanitizeConfig(doc.published, defaultThemeConfig()).config;
  const draft = sanitizeConfig(doc.draft || doc.published, published).config;
  const history = await AuditLog.find({ entityId: 'theme', action: /^THEME_/ }).sort({ timestamp: -1 }).limit(50).lean();
  return {
    draft, published,
    meta: { version: doc.version, publishedAt: doc.publishedAt, publishedBy: doc.publishedBy, draftUpdatedAt: doc.draftUpdatedAt, draftUpdatedBy: doc.draftUpdatedBy, envDisabled: themesDisabledByEnv() },
    catalog: Object.fromEntries(Object.entries(THEMES).map(([k, t]) => [k, { label: t.label, kind: t.kind, effects: t.effects, colors: t.colors, greeting: t.greeting }])),
    effects: EFFECT_KEYS,
    live: await activeThemePayload(now),
    upcoming: upcoming(published, now),
    draftUpcoming: upcoming(draft, now),
    history: history.map((h) => ({ action: h.action, by: h.performedBy, at: h.timestamp, details: h.details }))
  };
}

const bad = (res, errors) => res.status(400).json({ message: errors[0], errors });

adminThemeRouter.get('/', async (req, res, next) => {
  try { res.json(await state(await loadDoc())); } catch (e) { next(e); }
});

// What a draft (or the published settings) would show at a given moment - for the preview and calendar
adminThemeRouter.post('/preview', async (req, res, next) => {
  try {
    const doc = await loadDoc();
    const { config, errors } = sanitizeConfig(req.body?.config || doc.draft, doc.draft);
    if (errors.length) return bad(res, errors);
    const at = req.body?.at ? Date.parse(req.body.at) : Date.now();
    if (!Number.isFinite(at)) return bad(res, ['Invalid preview time']);
    // Preview a single theme directly (manual mode) without touching the schedule
    const forced = req.body?.theme && THEMES[req.body.theme] ? { ...config, autoMode: false, emergencyDisable: false, manualTheme: req.body.theme } : config;
    res.json(publicPayload(forced, at));
  } catch (e) { next(e); }
});

adminThemeRouter.post('/contrast', (req, res) => {
  const c = String(req.body?.color || '');
  if (!/^#[0-9a-fA-F]{6}$/.test(c)) return bad(res, ['Colour must look like #RRGGBB']);
  const text = textColorFor(c);
  const ratio = contrastRatio(c, text);
  res.json({ color: c, text, ratio: Math.round(ratio * 100) / 100, ok: ratio >= MIN_CONTRAST, min: MIN_CONTRAST });
});

adminThemeRouter.put('/draft', async (req, res, next) => {
  try {
    const doc = await loadDoc();
    const { config, errors } = sanitizeConfig(req.body?.config, doc.draft || doc.published);
    if (errors.length) return bad(res, errors);
    doc.draft = config; doc.draftUpdatedAt = new Date(); doc.draftUpdatedBy = who(req);
    doc.markModified('draft');
    await doc.save();
    await audit(req, 'THEME_DRAFT_SAVED', summary(config));
    res.json({ message: 'Draft saved. Visitors still see the published theme until you publish.', ...(await state(doc)) });
  } catch (e) { next(e); }
});

adminThemeRouter.post('/publish', async (req, res, next) => {
  try {
    const doc = await loadDoc();
    const { config, errors } = sanitizeConfig(req.body?.config || doc.draft, doc.draft || doc.published);
    if (errors.length) return bad(res, errors);
    doc.draft = config; doc.published = config;
    doc.publishedAt = new Date(); doc.publishedBy = who(req); doc.version = (doc.version || 0) + 1;
    doc.markModified('draft'); doc.markModified('published');
    await doc.save();
    invalidateThemeCache();
    await audit(req, 'THEME_PUBLISHED', { ...summary(config), version: doc.version });
    res.json({ message: 'Published. Open pages update within a few minutes; new visits immediately.', ...(await state(doc)) });
  } catch (e) { next(e); }
});

adminThemeRouter.post('/discard-draft', async (req, res, next) => {
  try {
    const doc = await loadDoc();
    doc.draft = doc.published; doc.markModified('draft');
    await doc.save();
    await audit(req, 'THEME_DRAFT_DISCARDED', {});
    res.json({ message: 'Draft discarded.', ...(await state(doc)) });
  } catch (e) { next(e); }
});

// One click: back to the original MTap look (schedule and customisations are kept for later)
adminThemeRouter.post('/restore-default', async (req, res, next) => {
  try {
    const doc = await loadDoc();
    const fb = defaultThemeConfig();
    for (const k of ['draft', 'published']) {
      const c = sanitizeConfig(doc[k] || fb, fb).config;
      doc[k] = { ...c, autoMode: false, manualTheme: 'default', emergencyDisable: false };
      doc.markModified(k);
    }
    doc.publishedAt = new Date(); doc.publishedBy = who(req); doc.version = (doc.version || 0) + 1;
    await doc.save();
    invalidateThemeCache();
    await audit(req, 'THEME_RESTORED_DEFAULT', { version: doc.version });
    res.json({ message: 'Original theme restored on the live website.', ...(await state(doc)) });
  } catch (e) { next(e); }
});

// Emergency switch: every theme off immediately (or back on), without changing anything else
adminThemeRouter.post('/emergency', async (req, res, next) => {
  try {
    if (typeof req.body?.disabled !== 'boolean') return bad(res, ['disabled must be true or false']);
    const doc = await loadDoc();
    const fb = defaultThemeConfig();
    for (const k of ['draft', 'published']) {
      doc[k] = { ...sanitizeConfig(doc[k] || fb, fb).config, emergencyDisable: req.body.disabled };
      doc.markModified(k);
    }
    doc.version = (doc.version || 0) + 1;
    await doc.save();
    invalidateThemeCache();
    await audit(req, req.body.disabled ? 'THEME_EMERGENCY_DISABLED' : 'THEME_EMERGENCY_CLEARED', { version: doc.version });
    res.json({ message: req.body.disabled ? 'All themes switched off.' : 'Themes switched back on.', ...(await state(doc)) });
  } catch (e) { next(e); }
});
