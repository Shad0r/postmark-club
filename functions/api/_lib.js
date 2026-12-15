// Shared helpers for the PostmarkClub double opt-in (Resend). No external deps.
// Ported from Vercel (Node) to Cloudflare Pages Functions (Workers): Web APIs only (fetch, Request/Response, crypto.subtle). No fs / Buffer / node:crypto.
import LEGAL from './_legal.json'; // data controller name + postal address live ONLY in _legal.json

const SITE = 'https://postmarkclub.com';
const FROM = 'PostmarkClub <hello@mail.postmarkclub.com>'; // mail.postmarkclub.com verified on Resend 20 Oct 2026
const AUDIENCE_NAME = 'PostmarkClub Parents';
const CONFIRM_TTL_S = 72 * 3600;
const DOWNLOADS = [
  ['Bonus Mission: Cookie\u2019s Midnight Snack', '4 pages', 'bonus-mission'],
  ['Deluxe stamp sheet', '3 pages', 'collector-stamps'],
  ['Mud Crew Badge certificate', '1 page', 'badge-certificate'],
];
// Book 2 (Mud Crew Saves Christmas Eve!) Christmas Eve Mission pack, signed up for at /christmas/ (source=christmas)
const CHRISTMAS_DOWNLOADS = [
  ['A Christmas letter from the Map Keeper (with an envelope to make)', '2 pages', 'christmas-letter'],
  ['Christmas Eve Mission: The Lost Christmas Stocking (4-page bonus adventure + 20-piece jigsaw No. 2 and tray)', '6 pages', 'christmas-mission'],
  ['Keeper of the Light badge certificate', '1 page', 'keeper-of-the-light-badge'],
];
// One place that decides which pack a signup gets. Anything other than exactly 'christmas' is the Book 1 club pack.
const normSource = (s) => (s === 'christmas' ? 'christmas' : 'club');
const PACKS = {
  club: { list: DOWNLOADS, base: '/club/downloads/', form: '/club/' },
  christmas: { list: CHRISTMAS_DOWNLOADS, base: '/christmas/downloads/', form: '/christmas/' },
};
const pack = (source) => PACKS[normSource(source)];

