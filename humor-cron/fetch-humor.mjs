// Noted: server-side fetch of the admin's link hubs into shared feeds: humor (hourly) and Ember quotes (every 30 minutes).
// Reads Firestore shared/humorSources, fetches each enabled site or RSS feed, and writes the newest 200 items to
// shared/humorFeed — the same shape the phone and web already read. Runs on GitHub Actions (free), so it works
// even when the admin's phone is off. Needs the FIREBASE_SERVICE_ACCOUNT secret (a service-account JSON key).
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

// Each hub: an admin-edited sources doc and the feed doc it fills, both under the "shared" collection.
// A source is {id, name, url, kind, enabled}; kind must be one of the hub's kinds (the first is the default).
// Add a hub here (e.g. quotes) to reuse the same fetch, parse and dedupe.
// everyMin: how often a hub refreshes. The workflow runs every 30 minutes; an hourly hub runs only on the first run of each hour.
// defaults: used when the admin has not saved a sources doc yet.
export const HUBS = [
  { sources: 'humorSources', feed: 'humorFeed', kinds: ['satire', 'joke'], longTextKinds: ['joke'], everyMin: 60 },
  { sources: 'quoteSources', feed: 'quoteFeed', kinds: ['quote', 'poem'], quotes: true, everyMin: 30, defaults: QUOTE_DEFAULTS() },
];
// Ember (the quote strip under Home): default sources for Bangla quotes, Tagore, Nazrul, Rumi, Sufism, Marx and poetry.
// Keep this list in sync with EMBER_DEFAULTS in the web app (src/ember.js) and the phone app (EmberSources.kt).
// Goodreads answers tag pages (goodreads.com/quotes/tag/...) with an empty 202 page, so they give no lines.
// One time, a saved list's tag links are swapped, in place, for these (switched on/off stays as it was).
export const TAG_SWAPS = {
  'https://www.goodreads.com/quotes/tag/bangla': 'bnwq-humayun',
  'https://www.goodreads.com/quotes/tag/bengali': 'bnwq-lalon',
  'https://www.goodreads.com/quotes/tag/sufism': 'wq-hafez',
  'https://www.goodreads.com/quotes/tag/marxism': 'wq-lenin',
  'https://www.goodreads.com/quotes/tag/poetry': 'gr-neruda',
};
export function swapTagLinks(src, defaults) {
  const byId = Object.fromEntries(defaults.map((d) => [d.id, d]));
  const have = new Set(src.map((x) => x && x.url));
  const out = [];
  for (const x of src) {
    const to = x && byId[TAG_SWAPS[String(x.url || '').replace(/[?#].*$/, '').replace(/\/+$/, '')]];
    if (!to) { out.push(x); continue; }
    if (!have.has(to.url)) { out.push({ ...to, enabled: x.enabled !== false }); have.add(to.url); }
  }
  return out;
}
export function QUOTE_DEFAULTS() {
  return [
    { id: 'bnwq-humayun', name: 'হুমায়ূন আহমেদ', url: 'https://bn.wikiquote.org/wiki/হুমায়ূন_আহমেদ', kind: 'quote', enabled: true },
    { id: 'bnwq-lalon', name: 'লালন', url: 'https://bn.wikiquote.org/wiki/লালন', kind: 'poem', enabled: true },
    { id: 'gr-tagore', name: 'Rabindranath Tagore', url: 'https://www.goodreads.com/author/quotes/36913.Rabindranath_Tagore', kind: 'poem', enabled: true },
    { id: 'wq-nazrul', name: 'Kazi Nazrul Islam', url: 'https://en.wikiquote.org/wiki/Kazi_Nazrul_Islam', kind: 'poem', enabled: true },
    { id: 'gr-rumi', name: 'Rumi', url: 'https://www.goodreads.com/author/quotes/875661.Rumi', kind: 'poem', enabled: true },
    { id: 'wq-hafez', name: 'Hafez', url: 'https://en.wikiquote.org/wiki/Hafez', kind: 'poem', enabled: true },
    { id: 'gr-marx', name: 'Karl Marx', url: 'https://www.goodreads.com/author/quotes/7084.Karl_Marx', kind: 'quote', enabled: true },
    { id: 'wq-lenin', name: 'Vladimir Lenin', url: 'https://en.wikiquote.org/wiki/Vladimir_Lenin', kind: 'quote', enabled: true },
    { id: 'gr-neruda', name: 'Pablo Neruda', url: 'https://www.goodreads.com/author/quotes/4026.Pablo_Neruda', kind: 'poem', enabled: true },
    // Bangla lines straight from Bangla Wikiquote (read as wikitext, so the page layout doesn't matter).
    { id: 'bnwq-tagore', name: 'রবীন্দ্রনাথ ঠাকুর', url: 'https://bn.wikiquote.org/wiki/রবীন্দ্রনাথ_ঠাকুর', kind: 'poem', enabled: true },
    { id: 'bnwq-nazrul', name: 'কাজী নজরুল ইসলাম', url: 'https://bn.wikiquote.org/wiki/কাজী_নজরুল_ইসলাম', kind: 'poem', enabled: true },
    { id: 'bnwq-jibanananda', name: 'জীবনানন্দ দাশ', url: 'https://bn.wikiquote.org/wiki/জীবনানন্দ_দাশ', kind: 'poem', enabled: true },
    { id: 'bnwq-sarat', name: 'শরৎচন্দ্র চট্টোপাধ্যায়', url: 'https://bn.wikiquote.org/wiki/শরৎচন্দ্র_চট্টোপাধ্যায়', kind: 'quote', enabled: true },
    { id: 'bnwq-rokeya', name: 'বেগম রোকেয়া', url: 'https://bn.wikiquote.org/wiki/বেগম_রোকেয়া', kind: 'quote', enabled: true },
    { id: 'bnwq-probad', name: 'বাংলা প্রবাদ', url: 'https://bn.wikiquote.org/wiki/বাংলা_প্রবাদ', kind: 'quote', enabled: true },
  ];
}

const MAX_FEED = 200;
const MAX_TEXT = 400;
const PER_SOURCE = 15;

const decode = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/\s+/g, ' ').trim();

const abs = (href, base) => { try { const u = new URL(href, base); return /^https?:/.test(u.href) ? u.href : null; } catch { return null; } };

export function parseFeed(xml) {
  const out = [];
  for (const m of xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)) {
    const block = m[0];
    const title = decode(block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
    const link = block.match(/<link\b[^>]*href=["']([^"']+)["']/i)?.[1]
      ?? decode(block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? '');
    const desc = decode(block.match(/<(description|summary|content)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2] ?? '');
    if (title) out.push({ title, link, desc });
    if (out.length >= PER_SOURCE) break;
  }
  return out;
}

export function discoverFeed(html, base) {
  const tag = html.match(/<link[^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]*>/i)?.[0];
  const href = tag?.match(/href=["']([^"']+)["']/i)?.[1];
  return href ? abs(href, base) : null;
}

export function headlines(html, base) {
  const seen = new Set();
  const out = [];
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = decode(m[2]);
    if (text.length < 20 || text.length > 200 || text.split(' ').length < 4) continue;
    const url = abs(m[1], base);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ title: text, link: url, desc: '' });
    if (out.length >= PER_SOURCE) break;
  }
  return out;
}

