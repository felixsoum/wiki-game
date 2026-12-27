// Wanders through the articles check.mjs has already read and prints where it ends up:
//   node explore.mjs [how many] [hops] [seed]
// Copy the fun ones into candidates.json. Every line is a route that exists.
import { readFileSync } from 'node:fs';
const { links, moved } = JSON.parse(readFileSync(new URL('cache.json', import.meta.url)));
let [count = 60, hops = 4, seed = 1] = process.argv.slice(2).map(Number);
const rand = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
const real = t => moved[t] || t;
const dull = t => /^(Lists? of|Index of|Outline of|\d)|\(disambiguation\)|language|century|identifier| in | of the |University|War\b/i.test(t);
const fame = {};
for (const l of Object.values(links)) for (const t of new Set(l.map(real))) fame[t] = (fame[t] || 0) + 1;
const starts = Object.keys(links).filter(t => links[t].length > 60 && fame[t] >= 8 && !dull(t));
const seen = new Set();
for (let tries = 0; count > 0 && tries < 5000; tries++) {
  const start = starts[rand(starts.length)];
  const from = new Map([[start, null]]);
  let edge = [start];
  for (let d = 0; d < hops; d++) {
    const next = [];
    for (const a of edge) for (const l of links[a] || []) { const b = real(l); if (!from.has(b)) { from.set(b, a); next.push(b); } }
    edge = next;
  }
  const ends = edge.filter(t => fame[t] >= (hops > 3 ? 1 : 3) && !dull(t) && !/[,:]/.test(t) && t.split(' ').length < 4 && !seen.has(t));
  if (!ends.length || seen.has(start)) continue;
  const end = ends[rand(ends.length)], route = [];
  for (let t = end; t; t = from.get(t)) route.unshift(t);
  seen.add(start); seen.add(end); count--;
  console.log(route.join(' > '));
}
