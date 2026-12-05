# v295 — production UI / OPFS integration checkpoint

Open /production-integration/?v=295. This is the existing production UI, isolated from the root v278 app and the v294 migration lab. No SQL.js loader, old database installer, YNAB importer or Empower SQL callbacks are loaded. The UI calls the 29-method compatibility facade; it dispatches named operations to a 51-method worker service. The worker uses a separate OPFS pool and lock, and checkout journal uses a separate IndexedDB name. Account order is now recorded in the database. Existing transaction editor and budget grid behavior are retained. Undo/redo list, details and atomic multi-operation replay are implemented in the worker.

## First test
1. In v294 export a separate test copy (not the selected authoritative file), and close the lab tab.
2. Open the integration URL in the same normal browser; Settings > Database Storage > Open test database. Choose the separate export. Grant write permission if required. Verify the v295 heading, DB 6 and automatic saving indicator.
3. Exercise Accounts, transaction registers, budget, keyboard controls, history and Verify database in Settings. Check saved status and refresh. Export working copy provides an unencrypted recovery copy. Do not choose the original production database or the file currently connected to another workspace/device.

## Scope and remaining work
Only local schema-6 exported files are accepted at this checkpoint. Schema-5 migration from the real installed data, legacy undo history import, Empower/YNAB import, OneDrive, encrypted backups, explicit clean-local external reload, and non-blocking synchronization are not yet integrated. The old root production app and the v294 lab remain unchanged. Do not clear browser storage. UI may temporarily block during a full external check-in. Conflict policy is preserve both versions, no automatic merge. The existing account/transaction/budget SQL implementation runs in the worker; no UI passes SQL callbacks. This is a staged integration, not a production cutover. Static syntax and mocked facade routing checks passed; real browser and SQLite integration still require device testing.
