// Finds a route for each pair in candidates.json and writes ../challenges.json.
//   npm install && node check.mjs
// Wikipedia allows anonymous scripts about 10 requests a minute, so this reads the
// source text of 50 articles per request and searches that link graph offline.
// Replies are cached in cache.json, so a rerun only asks for what is new.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { API, parseUrl, clean, linkTarget } from '../wiki.js';

const here = f => new URL(f, import.meta.url);
const cache = existsSync(here('cache.json')) ? JSON.parse(readFileSync(here('cache.json'))) : {};
const save = () => writeFileSync(here('cache.json'), JSON.stringify(cache));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let nextAt = 0, requests = 0;
async function get(url) {
  for (let i = 0; ; i++) {
    await sleep(Math.max(0, nextAt - Date.now()));
    nextAt = Date.now() + 6200;
    requests++;
    const res = await fetch(url, { headers: { 'User-Agent': 'wiki-hop-route-checker/0.1' }, signal: AbortSignal.timeout(30000) }).catch(e => ({ status: e.message }));
    if (res.ok) return res.json();
    if (i > 5) throw new Error('HTTP ' + res.status);
    const wait = +res.headers?.get('retry-after') || 10;
    console.log(`  (${res.status}, waiting ${wait}s)`);
    nextAt = Date.now() + wait * 1000 + 1000;
  }
}
const query = p => get(API + '?' + new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...p }));
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const upper = t => t[0].toUpperCase() + t.slice(1);
const boring = t => /^(Lists? of|Index of|Outline of|\d+(s| BC)?$)|\(disambiguation\)|identifier/i.test(t);
const mix = (a, n) => a.map(t => [[...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7), t]).sort((x, y) => x[0] - y[0]).slice(0, n).map(x => x[1]);

