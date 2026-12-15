import * as L from './_lib.js';
// Best-effort in-memory rate limit (per warm isolate): resets when the isolate recycles.
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  arr.push(now); hits.set(key, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return arr.length > max;
}

export async function onRequest({ request, env }) {
  const html = !String(request.headers.get('accept') || '').includes('application/json');
  let source = 'club';
  const out = (status, obj) => {
    if (html) return L.page(status, obj.ok ? 'Check your inbox' : 'Sign-up problem', obj.ok ? '<p class="kicker">Nearly there</p><h1>Check your inbox.</h1><p class="lede">We&#39;ve sent you a confirmation email. Tap the button inside to open your free pack.</p>' : '<h1>Sorry, that didn&#39;t work.</h1><p class="lede">' + L.esc(obj.error) + '</p><p><a class="btn btn-red" href="' + L.pack(source).form + '">Back to the form</a></p>');
    return L.jsonResponse(status, obj);
  };
  if (request.method !== 'POST') return withAllow(out(405, { ok: false, error: 'Method not allowed.' }));
  if (!L.sameSite(request)) return out(403, { ok: false, error: 'Please use the form on postmarkclub.com.' });
  const b = await L.readBody(request);
  source = L.normSource(b.source); // hidden input source=christmas on /christmas/; anything else = Book 1 club pack
  const email = L.normEmail(b.email);
  // Honeypot / too-fast submit: pretend success, send nothing
  const ts = Number(b.ts || 0);
  if ((b.website && String(b.website).trim()) || (ts && Date.now() - ts < 1500)) return out(200, { ok: true, email });
  if (!L.validEmail(email)) return out(400, { ok: false, error: 'Please enter a valid email address.' });
  if (b.consent !== 'yes') return out(400, { ok: false, error: 'Please tick the box to say we can email you the free pack.' });
  if (b.adult !== 'yes') return out(400, { ok: false, error: 'Please confirm you\u2019re 18+ and a parent or guardian. The Club is for grown-ups only.' });
  const ip = L.clientIp(request);
  if (limited('ip:' + ip, 5, 600000) || limited('em:' + email, 2, 600000))
    return out(429, { ok: false, error: 'Too many tries. Please wait a few minutes and try again.' });
  try {
    // Already confirmed? Don't send another confirm email; resend the downloads email instead (max 1 per email per hour per isolate).
    const existing = await L.getContact(env, email).catch(() => null);
    if (existing && existing.unsubscribed === false) {
      if (!limited('wel:' + source + ':' + email, 1, 3600000)) {
        const w = await L.sendEmail(env, L.welcomeEmail(email, await L.unsubUrl(env, email), source));
        if (!w.ok) console.error('welcome resend failed', w.status); else console.log('welcome resent', source, w.json && w.json.id);
      }
      return out(200, { ok: true, email });
    }
    const r = await L.sendEmail(env, L.confirmEmail(email, await L.confirmUrl(env, email, source), await L.unsubUrl(env, email), source));
    if (!r.ok) { console.error('confirm send failed', r.status); return out(502, { ok: false, error: 'We couldn\u2019t send the email just now. Please try again in a minute.' }); }
    console.log('confirm sent', source, r.json && r.json.id);
    return out(200, { ok: true, email });
  } catch (e) {
    console.error('subscribe error', e.message);
    return out(500, { ok: false, error: 'Sorry, something went wrong. Please try again in a minute.' });
  }
}
function withAllow(res) { res.headers.set('Allow', 'POST'); return res; }