// --- base64url + HMAC (Web Crypto). Token format is identical to the Vercel version, so links already emailed keep working.
const enc = new TextEncoder();
const dec = new TextDecoder();
function toB64u(bytes) {
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64u(str) {
  if (!/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('bad b64u');
  const p = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(p + '='.repeat((4 - (p.length % 4)) % 4));
  const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const b64uStr = (s) => toB64u(enc.encode(s));
function secret(env) {
  const s = env.CLUB_HMAC_SECRET;
  if (!s || s.length < 32) throw new Error('CLUB_HMAC_SECRET missing');
  return s;
}
const hmacKey = (env, usages) => crypto.subtle.importKey('raw', enc.encode(secret(env)), { name: 'HMAC', hash: 'SHA-256' }, false, usages);
// purpose: 'c' (confirm, expires) | 'u' (unsubscribe, no expiry)
// source (optional): 'christmas' is carried inside the signed payload as s; absent = Book 1 club (old tokens keep working).
async function sign(env, purpose, email, ttlS, source) {
  const payload = { p: purpose, e: email, i: Math.floor(Date.now() / 1000) };
  if (ttlS) payload.x = payload.i + ttlS;
  if (normSource(source) === 'christmas') payload.s = 'christmas';
  const body = b64uStr(JSON.stringify(payload));
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(env, ['sign']), enc.encode(purpose + '.' + body)));
  return body + '.' + toB64u(mac);
}
async function verify(env, purpose, token) {
  if (typeof token !== 'string' || token.length > 2000) return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const key = await hmacKey(env, ['verify']); // throws if the secret is missing (callers catch)
  let got; try { got = fromB64u(mac); } catch { return null; }
  const ok = await crypto.subtle.verify('HMAC', key, got, enc.encode(purpose + '.' + body)); // constant-time
  if (!ok) return null;
  let p; try { p = JSON.parse(dec.decode(fromB64u(body))); } catch { return null; }
  if (p.p !== purpose || typeof p.e !== 'string') return null;
  const source = normSource(p.s);
  if (p.x && Math.floor(Date.now() / 1000) > p.x) return { expired: true, email: p.e, source };
  return { email: p.e, source };
}

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const normEmail = (e) => (typeof e === 'string' ? e.trim().toLowerCase() : '');
const validEmail = (e) => e.length <= 254 && EMAIL_RE.test(e);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// --- Resend
async function resend(env, method, path, body) {
  const r = await fetch('https://api.resend.com' + path, {
    method,
    headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, ok: r.ok, json: j };
}
let audienceId = null;
async function getAudienceId(env) {
  if (env.RESEND_AUDIENCE_ID) return env.RESEND_AUDIENCE_ID;
  if (audienceId) return audienceId;
  const l = await resend(env, 'GET', '/audiences');
  const hit = l.ok && (l.json.data || []).find((a) => a.name === AUDIENCE_NAME);
  if (hit) return (audienceId = hit.id);
  const c = await resend(env, 'POST', '/audiences', { name: AUDIENCE_NAME });
  if (!c.ok) throw new Error('audience create failed ' + c.status);
  return (audienceId = c.json.id);
}
async function getContact(env, email) {
  const id = await getAudienceId(env);
  const r = await resend(env, 'GET', `/audiences/${id}/contacts/${encodeURIComponent(email)}`);
  return r.ok ? r.json : null;
}
async function upsertContact(env, email, unsubscribed) {
  const id = await getAudienceId(env);
  const u = await resend(env, 'PATCH', `/audiences/${id}/contacts/${encodeURIComponent(email)}`, { unsubscribed });
  if (u.ok) return true;
  const c = await resend(env, 'POST', `/audiences/${id}/contacts`, { email, unsubscribed });
  if (!c.ok) throw new Error('contact upsert failed ' + c.status);
  return true;
}

function footerHtml(unsubUrl, why) {
  return `<hr style="border:none;border-top:1px solid #ddd;margin:28px 0 14px">
<p style="font-size:12px;color:#666;line-height:1.5;margin:0">${esc(why)} <a href="${esc(unsubUrl)}" style="color:#666">Unsubscribe</a> at any time. It&#39;s one click.<br>
PostmarkClub &middot; ${esc(LEGAL.LEGAL_NAME)} &middot; ${esc(LEGAL.POSTAL_ADDRESS)} &middot; <a href="${SITE}/privacy/" style="color:#666">Privacy policy</a></p>`;
}
function footerText(unsubUrl, why) {
  return `\n\n--\n${why} Unsubscribe any time: ${unsubUrl}\nPostmarkClub · ${LEGAL.LEGAL_NAME} · ${LEGAL.POSTAL_ADDRESS} · ${SITE}/privacy/`;
}
function wrapHtml(inner) {
  return `<!doctype html><html><body style="margin:0;background:#FBF6EC"><div style="max-width:560px;margin:0 auto;padding:28px 22px;font-family:Arial,Helvetica,sans-serif;color:#212B3A;font-size:16px;line-height:1.55">
<p style="font-family:Georgia,serif;font-size:22px;font-weight:bold;margin:0 0 18px">&#9993; PostmarkClub</p>${inner}</div></body></html>`;
}
const btn = (href, label) => `<p style="margin:24px 0"><a href="${esc(href)}" style="background:#E04747;color:#fff;text-decoration:none;font-weight:bold;padding:14px 22px;border-radius:8px;display:inline-block">${esc(label)}</a></p>`;

async function sendEmail(env, { to, subject, html, text, unsubUrl }) {
  return resend(env, 'POST', '/emails', {
    from: FROM, to: [to], subject, html, text,
    headers: { 'List-Unsubscribe': `<${unsubUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  });
}

function clubConfirmEmail(email, confirmUrl, unsubUrl) {
  const why = 'You\u2019re getting this because someone asked for the free Mud Crew pack at postmarkclub.com/club with this address.';
  const html = wrapHtml(`<p>Hi there,</p><p>Thanks for asking for the free Mud Crew club pack from <em>Mud Crew to the Rescue!</em></p>
<p>Please tap the button below to confirm it&#39;s really you. As soon as you do, your three printables open straight away, and we&#39;ll email you the links too.</p>
${btn(confirmUrl, 'Yes, send me the Mud Crew pack')}
<p style="font-size:14px;color:#555">This link works for 3 days. If you didn&#39;t ask for this, just ignore this email. We won&#39;t add you to anything.</p>
<p>Warm wishes,<br>NJ Blighton<br>PostmarkClub, made by parents in Ireland</p>${footerHtml(unsubUrl, why)}`);
  const text = `Hi there,\n\nThanks for asking for the free Mud Crew club pack from Mud Crew to the Rescue!\n\nPlease confirm it's really you by opening this link and tapping the button:\n${confirmUrl}\n\nThis link works for 3 days. If you didn't ask for this, just ignore this email. We won't add you to anything.\n\nWarm wishes,\nNJ Blighton\nPostmarkClub, made by parents in Ireland${footerText(unsubUrl, why)}`;
  return { to: email, subject: 'Please confirm: your free Mud Crew pack is one click away', html, text, unsubUrl };
}

function clubWelcomeEmail(email, unsubUrl) {
  const why = 'You\u2019re getting this because you asked for the free Mud Crew pack at postmarkclub.com/club and confirmed your email address.';
  const items = DOWNLOADS.map(([t, pages, slug]) =>
    `<p style="margin:16px 0 4px"><strong>${esc(t)}</strong> (${pages})<br><a href="${SITE}/club/downloads/${slug}-a4.pdf">A4 (Ireland, UK, Europe)</a> &middot; <a href="${SITE}/club/downloads/${slug}-us-letter.pdf">US Letter</a></p>`).join('');
  const html = wrapHtml(`<p>Hi there,</p><p>You&#39;re in! Here is your free Mud Crew club pack. Each printable comes in two paper sizes, so pick the one your printer uses.</p>
${items}
<p style="margin-top:18px">Prefer them all on one page? <a href="${SITE}/club/downloads/">Your downloads page</a></p>
<p><strong>Printing tips:</strong> print single-sided at 100% / &ldquo;Actual size&rdquo; so the stamps fit the passport spaces. Thin card makes sturdier stamps. Scissors are a grown-up job.</p>
<p>These emails are for grown-ups. We&#39;ll only write occasionally, with new free printables and news about the next PostmarkClub adventure.</p>
<p>If your crew enjoyed the book, an honest review on Amazon really helps other families find us. Thank you!</p>
<p>Warm wishes,<br>NJ Blighton<br>PostmarkClub, made by parents in Ireland</p>${footerHtml(unsubUrl, why)}`);
  const text = `Hi there,\n\nYou're in! Here is your free Mud Crew club pack (A4 or US Letter):\n\n` +
    DOWNLOADS.map(([t, pages, slug]) => `${t} (${pages})\n  A4: ${SITE}/club/downloads/${slug}-a4.pdf\n  US Letter: ${SITE}/club/downloads/${slug}-us-letter.pdf`).join('\n\n') +
    `\n\nAll on one page: ${SITE}/club/downloads/\n\nPrint single-sided at 100% / "Actual size" so the stamps fit the passport spaces.\n\nWarm wishes,\nNJ Blighton\nPostmarkClub, made by parents in Ireland${footerText(unsubUrl, why)}`;
  return { to: email, subject: 'Your Mud Crew pack is here (3 free printables)', html, text, unsubUrl };
}

function christmasConfirmEmail(email, confirmUrl, unsubUrl) {
  const why = 'You\u2019re getting this because someone asked for the free Christmas Eve Mission pack at postmarkclub.com/christmas with this address.';
  const html = wrapHtml(`<p>Hi there,</p><p>Thanks for asking for the free Christmas Eve Mission pack from <em>Mud Crew Saves Christmas Eve!</em>.</p>
<p>Please tap the button below to confirm it&#39;s really you. As soon as you do, your Map Keeper letter, the bonus adventure and jigsaw, and the Keeper of the Light badge open straight away, and we&#39;ll email you the links too.</p>
${btn(confirmUrl, 'Yes, send me the Map Keeper letter')}
<p style="font-size:14px;color:#555">This link works for 3 days. If you didn&#39;t ask for this, just ignore this email. We won&#39;t add you to anything.</p>
<p>Warm wishes,<br>NJ Blighton<br>PostmarkClub, made by parents in Ireland</p>${footerHtml(unsubUrl, why)}`);
  const text = `Hi there,\n\nThanks for asking for the free Christmas Eve Mission pack from Mud Crew Saves Christmas Eve!\n\nPlease confirm it's really you by opening this link and tapping the button:\n${confirmUrl}\n\nThis link works for 3 days. If you didn't ask for this, just ignore this email. We won't add you to anything.\n\nWarm wishes,\nNJ Blighton\nPostmarkClub, made by parents in Ireland${footerText(unsubUrl, why)}`;
  return { to: email, subject: 'Confirm to get your Map Keeper letter', html, text, unsubUrl };
}

function christmasWelcomeEmail(email, unsubUrl) {
  const why = 'You\u2019re getting this because you asked for the free Christmas Eve Mission pack at postmarkclub.com/christmas and confirmed your email address.';
  const base = SITE + PACKS.christmas.base;
  const items = CHRISTMAS_DOWNLOADS.map(([t, pages, slug]) =>
    `<p style="margin:16px 0 4px"><strong>${esc(t)}</strong> (${pages})<br><a href="${base}${slug}-a4.pdf">A4 (Ireland, UK, Europe)</a> &middot; <a href="${base}${slug}-us-letter.pdf">US Letter</a></p>`).join('');
  const html = wrapHtml(`<p>Hi there,</p><p>You&#39;re in! Here is your free Christmas Eve Mission pack. Each printable comes in two paper sizes, so pick the one your printer uses.</p>
${items}
<p style="margin-top:18px">Prefer them all on one page? <a href="${base}">Your Christmas downloads page</a></p>
<p><strong>A little Christmas Eve magic:</strong> write your child&#39;s name on the letter yourself, fold it into the envelope on page 2, and leave it by the tree. The badge has a space for their name too. We never ask for it.</p>
<p><strong>Printing tips:</strong> print single-sided at 100% / &ldquo;Actual size&rdquo; so the stamp and jigsaw come out the right size. Scissors are a grown-up job.</p>
<p>These emails are for grown-ups. We&#39;ll only write occasionally, with free printables and news about the next PostmarkClub adventure.</p>
<p>Warm wishes, and happy Christmas,<br>NJ Blighton<br>PostmarkClub, made by parents in Ireland</p>${footerHtml(unsubUrl, why)}`);
  const text = `Hi there,\n\nYou're in! Here is your free Christmas Eve Mission pack (A4 or US Letter):\n\n` +
    CHRISTMAS_DOWNLOADS.map(([t, pages, slug]) => `${t} (${pages})\n  A4: ${base}${slug}-a4.pdf\n  US Letter: ${base}${slug}-us-letter.pdf`).join('\n\n') +
    `\n\nAll on one page: ${base}\n\nWrite your child's name on the letter yourself, fold it into the envelope and leave it by the tree. We never ask for it.\nPrint single-sided at 100% / "Actual size".\n\nWarm wishes, and happy Christmas,\nNJ Blighton\nPostmarkClub, made by parents in Ireland${footerText(unsubUrl, why)}`;
  return { to: email, subject: 'Your Christmas letter from the Map Keeper', html, text, unsubUrl };
}

// Dispatchers: source 'christmas' -> Christmas pack; anything else -> Book 1 club pack (unchanged).
const confirmEmail = (email, cUrl, uUrl, source) => (normSource(source) === 'christmas' ? christmasConfirmEmail : clubConfirmEmail)(email, cUrl, uUrl);
const welcomeEmail = (email, uUrl, source) => (normSource(source) === 'christmas' ? christmasWelcomeEmail : clubWelcomeEmail)(email, uUrl);

const confirmUrl = async (env, email, source) => `${SITE}/api/confirm/?t=${await sign(env, 'c', email, CONFIRM_TTL_S, source)}`;
const unsubUrl = async (env, email) => `${SITE}/api/unsubscribe/?t=${await sign(env, 'u', email)}`;

// Strict same-site check (subscribe): Origin/Referer must be present and ours.
function hostOf(u) { try { return new URL(u).host; } catch { return null; } }
function allowedHosts(req) {
  return new Set(['postmarkclub.com', 'www.postmarkclub.com', new URL(req.url).host].filter(Boolean));
}
function sameSite(req) {
  const h = hostOf(req.headers.get('origin') || req.headers.get('referer') || '');
  return !!h && allowedHosts(req).has(h);
}
// Lenient check for token-authorised POSTs (confirm): the HMAC token is the real protection.
// Missing or "null" Origin is accepted; any foreign Origin/Referer that IS present is rejected.
function notForeign(req) {
  const ok = allowedHosts(req);
  const o = req.headers.get('origin');
  if (o && o !== 'null') { const h = hostOf(o); if (!h || !ok.has(h)) return false; }
  const r = req.headers.get('referer');
  if (r) { const h = hostOf(r); if (h && !ok.has(h)) return false; }
  return true;
}

// Parse a POST body the way Vercel did: JSON or urlencoded/multipart form -> plain object of strings. Never throws.
async function readBody(req) {
  try {
    const ct = (req.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) { const j = await req.json(); return j && typeof j === 'object' ? j : {}; }
    if (ct.includes('application/x-www-form-urlencoded') || ct.includes('multipart/form-data')) {
      const fd = await req.formData(); const o = {};
      for (const [k, v] of fd.entries()) if (typeof v === 'string') o[k] = v;
      return o;
    }
  } catch {}
  return {};
}
const clientIp = (req) => (req.headers.get('cf-connecting-ip') || String(req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown');

// Small branded HTML page for /api/confirm and /api/unsubscribe
function page(status, title, inner) {
  return new Response(`<!doctype html><html lang="en-IE"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${esc(title)} · PostmarkClub</title><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="stylesheet" href="/css/site.css"></head>
<body><header class="site-header"><div class="wrap"><a class="brand" href="/"><span>&#9993; PostmarkClub</span></a></div></header>
<main id="main"><section class="hero"><div class="wrap center narrow">${inner}</div></section></main></body></html>`, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'same-origin' },
  });
}

// Headers for API responses (_headers cannot apply to Functions responses, so the /api/(.*) block of vercel.json lives here)
const API_HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' };
const jsonResponse = (status, obj, extra) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...API_HEADERS, ...(extra || {}) } });


// Durable log for contact-form submissions, kept in a separate Resend audience
// alongside the PostmarkClub Parents club list. One row per submit (synthetic
// email, unsubscribed). Message bodies are split across pmc_message* properties
// (Resend caps each string property at 2048 bytes).
const CONTACT_LOG_AUDIENCE = 'PostmarkClub Contact Form';
const CONTACT_LOG_PROPS = ['pmc_message', 'pmc_message_2', 'pmc_message_3', 'pmc_message_4', 'pmc_message_5', 'pmc_message_6', 'pmc_from', 'pmc_name', 'pmc_at', 'pmc_id', 'pmc_test'];
let contactLogAudienceId = null;
let contactLogPropsReady = false;

function utf8Chunks(s, maxBytes) {
  const chunks = [];
  let cur = '';
  let n = 0;
  for (const ch of String(s)) {
    const b = enc.encode(ch).length;
    if (n + b > maxBytes && cur) { chunks.push(cur); cur = ''; n = 0; }
    cur += ch;
    n += b;
  }
  if (cur) chunks.push(cur);
  return chunks;
}

async function getContactLogAudienceId(env) {
  if (env.CONTACT_LOG_AUDIENCE_ID) return env.CONTACT_LOG_AUDIENCE_ID;
  if (contactLogAudienceId) return contactLogAudienceId;
  const l = await resend(env, 'GET', '/audiences');
  const hit = l.ok && (l.json.data || []).find((a) => a.name === CONTACT_LOG_AUDIENCE);
  if (hit) return (contactLogAudienceId = hit.id);
  const c = await resend(env, 'POST', '/audiences', { name: CONTACT_LOG_AUDIENCE });
  if (!c.ok) throw new Error('contact log audience create failed ' + c.status);
  return (contactLogAudienceId = c.json.id);
}

async function ensureContactLogProperties(env) {
  if (contactLogPropsReady) return;
  const l = await resend(env, 'GET', '/contact-properties');
  const have = new Set((l.ok && l.json.data || []).map((p) => p.key));
  for (const key of CONTACT_LOG_PROPS) {
    if (have.has(key)) continue;
    const c = await resend(env, 'POST', '/contact-properties', { key, type: 'string' });
    if (!c.ok && c.status !== 409) console.error('contact log property create failed', key, c.status);
  }
  contactLogPropsReady = true;
}

// Returns { ok, id, status } and never throws to the caller if you wrap it;
// itself may throw so the contact handler can catch and still succeed.
async function logContactSubmission(env, { name, email, message, at, test }) {
  const id = crypto.randomUUID();
  await ensureContactLogProperties(env);
  const audienceId = await getContactLogAudienceId(env);
  const chunks = utf8Chunks(message || '', 2000).slice(0, 6);
  const properties = {
    pmc_from: String(email || '').slice(0, 2000),
    pmc_name: String(name || '').slice(0, 2000),
    pmc_at: String(at || new Date().toISOString()).slice(0, 2000),
    pmc_id: id,
    pmc_test: test ? 'true' : 'false',
    pmc_message: chunks[0] || '',
  };
  chunks.slice(1).forEach((c, i) => { properties['pmc_message_' + (i + 2)] = c; });
  const r = await resend(env, 'POST', '/contacts', {
    email: 'form-' + id + '@mail.postmarkclub.com',
    first_name: (name || 'not given').slice(0, 80),
    last_name: String(email || '').slice(0, 80),
    unsubscribed: true,
    audience_id: audienceId,
    properties,
  });
  if (!r.ok) throw new Error('contact log failed ' + r.status);
  return { ok: true, id, status: r.status, resendId: r.json && r.json.id };
}

export { FROM, resend, SITE, DOWNLOADS, CHRISTMAS_DOWNLOADS, normSource, pack, sign, verify, normEmail, validEmail, esc, getContact, upsertContact, sendEmail, confirmEmail, welcomeEmail, confirmUrl, unsubUrl, sameSite, notForeign, page, getAudienceId, logContactSubmission, readBody, clientIp, jsonResponse, API_HEADERS };
