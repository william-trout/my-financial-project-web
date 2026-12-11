import assert from "node:assert/strict";
import {actualIncomePeriod,aggregateActualIncome} from "../../production-integration/mfp-actual-income.js";
const rows=[{"date":"2026-01-02","payeeKey":"group:1","displayPayee":"SSA","cents":10000},{"date":"2026-12-10","payeeKey":"group:1","displayPayee":"SSA","cents":20000},{"date":"2026-12-11","payeeKey":"payee:2","payee":"Business","cents":5000},{"date":"2025-12-31","payeeKey":"group:1","cents":990000},{"date":"2027-01-01","payeeKey":"group:1","cents":990000},{"date":"2026-12-12","payeeKey":"group:1","cents":990000}];
const types=["Social Security","Self-Employment","W2 Wages","Pension","Interest","Dividends","Capital Gains","Other Taxable","Traditional Distribution","Roth Conversion","Non-Taxable","Ignore"];
let period=actualIncomePeriod("2026-12-11",2026);assert.deepEqual(period,{year:2026,through:"2026-12-11",completed:true});
let g=aggregateActualIncome(rows,period,types,{"group:1":"Social Security"});assert.equal(g.incomeGroups.length,2);assert.equal(g.classifiedIncome["Social Security"],300);assert.equal(g.unclassifiedCount,1);assert.equal(g.unclassifiedIncome,50);
period=actualIncomePeriod("2027-01-01",2026);assert.equal(period.year,2026);assert.equal(period.through,"2026-12-31");assert.equal(actualIncomePeriod("2027-01-01",2026,false),null);
g=aggregateActualIncome(rows,period,types,{"group:1":"Social Security","payee:2":"Ignore"});assert.equal(g.unclassifiedCount,0);assert.equal(g.ignoredIncome,50);assert.equal(g.classifiedIncome["Social Security"],10200);
console.log("Actual-income grouping, year boundary, scope and exclusion checks passed.");
