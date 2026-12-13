import assert from "node:assert/strict";
import {actualSocialSecurity,actualIncomePeriod,aggregateActualIncome} from "../../production-integration/mfp-actual-income.js";
const rows=[{"date":"2026-01-02","payeeKey":"group:1","displayPayee":"SSA","cents":10000},{"date":"2026-12-10","payeeKey":"group:1","displayPayee":"SSA","cents":20000},{"date":"2026-12-11","payeeKey":"payee:2","payee":"Business","cents":5000},{"date":"2025-12-31","payeeKey":"group:1","cents":990000},{"date":"2027-01-01","payeeKey":"group:1","cents":990000},{"date":"2026-12-12","payeeKey":"group:1","cents":990000}];
const types=["Social Security","Self-Employment","W2 Wages","Pension","Interest","Dividends","Capital Gains","Other Taxable","Traditional Distribution","Roth Conversion","Non-Taxable","Ignore"];
let period=actualIncomePeriod("2026-12-11",2026);assert.deepEqual(period,{year:2026,through:"2026-12-11",completed:true});
let g=aggregateActualIncome(rows,period,types,{"group:1":"Social Security"});assert.equal(g.incomeGroups.length,2);assert.equal(g.classifiedIncome["Social Security"],300);assert.equal(g.unclassifiedCount,1);assert.equal(g.unclassifiedIncome,50);
period=actualIncomePeriod("2027-01-01",2026);assert.equal(period.year,2026);assert.equal(period.through,"2026-12-31");assert.equal(actualIncomePeriod("2027-01-01",2026,false),null);
g=aggregateActualIncome(rows,period,types,{"group:1":"Social Security","payee:2":"Ignore"});assert.equal(g.unclassifiedCount,0);assert.equal(g.ignoredIncome,50);assert.equal(g.classifiedIncome["Social Security"],10200);
console.log("Actual-income grouping, year boundary, scope and exclusion checks passed.");

assert.deepEqual(actualSocialSecurity(53070,55414.8),{gross:55414.8,net:53070,medicare:2344.8,recorded:53070,explicitPremiums:0,grossOverride:true});
assert.deepEqual(actualSocialSecurity(55414.8,null,2344.8),{gross:55414.8,net:53070,medicare:2344.8,recorded:55414.8,explicitPremiums:2344.8,grossOverride:false});
assert.equal(actualSocialSecurity(55414.8,55414.8,2344.8).net,53070);
assert.equal(Math.round((81678.55+2024.31-53070-29452.5)*100)/100,1180.36);
assert.throws(()=>actualSocialSecurity(55414.8,53070),/Review recorded Social Security/);
