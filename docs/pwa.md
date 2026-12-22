# Installing MFP

Open the production URL in Chrome or Edge on the device where the current budget is installed. After the first online load, use the browser's Install app / Add to home screen command or MFP's Install MFP menu entry (when the browser offers an install prompt). The installed app uses standalone display; it hides browser tabs and the address bar, not operating-system bars.

The service worker caches the app, grids, SQLite WASM and worker modules after a successful online load. Local OPFS and IndexedDB storage remain unchanged; use the same browser profile and origin. Do not clear site data: this can remove the local budget and app cache. Keep a verified external backup.

OneDrive authentication, transfers and online planning reference updates still need internet access. Planning can reuse a previously downloaded reference snapshot. Install initially while online and test reopening in airplane mode before relying on offline operation. Closing all MFP windows allows an available update to activate without reloading an active budget form.

## Release state

v612 is the initial PWA release. Before merging, test in a real Chromium browser: load a disposable DS10 budget, install, close all sessions, verify offline relaunch, make a disposable edit, close/reopen to verify persistence, and reconnect to verify explicit cloud synchronization. Do not use production data for initial tests.
