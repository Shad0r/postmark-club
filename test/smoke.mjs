// Smoke test. Usage: node test/smoke.mjs <base-url> [local-secret]   (local-secret only for local token round-trip tests)
import crypto from 'node:crypto';
const base = process.argv[2].replace(/\/$/, '');
const secret = process.env.SMOKE_SECRET || process.argv[3];
const LOCAL = process.argv[4] === 'local';
let fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' ' + extra : '')); if (!cond) fail++; };
const get = (p, o = {}) => fetch(base + p, { redirect: 'manual', ...o });
for (const p of ['/', '/books/', '/books/mud-crew-to-the-rescue/', '/books/mud-crew-saves-christmas-eve/', '/club/', '/christmas/', '/contact/', '/privacy/', '/terms/', '/club/downloads/', '/christmas/downloads/', '/robots.txt', '/sitemap.xml', '/favicon.svg']) {
  const r = await get(p); ok('GET ' + p, r.status === 200, String(r.status));
}
for (const [p, to] of [['/book', '/books/mud-crew-to-the-rescue/'], ['/book/', '/books/mud-crew-to-the-rescue/'], ['/join', '/club/'], ['/welcome/', '/club/'], ['/Club', '/club/'], ['/CLUB/Downloads', '/club/downloads/'], ['/club/Downloads', '/club/downloads/'], ['/club', '/club/']]) {
  const r = await get(p); const loc = r.headers.get('location') || ''; ok('REDIRECT ' + p, [301, 308].includes(r.status) && loc.endsWith(to), r.status + ' -> ' + loc);
}
let r = await get('/nope-xyz/'); ok('404 page', r.status === 404);
r = await get('/club/'); ok('security headers', r.headers.get('x-content-type-options') === 'nosniff' && !!r.headers.get('referrer-policy'));
r = await get('/img/'); 
// amazon
r = await get('/api/amazon/?book=mud-crew-to-the-rescue&cc=IE'); ok('amazon IE', r.status === 302 && r.headers.get('location') === 'https://www.amazon.ie/dp/B0HNWFLBRX', r.headers.get('location'));
r = await get('/api/amazon/?book=mud-crew-to-the-rescue&cc=US'); ok('amazon US', r.headers.get('location') === 'https://www.amazon.com/dp/B0HNWFLBRX');
r = await get('/api/amazon/?book=mud-crew-saves-christmas-eve&cc=BE'); ok('amazon BE xmas', (r.headers.get('location') || '').startsWith('https://www.amazon.com.be/dp/B0HSKH2HJV'), r.headers.get('location'));
r = await get('/api/amazon/?book=nope'); ok('amazon 404', r.status === 404);
r = await get('/api/amazon?book=mud-crew-to-the-rescue&cc=GB'); ok('amazon no trailing slash', r.status === 302 && (r.headers.get('location')||'').includes('amazon.co.uk'), r.status);
r = await get('/go/amazon/mud-crew-to-the-rescue/?cc=DE'); ok('/go/amazon rewrite', r.status === 302 && (r.headers.get('location')||'').includes('amazon.de'), r.status + ' ' + r.headers.get('location'));
r = await get('/go/amazon/bogus/'); ok('/go/amazon bogus 404', r.status === 404);
ok('/go headers', r.headers.get('x-robots-tag') === 'noindex, nofollow' && /no-store/.test(r.headers.get('cache-control') || ''));
// subscribe / contact guards (no emails sent: all rejected before Resend, or Resend is a fake key locally)
r = await get('/api/subscribe/'); ok('subscribe GET 405', r.status === 405);
r = await get('/api/subscribe/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); ok('subscribe foreign 403', r.status === 403);
const jh = { 'content-type': 'application/json', accept: 'application/json', origin: 'https://postmarkclub.com' };
r = await get('/api/subscribe/', { method: 'POST', headers: jh, body: JSON.stringify({ email: 'bad' }) }); ok('subscribe bad email 400', r.status === 400);
r = await get('/api/subscribe/', { method: 'POST', headers: jh, body: JSON.stringify({ email: 'a@example.com', consent: 'yes' }) }); ok('subscribe no adult 400', r.status === 400);
r = await get('/api/subscribe/', { method: 'POST', headers: jh, body: JSON.stringify({ email: 'a@example.com', website: 'bot' }) }); ok('subscribe honeypot 200', r.status === 200);
r = await get('/api/subscribe/', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://postmarkclub.com' }, body: 'email=bad' }); const t = await r.text(); ok('subscribe form-encoded html', r.status === 400 && t.includes('valid email'));
r = await get('/api/contact/'); ok('contact GET 405', r.status === 405);
r = await get('/api/contact/', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: '{}' }); ok('contact foreign 403', r.status === 403);
r = await get('/api/contact/', { method: 'POST', headers: jh, body: JSON.stringify({ email: 'bad' }) }); ok('contact bad email 400', r.status === 400);
r = await get('/api/contact/', { method: 'POST', headers: jh, body: JSON.stringify({ email: 'a@example.com', message: 'short' }) }); ok('contact short msg 400', r.status === 400);
r = await get('/api/contact/', { method: 'POST', headers: jh, body: JSON.stringify({ email: 'a@example.com', message: 'hello there honeypot', website: 'x' }) }); ok('contact honeypot 200', r.status === 200);
// confirm / unsubscribe
r = await get('/api/confirm/?t=garbage'); ok('confirm invalid 400', r.status === 400);
r = await get('/api/unsubscribe/?t=garbage'); ok('unsubscribe invalid 400', r.status === 400);
if (secret) {
  const b64u = (b) => Buffer.from(b).toString('base64url');
  const mk = (purpose, payload) => { const body = b64u(JSON.stringify(payload)); return body + '.' + crypto.createHmac('sha256', secret).update(purpose + '.' + body).digest('base64url'); };
  const now = Math.floor(Date.now() / 1000);
  // tokens minted exactly like the Vercel (Node) code => proves already-sent emails keep working
  r = await get('/api/confirm/?t=' + mk('c', { p: 'c', e: 'x@example.com', i: now, x: now + 3600 })); let tx = await r.text(); ok('confirm valid token (Node-minted) 200', r.status === 200 && tx.includes('x@example.com') && tx.includes('three free printables'), String(r.status));
  r = await get('/api/confirm/?t=' + mk('c', { p: 'c', e: 'x@example.com', i: now, x: now + 3600, s: 'christmas' })); tx = await r.text(); ok('confirm christmas token', r.status === 200 && tx.includes('Christmas Eve Mission'));
  r = await get('/api/confirm/?t=' + mk('c', { p: 'c', e: 'x@example.com', i: now - 999999, x: now - 10 })); ok('confirm expired 410', r.status === 410);
  const tamper = mk('c', { p: 'c', e: 'x@example.com', i: now, x: now + 3600 }).replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')); r = await get('/api/confirm/?t=' + tamper); ok('confirm tampered 400', r.status === 400);
  r = await get('/api/confirm/?t=' + mk('u', { p: 'u', e: 'x@example.com', i: now })); ok('confirm rejects unsub-purpose token', r.status === 400);
  r = await get('/api/unsubscribe/?t=' + mk('u', { p: 'u', e: 'x@example.com', i: now })); tx = await r.text(); ok('unsubscribe valid token 200', r.status === 200 && tx.includes('Unsubscribe me'));
  r = await get('/api/confirm/', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, body: 't=' + mk('c', { p: 'c', e: 'x@example.com', i: now, x: now + 3600 }) }); ok('confirm POST foreign origin 403', r.status === 403);
  if (LOCAL) {
  // subscribe happy path -> reaches Resend (fake key => 502, no runtime error, no email sent)
  r = await get('/api/subscribe/', { method: 'POST', headers: { ...jh }, body: JSON.stringify({ email: 'smoke' + now + '@example.com', consent: 'yes', adult: 'yes', source: 'christmas' }) }); ok('subscribe reaches Resend path (fake key => 502)', r.status === 502, String(r.status)); }
}
console.log(fail ? fail + ' FAILURES' : 'ALL PASSED');
process.exit(fail ? 1 : 0);
