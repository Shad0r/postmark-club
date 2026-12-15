import * as L from './_lib.js';

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const method = request.method;
  let t = url.searchParams.get('t') || '';
  if (!t && method === 'POST') t = String((await L.readBody(request)).t || '');
  let v; try { v = await L.verify(env, 'u', t); } catch (e) { console.error(e.message); return L.page(500, 'Error', '<h1>Sorry, something went wrong.</h1>'); }
  if (!v || v.expired) return L.page(400, 'Link not valid', '<h1>That unsubscribe link doesn&#39;t look right.</h1><p class="lede">Reply to any email from us and we&#39;ll remove you straight away.</p>');
  if (method === 'GET' || method === 'HEAD') {
    return L.page(200, 'Unsubscribe', `<p class="kicker">PostmarkClub emails</p><h1>Unsubscribe?</h1>
<p class="lede">Stop all PostmarkClub emails to <strong>${L.esc(v.email)}</strong>. You can keep everything you&#39;ve downloaded.</p>
<form method="post" action="/api/unsubscribe/?t=${L.esc(encodeURIComponent(t))}"><button class="btn btn-red" type="submit">Unsubscribe me</button></form>`);
  }
  if (method !== 'POST') return new Response(null, { status: 405 });
  // POST: from our button, or RFC 8058 one-click from the mail client (no Origin check by design)
  try {
    await L.upsertContact(env, v.email, true);
    console.log('unsubscribed');
    return L.page(200, 'Unsubscribed', '<p class="kicker">Done</p><h1>You&#39;re unsubscribed.</h1><p class="lede">We won&#39;t email you again. Changed your mind? You can <a href="/club/">join again</a> any time.</p>');
  } catch (e) {
    console.error('unsubscribe error', e.message);
    return L.page(500, 'Error', '<h1>Sorry, something went wrong.</h1><p class="lede">Please try again, or reply to any email from us and we&#39;ll remove you.</p>');
  }
}
