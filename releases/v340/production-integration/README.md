# v295 — production UI / OPFS integration checkpoint

Open /production-integration/?v=295. This is the existing production UI, isolated from the root v278 app and the v294 migration lab. No SQL.js loader, old database installer, YNAB importer or Empower SQL callbacks are loaded. The UI calls the 29-method compatibility facade; it dispatches named operations to a 51-method worker service. The worker uses a separate OPFS pool and lock, and checkout journal uses a separate IndexedDB name. Account order is now recorded in the database. Existing transaction editor and budget grid behavior are retained. Undo/redo list, details and atomic multi-operation replay are implemented in the worker.

## First test
1. In v294 export a separate test copy (not the selected authoritative file), and close the lab tab.
2. Open the integration URL in the same normal browser; Settings > Database Storage > Open test database. Choose the separate export. Grant write permission if required. Verify the v295 heading, DB 6 and automatic saving indicator.
3. Exercise Accounts, transaction registers, budget, keyboard controls, history and Verify database in Settings. Check saved status and refresh. Export working copy provides an unencrypted recovery copy. Do not choose the original production database or the file currently connected to another workspace/device.

## Scope and remaining work
Only local schema-6 exported files are accepted at this checkpoint. Schema-5 migration from the real installed data, legacy undo history import, Empower/YNAB import, OneDrive, encrypted backups, explicit clean-local external reload, and non-blocking synchronization are not yet integrated. The old root production app and the v294 lab remain unchanged. Do not clear browser storage. UI may temporarily block during a full external check-in. Conflict policy is preserve both versions, no automatic merge. The existing account/transaction/budget SQL implementation runs in the worker; no UI passes SQL callbacks. This is a staged integration, not a production cutover. Static syntax and mocked facade routing checks passed; real browser and SQLite integration still require device testing.

## v296 — nonblocking external saves

The database worker captures a consistent committed image in a serialized checkoutSnapshot call (brief read/copy and reopen). A second dedicated worker verifies the exact immutable image using the same integrity queries, computes the hash, and writes and re-reads the external file. The temporary verification database is in memory only. The provider persists the pending hash and snapshot revision before any external write. Successful check-in advances only the lastCheckedRevision to that snapshot revision. Later OPFS commits stay pending and schedule a follow-up. The storage-operation gate prevents overlapping saves or recovery/journal reassociation but does not block editing or hold the database request queue. The automatic-save overlay is removed; explicit startup, recovery, verification and export may still use it. No automatic overwrite on conflict or missing file. Same OPFS pool, checkout journal, UI URL directory and schema as v295. Browser-specific worker file-handle and WASM behavior must be verified on the device. No guaranteed save on browser shutdown; pending edits remain local.


## v297 — transaction editor row position

Save and Delete in the transaction editor restore the same displayed row index and column after the SQLite-backed grid has refreshed. If the row was last, focus moves to the new last row. If the result is empty, focus moves to Add Transaction. This does not change schema, worker storage, or synchronization.


## v298 — preserve transaction register viewport

Capture the original grid pixel offset and outer page position when opening the editor. After a successful edit, wait for the real SQLite row count, restore the original first visible row and pixel offset, restore cursor by displayed index, then correct any browser focus-induced scrolling. Clamp only at the end of a shortened register. The editor viewport restore is a one-time action, not reused for later filter or sort changes. No schema or synchronization changes.


## v299 — consistent account selectors

The All Transactions SQL search uses a checkbox dropdown with On-Budget, Off-Budget and expandable Closed Accounts sections in saved database order. The transaction editor uses an integration-specific version of the shared dropdown with the same grouping and collapsed closed accounts. Closed accounts on the Accounts page start collapsed. Bulk move retains its existing active-account-only restriction. No database schema changes.


## v300 — instant account reorder

Ctrl+Up/Down updates the existing account grid immediately, and drag reorder updates the in-memory account sequence too. Each reorder is queued as a worker transaction with its own undo history; the service notifies history without a full metadata refresh. The worker reads only accounts and saved ordering for this operation. External check-in remains asynchronous. Failed writes reload committed metadata after queued operations settle. No schema changes.


## v301 — quiet saving and permission handling

Split Add and Recalculate Total share a row. Normal local commits, pending external saves and successful check-ins no longer occupy the application header; detailed status remains in Database Storage. Existing file permissions are queried at startup; the file picker and first eligible user gesture request access when needed. Manual Check In requests access directly. A blocked dirty external save remains visible with an access button; local OPFS data is retained. Browser permission prompts cannot be bypassed. No database schema changes.


