// Small, dependency-free description of the device a customer signed in from (for sign-in alerts).
import crypto from 'crypto';

export function describeDevice(userAgent = '') {
  const ua = String(userAgent || '');
  const browser =
    /Edg\//.test(ua) ? 'Microsoft Edge'
      : /OPR\/|Opera/.test(ua) ? 'Opera'
        : /SamsungBrowser\//.test(ua) ? 'Samsung Internet'
          : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox'
            : /CriOS\/|Chrome\//.test(ua) ? 'Chrome'
              : /Safari\//.test(ua) && /Version\//.test(ua) ? 'Safari'
                : 'Unknown browser';
  const os =
    /Windows NT/.test(ua) ? 'Windows'
      : /iPhone|iPad|iPod/.test(ua) ? (/iPad/.test(ua) ? 'iPadOS' : 'iOS')
        : /Android/.test(ua) ? 'Android'
          : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
            : /CrOS/.test(ua) ? 'ChromeOS'
              : /Linux/.test(ua) ? 'Linux'
                : 'Unknown system';
  const type = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone'
    : /Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) ? 'Tablet'
      : /Mobi|Android/.test(ua) ? 'Mobile phone' : 'Computer';
  return { browser, os, type, label: `${browser} on ${os} (${/^iP/.test(type) ? type : type.toLowerCase()})` };
}

/** Stable, non-reversible id for "the same browser on the same kind of device" */
export const deviceHash = (userAgent = '') => {
  const d = describeDevice(userAgent);
  return crypto.createHash('sha256').update(`${d.browser}|${d.os}|${d.type}`).digest('hex').slice(0, 32);
};

export const formatIST = (date = new Date()) =>
  `${new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).format(date)} IST`;
