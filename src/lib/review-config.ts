/** Google review assistant: admin-side helpers. The public page and the AI live in the google-business-review Worker. */
import qrcode from 'qrcode-generator';

export const REVIEW_URL = 'https://review.ascelstack.com';
export const LANGUAGES = { en: 'English', bn: 'বাংলা', hi: 'हिन्दी' } as const;
export const TONES = { natural: 'Natural', short: 'Very short', detailed: 'More detail', formal: 'Formal' } as const;

/** Accepts only Google's own review and Maps links, so the printed code can never send people elsewhere. */
export function isGoogleReviewUrl(value: string): boolean {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const { hostname: h, pathname: p } = url;
  if (h === 'g.page' || h === 'maps.app.goo.gl' || h === 'g.co' || h === 'share.google') return p.length > 1;
  if (h === 'search.google.com') return p.startsWith('/local/writereview');
  if (h === 'maps.google.com') return true;
  return (h === 'www.google.com' || h === 'google.com') && p.startsWith('/maps');
}

/** A QR code as one SVG path. `size` includes the 4-module quiet zone scanners need. */
export function qrPath(text: string): { path: string; size: number } {
  const qr = qrcode(0, 'Q');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let path = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  return { path, size: n + 8 };
}

export const PRINT_SIZES = {
  a6: { label: 'Counter card (A6)', w: 105, h: 148 },
  a4: { label: 'Poster (A4)', w: 210, h: 297 },
  sticker: { label: 'Square sticker (90 mm)', w: 90, h: 90 },
} as const;
export const PRINT_STYLES = { paper: 'Paper', sky: 'Sky', ink: 'Ink' } as const;
