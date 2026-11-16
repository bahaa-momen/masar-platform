// Phase 11A — unit tests of the installable app: the pure install rules (product/pwa/rules.ts), the
// service worker's request rules (public/sw.js, run here in a sandbox) and the committed icons.
//   node tests/product/unit-pwa.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const r = await import('../../product/pwa/rules.ts');
const { ICONS, pngSize } = await import('../../scripts/pwa-build.mjs');
let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`PASS  ${name}`); };
const tAsync = async (name, fn) => { await fn(); n += 1; console.log(`PASS  ${name}`); };

const UA = {
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
  iphoneInstagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 337.0',
  ipadAsMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
};
const facts = (userAgent, over = {}) => ({ userAgent, maxTouchPoints: 0, standalone: false, hasPrompt: false, ...over });

t('install: already installed wins over everything', () => {
  assert.equal(r.installWay(facts(UA.android, { standalone: true, hasPrompt: true })), 'installed');
  assert.equal(r.installWay(facts(UA.iphoneSafari, { standalone: true, maxTouchPoints: 5 })), 'installed');
});
t('install: the browser dialog when the browser offered one', () => {
  assert.equal(r.installWay(facts(UA.android, { hasPrompt: true, maxTouchPoints: 5 })), 'prompt');
});
t('install: iPhone Safari → the Share-menu steps; other iPhone browsers → open in Safari', () => {
  assert.equal(r.installWay(facts(UA.iphoneSafari, { maxTouchPoints: 5 })), 'ios');
  assert.equal(r.installWay(facts(UA.iphoneChrome, { maxTouchPoints: 5 })), 'iosOther');
  assert.equal(r.installWay(facts(UA.iphoneInstagram, { maxTouchPoints: 5 })), 'iosOther');
});
t('install: an iPad that calls itself a Mac is still iOS; a real Mac is not', () => {
  assert.equal(r.installWay(facts(UA.ipadAsMac, { maxTouchPoints: 5 })), 'ios');
  assert.equal(r.installWay(facts(UA.ipadAsMac, { maxTouchPoints: 0 })), 'manual');
});
t('install: no dialog offered and not iOS → the honest "look in the browser menu"', () => {
  assert.equal(r.installWay(facts(UA.firefox)), 'manual');
  assert.equal(r.installWay(facts(UA.android, { maxTouchPoints: 5 })), 'manual');
});
t('keep list: the page and this site\'s build files only — nothing from Supabase or any other origin', () => {
  const origin = 'https://app.example';
  const list = r.keepList([
    'https://app.example/_next/static/chunks/a1.js',
    'https://app.example/_next/static/media/font.woff2',
    'https://app.example/icons/icon-192.png',
    'https://app.example/manifest.webmanifest',
    'https://app.example/api/admin/students',
    'https://app.example/preview/index.html',
    'https://xyz.supabase.co/rest/v1/tasks?select=*',
    'https://xyz.supabase.co/storage/v1/object/sign/library/u/f.pdf',
    'not a url at all ::',
  ], origin);
  assert.deepEqual(list, ['/', '/_next/static/chunks/a1.js', '/_next/static/media/font.woff2', '/icons/icon-192.png', '/manifest.webmanifest']);
  assert.ok(r.keepList(Array.from({ length: 900 }, (_, i) => `${origin}/_next/static/c${i}.js`), origin).length <= 300);
});

