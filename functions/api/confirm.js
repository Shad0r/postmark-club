import * as L from './_lib.js';

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const method = request.method;
  let t = '';
  if (method === 'POST') { const b = await L.readBody(request); t = b.t || url.searchParams.get('t') || ''; } // Vercel used body.t for POST
  else t = url.searchParams.get('t') || '';
  let v; try { v = await L.verify(env, 'c', String(t)); } catch (e) { console.error(e.message); return L.page(500, 'Error', '<h1>Sorry, something went wrong.</h1><p class="lede">Please try again later.</p>'); }
  if (!v) return L.page(400, 'Link not valid', '<p class="kicker">Return to sender</p><h1>That link doesn&#39;t look right.</h1><p class="lede">Please use the button in your confirmation email, or <a href="/club/">sign up again</a>.</p>');
  const P = L.pack(v.source); const xmas = v.source === 'christmas';
  if (v.expired) return L.page(410, 'Link expired', '<p class="kicker">Return to sender</p><h1>That link has expired.</h1><p class="lede">Confirmation links work for 3 days. <a href="' + P.form + '">Sign up again</a> and we&#39;ll send a fresh one.</p>');
  if (method === 'GET' || method === 'HEAD') {
    // GET never changes anything (email scanners pre-fetch links)
    return L.page(200, 'Confirm your email', `<p class="kicker">The PostmarkClub · Grown-ups only</p><h1>One tap to unlock your free pack</h1>
<p class="lede">Confirm <strong>${L.esc(v.email)}</strong> to join the PostmarkClub and open your ${xmas ? 'free Christmas Eve Mission pack' : 'three free printables'}.</p>
<form method="post" action="/api/confirm/"><input type="hidden" name="t" value="${L.esc(t)}"><button class="btn btn-red" type="submit">Confirm and get my pack →</button></form>
<p class="fine" style="margin-top:18px">Free, no card, unsubscribe any time.</p>`);
  }
  if (method !== 'POST') return new Response(null, { status: 405 });
  if (!L.notForeign(request)) return L.page(403, 'Please confirm', '<h1>Please tap the Confirm button.</h1><p class="lede">Open the link in your email and tap the button on the page.</p>');
  try {
    const existing = await L.getContact(env, v.email);
    if (!(existing && existing.unsubscribed === false)) {
      await L.upsertContact(env, v.email, false);
      const r = await L.sendEmail(env, L.welcomeEmail(v.email, await L.unsubUrl(env, v.email), v.source));
      if (!r.ok) console.error('welcome send failed', r.status); else console.log('welcome sent', r.json && r.json.id);
    }
    return new Response(null, { status: 303, headers: { Location: P.base, 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('confirm error', e.message);
    return L.page(500, 'Error', '<h1>Sorry, something went wrong.</h1><p class="lede">Please go back and tap Confirm again in a minute.</p>');
  }
}
