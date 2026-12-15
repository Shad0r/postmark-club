// Shared by /api/amazon/ and /go/amazon/<slug>/ (the Vercel rewrite /go/amazon/:slug/ -> /api/amazon/?book=:slug).
// 302s the visitor to the book on their local Amazon marketplace, using Cloudflare's CF-IPCountry header.
// Book data (LIVE books only) comes from _books.json. Draft books are not in it, so they 404.
// ?cc=XX overrides the country (for testing, and for "pick a store" links); it only changes which public Amazon store we link to.
import BOOKS from './_books.json';

// Country -> preferred marketplaces, best first. The first one the book is listed on wins; then the book's fallback (com).
const EU_DE = ['de', 'co.uk'];
const CHAIN = {
  US: ['com'], PR: ['com'], GU: ['com'], VI: ['com'], AS: ['com'], MP: ['com'],
  GB: ['co.uk'], JE: ['co.uk'], GG: ['co.uk'], IM: ['co.uk'], GI: ['co.uk', 'es'],
  IE: ['ie', 'co.uk'],
  DE: ['de'], AT: ['de'], CH: ['de'], LI: ['de'], LU: ['de', 'fr'],
  FR: ['fr'], MC: ['fr'], RE: ['fr'], GP: ['fr'], MQ: ['fr'], GF: ['fr'], YT: ['fr'], PF: ['fr'], NC: ['fr'],
  BE: ['com.be', 'fr', 'nl', 'de'],
  ES: ['es'], AD: ['es', 'fr'], PT: ['es'],
  IT: ['it'], SM: ['it'], VA: ['it'], MT: ['it', 'co.uk'],
  NL: ['nl', 'de'],
  PL: ['pl', 'de'],
  SE: ['se', 'de'], DK: ['de', 'se'], FI: ['de', 'se'], NO: ['se', 'de', 'co.uk'], IS: ['co.uk', 'de'],
  CZ: EU_DE, SK: EU_DE, HU: EU_DE, SI: EU_DE, HR: EU_DE, RO: EU_DE, BG: EU_DE, GR: EU_DE, CY: ['co.uk', 'de'],
  EE: EU_DE, LV: EU_DE, LT: EU_DE,
  CA: ['ca', 'com'],
  AU: ['com.au'], NZ: ['com.au'],
  JP: ['co.jp'],
  BR: ['com.br'], MX: ['com.mx'], IN: ['in'],
};


export function amazonResponse(request, slugOverride) {
  const url = new URL(request.url);
  const H = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' };
  const slug = String(slugOverride != null ? slugOverride : (url.searchParams.get('book') || '')).toLowerCase();
  const b = Object.prototype.hasOwnProperty.call(BOOKS, slug) ? BOOKS[slug] : null;
  if (!b) {
    return new Response('<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not found · PostmarkClub</title><p>We couldn&#39;t find that book. <a href="/books/">See all our books</a>.</p>', { status: 404, headers: { ...H, 'Content-Type': 'text/html; charset=utf-8' } });
  }
  let cc = String(url.searchParams.get('cc') || request.headers.get('cf-ipcountry') || (request.cf && request.cf.country) || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) cc = '';
  const tld = (CHAIN[cc] || []).find((m) => b.marketplaces.includes(m)) || b.fallback || 'com';
  const asin = (b.asin_by_marketplace && b.asin_by_marketplace[tld]) || b.asin;
  const loc = `https://www.amazon.${tld}/dp/${encodeURIComponent(asin)}`;
  return new Response(`<!doctype html><meta charset="utf-8"><title>Amazon</title><p><a href="${loc}" rel="nofollow">Continue to Amazon.${tld}</a></p>`, {
    status: 302,
    headers: { ...H, Location: loc, 'X-PMC-Country': cc || '??', 'Content-Type': 'text/html; charset=utf-8' },
  });
}
