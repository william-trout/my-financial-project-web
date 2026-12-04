# OPFS migration stage 1 (v280)

Isolated development harness with one dedicated worker and persistent SQLite WASM OPFS connection. Ports v278 domain queries and mutation functions using a statement/result-shape adapter. Requires a schema-5 SQLite export. The OPFS pool and exclusive Web Lock are independent of the financial application and earlier synthetic benchmark.

Verify counts, search/paging, budget query, an ordinary amount/note edit, integrity/view equivalence, and refresh persistence. Export is explicit; ordinary reads and writes do not export database images. No production database or storage settings are accessed.

Not yet migrated: production UI binding, schema 6 row-level undo/redo, import preview callbacks, backup settings, checkout/check-in, preferences and history migration. Revision checks are conservative. Existing budget cache update logic is preserved as a transitional implementation, not yet trigger-based or verified on real data. Production v278 is unchanged.

Compatibility fix: empty parameter arrays are omitted for SQLite WASM statements and exec calls. Existing OPFS copy remains intact.
