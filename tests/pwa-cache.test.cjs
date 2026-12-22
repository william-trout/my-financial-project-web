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
let claimed = false, fail = false, mixed=false, skipped=0, windows=[];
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
          const contents=['index.html','production-integration/app.js'].includes(file)?read(file):'cached '+file;
          const response = new Response(mixed&&file==='index.html'?contents.replace('mfp-app-version">v'+version,'mfp-app-version">v0'):contents, {headers:{'Content-Type':'application/javascript'}});
          Object.defineProperty(response,'url',{value:req.url});
          entries.set(req.url,response);
        }
      },
      async match(url) { const r=entries.get(url); if(!r)return undefined; const c=r.clone();Object.defineProperty(c,"url",{value:r.url});return c; }
    };
  },
  async keys() { return [...storage.keys()]; },
  async delete(key) { return storage.delete(key); }
};
vm.runInNewContext(sw, {
  URL, Request, Response, caches, fetch: async () => 'network',
  self: {registration: {scope}, clients: {claim: async () => { claimed = true; },matchAll:async()=>windows},skipWaiting:async()=>{skipped++;}, addEventListener: (type, fn) => { handlers[type] = fn; }}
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
  fail = false; mixed=true;await assert.rejects(lifecycle('install'),/Release files do not match/);assert(!storage.has(cacheID));
  mixed=false;await lifecycle('install');assert.equal(skipped,0);
  assert.equal(storage.get(cacheID).size, list.length + 1);
  storage.set('mfp-shell:/my-financial-project-web/:old', new Map());
  storage.set('mfp-shell:/other/:old', new Map());
  storage.set('unrelated', new Map());
  await lifecycle('activate'); assert(claimed);
  assert(!storage.has('mfp-shell:/my-financial-project-web/:old'));
  assert(storage.has('mfp-shell:/other/:old')); assert(storage.has('unrelated'));
  assert.equal(await (await request(scope, {mode:'navigate'})).text(), read('index.html'));
  assert.equal(await (await request(scope+'index.html?v='+version,{mode:'navigate'})).text(),read('index.html'));
  const workerPath=read('production-integration/production-service.js').match(/new URL\("\.\/(worker\.js\?[^"]+)"/)[1];
  const checkoutURL=scope+'production-integration/'+workerPath;
  const checkout=await request(checkoutURL);
  assert.equal(checkout.url,checkoutURL);
  assert.equal(new URL(checkout.url).searchParams.get('slot'),'checkout');
  assert.equal(await checkout.text(),'cached production-integration/worker.js');
  const legacyURL=scope+'production-integration/worker.js?v=old&slot=onedrive';
  const legacy=await request(legacyURL);
  assert.equal(legacy.url,'');
  assert.equal(new URL(legacy.url || legacyURL).searchParams.get('slot'),'onedrive');
  assert.equal(await legacy.text(),'cached production-integration/worker.js');
  assert.equal(await (await request(scope+'vendor/sqlite-wasm/sqlite3.wasm')).text(),'cached vendor/sqlite-wasm/sqlite3.wasm');
  assert.equal(request(scope+'private.sqlite'),undefined);
  assert.equal(request(scope+'update.html',{mode:'navigate'}),undefined);
  assert(!list.includes('update.html'));
  assert.match(read('update.html'),/r.scope === scope/);
  assert.match(read('update.html'),/reg.unregister\(\)/);
  const message=async(data,url=scope+'update.html')=>{let work,result;handlers.message({data,source:{url},ports:[{postMessage:v=>{result=v;}}],waitUntil:p=>{work=p;}});await work;return result;};
  assert.equal((await message({type:'MFP_GET_BUILD'})).build,version);
  assert.equal((await message({type:'MFP_ACTIVATE_UPDATE',build:version},scope)).ok,false);
  assert.equal((await message({type:'MFP_ACTIVATE_UPDATE',build:'wrong'})).ok,false);
  windows=[{url:scope},{url:scope+'update.html'},{url:'https://example.test/other/'}];
  assert.equal((await message({type:'MFP_ACTIVATE_UPDATE',build:version})).blocked,1);assert.equal(skipped,0);
  windows=[{url:scope+'update.html?install=1'},{url:'https://example.test/other/'}];
  assert.equal((await message({type:'MFP_ACTIVATE_UPDATE',build:version})).ok,true);assert.equal(skipped,1);
  assert(!/caches\.delete|indexedDB\.deleteDatabase|localStorage\.clear/.test(read('update.html')));
  assert.equal(request(scope+'releases/v484/',{mode:'navigate'}),undefined);
  assert.equal(request('https://graph.microsoft.com/v1.0/me'),undefined);
  assert.equal(request(scope+'index.html',{headers:new Headers({Authorization:'Bearer test'})}),undefined);
  assert.equal(request(scope+'index.html',{method:'POST'}),undefined);
  assert.equal(request(scope+'vendor/sqlite-wasm/sqlite3.wasm',{headers:new Headers({Range:'bytes=0-5'})}),undefined);
  console.log('PWA cache tests passed — release assets, binaries, installation rollback, updates, scope and privacy.');
})().catch(e=>{console.error(e);process.exitCode=1;});
