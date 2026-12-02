# Schema 4 and future YNAB4 remigration

Preserve original transaction IDs and recover YNAB4 transaction and split `memo` fields into note columns; preserve account notes. Verify source field names and counts against the latest Budget.yfull before remigration. Never overwrite current financial data without explicit approval. For note-only recovery, match IDs and update notes only. Note icon expands multiline editor; icon or Escape collapses without losing draft; grid icon only for nonblank trimmed note; optional Note column hidden by default.

Use verified on-budget activity rules for regular and split transactions, excluding internal on-budget transfers. Persist monthly activity, budgeted amount, beginning and ending balances with overspending handling; update affected periods atomically with edits and undo/redo. Preserve original allocations. Test schema-3 fallback to published v194 before real upgrade. Back up and validate before activation.
