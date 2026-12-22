const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'..','production-integration');
const ctx=vm.createContext({window:{}});
for(const f of ['schedule-core.js','net-worth-report.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),ctx);
const core=ctx.MFPScheduleCore,report=ctx.window.MFPNetWorthReport;
const accounts=[{id:'cash',onBudget:1},{id:'ira',onBudget:0},{id:'credit',onBudget:1},{id:'closed',onBudget:0,closed:true}];
const asOf='2026-12-22',opening=10000000,inc='Category/__ImmediateIncome__',def='Category/__DeferredIncome__';
const scheduled=(date,amount_milliunits,props={})=>({account_id:'cash',category_id:inc,txn_date:date,regular_date:date,frequency:'Monthly',anchor_day:Number(date.slice(8)),amount_milliunits,include_forecast:1,...props});
const rows=[
 scheduled('2026-12-24',2000,{remaining:2}), // external income, two occurrences
 scheduled('2027-01-09',500,{account_id:'ira',category_id:def,frequency:'Once'}),
 scheduled('2027-01-02',1000,{account_id:'cash',target_account_id:'ira'}), // transfer not income
 scheduled('2027-01-05',-500,{account_id:'ira',target_account_id:'cash'}), // IRA draw not income
 scheduled('2027-01-06',-250,{account_id:'cash',target_account_id:'ira',category_id:'save'}), // budgeted transfer out not expense
 scheduled('2027-01-06',-300,{account_id:'cash',target_account_id:'credit'}), // card payment not expense
 scheduled('2027-01-08',10000,{paused:1}),
 scheduled('2027-01-08',10000,{include_forecast:0}),
 scheduled('2027-01-08',10000,{account_id:'closed'}),
 scheduled('2026-12-22',10000,{frequency:'Once'}), // as-of day not future
 scheduled('2027-02-10',300,{frequency:'Once',payload_json:JSON.stringify({splits:[{categoryId:inc,amount:400},{categoryId:'save',targetId:'ira',amount:-100}]})})
];
const budgets=[
 {month:'2026-12',categoryId:'living',cents:100000},
 {month:'2027-01',categoryId:'living',cents:100000},
 {month:'2027-01',categoryId:'save',cents:25000},
 {month:'2027-02',categoryId:'living',cents:50000},
 {month:'2027-02',categoryId:'save',cents:10000},
 {month:'2027-03',categoryId:'living',cents:0}, // stop at gap, not zero expenses
 {month:'2027-04',categoryId:'living',cents:40000}
];
const postings=[{month:'2026-12',categoryId:'living',cents:-60000},{month:'2027-01',categoryId:'living',cents:-20000}];
const booked=[{month:'2027-01',cents:-20000}]; // future ledger expense already posted, not counted twice
const result=core.netWorthForecast({asOf,opening,budgets,postings,booked,rows,accounts});
assert.equal(result.stoppedAt,'2027-03');
assert.equal(result.months.length,3);
assert.equal(result.months[0].remaining,40000);
assert.equal(result.months[0].income,200000);
assert.equal(result.months[0].balance,10160000);
assert.equal(result.months[1].income,250000);
assert.equal(result.months[1].remaining,80000);
assert.equal(result.months[1].bookedNet,-20000);
assert.equal(result.months[1].balance,10310000);
assert.equal(result.months[2].income,40000);
assert.equal(result.months[2].remaining,50000);
assert.equal(result.months[2].balance,10300000);
assert.equal(result.months[2].through,'2027-02-28');
const annual=report.projectionChartPoints(result,'year');
assert.equal(annual.size,2);
assert.equal(annual.get('p:2026').balance,10160000);
assert.equal(annual.get('p:2027').change,140000);
assert.equal(annual.get('p:2027').balance,10300000);
assert.equal(annual.get('p:2027').through,'2027-02-28');
assert.equal(report.projectionChartPoints(result,'month').size,3);
const empty=core.netWorthForecast({asOf,opening,budgets:[],postings,booked,rows,accounts});
assert.equal(empty.months.length,0);
const lastDay=core.netWorthForecast({asOf:'2026-12-31',opening,budgets,postings,booked,rows,accounts});
assert.equal(lastDay.months[0].month,'2027-01');
const overspent=core.netWorthForecast({asOf,opening,budgets:[{month:'2026-12',categoryId:'living',cents:100}],postings:[{month:'2026-12',categoryId:'living',cents:-200}],booked:[],rows:[],accounts});
assert.equal(overspent.months[0].remaining,0);
assert.equal(overspent.months[0].balance,opening);
console.log('Net worth projection tests passed: balance, transfers, splits, current-month remaining expenses, future postings, gaps, forecast flags and annual grouping.');

// Run the worker's real SQL against a minimal in-memory DS10-shaped ledger.
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(':memory:');
db.exec(`
 CREATE TABLE accounts(entity_id TEXT,on_budget INTEGER,hidden INTEGER,deleted INTEGER);
 CREATE TABLE transactions(entity_id TEXT,account_id TEXT,txn_date TEXT,amount_milliunits REAL,deleted INTEGER,target_account_id TEXT,category_id TEXT);
 CREATE TABLE categories(entity_id TEXT,group_id TEXT,name TEXT,deleted INTEGER);
 CREATE TABLE category_groups(entity_id TEXT,name TEXT);
 CREATE TABLE monthly_budgets(entity_id TEXT,month TEXT);
 CREATE TABLE monthly_allocations(monthly_budget_id TEXT,category_id TEXT,budgeted_milliunits REAL,overspending_handling TEXT);
 CREATE TABLE transaction_splits(entity_id TEXT,parent_transaction_id TEXT,category_id TEXT,amount_milliunits REAL);
 CREATE TABLE mfp_closed_accounts(account_id TEXT);
 CREATE TABLE scheduled_transactions(entity_id TEXT,account_id TEXT,category_id TEXT,txn_date TEXT,regular_date TEXT,frequency TEXT,anchor_day INTEGER,amount_milliunits REAL,include_forecast INTEGER,deleted INTEGER,paused INTEGER,payload_json TEXT,target_account_id TEXT);
 INSERT INTO accounts VALUES ('cash',1,0,0),('ira',0,0,0);
 INSERT INTO categories VALUES ('living','g','Living',0);
 INSERT INTO category_groups VALUES ('g','Expenses');
 INSERT INTO monthly_budgets VALUES ('dec','2026-12-01'),('jan','2027-01-01');
 INSERT INTO monthly_allocations VALUES ('dec','living',1000,'AffectsBuffer'),('jan','living',1000,'AffectsBuffer');
 INSERT INTO transactions VALUES ('opening','cash','2026-01-01',100000,0,NULL,NULL),('spent','cash','2026-12-10',-600,0,NULL,'living'),('future','cash','2027-01-10',-200,0,NULL,'living');
 INSERT INTO scheduled_transactions VALUES ('income','cash','Category/__ImmediateIncome__','2026-12-24','2026-12-24','Monthly',24,2000,1,0,0,'{}',NULL),('transfer','ira','Category/__ImmediateIncome__','2027-01-04','2027-01-04','Once',4,-500,1,0,0,'{}','cash');
`);
const schema=fs.readFileSync(path.join(root,'ynab-schema.js'),'utf8');
const sql3=JSON.parse(schema.match(/const SCHEMA3_SQL=("(?:[^"\\]|\\.)*");/)[1]);
const sql4=JSON.parse(schema.match(/const SCHEMA4_SQL=("(?:[^"\\]|\\.)*");/)[1]);
for(const stmt of sql3.split(';').filter(s=>s.includes('CREATE VIEW mfp_category_allocations AS')||s.includes('CREATE VIEW mfp_budget_lines AS')))db.exec(stmt);
for(const stmt of sql4.split(';').filter(s=>s.startsWith('CREATE TABLE IF NOT EXISTS mfp_split_transfers')||s.startsWith('DROP VIEW mfp_budget_lines')||s.startsWith('CREATE VIEW mfp_budget_lines AS')))db.exec(stmt);
const source=fs.readFileSync(path.join(root,'worker.js'),'utf8');
const worker=vm.createContext({native:true,nr:(sql,args=[])=>db.prepare(sql).all(...args),scheduleCore:{...core,today:()=>asOf},monthAt:(date,n)=>{const d=new Date(date+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,10);}});
vm.runInContext(source.slice(source.indexOf('function netWorthRange('),source.indexOf('function loadNetWorthActivity(')),worker);
const full={from:'2026-01-01',to:asOf,accountIds:['cash','ira'],includeForecast:true};
const integrated=worker.loadNetWorth(full).forecast;
assert.equal(integrated.opening,9940000);
assert.equal(integrated.months[0].balance,10100000);
assert.equal(integrated.months[1].balance,10200000);
assert.equal(integrated.stoppedAt,'2027-02');
assert.throws(()=>worker.loadNetWorth({...full,accountIds:['cash']}),/requires all accounts/);
assert.throws(()=>worker.loadNetWorth({...full,to:'2026-12-21'}),/through today/);
assert.equal(worker.loadNetWorth({...full,includeForecast:false}).forecast,null);
db.close();
console.log('Net worth worker SQL integration tests passed.');