## v302 — Settings recovery

Restores Load Budget (safe check-in before switching schema-6 local test files), Backup & Recovery (MFPBACKUP1 compatible encryption, manual download, daily encrypted snapshots and restoration to a separate verified file), and Empower configuration (native worker read/write methods, existing account mappings and exclusion rules). YNAB4 conversion and actual transaction import remain deferred. Older-schema encrypted backups require migration before loading. No schema-version bump; existing import configuration table is included in undo capture.


## v303 — Load encrypted backup and YNAB4 import

Backup & Recovery decrypts the original backup, prepares and verifies a schema-6 image, suggests its embedded original filename, and saves/loads a new unencrypted primary file. Existing nonempty destinations are refused. Browsers without a Save File Picker use download followed by selection within the restore panel. The encrypted source and prior primary file are retained; switching checks in the prior working copy. Restores support schema 5 and 6. The original YNAB4 reconstruction and OneDrive source browser are restored; the standalone converter produces a schema-5 image with explicit transaction columns, then the worker prepares and verifies an isolated schema-6 export. Actual Empower transaction import and direct OneDrive database storage remain deferred.


## v304 — Settings layout

Primary-blue action buttons across the Settings accordions; Load Budget owns both opening and unencrypted export. Database Storage retains verified check-in, integrity checks, save status, diagnostics and collapsed storage-recovery tools. Backup & Recovery retains encrypted create/load actions and uses a compact eye toggle alongside the password input, suppressing the duplicate native Edge reveal control. YNAB checkpoint options grouped and indented, with Import and Download on its own full-width row. No database or storage behavior changes.


## v305 — category editor access

Fixes the budget category editor's out-of-scope catalog reference. Category name/row touch and Enter open the maintenance dialog with the latest catalog; the existing category-group selector is explicitly labeled for moving subcategories. Pending reorder writes are settled before editing. Saving a move reveals the active destination group and restores focus by category ID. Existing group arrows, hidden category handling and worker maintenance/undo remain in place. No schema changes.


## v306 — Empower import preview restored

The original CSV parsing, account matching, exclusion rules, duplicate classification, transfer pairing preview, selectable Ready rows, Excluded and Duplicates views, and reprocessing are available from Transaction Import again. The worker returns the same logical transaction fields through a named readImportPreviewData method, and mapping saves use the existing revision-checked configuration method. Preview supports content-based column sizing and copying a focused cell. Transaction commit remains disabled; only configuration changes can be persisted during the preview workflow. No schema change.


## v307 — Import preview transfer targets and cell copy

Ordinary preview cell clicks copy their displayed values directly; the Copy Cell button remains a keyboard fallback. Transfer rows show grouped destination-account selectors (excluding the source account). Unique reciprocal same-date, opposite-amount CSV pairs are inferred; manual selections constrain pairing and survive reprocessing the same CSV when still valid. Unresolved targets and absent counterparts are explicitly flagged. On/off-budget transfers retain the category review warning. Tags are visible for exclusion-rule copying. No transaction writes or schema changes.


## v308 — exclusion-rule shortcut and visible duplicate rows

The preview defaults to ready plus duplicate rows; duplicates are gray, unchecked and disabled. Existing import IDs and exact account/date/payee/amount matches still take priority; account/date/amount now also suppresses likely duplicates even if the payee was edited. Repeated identical CSV rows remain suppressed. Each row has a filter-minus icon opening the shared exclusion rule editor with all four original CSV fields prefilled; saving persists only the rule and reprocesses the preview. Transfer target choices display the MFP category notation (Transfer : Account). Final transaction writing remains disabled; no schema changes.


## v309 — all preview rows and column clipping

The default preview displays all source rows, including exclusions. Duplicate rows are gray; excluded rows are gray with their text struck through. Neither can be selected for import. Status filters remain available. Preview cells, wrappers, headers and embedded transfer selectors clip overflowing content with ellipses; full data remains available for clipboard copying. No database or import classification changes.


## v310 — persistent preview columns and category matching

Empower category mappings are stored alongside account mappings and exclusion rules in the existing configuration JSON. The category-matching tab allows optional mappings; individual ready rows can override their suggested category without changing the saved mapping. The MFP Category column also displays existing transfer-destination selectors. Preview columns use stable IDs and browser-local saved widths/order, with initial autosizing only when no saved layout exists. No database schema changes or transaction writes.


## v311 — shared category autocomplete and wide import configuration

