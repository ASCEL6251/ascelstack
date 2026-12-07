/**
 * The branded HTML for every email sent from the team mailbox.
 *
 * Emails are written as plain text (by hand in the inbox, from a preset, or from a client-update draft) and turned
 * into this layout when sent, so every message looks the same. A few plain-text shapes get special treatment:
 *   - a paragraph of "Label: value" lines          -> a details table
 *   - a paragraph ending in a link on its own line  -> the text, then a button for the link
 *   - a paragraph whose first line ends with ":"    -> a highlighted note with that line as its heading
 *   - the paragraph starting "Regards,"             -> the signature
 * Table-based markup with inline styles, so it renders in Gmail, Outlook and Apple Mail. No images other than the logo.
 */
export const BRAND = {
  name: 'AscelStack',
  tagline: 'Build, grow and run your business on one stack',
  site: 'https://ascelstack.com',
  logo: 'https://ascelstack.com/brand/email-mark.png',
  email: 'support@ascelstack.com',
  location: 'Ranaghat, West Bengal, India',
  navy: '#1D2D3D',
  steel: '#5980A6',
  sky: '#94BCE3',
};

const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g;
const linkify = (s: string) => esc(s).replace(URL_RE, `<a href="$1" style="color:${BRAND.steel};text-decoration:underline">$1</a>`);

