// Theme scheduling engine: pure functions (no database), so every rule is unit-tested.
// All schedule dates/times are Asia/Kolkata (IST, UTC+05:30 all year - India has no daylight saving).
import { THEMES, THEME_KEYS, EFFECT_KEYS } from '../config/themes.js';

const IST_OFFSET_MS = 330 * 60000;
const MINUTE = 60000;

export const istParts = (ms) => {
  const d = new Date(ms + IST_OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
};
export const istToMs = (y, m, d, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi) - IST_OFFSET_MS;

const MD_RE = /^(\d{2})-(\d{2})$/;
const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const BANNER_RE = /^\/uploads\/[\w.-]+\.(png|jpe?g|webp)$/i;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const validMD = (s) => { const r = MD_RE.exec(s || ''); if (!r) return false; const m = +r[1], d = +r[2]; return m >= 1 && m <= 12 && d >= 1 && d <= daysIn(2024, m); };
const validYMD = (s) => { const r = YMD_RE.exec(s || ''); if (!r) return false; const y = +r[1], m = +r[2], d = +r[3]; return y >= 2020 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m); };
const hm = (t) => { const r = TIME_RE.exec(t || ''); return r ? [+r[1], +r[2]] : null; };

// The time windows [start, end) of one event near `nowMs`. Recurring events (MM-DD) produce one window
// per year (a range like 12-30 -> 01-03 crosses into the next year); one-off events (YYYY-MM-DD) one window.
// The end is inclusive of the end minute: endTime 23:59 lasts until 00:00 of the next day.
export function eventWindows(e, nowMs) {
  const st = hm(e.startTime) || [0, 0];
  const et = hm(e.endTime) || [23, 59];
  if (!e.recurring) {
    const a = YMD_RE.exec(e.startDate || ''), b = YMD_RE.exec(e.endDate || '');
    if (!a || !b) return [];
    const start = istToMs(+a[1], +a[2], +a[3], st[0], st[1]);
    const end = istToMs(+b[1], +b[2], +b[3], et[0], et[1]) + MINUTE;
    return end > start ? [{ start, end }] : [];
  }
  const a = MD_RE.exec(e.startDate || ''), b = MD_RE.exec(e.endDate || '');
  if (!a || !b) return [];
  const startKey = ((+a[1] * 32 + +a[2]) * 24 + st[0]) * 60 + st[1];
  const endKey = ((+b[1] * 32 + +b[2]) * 24 + et[0]) * 60 + et[1];
  const crosses = endKey < startKey;
  const y = istParts(nowMs).y;
  const out = [];
  for (const yy of [y - 1, y, y + 1, y + 2]) {
    // 29 Feb in a non-leap year falls on 1 Mar (Date.UTC rolls over)
    out.push({ start: istToMs(yy, +a[1], +a[2], st[0], st[1]), end: istToMs(crosses ? yy + 1 : yy, +b[1], +b[2], et[0], et[1]) + MINUTE });
  }
  return out;
}

const kindRank = (e) => ((e.kind || THEMES[e.theme]?.kind) === 'festival' ? 1 : 0);

// Which theme is live at `nowMs`. Order of rules: global switch-off (env or admin emergency) ->
// manual mode -> automatic schedule (festivals before seasons, then higher priority) -> original theme.
export function resolveTheme(config, nowMs, { envDisabled = false } = {}) {
  const base = { theme: 'default', source: 'default', event: null, startsAt: null, endsAt: null, nextChangeAt: null };
  if (!config || envDisabled || config.emergencyDisable) return { ...base, source: 'disabled' };
  if (!config.autoMode) {
    const key = THEME_KEYS.includes(config.manualTheme) ? config.manualTheme : 'default';
    return key === 'default' ? base : { ...base, theme: key, source: 'manual', event: { ...(config.manual || {}), name: THEMES[key].label, theme: key } };
  }
  const events = (config.events || []).filter((e) => e.enabled && THEME_KEYS.includes(e.theme) && e.theme !== 'default');
  const active = [];
  let next = Infinity;
  for (const e of events) {
    for (const w of eventWindows(e, nowMs)) {
      if (w.start <= nowMs && nowMs < w.end) active.push({ e, w });
      if (w.start > nowMs) next = Math.min(next, w.start);
      if (w.end > nowMs) next = Math.min(next, w.end);
    }
  }
  active.sort((p, q) => kindRank(q.e) - kindRank(p.e) || (q.e.priority || 0) - (p.e.priority || 0) || (p.w.end - p.w.start) - (q.w.end - q.w.start));
  const nextChangeAt = Number.isFinite(next) ? next : null;
  if (!active.length) return { ...base, nextChangeAt };
  const { e, w } = active[0];
  return { theme: e.theme, source: 'schedule', event: e, startsAt: w.start, endsAt: w.end, nextChangeAt };
}