Preview and category matching use the same autocomplete engine as the transaction editor, with ID-backed category/account suggestions and viewport-positioned popovers so lists can escape clipped grid cells. Typed text is only committed when it identifies a valid choice or is cleared. The configuration dialog occupies the viewport width minus eight pixels, with six-pixel internal padding and full-width tabs and tables. No database or schema changes.


## v312 — restore category handles and sequential bulk edit

Force category cell refresh after catalog updates, including unhiding. Account registers and All Transactions share a Bulk Edit action for checked transactions; the queue is ordered by the current grid, with any selected out-of-filter IDs appended. Save/delete/skip advances to the next selected transaction; Ctrl+Escape or Stop Bulk Edit ends the queue, leaving unfinished selections checked. Each save retains its ordinary independent undo entry. Modal history and database refresh settle before the next editor opens. Conflicts stop the sequence rather than silently editing stale data. No schema changes.


## v313 — income categories in Empower import

Always include the two built-in income buckets in import category matching and preview autocomplete, even when they have no physical row in the category catalog. Use the canonical IDs Category/__ImmediateIncome__ and Category/__DeferredIncome__, suppress duplicate catalog entries for those IDs, and allow token matching such as 'income this month'. No transaction writes or schema changes.


## v314 — atomic Empower import (first enabled subset)

The preview and worker share the same classification, category, exclusion and pairing rules. Commit reclassifies against the current database, requires the exact preview revision, and inserts selected Ready rows, exact-name payees, and reciprocal same-budget transfer pairs in one SQLite transaction with one history entry. Imported rows are cleared, unapproved, and retain their import IDs; existing duplicate rows are not modified. Unassigned ordinary categories remain available for later approval. Unmatched and cross-budget transfers must be deselected; no synthetic transfer counterpart is created in this build. No schema change. Test on a separate schema-6 budget copy first, including undo/redo, repeat import, category totals, and linked transfer verification. Browser/OPFS end-to-end testing is still required.


## v315 — phone-friendly Empower preview grid

Ctrl+Left/Right Arrow on a focused preview cell or header shrinks/grows its data column by 12 pixels without navigating or editing. Data columns enforce 84–120 pixel minimums by field; icon and checkbox columns retain fixed widths. Persisted undersized widths are clamped when restored. Reset Grid restores the original order and content-based widths, saving the new layout. Import workflow actions are separated from adjacent grid controls, redundant preview text is removed, and remaining viewport height is used for the grid (minimum 180px with scrolling on short screens). Unresolved transfer warnings still appear when relevant. No changes to schema, import rules, transaction writes or worker.


## v316 — reliable preview column width controls

Capture Ctrl+Left/Right at window level before the grid or category input consumes the shortcut; explicitly identify the editable category column and use single-column state updates without reordering or changing focus. Width changes are exactly 12 pixels except at the existing minimum or the new 250-pixel maximum. The cap applies to drag, automatic sizing, reset and persisted layouts. Added −/+ grid buttons for touch resizing the last selected data column. No import or database changes.


## v317 — compact import workspace and title collapse

All resizable preview data columns now have a 25-pixel minimum and a 250-pixel maximum; the rule and checkbox columns keep fixed touch targets. Removed Copy Cell (including automatic clipboard writes), Select all ready and Deselect all. Every reprocess resets checked rows to Ready; duplicates and excluded rows stay unchecked, and individual toggles remain. Preview, minus, plus, Reset Grid are the only grid toolbar controls. The preview grid is sized to the main viewport minus the toolbar, so the outer page can scroll the file/import controls away; the toolbar is sticky. Up/Down navigates to the editable category of the previous/next displayed Ready row, skipping excluded/duplicates; open autocomplete suggestions retain arrow navigation. The application title and context bars can be collapsed using the header chevron and restored with a small fixed chevron. No database changes.


## v318 — restore original preview arrow navigation

Removed the v317 custom Up/Down row-navigation handler and its cleanup. AG Grid and the existing category autocomplete handle arrows as before. The 25–250 pixel column bounds, Ctrl+Left/Right and minus/plus resize controls, compact toolbar, full-height scrolling grid, automatic selections and title collapse/restore remain unchanged. No database changes.


## v319 — unified Empower category selection

One category autocomplete offers ordinary categories, both income categories, and destination accounts (except self). Explicit choices override source classification, and the same effective classification is checked by the worker. Prior approved ordinary on-budget transactions provide normalized exact-payee, same-sign, most-recent-on-or-before-date category suggestions before preview; Empower category mappings remain fallback. Manual selection takes precedence. No automatic payee renaming, fuzzy matching or new payee-default configuration. Added Needs category filter. Removed maximum preview column width. Category input focuses when AG Grid focuses its cell; closed autocomplete passes arrow navigation to the grid. Existing reciprocal-pair and cross-budget import restrictions remain unchanged. No schema change.


