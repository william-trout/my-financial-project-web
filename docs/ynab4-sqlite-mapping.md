# YNAB4 SQLite migration mapping — phase 1

Schema-only mapping based on inspection of the uploaded prototype. No user financial records or database bytes are stored in this repository.

| Source | Source columns | Destination | Notes |
|---|---|---|---|
| accounts | entity_id, name, account_type, on_budget, hidden, deleted | accounts | Preserve original entity_id as ID; map account_type to type; retain hidden/deleted in metadata; exclude deleted from default view, not import |
| transactions | entity_id, account_id, txn_date, amount_milliunits, category_id, cleared, accepted | transactions | ID/account/date/amount/category; cleared is TEXT and requires normalization; accepted maps to approved only after semantic verification |
| transactions | payee_id | payees lookup -> transactions.payee | Resolve names, retain original payee_id in metadata |
| transactions | transfer_transaction_id, target_account_id | transaction metadata | Keep linked transfer identity; never duplicate money movements |
| transactions | ynab_import_id, fitid, deleted | transaction metadata | Preserve import IDs and tombstones |
| categories | entity_id, group_id, name, deleted | categories | Preserve category group ID and deleted status in metadata |
| category_groups | entity_id, name, deleted | new category_groups table | Current SQLite v1 storage module lacks this table |
| transaction_splits | parent_transaction_id, entity_id, category_id, amount_milliunits | allocations | Source split entity_id is stable ID; preserve parent linkage and payload_json |
| monthly_budgets | entity_id, month | new monthly_budget_periods table | Existing monthly_budgets table in app is per-category; cannot map 1:1 |
| monthly_allocations | entity_id, monthly_budget_id, category_id, budgeted_milliunits, overspending_handling | monthly_budgets plus metadata | Join to monthly_budgets to obtain month; preserve overspending handling and original allocation ID |
| payees | entity_id, name | new payees table | Current app has only payee text on transactions |
| scheduled_transactions | inspect full schema before import | new scheduled transactions table | Do not drop scheduled transactions |
| account_mappings, source_records, metadata | full source rows | migration audit tables / metadata | Retain provenance without exposing it to web repository |

## Required before enabling live records
1. Extend the local SQLite schema to preserve all source relationships and metadata; no lossy transforms.
2. Implement browser-local file import; validate SQLite header, schema, integrity, size, counts and foreign-key relationships. Never upload private database to GitHub.
3. Import to a **new** local database first; keep existing database and uploaded source unchanged until verified.
4. Compare counts by table, balances by account, transfers, split sums and monthly category carryover. Check deleted/hidden record handling.
5. Switch account and transaction screens from sample data to local SQLite only after verification; preserve AG Grid settings.
6. Test browser reload and device persistence; add export/backup before enabling edits.

## Observed source counts
accounts 80; transactions 16852; categories 178; category_groups 33; payees 4988; transaction_splits 45; monthly_budgets 282; monthly_allocations 6971; scheduled_transactions 62; source_records 22320; account_mappings 23; metadata 2.

## Important implementation caveat
The current js/sqlite-storage.js module is a standalone foundation, not yet loaded by index.html. Existing screens still use sample data. No production migration or balance reconciliation has been completed.
