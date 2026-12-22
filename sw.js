/* MFP PWA — bump this build and refresh the asset list for every release.
   No financial data, external requests, or authentication results are cached. */
const BUILD = "624";
const ROOT = new URL(self.registration.scope);
const PREFIX = "mfp-shell:" + ROOT.pathname + ":";
const CACHE = PREFIX + BUILD;
const ASSETS = [
  "index.html",
  "manifest.webmanifest",
  "pwa-register.js",
  "display-mode.js",
  "css/styles.css",
  "production-integration/annual-budget-worksheet.js",
  "production-integration/app.js",
  "production-integration/auto-sync.js",
  "production-integration/backup-settings.js",
  "production-integration/bootstrap.js",
  "production-integration/budget-grid.js",
  "production-integration/budget-reconciliation-report.js",
  "production-integration/budget-reserve-report.js",
  "production-integration/checkout.js",
  "production-integration/client.js",
  "production-integration/dashboard.js",
  "production-integration/dropdown.js",
  "production-integration/empower-import.js",
  "production-integration/empower-preview-core.js",
  "production-integration/grid-resize.js",
  "production-integration/income-expense-report.js",
  "production-integration/mfp-account-actions.js",
  "production-integration/mfp-actual-income.js",
  "production-integration/mfp-plan-engine.js",
  "production-integration/mfp-retirement-adapter.js",
  "production-integration/net-worth-report.js",
  "production-integration/payees.js",
  "production-integration/planning-worker.js",
  "production-integration/planning.js",
  "production-integration/production-service.js",
  "production-integration/reconciliation.js",
  "production-integration/reference-data.js",
  "production-integration/report-filter.js",
  "production-integration/report-scrollbars.js",
  "production-integration/retirement-worker.js",
  "production-integration/schedule-core.js",
  "production-integration/scheduled-transactions.js",
  "production-integration/service-contract.js",
  "production-integration/snapshot-integrity.js",
  "production-integration/snapshot-sync-client.js",
  "production-integration/snapshot-sync-worker.js",
  "production-integration/transaction-editor.js",
  "production-integration/transaction-file-readers.js",
  "production-integration/troutfin-calculations.js",
  "production-integration/troutfin-deterministic-engine.js",
  "production-integration/troutfin-engine-state.js",
  "production-integration/troutfin-medicare.js",
  "production-integration/troutfin-year-engine.js",
  "production-integration/worker-transport.js",
  "production-integration/worker.js",
  "production-integration/ynab-schema.js",
  "production-integration/ynab4-import.js",
  "js/app.js",
  "js/budget-grid.js",
  "js/budget-worker.js",
  "js/dropdown.js",
  "js/empower-import.js",
  "js/local-database-install.js",
  "js/memory-diagnostics.js",
  "js/onedrive-browser.js",
  "js/sqlite-storage.js",
  "js/transaction-editor.js",
  "js/transaction-lookups.js",
  "js/ynab4-import.js",
  "vendor/ag-grid/ag-grid-community.min.js",
  "vendor/ag-grid/ag-grid.css",
  "vendor/ag-grid/ag-theme-quartz.css",
  "vendor/sql-js/sql-wasm.js",
  "vendor/sql-js/sql-wasm.wasm",
  "vendor/sqlite-wasm/index.mjs",
  "vendor/sqlite-wasm/sqlite3-opfs-async-proxy.js",
  "vendor/sqlite-wasm/sqlite3.wasm",
  "icons/mfp-618-180.png",
  "icons/mfp-618-192.png",
  "icons/mfp-618-512.png"
];
const assetURLs = new Set(ASSETS.map(path => new URL(path, ROOT).href));
// The worker's slot query is functional, not just a cache-buster. Preserve the
// response URL, since workers may use it as self.location.href.
const checkoutWorkerURL = new URL("production-integration/worker.js?v=20261222-622&slot=checkout", ROOT).href;
const precacheURLs = [...assetURLs, checkoutWorkerURL];
const shell = new URL("index.html", ROOT).href;

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try {
      // Use fresh release files. A failed download must not activate a partial release.
      await cache.addAll(precacheURLs.map(url => new Request(url, {cache: "reload", credentials: "omit"})));
      const [html,app]=await Promise.all([cache.match(shell),cache.match(new URL("production-integration/app.js",ROOT).href)]);
      if(!(await html?.text())?.includes('mfp-app-version">v'+BUILD+' ·')||!(await app?.text())?.includes('textContent="JS '+BUILD+'"'))throw Error("Release files do not match service worker v"+BUILD);
    } catch (error) {
      await caches.delete(CACHE);
      throw error;
    }
    // No automatic skipWaiting: activation is requested only from the safe update page.
  })());
});
// An old app window must never switch to the new static snapshot while its
// database session is open. The update-only page runs no database code.
self.addEventListener("message", event => {
  const reply = event.ports?.[0], type = event.data?.type;
  if (type === "MFP_GET_BUILD") { reply?.postMessage({build:BUILD}); return; }
  if (type !== "MFP_ACTIVATE_UPDATE" || !reply) return;
  const updater = new URL("update.html", ROOT);
  const isUpdater = client => { try { const u=new URL(client.url);return u.origin===updater.origin&&u.pathname===updater.pathname; } catch {return false;} };
  event.waitUntil((async () => {
    if (!isUpdater(event.source)) {reply.postMessage({ok:false,error:"Open Application Updates before activating."});return;}
    if (event.data.build !== BUILD) {reply.postMessage({ok:false,error:"The downloaded release does not match the published version."});return;}
    const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const blocked=windows.filter(client=>{try{const u=new URL(client.url);return u.origin===ROOT.origin&&u.pathname.startsWith(ROOT.pathname)&&!isUpdater(client);}catch{return false;}});
    if (blocked.length) {reply.postMessage({ok:false,blocked:blocked.length});return;}
    await self.skipWaiting();
    reply.postMessage({ok:true,build:BUILD});
  })().catch(error=>reply.postMessage({ok:false,error:error.message})));
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("Authorization") || request.headers.has("Range")) return;
  const url = new URL(request.url);
  if (url.origin !== ROOT.origin) return;
  // Do not cache OAuth callback URLs or any arbitrary navigation. Serve only the fixed app shell.
  if (request.mode === "navigate") {
    if (url.pathname !== ROOT.pathname && url.pathname !== new URL(shell).pathname) return;
    event.respondWith((async () => (await (await caches.open(CACHE)).match(shell)) || fetch(request))());
    return;
  }
  // Known static assets use the release snapshot. Never return a cached
  // response with a different URL for a query-bearing worker or module:
  // the browser can use the response URL as the worker's location.
  const requestedURL = url.href;
  url.search = "";
  url.hash = "";
  if (!assetURLs.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const exact = await cache.match(requestedURL);
    if (exact) return exact;
    const cached = await cache.match(url.href);
    if (!cached) return fetch(request);
    // A constructed response has no stored response URL, preserving the
    // original request URL and its functional query parameters.
    return new Response(cached.body, {status: cached.status, statusText: cached.statusText, headers: cached.headers});
  })());
});