// Only links written in the article itself: navigation boxes and notes are hidden in the game.
function linksIn(text) {
  text = text.replace(/<!--[\s\S]*?-->|<ref[^>]*\/>|<ref[\s\S]*?<\/ref>|<nowiki>[\s\S]*?<\/nowiki>|\{\{(?:efn|sfn|refn|cite)[^{}]*\}\}/gi, '');
  const out = new Set();
  for (const [, raw] of text.matchAll(/\[\[([^[\]|#\n]+)(?:#[^[\]|]*)?(?:\|[^[\]]*)?\]\]/g)) {
    const t = raw.replace(/_/g, ' ').trim();
    if (t && !t.startsWith(':') && linkTarget('/wiki/' + encodeURIComponent(t))) out.add(upper(t));
  }
  return [...out];
}

cache.links ??= {}; cache.moved ??= {}; cache.back ??= {}; cache.about ??= {};
const real = t => cache.moved[t] || t;
async function load(titles) {
  const todo = [...new Set(titles)].filter(t => !cache.links[real(t)]);
  let done = 0;
  for (const c of chunks(todo, 50)) {
    let cont = {};
    while (cont) {
      const d = await query({ titles: c.join('|'), redirects: '1', prop: 'revisions|description', rvprop: 'content', rvslots: 'main', ...cont });
      for (const m of [...(d.query.normalized || []), ...(d.query.redirects || [])]) cache.moved[m.from] = m.to;
      for (const p of d.query.pages) {
        if (p.description) cache.about[p.title] = p.description;
        const text = p.revisions?.[0].slots.main.content;
        if (text) cache.links[p.title] = linksIn(text);
      }
      cont = d.continue;
    }
    for (const t of c) cache.links[real(t)] ??= [];
    save();
    console.log(`  read ${done += c.length}/${todo.length} articles`);
  }
}
async function backlinks(title) {
  return cache.back[title] ??= (await query({ titles: title, prop: 'linkshere', lhnamespace: '0', lhshow: '!redirect', lhprop: 'title', lhlimit: 'max' })).query.pages[0].linkshere?.map(p => p.title) || [];
}
function route(start, end, max = 4) {
  const from = new Map([[start, null]]);
  let edge = [start];
  for (let d = 0; d < max && edge.length; d++) {
    const next = [];
    for (const a of edge) for (const l of cache.links[a] || []) {
      const b = real(l);
      if (from.has(b) || (boring(b) && b !== end)) continue; // never route through lists or years
      from.set(b, a);
      if (b === end) { const r = []; for (let t = b; t; t = from.get(t)) r.unshift(t); return r; }
      next.push(b);
    }
    edge = next;
  }
  return null;
}

const HUBS = 'Italy|France|Japan|China|India|United States|United Kingdom|Germany|Spain|Greece|Egypt|Russia|Mexico|Brazil|Canada|Australia|Europe|Asia|Africa|Ancient Rome|Ancient Greece|Roman Empire|Middle Ages|Renaissance|World War II|Cold War|Human|Animal|Plant|Mammal|Bird|Fish|Dog|Cat|Horse|Food|Milk|Water|Sugar|Bread|Rice|Meat|Fruit|Vegetable|Tea|Coffee|Wine|Beer|Earth|Moon|Sun|Solar System|Planet|Star|Physics|Chemistry|Biology|Mathematics|Medicine|Computer|Internet|Film|Music|Painting|Theatre|Literature|Book|Religion|Christianity|Islam|Greek mythology|Paris|London|New York City|Rome|Ship|Aircraft|Car|Train|War|King|Money|Clothing|House|Fire|Wood|Paper|Iron|Gold|Plastic|Toy|Game|Video game|Sport|Olympic Games|The Walt Disney Company|Nintendo|Comics|Folklore|Child|Sleep|Wind|Ocean|Island|Mountain|Desert'.split('|');
const pairs = Object.entries(JSON.parse(readFileSync(here('candidates.json')))).flatMap(([theme, l]) => l.map(([start, end]) => ({ theme, start, end })));

function write(max) {
  const out = [];
  for (const p of pairs) {
    const r = route(p.start, p.end, max);
    if (!r && max === 4) console.log('SKIP', p.start, '->', p.end);
    if (!r || r.length < 2 || out.some(c => c.start === p.start && c.end === p.end)) continue;
    if (max === 4) console.log(r.length - 1, r.join(' > '));
    out.push({ id: `${p.start}--${p.end}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'), theme: p.theme, start: p.start, end: p.end, about: cache.about[p.end] || '', hops: r.length - 1, route: r });
  }
  out.sort((a, b) => a.theme.localeCompare(b.theme) || a.hops - b.hops);
  writeFileSync(here('../challenges.json'), '[\n' + out.map(c => '  ' + JSON.stringify(c)).join(',\n') + '\n]\n');
  const count = {}; for (const c of out) count[c.hops] = (count[c.hops] || 0) + 1;
  console.log('WROTE', out.length, 'challenges, by hops', count, requests, 'requests');
  return out;
}

await load([...pairs.flatMap(p => [p.start, p.end]), ...HUBS]);
for (const p of pairs) { p.start = real(p.start); p.end = real(p.end); }
let open = pairs.filter(p => !route(p.start, p.end, 2)); // the rest needs no search
console.log(`  ${open.length} pairs need backlinks`);
let n = 0;
for (const p of open) { p.back = await backlinks(p.end); if (++n % 10 === 0) { save(); console.log(`  backlinks ${n}/${open.length}`); } }
save();
// Every page that both follows the start and leads to the end.
await load(open.flatMap(p => { const s = new Set(cache.links[p.start].map(real)); return p.back.filter(t => s.has(t) && !boring(t)).slice(0, 10); }));
open = open.filter(p => !route(p.start, p.end, 2));
write(2); // these are final; longer ones follow
open = open.filter(p => !route(p.start, p.end, 3));
console.log(`  ${open.length} pairs still without a route`);
await load(open.flatMap(p => [...mix(cache.links[p.start].filter(t => !boring(t)), 25), ...mix(p.back.filter(t => !boring(t)), 20)]));

const out = write(4);

// Spot check: are the links really clickable on the page as the game shows it?
let bad = 0;
for (const c of mix(out.map(c => c.id), 12).map(id => out.find(c => c.id === id))) {
  const [a, b] = c.route.slice(-2);
  const { document } = parseHTML(`<html><body>${(await get(parseUrl(a))).parse.text}</body></html>`);
  const ok = [...clean(document.body).querySelectorAll('a[data-title]')].some(x => real(upper(x.getAttribute('data-title'))) === b);
  if (!ok) bad++;
  console.log(ok ? 'page ok' : 'PAGE MISSING LINK', a, '>', b);
}
console.log('DONE, missing links:', bad);
