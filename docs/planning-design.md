# Planning module — initial design

Production baseline: v484 / DS8. Initial branch: planning (v485 navigation preview).

- Planning menu: General Settings, Scenarios.
- Scenario sections: Income, Expense, Economic Assumptions, Strategies.
- General Settings: one household record per budget, persisted locally in SQLite; birth dates, marital status, filing status, residence, retirement ages.
- Income: manually maintained list of income sources, recurring amounts or events, monthly/annual frequency, dates, retirement contributions and distributions, Retirement classifications.
- Expense: selected budget month or average of selected historical months. No double counting scheduled expenses. Category/group classifications for medical, ordinary, donations and engine-calculated taxes; additional expense events.
- Account balances mapped from MFP account types to taxable, traditional and Roth pools.
- Public defaults, government tables and strategies obtained from Troutfin; government tables read-only, economic assumptions overridable per scenario. Cache reference data locally and preserve overrides on refresh.
- Planning worker runs on-device. Do not transmit household information, balances, transactions, scenarios or results to Troutfin. Only fetch public reference data. Explicit external storage/backup choices remain under user control.
- Keep Retirement project and production main unchanged in this phase.
- This commit adds navigation only. SQLite storage, form maintenance, downloads, worker and engine port are not yet implemented.

- Income recurrence semantics: a missing end date means recurring income continues from its start date until the projection terminates; Once is a single event on its start date regardless of end date. New income defaults to Annual with no end date. A supplied end date is inclusive. Implement these rules when the projection engine is connected.

- Base scenarios are required, editable, and cannot be deleted or renamed; alternatives may be deleted only if not referenced by a plan. Income and expense editors prompt before abandoning dirty drafts. Expense baseline choices: one selected budget month annualized, twelve budget months for a selected year, or actual calendar-month average annualized, plus separate typed additional expenses. Blank end dates are open-ended. Baseline source extraction, exclusion of engine-calculated taxes, and projection evaluation remain engine work.

- All expense scenarios (Base and alternatives) can independently select budget month, budget year, historical average, or None. None adds no imported baseline; all expenses in that scenario are manually entered. When plan selection is implemented, warn about selecting multiple overlapping budget/history baselines to avoid double counting.

- Assumption scenarios follow Retirement.PWA/Pages/Advanced/Assumptions.razor: CPI-U, COLA, CBO CPI-U, AWI, CMS/IRMAA, medical inflation, traditional/taxable/Roth returns, IRMAA safety margin and RMD start age. Defaults use the first cached Troutfin inflation/return rows; source model defaults are CMS 6%, taxable offset -0.5 percentage points, Roth offset +0.5 percentage points, margin $1,000, RMD age 73. Store rates as decimals; display percentages. Explicit scenario overrides remain fixed until edited/reset. Projection must apply statutory RMD rules and translate absolute taxable/Roth returns to offsets if necessary; engine integration remains pending. New additional expense entries default to Once; income remains Annual.

- Assumptions use nullable overrides in all scenarios, including Base. New/unset values are blank and display the current application default; saved explicit values (including zero) remain unchanged. Reset to Defaults clears all overrides rather than persisting current reference values. When plan resolution is implemented, traverse selected scenarios in descending priority, accept the first non-null value per field, and apply application defaults only to unresolved fields. The editor displays application defaults, not a plan-specific effective value. Household and Strategies are candidates for the same scalar inheritance; Income, Expense and Assets & Liabilities rows are additive, with shared baseline/starting-balance rules to prevent duplication.

- Assumption inheritance refinement: alternative editors show the effective Base Economic Assumptions (Base's explicit values plus application defaults); Base itself shows application defaults. Blank inputs and explicit entries equal to the displayed Base/default are normalized to JSON null on save, in the UI and worker. An entry equal to Base therefore cannot act as an explicit priority override against another scenario. Existing stored explicit values are not automatically rewritten until the scenario is saved. The plan resolver still takes the first non-null value in priority order, with Base/application defaults as fallback.

- Strategy scenarios (v508): Base Strategies and alternatives use the existing DS9 scenario table, with independent nullable Roth and QCD groups. The first selected non-null group in priority order wins; explicit None disables a lower-priority strategy. Default both groups to None. Roth options mirror TroutFin's 13 strategy identifiers, intensity 0–200%, conditional IRMAA tier or Roth target percent; QCD mirrors its six patterns. Planned donations come from selected Expense Scenarios, not a duplicated giving amount. RMD-sized conversions must exclude the actual required distribution. Engine integration and plan resolution are still pending. Monte Carlo is deferred.

- v509: Strategy defaults are SmoothSpending (intensity 1.0) and PlannedOnly QCD; null base overrides resolve to those defaults, explicitly selected None remains a real override. Register strategy save/delete methods in the public bootstrap and service contract, refresh all consumers, and return to the scenario list after persistence. Engine integration remains pending.

- v510: Restore application strategy defaults to None for Roth and QCD (100% intensity when conversions are enabled). Null base groups resolve to None; explicit non-default settings remain intact. Keep the v509 save/delete and navigation fixes.