// Upcoming / current occurrences for the admin calendar
export function upcoming(config, nowMs, limit = 24) {
  const list = [];
  for (const e of config?.events || []) {
    const ws = eventWindows(e, nowMs).filter((w) => w.end > nowMs);
    if (!ws.length) { list.push({ id: e.id, name: e.name, theme: e.theme, enabled: e.enabled, needsDates: true }); continue; }
    const w = ws[0];
    list.push({ id: e.id, name: e.name, theme: e.theme, enabled: e.enabled, kind: e.kind, priority: e.priority, startsAt: w.start, endsAt: w.end, activeNow: w.start <= nowMs });
  }
  // Switched-on events first (by start), then switched-off ones, then those still needing dates
  const rank = (x) => (x.needsDates ? 2 : x.enabled ? 0 : 1);
  return list.sort((a, b) => rank(a) - rank(b) || (a.startsAt || 0) - (b.startsAt || 0)).slice(0, limit);
}

// ------------------------------------------------------------------ colours
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export const contrastRatio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
// Banner text colour for a background: whichever of white/black reads better
export const textColorFor = (bg) => (contrastRatio(bg, '#FFFFFF') >= contrastRatio(bg, '#000000') ? '#FFFFFF' : '#000000');
export const MIN_CONTRAST = 4.5; // WCAG AA for normal text

// ------------------------------------------------------------------ validation
// Plain text only: tags/angle brackets and control characters are removed (React renders it as text anyway)
export const cleanText = (s, max) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/[<>]/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function cleanColors(c, where, errors) {
  if (c == null || c === '') return null;
  if (typeof c !== 'object') { errors.push(`${where}: colours must be an object`); return null; }
  const primary = String(c.primary || ''), secondary = String(c.secondary || '');
  if (!HEX_RE.test(primary) || !HEX_RE.test(secondary)) { errors.push(`${where}: colours must look like #RRGGBB`); return null; }
  const ratio = contrastRatio(primary, textColorFor(primary));
  if (ratio < MIN_CONTRAST) errors.push(`${where}: banner colour ${primary} has too little contrast for readable text (${ratio.toFixed(2)}:1, needs ${MIN_CONTRAST}:1)`);
  return { primary: primary.toUpperCase(), secondary: secondary.toUpperCase() };
}

function cleanBanner(v, where, errors) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  if (!BANNER_RE.test(s)) { errors.push(`${where}: banner image must be an uploaded PNG, JPG or WebP (/uploads/...)`); return ''; }
  return s;
}

const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const int = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };

// Validates and normalises a full theme configuration from the admin. Returns { config, errors }.
export function sanitizeConfig(input, fallback) {
  const errors = [];
  const src = input && typeof input === 'object' ? input : {};
  const fb = fallback || {};
  const manualTheme = src.manualTheme ?? fb.manualTheme ?? 'default';
  if (!THEME_KEYS.includes(manualTheme)) errors.push(`Unknown theme "${cleanText(manualTheme, 40)}"`);
  const animations = {};
  for (const k of EFFECT_KEYS) animations[k] = bool(src.animations?.[k], fb.animations?.[k] ?? true);
  const m = src.manual || {};
  const manual = { greeting: cleanText(m.greeting, 160), offer: cleanText(m.offer, 200), bannerImage: cleanBanner(m.bannerImage, 'Manual theme', errors), colors: cleanColors(m.colors, 'Manual theme', errors) };

  const rawEvents = Array.isArray(src.events) ? src.events : (fb.events || []);
  if (rawEvents.length > 60) errors.push('At most 60 scheduled events');
  const ids = new Set();
  const events = rawEvents.slice(0, 60).map((e, i) => {
    const where = `Event ${i + 1}${e?.name ? ` (${cleanText(e.name, 60)})` : ''}`;
    const id = String(e?.id || '').toLowerCase();
    if (!ID_RE.test(id)) errors.push(`${where}: id must be 1-40 lowercase letters, numbers or dashes`);
    else if (ids.has(id)) errors.push(`${where}: duplicate id "${id}"`);
    ids.add(id);
    const name = cleanText(e?.name, 60);
    if (!name) errors.push(`${where}: name is required`);
    const theme = String(e?.theme || '');
    if (!THEME_KEYS.includes(theme) || theme === 'default') errors.push(`${where}: choose a festival or seasonal theme`);
    const recurring = bool(e?.recurring, true);
    const startDate = String(e?.startDate || '').trim(), endDate = String(e?.endDate || '').trim();
    const enabled = bool(e?.enabled, true);
    const okDate = recurring ? validMD : validYMD;
    if (startDate || endDate || enabled) {
      if (!okDate(startDate) || !okDate(endDate)) errors.push(`${where}: ${recurring ? 'yearly dates must be MM-DD' : 'dates must be YYYY-MM-DD'} and real calendar dates`);
    }
    const startTime = String(e?.startTime || '00:00'), endTime = String(e?.endTime || '23:59');
    if (!hm(startTime) || !hm(endTime)) errors.push(`${where}: times must be HH:MM (24-hour)`);
    const ev = {
      id, name, theme, kind: e?.kind === 'seasonal' || e?.kind === 'festival' ? e.kind : (THEMES[theme]?.kind === 'seasonal' ? 'seasonal' : 'festival'),
      recurring, startDate, endDate, startTime, endTime, priority: int(e?.priority, 0, 100, 50), enabled,
      greeting: cleanText(e?.greeting, 160), offer: cleanText(e?.offer, 200),
      bannerImage: cleanBanner(e?.bannerImage, where, errors), colors: cleanColors(e?.colors, where, errors)
    };
    if (!recurring && okDate(startDate) && okDate(endDate) && eventWindows(ev, Date.now()).length === 0) errors.push(`${where}: end must be after start`);
    return ev;
  });

  return {
    errors,
    config: {
      autoMode: bool(src.autoMode, fb.autoMode ?? false),
      manualTheme: THEME_KEYS.includes(manualTheme) ? manualTheme : 'default',
      emergencyDisable: bool(src.emergencyDisable, fb.emergencyDisable ?? false),
      intensity: int(src.intensity, 0, 100, fb.intensity ?? 60),
      mobileAnimations: bool(src.mobileAnimations, fb.mobileAnimations ?? true),
      animations, manual, events
    }
  };
}

// The read-only payload for public pages: only what the visitor's browser needs - never the schedule,
// drafts or who changed what.
export function publicPayload(config, nowMs, opts = {}) {
  const r = resolveTheme(config, nowMs, opts);
  const def = THEMES[r.theme];
  const e = r.event || {};
  const colors = e.colors || def.colors;
  const year = istParts(nowMs).y;
  // The year being celebrated: from July on, the coming New Year
  const celebrateYear = istParts(nowMs).m >= 7 ? year + 1 : year;
  const anim = config?.animations || {};
  const refresh = r.nextChangeAt ? Math.ceil((r.nextChangeAt - nowMs) / 1000) + 2 : 300;
  return {
    theme: r.theme,
    label: def.label,
    source: r.source,
    name: r.theme === 'default' ? '' : (e.name || def.label),
    greeting: r.theme === 'default' ? '' : (e.greeting || def.greeting).replace(/\{year\}/g, String(celebrateYear)),
    offer: r.theme === 'default' ? '' : (e.offer || ''),
    bannerImage: r.theme === 'default' ? '' : (e.bannerImage || ''),
    colors: { primary: colors.primary, secondary: colors.secondary, text: textColorFor(colors.primary) },
    effects: def.effects.filter((k) => anim[k] !== false),
    intensity: config?.intensity ?? 60,
    mobileAnimations: config?.mobileAnimations !== false,
    startsAt: r.startsAt, endsAt: r.endsAt,
    year,
    // New Year countdown target: midnight IST of 1 January
    newYearAt: istToMs(celebrateYear, 1, 1),
    celebrateYear,
    serverTime: nowMs,
    refreshInSeconds: Math.max(30, Math.min(300, refresh))
  };
}
