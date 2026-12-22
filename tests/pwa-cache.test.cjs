const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const scope = 'https://example.test/my-financial-project-web/';
const sw = read('sw.js');
const version = read('index.html').match(/mfp-app-version">v(\d+)/)[1];
const cacheID = 'mfp-shell:/my-financial-project-web/:' + version;
const handlers = {};
const storage = new Map();
let claimed = false, fail = false;
const caches = {
  async open(key) {
    if (!storage.has(key)) storage.set(key, new Map());
    const entries = storage.get(key);
    return {
      async addAll(requests) {
        if (fail) throw Error('Simulated failed download');
        for (const req of requests) {
          const file = new URL(req.url).pathname.slice(new URL(scope).pathname.length);
          assert(fs.statSync(path.join(root, file)).isFile(), 'Missing asset: ' + file);
          entries.set(req.url, 'cached ' + file);
        }
      },
      async match(url) { return entries.get(url); }
    };
  },
  async keys() { return [...storage.keys()]; },
  async delete(key) { return storage.delete(key); }
};
vm.runInNewContext(sw, {
  URL, Request, caches, fetch: async () => 'network',
  self: {registration: {scope}, clients: {claim: async () => { claimed = true; }}, addEventListener: (type, fn) => { handlers[type] = fn; }}
});
const list = JSON.parse(sw.match(/const ASSETS = (\[[\s\S]*?\]);/)[1]);
const manifest = JSON.parse(read('manifest.webmanifest'));
async function lifecycle(type) {
  let work; handlers[type]({waitUntil: p => { work = p; }}); return work;
}
function request(url, options = {}) {
  let result;
  handlers.fetch({request: {url, method: 'GET', mode: 'same-origin', headers: new Headers(), ...options}, respondWith: p => { result = p; }});
  return result;
}
(async () => {
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  for (const icon of manifest.icons) {
    assert(list.includes(icon.src));
    const b = fs.readFileSync(path.join(root, icon.src));
    const n = Number(icon.sizes.split('x')[0]); assert.equal(b.readUInt32BE(16), n); assert.equal(b.readUInt32BE(20), n);
  }
  assert.match(sw, new RegExp('const BUILD = "' + version + '"'));
  for (const dir of ['production-integration','js'])
    for (const file of fs.readdirSync(path.join(root, dir)).filter(x => x.endsWith('.js')))
      assert(list.includes(dir + '/' + file), 'Missing script ' + file);
  assert(list.includes('vendor/sqlite-wasm/sqlite3.wasm'));
  await WebAssembly.compile(fs.readFileSync(path.join(root,'vendor/sqlite-wasm/sqlite3.wasm')));
  await WebAssembly.compile(fs.readFileSync(path.join(root,'vendor/sql-js/sql-wasm.wasm')));
  fail = true;
  await assert.rejects(lifecycle('install')); assert(!storage.has(cacheID));
  fail = false; await lifecycle('install');
  assert.equal(storage.get(cacheID).size, list.length);
  storage.set('mfp-shell:/my-financial-project-web/:old', new Map());
  storage.set('mfp-shell:/other/:old', new Map());
  storage.set('unrelated', new Map());
  await lifecycle('activate'); assert(claimed);
  assert(!storage.has('mfp-shell:/my-financial-project-web/:old'));
  assert(storage.has('mfp-shell:/other/:old')); assert(storage.has('unrelated'));
  assert.equal(await request(scope, {mode:'navigate'}), 'cached index.html');
  assert.equal(await request(scope+'index.html?v=612',{mode:'navigate'}),'cached index.html');
  assert.equal(await request(scope+'production-integration/worker.js?v=612&slot=checkout'),'cached production-integration/worker.js');
  assert.equal(await request(scope+'vendor/sqlite-wasm/sqlite3.wasm'),'cached vendor/sqlite-wasm/sqlite3.wasm');
  assert.equal(request(scope+'private.sqlite'),undefined);
  assert.equal(request(scope+'releases/v484/',{mode:'navigate'}),undefined);
  assert.equal(request('https://graph.microsoft.com/v1.0/me'),undefined);
  assert.equal(request(scope+'index.html',{headers:new Headers({Authorization:'Bearer test'})}),undefined);
  assert.equal(request(scope+'index.html',{method:'POST'}),undefined);
  assert.equal(request(scope+'vendor/sqlite-wasm/sqlite3.wasm',{headers:new Headers({Range:'bytes=0-5'})}),undefined);
  console.log('PWA cache tests passed — release assets, binaries, installation rollback, updates, scope and privacy.');
})().catch(e=>{console.error(e);process.exitCode=1;});