// ---- the service worker, loaded in a sandbox with fake caches and network
function worker({ online = true } = {}) {
  const stores = new Map();
  const handlers = {};
  const net = [];
  const state = { online };
  const key = (x) => (typeof x === 'string' ? x : x.url);
  const caches = {
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name);
      return { match: async (k) => m.get(key(k)), put: async (k, v) => { m.set(key(k), v); }, keys: async () => [...m.keys()], delete: async (k) => m.delete(key(k)) };
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
  const res = (body) => ({ ok: true, type: 'basic', body, clone() { return res(body); } });
  const sandbox = {
    URL, caches, console,
    Request: class { constructor(url) { this.url = url; this.method = 'GET'; this.mode = 'same-origin'; } },
    fetch: async (req) => { net.push(key(req)); if (!state.online) throw new TypeError('offline'); return res(`net:${key(req)}`); },
    self: { location: { origin: 'https://app.example' }, addEventListener: (type, fn) => { handlers[type] = fn; }, skipWaiting: async () => {}, clients: { claim: async () => {} } },
  };
  vm.runInNewContext(fs.readFileSync('public/sw.js', 'utf8'), sandbox);
  const request = (url, { method = 'GET', mode = 'cors' } = {}) => ({ url, method, mode });
  /** Returns the response the worker gave, or undefined when it left the request to the browser. */
  const fetchEvent = async (req) => { let answer; handlers.fetch({ request: req, respondWith: (p) => { answer = p; } }); return answer === undefined ? undefined : answer; };
  const event = async (type, data) => { const waits = []; handlers[type]({ data, waitUntil: (p) => waits.push(p) }); await Promise.all(waits); };
  return { stores, net, state, request, fetchEvent, event, kindOf: sandbox.kindOf ?? vm.runInNewContext(`${fs.readFileSync('public/sw.js', 'utf8')}; kindOf`, sandbox) };
}
const O = 'https://app.example';

