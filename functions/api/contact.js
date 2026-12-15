// PostmarkClub contact form (grown-ups only). POST /api/contact/  fields: name (optional), email (reply-to), message, adult=yes
// The message is emailed through Resend to the address in the SERVER-SIDE secret CONTACT_TO_EMAIL, with Reply-To = sender.
// No email address is ever put in page HTML, JS or files. Valid submissions always return success to the visitor;
// a missing destination, or a delivery or storage failure, is logged server-side and never shown as an error.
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

const clean = (s, max) => (typeof s === 'string' ? s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max) : '');
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();
const THANKS = '<p class="kicker">Thank you</p><h1>Thanks, your message is in.</h1><p class="lede">We&#39;ll get back to you soon.</p><p><a class="btn btn-red" href="/">Back to PostmarkClub</a></p>';
function reply(request, status, obj) {
  const html = !String(request.headers.get('accept') || '').includes('application/json');
  if (html) return L.page(status, obj.ok ? 'Message sent' : 'Message not sent', obj.ok
    ? THANKS
    : '<h1>Sorry, that didn&#39;t work.</h1><p class="lede">' + L.esc(obj.error) + '</p><p><a class="btn btn-red" href="/contact/">Back to the contact form</a></p>');
  return L.jsonResponse(status, obj);
}
export async function onRequest({ request, env }) {
  if (request.method !== 'POST') { const r = reply(request, 405, { ok: false, error: 'Method not allowed.' }); r.headers.set('Allow', 'POST'); return r; }
  if (!L.sameSite(request)) return reply(request, 403, { ok: false, error: 'Please use the contact form on postmarkclub.com.' });
  const b = await L.readBody(request);
  // Honeypot / too-fast submit: pretend success, send nothing
  const ts = Number(b.ts || 0);
  if ((b.website && String(b.website).trim()) || (ts && Date.now() - ts < 2500)) return reply(request, 200, { ok: true });
  const name = oneLine(clean(b.name, 100));
  const email = L.normEmail(b.email);
  const message = clean(b.message, 3000);
  if (!L.validEmail(email)) return reply(request, 400, { ok: false, error: 'Please enter a valid email address so we can reply.' });
  if (message.length < 10) return reply(request, 400, { ok: false, error: 'Please write a message (at least a few words).' });
  if (b.adult !== 'yes') return reply(request, 400, { ok: false, error: 'Please confirm you\u2019re 18+. This form is for grown-ups only.' });
  const ip = L.clientIp(request);
  if (limited('ip:' + ip, 3, 600000) || limited('em:' + email, 2, 600000))
    return reply(request, 429, { ok: false, error: 'Too many messages. Please wait a few minutes and try again.' });
  const test = /^\s*\[?TEST\]?/i.test(message) || /^\s*\[?TEST\]?/i.test(name);
  const when = new Date().toISOString();
  try {
    const logged = await L.logContactSubmission(env, { name, email, message, at: when, test });
    console.log('contact logged', test ? 'TEST' : '', logged.id);
  } catch (e) {
    console.error('contact log error', e.message);
  }
  const to = L.normEmail(env.CONTACT_TO_EMAIL || '');
  if (!L.validEmail(to)) {
    console.error('contact: CONTACT_TO_EMAIL is not set (or invalid); message logged, not emailed');
    return reply(request, 200, { ok: true });
  }
  const subject = (test ? '[TEST] ' : '') + 'PostmarkClub contact form: ' + (name ? oneLine(name).slice(0, 60) : email);
  const text = `New message from the postmarkclub.com contact form.\n\nName: ${name || '(not given)'}\nReply to: ${email}\nSent: ${when}\n\n${message}\n\n--\nReply to this email to answer the sender. The sender ticked "I'm 18+".`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#212B3A"><p>New message from the postmarkclub.com contact form.</p>
<p><strong>Name:</strong> ${L.esc(name || '(not given)')}<br><strong>Reply to:</strong> ${L.esc(email)}<br><strong>Sent:</strong> ${L.esc(when)}</p>
<div style="white-space:pre-wrap;border-left:3px solid #E04747;padding:8px 14px;background:#FBF6EC">${L.esc(message)}</div>
<p style="font-size:12px;color:#666">Reply to this email to answer the sender. The sender ticked &ldquo;I&#39;m 18+&rdquo;.</p></div>`;
  try {
    const r = await L.resend(env, 'POST', '/emails', { from: L.FROM, to: [to], reply_to: email, subject, text, html });
    if (!r.ok) console.error('contact send failed', r.status);
    else console.log('contact sent', test ? 'TEST' : '', r.json && r.json.id);
  } catch (e) {
    console.error('contact send error', e.message);
  }
  return reply(request, 200, { ok: true });
}
