import assert from "node:assert/strict";
import {actualSocialSecurity,actualIncomePeriod,aggregateActualIncome,remainingBudgetExpenses,remainingIncomeForecast} from "../../production-integration/mfp-actual-income.js";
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

const classes=new Map([["living","Living"],["medical","Medical"],["giving","Donations"],["tax","Income Taxes"],["ignored","Excluded"]]);
const budget=[{month:"2026-11",categoryId:"living",cents:600000},{month:"2026-11",categoryId:"medical",cents:10000},{month:"2026-11",categoryId:"giving",cents:20000},{month:"2026-11",categoryId:"tax",cents:200000},{month:"2026-11",categoryId:"ignored",cents:1000000},{month:"2026-12",categoryId:"living",cents:650000},{month:"2026-12",categoryId:"medical",cents:40000}];
const posted=[{categoryId:"living",cents:-50000},{categoryId:"medical",cents:-20000},{categoryId:"giving",cents:-5000}];
assert.deepEqual(remainingBudgetExpenses(budget,posted,classes,"2026-11",10000),{Living:12000,Medical:400,Donations:50});
const through="2026-12-15",ss={gross:53070,net:49500,medicare:3570},a={through,classifiedIncome:{"Social Security":53070,"Self-Employment":29452.5,"Roth Conversion":10000},socialSecurity:ss,taxOverrides:{taxableConversion:10000}};
const closed={classifiedIncome:{"Social Security":48647.5,"Self-Employment":29452.5,"Roth Conversion":10000}};
let f=remainingIncomeForecast(a,closed,{"2026-12":{"Social Security":4784,"Interest":150}});
assert.equal(f.extra["Social Security"],0);assert.equal(f.socialSecurity.gross,53070);assert.equal(f.classifiedIncome.Interest,150);assert.equal(f.taxOverrides.taxableConversion,10000);
const unpaid={...a,classifiedIncome:closed.classifiedIncome,socialSecurity:{gross:48647.5,net:45375,medicare:3272.5}};
f=remainingIncomeForecast(unpaid,closed,{"2026-12":{"Social Security":4422.5}});
assert.equal(f.socialSecurity.gross,53070);assert.equal(f.socialSecurity.net,49500);assert.equal(f.socialSecurity.medicare,3570);assert.equal(unpaid.socialSecurity.gross,48647.5);
console.log("Open-month budget, QCD, overspending, and remaining Social Security/income checks passed.");