// ---------- Quotes (Ember): short lines from quote pages, wikiquote pages, blockquotes or feeds
const QUOTE_MIN = 16, QUOTE_MAX = 200, QUOTE_LINES = 3;
const NAMED = { ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', mdash: '—', ndash: '–', hellip: '…', laquo: '«', raquo: '»' };
const decodeKeepLines = (s) => decode(String(s).replace(/&(ldquo|rdquo|lsquo|rsquo|mdash|ndash|hellip|laquo|raquo);/g, (_, n) => NAMED[n]).replace(/<br\s*\/?>/gi, ' QLBRQ ')).replace(/\s*QLBRQ\s*/g, '\n').trim();
const unquote = (s) => s.replace(/^[\s"'“”‘’«»]+|[\s"'“”‘’«»]+$/g, '').trim();

/** Trims a quote to at most 3 short lines; returns '' when it can't be made short enough. */
export function shortQuote(raw) {
  let t = unquote(String(raw).replace(/\r/g, '')).replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  if (!t) return '';
  let lines = t.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length > QUOTE_LINES) lines = lines.slice(0, lines.length >= 4 && lines.length % 2 === 0 ? 2 : QUOTE_LINES);
  t = lines.join('\n');
  if (t.length > QUOTE_MAX) {
    // keep whole sentences from the start while they fit
    const parts = t.replace(/\n/g, ' ').match(/[^.!?।]+[.!?।]+["”’]?|[^.!?।]+$/g) || [];
    let out = '';
    for (const p of parts) { if ((out + p).trim().length > QUOTE_MAX) break; out += p; }
    t = out.trim();
  }
  return t.length >= QUOTE_MIN && t.length <= QUOTE_MAX ? t : '';
}

export function extractQuotes(html, base) {
  const out = [];
  const page = html.match(/<h1[^>]*id=["']firstHeading["'][^>]*>([\s\S]*?)<\/h1>/i)?.[1];
  const pageAuthor = page ? decode(page) : '';
  // Goodreads: <div class="quoteText">“…” <br> ― <span class="authorOrTitle">Name</span>
  for (const m of html.matchAll(/<div class=["']quoteText["'][^>]*>([\s\S]*?)<\/div>/gi)) {
    const [body, rest = ''] = m[1].split(/&#8213;|―/);
    const author = decode(rest.match(/<span class=["']authorOrTitle["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? '').replace(/,$/, '');
    out.push({ text: decodeKeepLines(body), author });
  }
  if (!out.length && /wikiquote\.org/i.test(base)) {
    // Wikiquote: top-level list items of the article, before the "about", "disputed" or "misattributed" sections
    let body = html.split(/id=["'](?:Quotes_about|Disputed|Misattributed|See_also|External_links|References)/i)[0];
    body = body.slice(Math.max(0, body.search(/class=["']mw-parser-output/i)));
    for (const m of body.matchAll(/<ul>\s*<li>([\s\S]*?)(?:<ul>[\s\S]*?<\/ul>\s*)?<\/li>/gi)) {
      const text = decodeKeepLines(m[1].replace(/<sup[\s\S]*?<\/sup>/gi, ''));
      if (text && !/^(source|translated|original|ibid|see also)/i.test(text)) out.push({ text, author: pageAuthor });
    }
  }
  if (!out.length) for (const m of html.matchAll(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi)) out.push({ text: decodeKeepLines(m[1]), author: '' });
  return out;
}

/** Wikiquote article wikitext → top-level quotes (stops at "quotes about…", references and links). */
export function wikiquoteRaw(wt, author) {
  const stop = /^==+\s*(.*নিয়ে.*|.*সম্পর্কে.*|বহিঃসংযোগ|তথ্যসূত্র|আরও দেখুন|উৎস|Quotes about.*|Disputed|Misattributed|See also|External links|References|Sources)\s*==+\s*$/i;
  const out = [];
  for (const line of String(wt).split('\n')) {
    if (stop.test(line.trim())) break;
    if (!/^\*(?![*:])/.test(line)) continue;
    let t = line.slice(1)
      .replace(/<ref[^>]*\/>/gi, '').replace(/<ref[\s\S]*?<\/ref>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/\{\{[^{}]*\}\}/g, '')
      .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
      .replace(/\[https?:\/\/\S+\s+([^\]]*)\]/g, '$1').replace(/\[https?:\/\/\S+\]/g, '')
      .replace(/'{2,}/g, '').replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .trim();
    // Drop a trailing attribution like " - Tagore, Stray Birds (1916)".
    const tail = t.match(/\s+[-–—―]\s*([^\n\-–—―]{1,80})$/);
    if (tail && (/[,(০-৯0-9]/.test(tail[1]) || (author && tail[1].includes(author.split(' ')[0])))) t = t.slice(0, tail.index).trim();
    if (!t || /^[:—–-]/.test(t)) continue;
    out.push({ text: t, author });
  }
  return out;
}

async function wikiquoteRows(url) {
  const m = String(url).match(/^(https:\/\/[a-z-]+\.wikiquote\.org)\/wiki\/([^?#]+)/i);
  if (!m) return null;
  const title = decodeURIComponent(m[2]);
  const wt = await download(`${m[1]}/w/index.php?action=raw&title=${encodeURIComponent(title)}`);
  if (!wt || /^\s*</.test(wt)) return null;
  return wikiquoteRaw(wt, title.replace(/_/g, ' '));
}

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

async function fetchQuotes(s, hub, now) {
  const kind = hub.kinds.includes(s.kind) ? s.kind : hub.kinds[0];
  // Goodreads lists 30 quotes a page: read a random one of the first 5 pages so the strip keeps changing.
  let url = s.url;
  if (/goodreads\.com\/(quotes\/tag|author\/quotes|work\/quotes)/i.test(url) && !/[?&]page=/.test(url)) url += (url.includes('?') ? '&' : '?') + 'page=' + (1 + Math.floor(Math.random() * 5));
  let rows = await wikiquoteRows(s.url).catch(() => null);
  const page = rows ? '' : await download(url);
  if (!rows && !page) return [];
  if (rows) { /* wikitext rows */ } else if (/^\s*<\?xml|<rss\b|<feed\b/i.test(page.slice(0, 2000))) {
    rows = parseFeed(page).map((r) => (r.desc.length > r.title.length ? { text: r.desc, author: r.title.length <= 40 ? r.title : '' } : { text: r.title, author: '' }));
  } else rows = extractQuotes(page, s.url);
  const source = s.name || new URL(s.url).host;
  return shuffle(rows.map((r) => ({ text: shortQuote(r.text), author: (r.author || '').slice(0, 60) })).filter((r) => r.text))
    .slice(0, 12)
    .map((r, i) => ({ id: hash36(s.url + r.text), kind, text: r.text, author: r.author || source, url: s.url, source, at: now - i }));
}

async function download(url) {
  const r = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NotedHumorBot/1.0)', 'Accept-Language': 'bn,en;q=0.8' },
    signal: AbortSignal.timeout(15000),
    redirect: 'follow',
  });
  return r.ok ? r.text() : '';
}

const hash36 = (s) => { let h = 0; for (const c of s) h = (Math.imul(31, h) + c.codePointAt(0)) >>> 0; return h.toString(36); };

export async function fetchSource(s, hub = HUBS[0], now = Date.now()) {
  if (hub.quotes) return fetchQuotes(s, hub, now);
  const kind = hub.kinds.includes(s.kind) ? s.kind : hub.kinds[0];
  const longText = (hub.longTextKinds || []).includes(kind);
  const page = await download(s.url);
  let rows = [];
  if (page) {
    let xml = /^\s*<\?xml|<rss\b|<feed\b/i.test(page.slice(0, 2000)) ? page : null;
    if (!xml) { const feed = discoverFeed(page, s.url); if (feed) xml = await download(feed); }
    rows = xml ? parseFeed(xml) : headlines(page, s.url);
  }
  // Some sites (earki.co, banglastream.net) refuse cloud servers such as GitHub runners.
  // Fall back to Google News' public RSS for that site: headlines and links only.
  if (!rows.length) {
    const u = new URL(s.url);
    const q = encodeURIComponent(`site:${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`);
    const gn = await download(`https://news.google.com/rss/search?q=${q}&hl=bn&gl=BD&ceid=BD:bn`);
    rows = gn ? parseFeed(gn).map((r) => ({ ...r, title: r.title.replace(/\s+-\s+[^-]{1,60}$/, ''), desc: '' })) : [];
  }
  return rows
    .map((r) => ({ text: (longText && r.desc.length >= 20 && r.desc.length <= 400 ? r.desc : r.title).slice(0, MAX_TEXT), url: r.link || s.url }))
    .filter((r) => r.text)
    .map((r, i) => ({ id: hash36(r.url + r.text), kind, text: r.text, url: r.url, source: s.name || new URL(s.url).host, at: now - i }));
}

async function main() {
  const key = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
  if (!key.project_id) throw new Error('FIREBASE_SERVICE_ACCOUNT secret is missing');
  initializeApp({ credential: cert(key) });
  const shared = getFirestore().collection('shared');
  const only = process.argv[2]; // optional: run one hub by its feed name, e.g. "node fetch-humor.mjs quoteFeed"
  const minute = new Date().getUTCMinutes();
  for (const hub of HUBS) {
    if (only ? hub.feed !== only : (hub.everyMin >= 60 && minute >= 30 && !process.env.RUN_ALL)) continue;
    try { await runHub(shared, hub); } catch (e) { console.error(`${hub.feed}: ${e.message}`); process.exitCode = 1; }
  }
}

async function runHub(shared, hub) {
  console.log(`— ${hub.sources} → ${hub.feed}`);
  const saved = (await shared.doc(hub.sources).get());
  let src = saved.exists ? (saved.data()?.sources ?? []) : (hub.defaults ?? []);
  // One time: a saved Ember list made before the Bangla Wikiquote sources existed gets them added.
  if (hub.quotes && saved.exists && !saved.data()?.bnV1) {
    const have = new Set(src.map((x) => x.id));
    src = [...src, ...(hub.defaults ?? []).filter((d) => d.id.startsWith('bnwq-') && !have.has(d.id))].slice(0, 40);
    await shared.doc(hub.sources).set({ sources: src, bnV1: true, updatedAt: Date.now() }, { merge: true });
    console.log('added the Bangla Wikiquote sources');
  }
  if (hub.quotes && saved.exists && !saved.data()?.tagV1) {
    src = swapTagLinks(src, hub.defaults ?? []);
    await shared.doc(hub.sources).set({ sources: src, tagV1: true, updatedAt: Date.now() }, { merge: true });
    console.log('swapped the Goodreads tag links');
  }
  const enabled = src.filter((s) => s && s.url && s.enabled !== false);
  console.log(`${enabled.length} enabled sources`);
  const fetched = [];
  for (const [i, s] of enabled.entries()) {
    // Wikiquote answers empty when asked many pages back to back, so space the quote sources out a little.
    if (hub.quotes && i) await new Promise((r) => setTimeout(r, 2000));
    try { const items = await fetchSource(s, hub); console.log(`${s.name || s.url}: ${items.length}`); fetched.push(...items); }
    catch (e) { console.log(`${s.name || s.url}: failed (${e.message})`); }
  }
  // A removed or turned-off source's old items leave the feed on this run, even when nothing new came in
  // (Ember items carry the link they came from; humor items carry the source's name).
  const live = new Set(enabled.map((s) => s.url));
  const liveNames = new Set(enabled.flatMap((s) => { try { return [s.name || new URL(s.url).host, new URL(s.url).host]; } catch { return [s.name || '']; } }));
  const before = (await shared.doc(hub.feed).get()).data()?.items ?? [];
  const old = before.filter((it) => (hub.quotes ? live.has(it.url) : !it.source || liveNames.has(it.source)));
  if (!fetched.length && old.length === before.length) { console.log('nothing fetched'); return; }
  const key2 = (it) => hub.quotes ? (it.text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') : `${it.url}|${(it.text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')}`;
  const seen = new Set();
  const merged = [...fetched, ...old]
    .filter((it) => it && it.text && !seen.has(key2(it)) && seen.add(key2(it)))
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, MAX_FEED);
  await shared.doc(hub.feed).set({ items: merged, updatedAt: Date.now() });
  console.log(`feed now has ${merged.length} items (${fetched.length} fetched)`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