## v320 — persistent Empower import draft

A local draft keyed by the current checkout session retains parsed CSV rows, manual category/transfer choices, checkboxes, preview view, sort/filter and scroll/focus position. Entering Transaction Import automatically restores and revalidates the draft rather than prompting for a CSV. The file picker is hidden until a successful import or confirmed Discard Draft. Explicit Reprocess still selects all Ready rows. Cancelled mapping, failed imports and navigation retain the draft. Local-storage failure is reported, with in-memory session fallback. Draft data stays device-local, outside budget/undo history. No schema change; root production untouched.


## v321 — direct import and shared Budget header

Budget uses the standard collapsible title and context bars; its first column header keeps the year selector only. Preview category selection restores the current row's input focus after refresh; closed-popup Up/Down is scoped to the category input, never the whole grid. Import no longer blocks on unresolved or cross-budget transfer rows. The selected CSV postings are inserted as cleared, unapproved transactions in one undo operation, exactly one record per selected row. Matching selected transfer sides are linked, including cross-budget pairs (missing budget category flagged for review). Unmatched transfers retain the intended destination as an invalid category label and a note; they do not create an extra counterpart or modify an existing transaction. Existing duplicate/exclusion checks and concurrency guards still apply. A successful commit clears the draft; failures retain it. No schema upgrade.


## v322 — readable month summary and keyboard import controls

Month summary labels shortened to Unbudgeted, Overspent, Income, Budgeted and Available. Summary label and amount text enlarged from 9px to 12px; header group height increased to 100px to avoid vertical clipping. Income drilldown, signed colors and live available-balance updates retained. Enter/Space activates the exclusion-rule button or toggles the Ready-row checkbox using a column-specific keyboard handler. No changes to import processing, drafts or database schema.


## v323 — blocking import progress and Budget activity return

Import shows a non-dismissible native modal while the worker commits; success/error removes it and failed imports keep the draft. Budget first header cell restores the Back arrow beside the year. Activity/Income drilldown uses dedicated temporary browser history entries, with Escape/Back from register returning to a freshly queried popup and then to Budget; the popup retains the selected transaction, column and scroll position when available. Back from a Budget opened from Home traverses browser history rather than appending a new Home entry. Browser forward can revisit temporary entries; browser history cannot be arbitrarily deleted. No database changes.


## v324 — selected transfer categories create actual transfers

The MFP category is authoritative. Reciprocal selected CSV postings are linked; a unique existing same-date/opposite-amount posting in the chosen destination is reused without changing its amount, date, payee, bank status or import ID; otherwise an uncleared, unapproved counterpart is created. Ambiguous, already-linked, split or conflicting selected counterparts stop the atomic import instead of guessing or adding a duplicate. Both on-budget sides have null budget category. Cross-budget transfers retain existing valid on-budget category where possible, otherwise require review. Only rows without any destination can remain unresolved. Previously imported invalid transfer placeholders can be repaired by editing and saving the intended transfer in the register; the editor reuses a unique existing counterpart instead of blindly inserting a duplicate. Draft and single undo operation retained. No schema change.


## v325 — remove completed import drafts reliably

Commit stores the completed draft ID atomically in existing schema-6 settings (outside undo history). Import service invokes draft finalization before broadcasting database refresh. Cancel queued position saves and prevent stale callbacks from writing a completed draft. Clear memory and local storage, verify deletion, and reset the import screen. On reopening, a saved draft matching the durable completion receipt is discarded even if the browser was interrupted before cleanup. Failures before commit retain drafts. Previous-version drafts have no receipt and are not automatically discarded. No schema change.


## v326 — production promotion

The repository root now loads the same production-integration modules as the tested v325 application. Both entry points display v326 / JS 326 / DB 6. Worker URLs are relative to module files, so root and integration use the same OPFS lock, pool, checkout journal and existing budget; close the other app tab first. Old root v278 is preserved as rollback-v278.html and in the pre-promotion commit. Schema-5 migration is explicitly available in Backup & Recovery from a selected SQLite file or the old installed IndexedDB copy. Migration prepares and verifies an isolated copy and requires saving a separate schema-6 file; no automatic overwrite of schema 5, no legacy undo-history migration. Current schema-6 data and undo history remain unchanged. Bank reconciliation and reporting are outstanding. Real-device migration and deployment require validation.
