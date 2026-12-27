// Two real browsers play against each other over the real connection server.
// Wikipedia and the challenge list are faked, so this does not use up the API limit.
//   node e2e.mjs [screenshot folder]
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const shots = process.argv[2];
const root = new URL('../', import.meta.url);
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json' };
const pages = {
  A: '<p>See <a href="/wiki/B">B</a>, <a href="/wiki/File:X.png">file</a>, <a href="/wiki/2001:_A_Space_Odyssey">2001</a> <a class="new" href="/w/index.php?title=Q&redlink=1">red</a> <a href="https://example.com">out</a></p><div class="navbox"><a href="/wiki/End">End</a></div>',
  B: '<p><a href="/wiki/A">A</a> <a href="/wiki/Finish_line#Sec">end</a></p>',
  End: '<p>The end</p><h2 id="Sec">Sec</h2>', '2001: A Space Odyssey': '<p>film</p>',
};
const server = http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html';
  const body = path === 'challenges.json'
    ? JSON.stringify([
      { id: 'c', theme: 'T', start: '2001: A Space Odyssey', end: 'End', about: '', hops: 1, route: ['2001: A Space Odyssey', 'End'] },
      { id: 'b', theme: 'T', start: 'B', end: 'End', about: '', hops: 3, route: ['B', 'End'] },
      { id: 'a', theme: 'T', start: 'A', end: 'End', about: 'the last page', hops: 2, route: ['A', 'B', 'End'] }])
    : await readFile(new URL(path, root)).catch(() => null);
  res.writeHead(body ? 200 : 404, { 'content-type': types[path.split('.').pop()] || 'text/plain' }).end(body);
}).listen(0);
await new Promise(r => server.once('listening', r));
const base = `http://localhost:${server.address().port}/`;

const chrome = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browsers = await Promise.all([0, 1].map(() => puppeteer.launch({ executablePath: chrome, headless: true })));
const errors = [];
async function player(browser, w, h) {
  const p = await browser.newPage();
  await p.setViewport({ width: w, height: h });
  p.on('pageerror', e => errors.push(String(e)));
  await p.setRequestInterception(true);
  p.on('request', r => {
    const u = new URL(r.url());
    if (u.hostname !== 'en.wikipedia.org') return r.continue();
    const t = u.searchParams.get('page'), title = t === 'Finish line' ? 'End' : t;
    r.respond({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ parse: { title, text: `<div class="mw-parser-output">${pages[title]}</div>` } }) });
  });
  p.sees = (sel, text) => p.waitForFunction((s, t) => { const e = document.querySelector(s); return e && e.checkVisibility() && e.textContent.includes(t); }, { timeout: 20000 }, sel, text)
    .catch(async () => { throw new Error(`never saw "${text}" in ${sel}; page shows: ${(await p.evaluate(() => document.body.innerText)).slice(0, 600)}`); });
  p.link = text => p.evaluate(t => [...document.querySelectorAll('#body a')].find(a => a.textContent === t).click(), text);
  p.shot = name => shots && p.screenshot({ path: `${shots}/${name}.png` });
  return p;
}
const step = s => console.log('ok', s);
try {
  const ann = await player(browsers[0], 1200, 800), bo = await player(browsers[1], 390, 800);
  await ann.goto(base); await ann.waitForSelector('#home:not([hidden])'); await ann.type('#name', 'Ann'); await ann.shot('home'); await ann.click('#enter');
  await ann.sees('#ready', 'Practice alone');
  const link = await ann.$eval('#link', e => e.value);
  await bo.goto(link); await bo.waitForSelector('#home:not([hidden])'); await bo.evaluate(() => localStorage.setItem('played', '["c"]')); await bo.type('#name', '<b>Bo'); await bo.click('#enter');
  await ann.sees('#lobbyPlayers', '<b>Bo'); await bo.sees('#lobbyPlayers', 'Ann'); await bo.shot('lobby-phone'); await ann.shot('lobby');
  assert(await bo.$eval('#settings', e => e.disabled)); step('join, guest cannot change settings');

  await ann.click('#ready'); await bo.sees('#lobbyPlayers', 'ready ✓');
  assert(await ann.$eval('#play', e => e.hidden)); await bo.click('#ready');
  await bo.sees('#cdEnd', 'End'); await ann.shot('countdown');
  await Promise.all([ann.sees('#title', 'A'), bo.sees('#title', 'A')]);
  const [t1, t2] = await Promise.all([ann, bo].map(p => p.$eval('#timer', e => e.textContent)));
  step(`countdown and start together (${t1} / ${t2})`);

  assert.deepEqual(await ann.$$eval('#body a[data-title]', a => a.map(x => x.dataset.title)), ['B', '2001: A Space Odyssey']);
  await ann.link('file'); await ann.link('red'); await ann.link('out'); await ann.sees('#count', '0 hops'); step('only article links work');

  await ann.link('B'); await ann.sees('#title', 'B'); await bo.sees('#rivals', 'Ann: 1 hop, on “B”'); step('live progress');
  await bo.link('2001'); await bo.sees('#title', '2001');
  await bo.evaluate(() => history.back()); await bo.sees('#title', 'A'); await bo.sees('#count', '2 hops'); step('browser back is a hop, stays in game');

  await bo.reload(); await bo.sees('#title', 'A'); await bo.sees('#count', '2 hops'); step('guest refresh keeps progress');
  await ann.reload(); await ann.sees('#title', 'B'); await ann.sees('#count', '1 hop'); step('host refresh keeps the room');
  await bo.link('B'); await ann.sees('#rivals', '<b>Bo: 3 hops'); step('guest reconnects to refreshed host');

  await ann.link('end'); await ann.sees('#notice', 'You made it'); await bo.sees('#notice', 'Someone got there first! 2:5'); await bo.shot('play-phone'); step('finish through a redirect, grace timer runs');
  await bo.link('end'); await Promise.all([ann, bo].map(p => p.sees('#resTitle', 'Ann wins')));
  await bo.sees('#resPlayers', 'A → 2001: A Space Odyssey → A → B → End'); await ann.shot('results'); step('results on both');
  await ann.click('#next'); await bo.sees('#lobbyPlayers', '1 won'); await ann.sees('#lobbyPlayers', 'not ready');

  await Promise.all([ann.click('#ready'), bo.click('#ready')]); await bo.sees('#title', 'B'); await bo.sees('#count', '0 hops'); step('new pair each round, also skipping what only the guest has played');
  for (const p of [ann, bo]) p.on('dialog', d => d.accept());
  await bo.click('#giveup'); await ann.sees('#rivals', 'gave up'); await ann.click('#giveup'); await bo.sees('#resTitle', 'Nobody'); step('second round, give up');
  await ann.click('#next'); await bo.sees('#pool', 'You have played all of these'); await Promise.all([ann.click('#ready'), bo.click('#ready')]);
  await bo.sees('#cdStart', 'A'); step('repeats only when nothing is left, oldest first');
  assert.deepEqual(errors, []); console.log('ALL PASSED');
} catch (e) { console.log('FAILED', e.message, errors); process.exitCode = 1; }
await Promise.all(browsers.map(b => b.close())); server.close();