t('worker: leaves alone every request that is not a GET to this site\'s page or build files', () => {
  const w = worker();
  const k = (method, url, mode = 'cors') => w.kindOf(method, new URL(url), O, mode);
  assert.equal(k('GET', 'https://xyz.supabase.co/rest/v1/tasks'), null);
  assert.equal(k('GET', 'https://xyz.supabase.co/auth/v1/token'), null);
  assert.equal(k('GET', 'https://xyz.supabase.co/storage/v1/object/sign/library/a.pdf'), null);
  assert.equal(k('POST', `${O}/`, 'navigate'), null);
  assert.equal(k('POST', `${O}/_next/static/x.js`), null);
  assert.equal(k('GET', `${O}/api/admin/students`), null);
  assert.equal(k('GET', `${O}/auth/callback?code=1`, 'navigate'), null);
  assert.equal(k('GET', `${O}/preview/index.html`, 'navigate'), null);
  assert.equal(k('GET', `${O}/sw.js`), null);
  assert.equal(k('GET', `${O}/?_rsc=abc`, 'cors'), null); // not a page load
  assert.equal(k('GET', `${O}/`, 'navigate'), 'page');
  assert.equal(k('GET', `${O}/_next/static/chunks/a.js`), 'static');
  assert.equal(k('GET', `${O}/icons/icon-192.png`, 'no-cors'), 'static');
  assert.equal(k('GET', `${O}/manifest.webmanifest`), 'static');
});
await tAsync('worker: the page comes from the network when there is one, and from the kept copy only without a connection', async () => {
  const w = worker();
  assert.equal((await w.fetchEvent(w.request(`${O}/`, { mode: 'navigate' }))).body, `net:${O}/`);
  w.state.online = false;
  const kept = await w.fetchEvent(w.request(`${O}/`, { mode: 'navigate' }));
  assert.equal(kept.body, `net:${O}/`);
  const never = worker({ online: false });
  await assert.rejects(never.fetchEvent(never.request(`${O}/`, { mode: 'navigate' })));
});
await tAsync('worker: a build file is fetched once, then served from the device', async () => {
  const w = worker();
  const req = w.request(`${O}/_next/static/chunks/a.js`);
  await w.fetchEvent(req);
  await w.fetchEvent(req);
  assert.equal(w.net.filter((u) => u.endsWith('/a.js')).length, 1);
  w.state.online = false;
  assert.equal((await w.fetchEvent(req)).body, `net:${O}/_next/static/chunks/a.js`);
});
await tAsync('worker: a Supabase request or an API call is never answered or kept', async () => {
  const w = worker();
  assert.equal(await w.fetchEvent(w.request('https://xyz.supabase.co/rest/v1/tasks?select=*')), undefined);
  assert.equal(await w.fetchEvent(w.request(`${O}/api/admin/students`)), undefined);
  assert.equal(await w.fetchEvent(w.request(`${O}/`, { method: 'POST', mode: 'navigate' })), undefined);
  assert.equal(w.net.length, 0);
  assert.equal([...w.stores.values()].reduce((s, m) => s + m.size, 0), 0);
});
await tAsync('worker: the "keep" message stores the page and build files, and ignores anything else it is sent', async () => {
  const w = worker();
  await w.event('message', { type: 'keep', urls: ['/', '/_next/static/chunks/b.js', 'https://xyz.supabase.co/rest/v1/tasks', '/api/admin/staff', 42, null] });
  const all = [...w.stores.values()].flatMap((m) => [...m.keys()]);
  assert.deepEqual(all.sort(), ['/', '/_next/static/chunks/b.js']);
  await w.event('message', { type: 'other', urls: ['/_next/static/chunks/c.js'] });
  await w.event('message', null);
  assert.equal([...w.stores.values()].flatMap((m) => [...m.keys()]).length, 2);
});
await tAsync('worker: a new version removes the caches of the old one', async () => {
  const w = worker();
  w.stores.set('shell-v0', new Map([['/', 'old']]));
  w.stores.set('static-v0', new Map([['/x.js', 'old']]));
  await w.event('activate');
  assert.deepEqual([...w.stores.keys()].filter((k) => k.endsWith('-v0')), []);
});
t('icons: every committed icon is a PNG of its declared size', () => {
  for (const i of ICONS) {
    const size = pngSize(fs.readFileSync(`public/icons/${i.file}`));
    assert.deepEqual(size, [i.size, i.size], i.file);
  }
  assert.ok(ICONS.some((i) => i.size === 192) && ICONS.some((i) => i.size === 512) && ICONS.some((i) => i.file.startsWith('maskable')));
});
t('texts: every install and offline text exists in both languages, and none names the brand', () => {
  const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v]]));
  const ar = flat(JSON.parse(fs.readFileSync('src/i18n/ar.json', 'utf8')).product.pwa);
  const en = flat(JSON.parse(fs.readFileSync('src/i18n/en.json', 'utf8')).product.pwa);
  assert.deepEqual(ar.map(([k]) => k), en.map(([k]) => k));
  for (const [k, v] of [...ar, ...en]) assert.ok(!/مسار|Masar/.test(v), k);
});
await tAsync('worker (11E): a push shows its title and body; a link outside our pages is replaced; a click opens our page only', async () => {
  const handlers = {};
  const shown = [];
  const opened = [];
  const sandbox = {
    URL, console, caches: { open: async () => ({}), keys: async () => [], delete: async () => true },
    fetch: async () => { throw new Error('no network'); },
    self: {
      location: { origin: 'https://app.example' }, addEventListener: (type, fn) => { handlers[type] = fn; },
      skipWaiting: async () => {}, registration: { showNotification: async (title, o) => { shown.push({ title, ...o }); } },
      clients: { claim: async () => {}, matchAll: async () => [], openWindow: async (u) => { opened.push(u); } },
    },
  };
  vm.runInNewContext(fs.readFileSync('public/sw.js', 'utf8'), sandbox);
  const fire = async (type, ev) => { const waits = []; handlers[type]({ ...ev, waitUntil: (p) => waits.push(p) }); await Promise.all(waits); };
  await fire('push', { data: { json: () => ({ title: 'تذكير: مراجعة', body: 'حان موعد تذكيرك.', link: '/#app/tasks/1', tag: 'reminder' }) } });
  await fire('push', { data: { json: () => ({ title: 'x', link: 'https://evil.example/' }) } });
  await fire('push', { data: { json: () => { throw new Error('bad'); } } });
  assert.deepEqual(shown.map((s) => [s.title, s.data.link]), [['تذكير: مراجعة', '/#app/tasks/1'], ['x', '/#app/notifications'], ['…', '/#app/notifications']]);
  assert.equal(shown[0].body, 'حان موعد تذكيرك.');
  await fire('notificationclick', { notification: { close() {}, data: { link: '/#app/tasks/1' } } });
  await fire('notificationclick', { notification: { close() {}, data: { link: '//evil.example/x' } } });
  assert.deepEqual(opened, ['https://app.example/#app/tasks/1']);
});
console.log(`${n}/${n} PWA unit tests passed`);