function buttonLabel(url: string) {
  if (/\/agreements\/[^/]+\/print/.test(url)) return 'Download the agreement';
  if (/\/agreements\//.test(url)) return 'Review the agreement';
  if (/\/dashboard/.test(url)) return 'Open your dashboard';
  if (/\/cart|\/services|\/pricing/.test(url)) return 'View services';
  return 'Open link';
}

const P = `margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:1.65;color:#2b3440`;

function block(p: string): string {
  const lines = p.split('\n').map((l) => l.trimEnd());

  // Quoted earlier message in a reply ("On <date>, <name> wrote:" then "> " lines)
  const quoteStart = /wrote:$/.test(lines[0]) ? 1 : 0;
  if (lines.length > quoteStart && lines.slice(quoteStart).every((l) => l.startsWith('>'))) {
    const head = quoteStart ? `<p style="margin:0 0 6px;font-family:${FONT};font-size:12px;color:#8a94a1">${esc(lines[0])}</p>` : '';
    const quoted = lines.slice(quoteStart).map((l) => l.replace(/^>\s?/, '')).join('\n');
    return `<div style="margin:24px 0 0">${head}<div style="border-left:2px solid #d5dde6;padding:2px 0 2px 12px;font-family:${FONT};font-size:13px;line-height:1.55;color:#7a8592">${linkify(quoted).replace(/\n/g, '<br>')}</div></div>`;
  }

  // Signature
  if (/^(regards|best regards|warm regards|thanks|thank you|sincerely),?$/i.test(lines[0]) && lines.length > 1) {
    const [lead, name, ...rest] = lines;
    return `<p style="${P};margin-top:24px">${esc(lead)}<br><strong style="color:${BRAND.navy}">${esc(name)}</strong>${rest.map((r) => `<br><span style="color:#6b7684;font-size:13px">${linkify(r)}</span>`).join('')}</p>`;
  }

  // Text followed by a link on its own line -> button
  const last = lines[lines.length - 1].trim();
  if (/^https?:\/\/\S+$/.test(last)) {
    const lead = lines.slice(0, -1).join('\n').trim();
    const href = esc(last);
    return `${lead ? `<p style="${P};margin-bottom:12px">${linkify(lead).replace(/\n/g, '<br>')}</p>` : ''}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px"><tr><td style="border-radius:8px;background:${BRAND.navy}">
<a href="${href}" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">${buttonLabel(last)}</a>
</td></tr></table>
<p style="margin:0 0 20px;font-family:${FONT};font-size:12px;line-height:1.5;color:#8a94a1;word-break:break-all">${linkify(last)}</p>`;
  }

  // "Label: value" lines -> details table
  const kv = lines.map((l) => /^([A-Z][A-Za-z0-9 /()&.'-]{1,38}):\s+(.+)$/.exec(l.trim()));
  if (kv.every(Boolean) && !/^(hello|hi|dear)\b/i.test(lines[0])) {
    const rows = kv.map((m, i) => `<tr>
<td style="padding:10px 14px;${i ? 'border-top:1px solid #e6ebf0;' : ''}font-family:${FONT};font-size:13px;color:#6b7684;white-space:nowrap;vertical-align:top">${esc(m![1])}</td>
<td style="padding:10px 14px;${i ? 'border-top:1px solid #e6ebf0;' : ''}font-family:${FONT};font-size:14px;color:${BRAND.navy};font-weight:600;text-align:right">${linkify(m![2])}</td></tr>`).join('');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px;border:1px solid #e6ebf0;border-radius:10px;border-collapse:separate;background:#f8fafc">${rows}</table>`;
  }

  // "Heading:" then text -> highlighted note
  if (lines.length > 1 && /:$/.test(lines[0].trim()) && lines[0].length <= 60) {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px"><tr>
<td style="border-left:3px solid ${BRAND.steel};background:#f3f7fb;padding:12px 16px;border-radius:0 8px 8px 0">
<p style="margin:0 0 4px;font-family:${FONT};font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:${BRAND.steel}">${esc(lines[0].trim().replace(/:$/, ''))}</p>
<p style="margin:0;font-family:${FONT};font-size:14px;line-height:1.6;color:#2b3440">${linkify(lines.slice(1).join('\n')).replace(/\n/g, '<br>')}</p>
</td></tr></table>`;
  }

  return `<p style="${P}">${linkify(p).replace(/\n/g, '<br>')}</p>`;
}

/** Plain text -> the full branded HTML email. */
export function brandedHtml(text: string, subject = ''): string {
  const paras = text.replace(/\r\n/g, '\n').trim().split(/\n{2,}/).filter((p) => p.trim());
  const preheader = (paras.find((p, i) => i > 0 && !/^https?:/.test(p)) ?? '').replace(/\s+/g, ' ').slice(0, 140);
  const body = paras.map(block).join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(subject || BRAND.name)}</title></head>
<body style="margin:0;padding:0;background:#eef2f6;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef2f6"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
<tr><td style="padding:0 4px 16px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle"><img src="${BRAND.logo}" width="34" height="34" alt="" style="display:block;border:0"></td>
<td style="vertical-align:middle;padding-left:10px;font-family:${FONT};font-size:17px;font-weight:700;letter-spacing:.14em;color:${BRAND.navy}">ASCELSTACK</td>
</tr></table>
</td></tr>
<tr><td style="background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e1e7ee">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="height:4px;line-height:4px;font-size:0;background:${BRAND.navy}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="62%" style="height:4px;background:${BRAND.navy}"></td><td width="24%" style="height:4px;background:${BRAND.steel}"></td><td width="14%" style="height:4px;background:${BRAND.sky}"></td></tr></table>
</td></tr>
<tr><td style="padding:36px 40px 28px">
${body}
</td></tr>
</table>
</td></tr>
<tr><td style="padding:22px 8px 0;text-align:center">
<p style="margin:0 0 6px;font-family:${FONT};font-size:13px;font-weight:600;color:${BRAND.navy}">${BRAND.tagline}</p>
<p style="margin:0 0 6px;font-family:${FONT};font-size:12px;line-height:1.6;color:#7a8592">
<a href="${BRAND.site}" style="color:#7a8592;text-decoration:none">ascelstack.com</a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="mailto:${BRAND.email}" style="color:#7a8592;text-decoration:none">${BRAND.email}</a>&nbsp;&nbsp;·&nbsp;&nbsp;${BRAND.location}</p>
<p style="margin:0;font-family:${FONT};font-size:11px;line-height:1.6;color:#9aa4b0">You are receiving this email about your work with AscelStack. Reply to this email to reach our team.</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}
