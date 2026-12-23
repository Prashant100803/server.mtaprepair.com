// Festival & seasonal theme catalogue (server side). The client has the matching visual registry in
// client/src/themes/registry.ts - tests/verify-themes.mjs checks the two lists stay in step.
// Colours are accents only: the site's own MTap yellow/black branding is never replaced.

export const THEMES = {
  default: { label: 'Original MTap theme', kind: 'default', effects: [], colors: { primary: '#F9C935', secondary: '#000000' }, greeting: '' },
  christmas: { label: 'Christmas', kind: 'festival', effects: ['snow', 'lights', 'santaHat', 'trees', 'banner'], colors: { primary: '#B3202A', secondary: '#1F6B3A' }, greeting: 'Merry Christmas! Wishing you a joyful and connected festive season.' },
  newyear: { label: 'New Year', kind: 'festival', effects: ['fireworks', 'confetti', 'countdown', 'banner'], colors: { primary: '#111111', secondary: '#D4AF37' }, greeting: 'Happy New Year {year}! Thank you for trusting MTap.' },
  republic: { label: 'Republic Day', kind: 'festival', effects: ['tricolour', 'chakra', 'banner'], colors: { primary: '#0B3D91', secondary: '#FF9933' }, greeting: 'Happy Republic Day! Saluting the spirit of our Constitution.' },
  independence: { label: 'Independence Day', kind: 'festival', effects: ['tricolour', 'chakra', 'banner'], colors: { primary: '#138808', secondary: '#FF9933' }, greeting: 'Happy Independence Day! Celebrating the spirit of a free India.' },
  holi: { label: 'Holi', kind: 'festival', effects: ['powder', 'banner'], colors: { primary: '#7B2CBF', secondary: '#FF4D8D' }, greeting: 'Happy Holi! May your life be as bright as the colours of the festival.' },
  diwali: { label: 'Diwali', kind: 'festival', effects: ['diyas', 'lights', 'fireworks', 'rangoli', 'banner'], colors: { primary: '#4B1D6B', secondary: '#E8B931' }, greeting: 'Happy Diwali! Wishing you light, joy and prosperity.' },
  ganesh: { label: 'Ganesh Chaturthi', kind: 'festival', effects: ['marigold', 'pattern', 'banner'], colors: { primary: '#B3470B', secondary: '#E8B931' }, greeting: 'Ganpati Bappa Morya! Warm wishes on Ganesh Chaturthi.' },
  eid: { label: 'Eid', kind: 'festival', effects: ['moon', 'lanterns', 'banner'], colors: { primary: '#0E5E3A', secondary: '#D4AF37' }, greeting: 'Eid Mubarak! Wishing you peace, happiness and blessings.' },
  valentine: { label: "Valentine's Day", kind: 'festival', effects: ['hearts', 'banner'], colors: { primary: '#B0183D', secondary: '#F7A1B5' }, greeting: "Happy Valentine's Day! Share the love - and keep your phone in perfect shape." },
  halloween: { label: 'Halloween', kind: 'festival', effects: ['pumpkins', 'banner'], colors: { primary: '#1F1A24', secondary: '#E8741C' }, greeting: 'Happy Halloween! No scary repair bills here.' },
  monsoon: { label: 'Monsoon', kind: 'seasonal', effects: ['rain', 'banner'], colors: { primary: '#0F4C75', secondary: '#7FC8F8' }, greeting: 'Monsoon is here - keep your phone safe from water damage.' },
  summer: { label: 'Summer', kind: 'seasonal', effects: ['sun', 'banner'], colors: { primary: '#9A3412', secondary: '#FDBA74' }, greeting: 'Beat the heat - doorstep repairs so you can stay cool indoors.' },
  winter: { label: 'Winter', kind: 'seasonal', effects: ['snow', 'frost', 'banner'], colors: { primary: '#1E3A5F', secondary: '#BFDBFE' }, greeting: 'Stay warm this winter - we come to you.' }
};

export const THEME_KEYS = Object.keys(THEMES);
export const EFFECT_KEYS = [...new Set(Object.values(THEMES).flatMap((t) => t.effects))];

// Default schedule. Fixed-date festivals recur every year (MM-DD, Asia/Kolkata). Festivals that follow
// the lunar calendar (Diwali, Holi, Eid, Ganesh Chaturthi) change date every year, so they ship with NO
// date and switched off: the admin enters each year's exact dates (YYYY-MM-DD) in the dashboard.
// Seasonal themes ship switched off; festivals always win over seasons when both are active.
const ev = (id, theme, startDate, endDate, priority, extra = {}) => ({
  id, name: THEMES[theme].label, theme, kind: THEMES[theme].kind, recurring: true, startDate, endDate,
  startTime: '00:00', endTime: '23:59', priority, enabled: true, greeting: '', offer: '', bannerImage: '', colors: null, ...extra
});

export function defaultThemeConfig() {
  return {
    autoMode: false, // nothing changes on the live site until an admin switches automatic mode on and publishes
    manualTheme: 'default',
    emergencyDisable: false,
    intensity: 60,
    mobileAnimations: true,
    animations: Object.fromEntries(EFFECT_KEYS.map((k) => [k, true])),
    manual: { greeting: '', offer: '', bannerImage: '', colors: null },
    events: [
      ev('christmas', 'christmas', '12-20', '12-26', 80),
      ev('new-year', 'newyear', '12-30', '01-03', 90),
      ev('republic-day', 'republic', '01-24', '01-26', 90),
      ev('valentines-day', 'valentine', '02-12', '02-14', 60),
      ev('independence-day', 'independence', '08-13', '08-15', 90),
      ev('halloween', 'halloween', '10-29', '10-31', 50),
      ev('diwali', 'diwali', '', '', 85, { recurring: false, enabled: false }),
      ev('holi', 'holi', '', '', 85, { recurring: false, enabled: false }),
      ev('eid', 'eid', '', '', 85, { recurring: false, enabled: false }),
      ev('ganesh-chaturthi', 'ganesh', '', '', 85, { recurring: false, enabled: false }),
      ev('winter', 'winter', '12-01', '02-28', 10, { enabled: false }),
      ev('summer', 'summer', '04-01', '06-15', 10, { enabled: false }),
      ev('monsoon', 'monsoon', '06-16', '09-30', 10, { enabled: false })
    ]
  };
}
