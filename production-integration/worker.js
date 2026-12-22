import {verify,verifyLinks,verifyBudgetImage} from "./snapshot-integrity.js?v=20261212-560";
import {prepareInputs,monthAt,occurrences} from "./mfp-plan-engine.js?v=20261212-555";
import {actualIncomePeriod,aggregateActualIncome,retirementActuals,actualSocialSecurity,remainingBudgetExpenses,remainingIncomeForecast} from "./mfp-actual-income.js?v=20261221-610";
import {createDispatcher} from "./service-contract.js?v=20261211-534";
import "./empower-preview-core.js?v=20261209-414";
import "./schedule-core.js?v=20261222-622";

const CDN=new URL("../vendor/sqlite-wasm/",import.meta.url).href;
const SLOT=new URL(self.location.href).searchParams.get("slot"),CHECKOUT_MODE=["checkout","onedrive"].includes(SLOT);
const PATH=SLOT==="onedrive"?"/onedrive-checkout-budget.sqlite":CHECKOUT_MODE?"/integration-budget.sqlite":"/migration-budget.sqlite",SCHEMA=10,LOCK="mfp-opfs-production-integration-v1";
let sqlite,pool,native,adapter,revision=null,lockRelease;
const readerImages=new WeakMap();
const context=()=>null;
const occToken=r=>r?{revision:r}:null;
const conflict=()=>Object.assign(Error("Database changed since this form was opened. Reopen the record and retry."),{code:"MFP_OCC"});
const progress=stage=>postMessage({type:"progress",stage});
function bindArgs(args=[]){return args.map(v=>v===undefined?null:v);}
function execOptions(sql,args=[],extra={}){const bind=bindArgs(args);return bind.length?{sql,...extra,bind}:{sql,...extra};}
function bindStatement(st,args=[]){const bind=bindArgs(args);if(bind.length)st.bind(bind);return st;}
function compat(db){
 // The old domain routines use SQL.js's statement/result shapes. Only this small
 // adapter translates them. No SQL.js library, database image or memory clone.
 return {
  exec(sql,bind=[]){const values=[],columns=[];db.exec(execOptions(sql,bind,{rowMode:"array",resultRows:values,columnNames:columns}));return values.length?[{columns,values}]:[];},
  run(sql,bind=[]){db.exec(execOptions(sql,bind));return this;},
  prepare(sql){const st=db.prepare(sql);return {bind(args=[]){bindStatement(st,args);return this;},step(){return st.step();},getAsObject(){return st.get({});},free(){st.finalize();},run(args=[]){st.reset(true);bindStatement(st,args);while(st.step()){}return this;}};},
  // Domain read routines release logical handles; the persistent connection is
  // closed exclusively by the worker's lifecycle routines.
  close(){}
 };
}
function rows(db,sql,bind=[]){return db.exec(execOptions(sql,bind,{rowMode:"object",returnValue:"resultRows"}));}
function one(db,sql,bind=[]){return rows(db,sql,bind)[0];}
async function getBlockReader(){if(!adapter)return null;readerImages.set(adapter,occToken(revision));return adapter;}
async function captureConcurrency(){return occToken(revision);}
function closeDb(){if(native){native.close();native=null;adapter=null;revision=null;}}
async function init(){
 if(pool)return;
 if(!navigator.locks)throw Error("Exclusive Web Locks unavailable.");
 progress("Acquire exclusive migration database lock");
 await new Promise((resolve,reject)=>navigator.locks.request(LOCK,{ifAvailable:true},async lock=>{if(!lock){reject(Error("Migration database is open in another tab."));return;}await new Promise(r=>{lockRelease=r;resolve();});}).catch(reject));
 progress("Load official SQLite WASM");const mod=await import(CDN+"index.mjs");sqlite=await mod.default({locateFile:f=>CDN+f,print:()=>{},printErr:m=>postMessage({type:"log",message:String(m)})});
 progress("Initialize private OPFS pool");pool=await sqlite.installOpfsSAHPoolVfs({name:"mfp-opfs-production-integration-v1",directory:".mfp-opfs-production-integration-v1",initialCapacity:6,clearOnInit:false,preserveOnInitFailure:true});
}

const TRACKED=["transactions","transaction_splits","mfp_split_transfers","payees","mfp_transaction_notes","mfp_invalid_categories","monthly_budgets","monthly_allocations","categories","category_groups","mfp_category_order","accounts","mfp_closed_accounts","mfp_s6_account_order","mfp_import_configuration","mfp_s6_reconciliation_statement","mfp_payee_groups","mfp_payee_group_members","scheduled_transactions","mfp_scheduled_occurrences","mfp_planning_general","mfp_planning_scenarios","mfp_planning_plans","mfp_planning_plan_scenarios","mfp_planning_loan_terms","mfp_planning_debt_repayment","mfp_planning_retirement_accounts"];
const qi=n=>'"'+String(n).replaceAll('"','""')+'"';
const qs=n=>"'"+String(n).replaceAll("'","''")+"'";
function nx(sql,bind=[]){return native.exec(execOptions(sql,bind));}
function nr(sql,bind=[]){return rows(native,sql,bind);}
function no(sql,bind=[]){return one(native,sql,bind);}
function tx(fn){nx("BEGIN IMMEDIATE");try{const result=fn();nx("COMMIT");return result;}catch(e){try{nx("ROLLBACK");}catch{}throw e;}}
function mark(expr){return "INSERT OR IGNORE INTO mfp_s6_dirty_month SELECT COALESCE(date("+expr+",'start of month'),'!');";}
function markParent(expr){return "INSERT OR IGNORE INTO mfp_s6_dirty_month SELECT COALESCE(date(txn_date,'start of month'),'!') FROM transactions WHERE entity_id="+expr+";";}
function markLink(expr){return "INSERT OR IGNORE INTO mfp_s6_dirty_month SELECT COALESCE(date(t.txn_date,'start of month'),'!') FROM transactions t JOIN transaction_splits s ON s.parent_transaction_id=t.entity_id WHERE s.entity_id="+expr+";";}
function balanceDelta(side,sign){return "UPDATE mfp_s6_account_balance SET balance=balance"+sign+"CASE WHEN COALESCE("+side+".deleted,0)=0 THEN COALESCE("+side+".amount_milliunits,0) ELSE 0 END WHERE account_id="+side+".account_id;";}
function installSchema6(){
 const version=no("PRAGMA user_version").user_version;
 if(version===6||version===7||version===8||version===9||version===10){for(const t of ["mfp_s6_dirty_month","mfp_s6_account_balance","mfp_s6_history","mfp_s6_settings"])if(!no("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?",[t]))throw Error("Incomplete schema 6: "+t);return;}
 if(version!==5)throw Error("Only schema 5 can be upgraded to schema 6.");
 progress("Upgrade isolated budget copy to schema 6");
 tx(()=>{
 nx("CREATE TABLE IF NOT EXISTS mfp_transaction_notes(transaction_id TEXT PRIMARY KEY,notes TEXT NOT NULL DEFAULT ''); CREATE TABLE IF NOT EXISTS mfp_invalid_categories(transaction_id PRIMARY KEY,label TEXT NOT NULL); CREATE TABLE IF NOT EXISTS mfp_split_transfers(split_id TEXT PRIMARY KEY,counterpart_id TEXT NOT NULL,target_account_id TEXT NOT NULL);");
 nx("CREATE TABLE mfp_s6_dirty_month(month TEXT PRIMARY KEY) WITHOUT ROWID; CREATE TABLE mfp_s6_account_balance(account_id PRIMARY KEY,balance NUMERIC NOT NULL); CREATE TABLE mfp_s6_history(id INTEGER PRIMARY KEY,description TEXT NOT NULL,created TEXT NOT NULL,scope TEXT NOT NULL,changes_json TEXT NOT NULL,applied INTEGER NOT NULL CHECK(applied IN(0,1))); CREATE TABLE mfp_s6_settings(key TEXT PRIMARY KEY,value TEXT);");
 nx("INSERT INTO mfp_s6_account_balance SELECT a.entity_id,COALESCE(SUM(CASE WHEN COALESCE(t.deleted,0)=0 THEN t.amount_milliunits ELSE 0 END),0) FROM accounts a LEFT JOIN transactions t ON t.account_id=a.entity_id GROUP BY a.entity_id;");
 nx("CREATE INDEX IF NOT EXISTS mfp_s6_tx_month ON transactions(date(txn_date,'start of month')); CREATE INDEX IF NOT EXISTS mfp_s6_balance_category_month ON mfp_monthly_balances(category_id,month);");
 const changed=["account_id","target_account_id","category_id","amount_milliunits","txn_date","deleted"].map(c=>"OLD."+c+" IS NOT NEW."+c).join(" OR ");
 nx("CREATE TRIGGER mfp_s6_tx_insert AFTER INSERT ON transactions BEGIN "+mark("NEW.txn_date")+balanceDelta("NEW","+")+" END;");
 nx("CREATE TRIGGER mfp_s6_tx_delete AFTER DELETE ON transactions BEGIN "+mark("OLD.txn_date")+balanceDelta("OLD","-")+" END;");
 nx("CREATE TRIGGER mfp_s6_tx_update AFTER UPDATE ON transactions WHEN "+changed+" BEGIN "+mark("OLD.txn_date")+mark("NEW.txn_date")+balanceDelta("OLD","-")+balanceDelta("NEW","+")+" END;");
 for(const [table,field,marker] of [["transaction_splits","parent_transaction_id",markParent],["mfp_split_transfers","split_id",markLink]]){
  nx("CREATE TRIGGER mfp_s6_"+table+"_i AFTER INSERT ON "+table+" BEGIN "+marker("NEW."+field)+" END;");
  nx("CREATE TRIGGER mfp_s6_"+table+"_d BEFORE DELETE ON "+table+" BEGIN "+marker("OLD."+field)+" END;");
  nx("CREATE TRIGGER mfp_s6_"+table+"_u AFTER UPDATE ON "+table+" BEGIN "+marker("OLD."+field)+marker("NEW."+field)+" END;");
 }
 // Only the database schema is changed. Existing financial rows are preserved.
 if(no("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='schema_upgrade_history'")){
  const old=no("SELECT database_id FROM schema_upgrade_history WHERE schema_version=5");
  if(old)nx("INSERT INTO schema_upgrade_history VALUES (6,5,326,326,?,?,?,?,?)",[new Date().toISOString(),crypto.randomUUID(),old.database_id,"OPFS incremental budget maintenance and transaction row history","Atomic migration; independent budget verification available"]);
 }
 nx("PRAGMA user_version=6");
 });
}
function installSchema7(){
 const version=no("PRAGMA user_version").user_version;
 if(version===7||version===8||version===9||version===10){for(const table of ["mfp_payee_groups","mfp_payee_group_members"])if(!no("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?",[table]))throw Error("Incomplete schema 7: "+table);return;}
 if(version!==6)throw Error("Schema 6 required for payee upgrade.");
 progress("Upgrade budget to schema 7 — payee grouping tables only");
 tx(()=>{
  nx("CREATE TABLE mfp_payee_groups (id TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL CHECK(length(trim(name))>0),parent_id TEXT REFERENCES mfp_payee_groups(id)); CREATE UNIQUE INDEX mfp_payee_group_name ON mfp_payee_groups(COALESCE(parent_id,''),lower(trim(name))); CREATE TABLE mfp_payee_group_members (payee_id TEXT PRIMARY KEY NOT NULL,group_id TEXT NOT NULL REFERENCES mfp_payee_groups(id)); CREATE INDEX mfp_payee_group_members_group ON mfp_payee_group_members(group_id);");
  nx("UPDATE mfp_opfs_stage1_meta SET revision=? WHERE id=1",[crypto.randomUUID()]);
  nx("PRAGMA user_version=7");
 });
}
function installSchema8(){const version=no("PRAGMA user_version").user_version;if(version===8||version===9||version===10){for(const t of ["scheduled_transactions","mfp_scheduled_occurrences"])if(!no("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?",[t]))throw Error("Incomplete schema 8: "+t);return;}if(version!==7)throw Error("Schema 7 required for scheduled transactions.");progress("Upgrade budget to schema 8 — scheduled transactions only");tx(()=>{nx("CREATE TABLE scheduled_transactions(entity_id TEXT PRIMARY KEY NOT NULL,account_id TEXT NOT NULL,payee_id TEXT,category_id TEXT,target_account_id TEXT,amount_milliunits REAL NOT NULL,txn_date TEXT NOT NULL,regular_date TEXT NOT NULL,frequency TEXT NOT NULL,twice_a_month_start_day INTEGER NOT NULL DEFAULT 1,second_day INTEGER NOT NULL DEFAULT 15,anchor_day INTEGER NOT NULL,interval_count INTEGER NOT NULL DEFAULT 1,interval_unit TEXT NOT NULL DEFAULT 'months',end_date TEXT,remaining INTEGER,reminder_days INTEGER NOT NULL DEFAULT 7,estimate INTEGER NOT NULL DEFAULT 0,include_forecast INTEGER NOT NULL DEFAULT 1,match_enabled INTEGER NOT NULL DEFAULT 1,paused INTEGER NOT NULL DEFAULT 0,deleted INTEGER NOT NULL DEFAULT 0,memo TEXT,payload_json TEXT NOT NULL); CREATE INDEX mfp_schedule_due ON scheduled_transactions(deleted,paused,txn_date); CREATE TABLE mfp_scheduled_occurrences(entity_id TEXT PRIMARY KEY NOT NULL,schedule_id TEXT NOT NULL,due_date TEXT NOT NULL,action TEXT NOT NULL CHECK(action IN ('fulfilled','skipped')),transaction_id TEXT UNIQUE,recorded_at TEXT NOT NULL); CREATE INDEX mfp_occurrence_schedule ON mfp_scheduled_occurrences(schedule_id);");nx("UPDATE mfp_opfs_stage1_meta SET revision=? WHERE id=1",[crypto.randomUUID()]);nx("PRAGMA user_version=8");});}

const ACCOUNT_CLASSES=["Taxable","Traditional","Roth","Other Asset","Liability","Excluded"];
const CATEGORY_CLASSES=["Living","Medical","Medicare Withholding","Donations","Income Taxes","Employer Matching Contribution","W2 Wages","Self-Employment","Social Security","Pension","Interest","Dividends","Capital Gains","Other Taxable","Non-Taxable","Excluded"];
function checkedClass(value,allowed){if(value==null||value==="")return null;if(!allowed.includes(value))throw Error("Invalid planning classification.");return value;}
function defaultAccountClass(type){const k=String(type??"").toLowerCase().replace(/[\s_\-/&]+/g,"");if(["checking","savings","cash","paypal","merchantaccount","bank","bankaccount","cashbanking","moneymarket","moneymarketaccount"].includes(k))return "Taxable";if(["credit","creditcard","lineofcredit","revolvingcredit","heloc","mortgage","otherliability","liability","loan","installmentloan"].includes(k))return "Liability";if(["otherasset","asset"].includes(k))return "Other Asset";return null;}
function installSchema9(){
 const v=no("PRAGMA user_version").user_version;
 if(v===9||v===10){if(no("SELECT value FROM mfp_s6_settings WHERE key='planning-schema-revision'")?.value!=="1")throw Error("Outdated DS9 development database. Start with a fresh DS8 test copy.");const missingLoan=!no("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='mfp_planning_loan_terms'"),missingRepay=!no("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='mfp_planning_debt_repayment'");const missingRetirement=!no("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='mfp_planning_retirement_accounts'");if(missingLoan||missingRepay||missingRetirement)tx(()=>{if(missingRetirement)nx("CREATE TABLE mfp_planning_retirement_accounts(account_id TEXT PRIMARY KEY,owner TEXT NOT NULL CHECK(owner IN ('Self','Spouse')),retirement_type TEXT NOT NULL CHECK(retirement_type IN ('IRA','Employer Plan','Unspecified')))");if(missingLoan)nx("CREATE TABLE mfp_planning_loan_terms(account_id TEXT PRIMARY KEY,annual_rate REAL NOT NULL,term_months INTEGER NOT NULL)");if(missingRepay)nx("CREATE TABLE mfp_planning_debt_repayment(account_id TEXT PRIMARY KEY,mode TEXT NOT NULL CHECK(mode IN ('monthly','amortized','carry')),payment_account_id TEXT)");nx("UPDATE mfp_opfs_stage1_meta SET revision=? WHERE id=1",[crypto.randomUUID()]);});return;}
 if(v!==8)throw Error("Schema 8 required for planning upgrade.");
 progress("Upgrade budget to schema 9 — planning tables and classifications");
 tx(()=>{
  for(const table of ["accounts","categories","category_groups"])nx("ALTER TABLE "+table+" ADD COLUMN planning_class TEXT");
  // DS8 row-image history is not compatible with the additional columns.
  // User approved starting DS9 with empty undo/redo; financial rows remain.
  nx("DELETE FROM mfp_s6_history");
  nx("CREATE TABLE mfp_planning_general(id INTEGER PRIMARY KEY CHECK(id=1),settings_json TEXT NOT NULL); CREATE TABLE mfp_planning_scenarios(id TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('income','expense','assumptions','strategies','household','assets')),details_json TEXT NOT NULL); CREATE TABLE mfp_planning_plans(id TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL); CREATE TABLE mfp_planning_plan_scenarios(plan_id TEXT NOT NULL REFERENCES mfp_planning_plans(id),scenario_id TEXT NOT NULL REFERENCES mfp_planning_scenarios(id),position INTEGER NOT NULL,PRIMARY KEY(plan_id,scenario_id)); CREATE TABLE mfp_planning_reference_data(id TEXT PRIMARY KEY NOT NULL,payload_json TEXT NOT NULL,version TEXT NOT NULL,fetched_at TEXT NOT NULL); CREATE TABLE mfp_planning_loan_terms(account_id TEXT PRIMARY KEY,annual_rate REAL NOT NULL,term_months INTEGER NOT NULL); CREATE TABLE mfp_planning_debt_repayment(account_id TEXT PRIMARY KEY,mode TEXT NOT NULL CHECK(mode IN ('monthly','amortized','carry')),payment_account_id TEXT); CREATE TABLE mfp_planning_retirement_accounts(account_id TEXT PRIMARY KEY,owner TEXT NOT NULL CHECK(owner IN ('Self','Spouse')),retirement_type TEXT NOT NULL CHECK(retirement_type IN ('IRA','Employer Plan','Unspecified')));");
  nx("INSERT INTO mfp_s6_settings(key,value) VALUES('planning-schema-revision','1')");
  nx("UPDATE mfp_opfs_stage1_meta SET revision=? WHERE id=1",[crypto.randomUUID()]);
  nx("PRAGMA user_version=9");
 });
}
function backfillIncomeTypes(general,onlyYear=null){
 const saved=general?.actualIncomeGroups??{};
 const assign=(table,sql)=>{for(const row of nr(sql)){
  const year=Number(String(row.date).slice(0,4));if(onlyYear!==null&&year!==onlyYear)continue;
  const key=row.groupId!=null?"group:"+row.groupId:"payee:"+(row.payeeId??"");
  const type=saved[year]?.[key];
  if(ACTUAL_INCOME_TYPES.includes(type))nx("UPDATE "+table+" SET income_type=? WHERE entity_id=? AND income_type IS NULL",[type,row.id]);
 }};
 assign("transactions","SELECT t.entity_id id,t.txn_date date,CAST(t.payee_id AS TEXT) payeeId,m.group_id groupId FROM transactions t LEFT JOIN mfp_payee_group_members m ON m.payee_id=CAST(t.payee_id AS TEXT) WHERE COALESCE(t.deleted,0)=0 AND t.income_type IS NULL AND t.category_id IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__') AND NOT EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id)");
 assign("transaction_splits","SELECT s.entity_id id,t.txn_date date,CAST(t.payee_id AS TEXT) payeeId,m.group_id groupId FROM transaction_splits s JOIN transactions t ON t.entity_id=s.parent_transaction_id LEFT JOIN mfp_payee_group_members m ON m.payee_id=CAST(t.payee_id AS TEXT) WHERE COALESCE(t.deleted,0)=0 AND s.income_type IS NULL AND s.category_id IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__')");
}
function installSchema10(){
 const v=no("PRAGMA user_version").user_version;
 if(v===10){for(const table of ["transactions","transaction_splits"])if(!nr("PRAGMA table_info("+table+")").some(c=>c.name==="income_type"))throw Error("Incomplete DS10 income classification schema.");return;}
 if(v!==9)throw Error("Schema 9 required for income type upgrade.");
 progress("Upgrade budget to schema 10 — transaction and split income types");
 tx(()=>{
  const balances=()=>JSON.stringify(nr("SELECT account_id,COUNT(*) count,SUM(amount_milliunits) balance FROM transactions GROUP BY account_id ORDER BY account_id"));const before=balances(),counts=JSON.stringify(verify(native,false));
  for(const table of ["transactions","transaction_splits"])nx("ALTER TABLE "+table+" ADD COLUMN income_type TEXT");
  const row=no("SELECT settings_json FROM mfp_planning_general WHERE id=1");if(row)backfillIncomeTypes(JSON.parse(row.settings_json));
  nx("DELETE FROM mfp_s6_history");
  nx("UPDATE mfp_opfs_stage1_meta SET revision=? WHERE id=1",[crypto.randomUUID()]);
  nx("PRAGMA user_version=10");
  if(before!==balances()||counts!==JSON.stringify(verify(native,false)))throw Error("DS10 migration changed financial rows; rolled back.");
 });
}
function checkedIncomeType(category,value,required=false){
 if(!window.TransactionLookups.incomeCode(category))return null;
 if(value==null||value===""){if(required)throw Error("Choose an Income Type.");return null;}
 if(!ACTUAL_INCOME_TYPES.includes(value))throw Error("Invalid Income Type.");
 return value;
}

function loadPlanningReference(){
 if(!native)throw Error("Load a budget first.");
 const manifest=no("SELECT payload_json,version,fetched_at FROM mfp_planning_reference_data WHERE id='manifest.json'");
 if(!manifest)return null;
 const m=JSON.parse(manifest.payload_json),files=nr("SELECT id,payload_json FROM mfp_planning_reference_data WHERE id<>'manifest.json' AND version=?",[manifest.version]);
 if(!Array.isArray(m.files)||m.files.length!==files.length||m.files.some(f=>!files.some(r=>r.id===f.path)))return null;
 return {manifest:m,fetchedAt:manifest.fetched_at,files:Object.fromEntries(files.map(r=>[r.id,JSON.parse(r.payload_json)]))};
}
function savePlanningReference(snapshot,checkoutId){
 assertCheckout(checkoutId);
 const m=snapshot?.manifest,files=snapshot?.files;
 if(!m||m.formatVersion!==1||typeof m.version!=="string"||!Array.isArray(m.files)||!Array.isArray(files)||files.length!==m.files.length||files.length>100||new Set(files.map(f=>f.id)).size!==files.length||m.files.some(f=>!files.some(r=>r.id===f.path))||files.some(f=>! /^(Government|Inputs|Strategy)\/[A-Za-z0-9_-]+\.json$/.test(f.id)||!f.payload||typeof f.payload!=="object"))throw Error("Invalid reference snapshot.");
 const existing=loadPlanningReference();
 if(existing&&JSON.stringify(existing.manifest)===JSON.stringify(m))return existing;
 const next=crypto.randomUUID(),fetchedAt=new Date().toISOString();
 tx(()=>{
  nx("DELETE FROM mfp_planning_reference_data");
  nx("INSERT INTO mfp_planning_reference_data(id,payload_json,version,fetched_at) VALUES(?,?,?,?)",["manifest.json",JSON.stringify(m),m.version,fetchedAt]);
  for(const f of files)nx("INSERT INTO mfp_planning_reference_data(id,payload_json,version,fetched_at) VALUES(?,?,?,?)",[f.id,JSON.stringify(f.payload),m.version,fetchedAt]);
  nx("UPDATE mfp_opfs_stage1_meta SET revision=? WHERE id=1",[next]);
 });
 revision=next;readerImages.set(adapter,occToken(revision));
 return loadPlanningReference();
}
function loadPlanning(){
 if(!native)throw Error("Load a budget first.");
 const row=no("SELECT settings_json FROM mfp_planning_general WHERE id=1"),general=row?JSON.parse(row.settings_json):null;
 return {retirementAccounts:nr("SELECT CAST(a.entity_id AS TEXT) id,a.name,a.planning_class cls,r.owner,r.retirement_type type FROM accounts a JOIN mfp_planning_retirement_accounts r ON r.account_id=CAST(a.entity_id AS TEXT) WHERE COALESCE(a.deleted,0)=0 AND COALESCE(a.hidden,0)=0 AND NOT EXISTS(SELECT 1 FROM mfp_closed_accounts x WHERE x.account_id=CAST(a.entity_id AS TEXT)) AND a.planning_class IN ('Traditional','Roth')"),general,householdReady:!!(general?.birthDate&&general?.maritalStatus&&general?.filingStatus&&general?.state&&general?.socialSecurity),scenarios:nr("SELECT id,name,kind,details_json FROM mfp_planning_scenarios ORDER BY rowid").map(({details_json,...s})=>({...s,details:JSON.parse(details_json)})),plans:nr("SELECT id,name FROM mfp_planning_plans ORDER BY rowid").map(p=>({...p,useHistoricalActuals:general?.actualIncomePlanOptions?.[p.id]!==false,scenarioIds:nr("SELECT scenario_id FROM mfp_planning_plan_scenarios WHERE plan_id=? ORDER BY position",[p.id]).map(x=>x.scenario_id)})),_occ:occToken(revision)};
}
function ensurePlanningBase(v){
  const specs=[["household","Base Household",{overrides:{}}],["assets","Base Assets & Liabilities",{rows:[]}],["income","Base Income Scenario",{rows:[],reviewed:false,socialSecurity:v.socialSecurity??null}],["expense","Base Expense Scenario",{source:"budgetMonth",rows:[]}],["assumptions","Base Economic Assumptions",{source:"troutfin",overrides:{}}],["strategies","Base Strategies",{overrides:{roth:null,qcd:null}}]];
  let createdPlan=false;let plan=no("SELECT id,name FROM mfp_planning_plans WHERE name IN ('My Financial Plan','Base Plan') ORDER BY rowid LIMIT 1");
  if(!plan){createdPlan=true;plan={id:crypto.randomUUID(),name:"Base Plan"};nx("INSERT INTO mfp_planning_plans(id,name) VALUES(?,?)",[plan.id,plan.name]);}
  if(plan){
   if(plan.name==="My Financial Plan")nx("UPDATE mfp_planning_plans SET name='Base Plan' WHERE id=?",[plan.id]);
   const legacy={income:"Default Income",expense:"Default Expenses",assumptions:"Default Economic Assumptions",strategies:"Default Strategies",household:"Default Household",assets:"Default Assets & Liabilities"};
   for(const [kind,name,details] of specs){
    let row=no("SELECT id,name,details_json FROM mfp_planning_scenarios WHERE kind=? AND name IN (?,?,?) ORDER BY rowid LIMIT 1",[kind,name,legacy[kind]??name,kind==="income"?"Base Income":kind==="expense"?"Base Expenses":kind==="assumptions"?"Base Assumption Scenario":name]);
    const createdScenario=!row;if(!row){row={id:crypto.randomUUID(),name,details_json:JSON.stringify(details)};nx("INSERT INTO mfp_planning_scenarios(id,name,kind,details_json) VALUES(?,?,?,?)",[row.id,name,kind,row.details_json]);}
    else if(row.name!==name)nx("UPDATE mfp_planning_scenarios SET name=? WHERE id=?",[name,row.id]);
    if(kind==="income"&&v.socialSecurity){const prior=JSON.parse(row.details_json);prior.socialSecurity=v.socialSecurity;nx("UPDATE mfp_planning_scenarios SET details_json=? WHERE id=?",[JSON.stringify(prior),row.id]);}
    if((createdPlan||createdScenario||kind==="household")&&!no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE plan_id=? AND scenario_id=?",[plan.id,row.id]))nx("INSERT INTO mfp_planning_plan_scenarios(plan_id,scenario_id,position) VALUES(?,?,?)",[plan.id,row.id,no("SELECT COALESCE(MAX(position),-1)+1 AS n FROM mfp_planning_plan_scenarios WHERE plan_id=?",[plan.id]).n]);
   }
  }
}
function savePlanningGeneral(input,baseline){
 if(input?.initializeOnly===true)return commitWorkingCopy(()=>{nx("INSERT OR IGNORE INTO mfp_planning_general(id,settings_json) VALUES(1,'{}')");ensurePlanningBase(JSON.parse(no("SELECT settings_json FROM mfp_planning_general WHERE id=1").settings_json));},"Initialize planning workspace",null,null,true,{kind:"catalog",baseline});
 const v={};const today=new Date().toISOString().slice(0,10);
 function date(key,required){const x=String(input[key]??"");if(!x&&!required)return null;if(!realDate(x)||x>today)throw Error("Enter a valid "+key+".");return x;}
 function integer(key,min,max,required){const x=input[key];if((x==null||x==="")&&!required)return null;const n=Number(x);if(x==null||x===""||!Number.isInteger(n)||n<min||n>max)throw Error("Invalid "+key+".");return n;}
 function earnings(key){const x=input[key];if(x==null||x==="")return null;const n=Number(x);if(!Number.isFinite(n)||n<0)throw Error("Invalid annual earnings.");return n;}
 v.birthDate=date("birthDate",true);v.maritalStatus=String(input.maritalStatus??"");if(!["Single","Married","Divorced","Widowed"].includes(v.maritalStatus))throw Error("Choose marital status.");
 v.filingStatus=String(input.filingStatus??"");if(!["Single","Married Filing Jointly","Married Filing Separately","Head of Household","Qualifying Surviving Spouse"].includes(v.filingStatus))throw Error("Choose filing status.");
 v.state=String(input.state??"");if(!/^(AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)$/.test(v.state))throw Error("Choose state of residence.");
 v.retired=input.retired===true;v.retirementAge=integer("retirementAge",18,100,!v.retired);v.completedActionYear=Object.hasOwn(input,"completedActionYear")?integer("completedActionYear",1900,Number(today.slice(0,4)),false):2026;
 // Projection horizon is a run option, not household data. Preserve any legacy preferences until plan-run maintenance is implemented.
 const priorGeneralRow=no("SELECT settings_json FROM mfp_planning_general WHERE id=1");
 if(priorGeneralRow){const priorGeneral=JSON.parse(priorGeneralRow.settings_json);for(const key of ["startDate","endAge","actualIncomeTypes","actualTaxOverrides","actualIncomeGroups","actualIncomePlanOptions"])if(priorGeneral[key]!=null)v[key]=priorGeneral[key];}
 v.historicalMagi={};for(const [key,value] of Object.entries(input.historicalMagi??(priorGeneralRow?JSON.parse(priorGeneralRow.settings_json).historicalMagi??{}:{}))){const year=Number(key);if(!Number.isInteger(year)||year<1900||year>Number(today.slice(0,4)))throw Error("Invalid historical MAGI year.");if(value==null||value==="")continue;const amount=Number(value);if(!Number.isFinite(amount))throw Error("Invalid historical MAGI.");v.historicalMagi[year]=Math.round(amount*100)/100;}
 v.annualEarnings=earnings("annualEarnings");v.earningsYear=integer("earningsYear",1900,Number(today.slice(0,4)),v.annualEarnings!==null);
 const married=v.maritalStatus==="Married";v.spouseBirthDate=date("spouseBirthDate",married);v.spouseRetired=input.spouseRetired===true;v.spouseRetirementAge=integer("spouseRetirementAge",18,100,married&&!v.spouseRetired);v.spouseAnnualEarnings=earnings("spouseAnnualEarnings");v.spouseEarningsYear=integer("spouseEarningsYear",1900,Number(today.slice(0,4)),v.spouseAnnualEarnings!==null);
 if(!married){v.spouseBirthDate=null;v.spouseRetired=false;v.spouseRetirementAge=null;v.spouseAnnualEarnings=null;v.spouseEarningsYear=null;}

 v.acaYear=integer("acaYear",1900,2100,false);for(const key of ["acaPremium","spouseAcaPremium"]){const amount=input[key];v[key]=amount==null||amount===""?null:Number(amount);if(v[key]!=null&&(!Number.isFinite(v[key])||v[key]<0||v[key]>1000000))throw Error("Invalid annual ACA benchmark premium.");}if((v.acaPremium>0||v.spouseAcaPremium>0)&&v.acaYear==null)throw Error("Enter ACA benchmark year.");if(!married)v.spouseAcaPremium=null;
 const ss=input.socialSecurity;
 if(!ss||!["receiving","known","estimate","none"].includes(ss.mode))throw Error("Choose a Social Security income option.");
 function benefit(person){if(!person||!["receiving","known","none"].includes(person.mode))throw Error("Choose a benefit status.");if(person.mode==="none")return {mode:"none"};const amount=Number(person.monthly);if(person.monthly==null||person.monthly===""||!Number.isFinite(amount)||amount<0)throw Error("Enter the gross monthly Social Security benefit.");const d=person.mode==="known"?String(person.beginDate??""):null;if(d&&!realDate(d)||person.mode==="known"&&!d)throw Error("Enter the benefit start date.");return {mode:person.mode,monthly:amount,beginDate:d,cola:true};}
 if(ss.mode==="estimate"){
  const selected=ss.selection;
  if(!selected||!Array.isArray(selected.cumulativeByYear)||!selected.cumulativeByYear.length||selected.cumulativeByYear.some(r=>!Number.isInteger(r.year)||!Number.isFinite(r.primaryIncome)||!Number.isFinite(r.spouseIncome)||r.primaryIncome<0||r.spouseIncome<0))throw Error("Run the Social Security calculator and select an alternative.");
  if(ss.inputs?.birthDate!==v.birthDate||ss.inputs?.filingStatus!==v.maritalStatus||married&&ss.inputs?.spouseBirthDate!==v.spouseBirthDate)throw Error("Household settings changed; recalculate Social Security.");
  v.annualEarnings=Number(ss.inputs.annualEarnings);v.earningsYear=Number(ss.inputs.earningsYear);
  if(married){v.spouseAnnualEarnings=Number(ss.inputs.spouseAnnualEarnings);v.spouseEarningsYear=Number(ss.inputs.spouseEarningsYear);}
  if(!Number.isFinite(v.annualEarnings)||v.annualEarnings<0||!Number.isInteger(v.earningsYear)||v.earningsYear<1900||v.earningsYear>Number(today.slice(0,4))||married&&(!Number.isFinite(v.spouseAnnualEarnings)||v.spouseAnnualEarnings<0||!Number.isInteger(v.spouseEarningsYear)||v.spouseEarningsYear<1900||v.spouseEarningsYear>Number(today.slice(0,4))))throw Error("Invalid estimator earnings.");
  v.socialSecurity={mode:"estimate",inputs:ss.inputs,selection:selected,reference:ss.reference,cola:true};
 }else{
  v.socialSecurity={mode:ss.mode,primary:benefit({...ss.primary,mode:ss.mode}),spouse:married?benefit(ss.spouse):null};
 }
 return commitWorkingCopy(()=>{
  nx("INSERT INTO mfp_planning_general(id,settings_json) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET settings_json=excluded.settings_json",[JSON.stringify(v)]);
  ensurePlanningBase(v);
  const household=no("SELECT id,details_json FROM mfp_planning_scenarios WHERE kind='household' AND name='Base Household'");if(household){const details=JSON.parse(household.details_json);details.overrides={};details.reviewed=true;nx("UPDATE mfp_planning_scenarios SET details_json=? WHERE id=?",[JSON.stringify(details),household.id]);}
 },"Save planning general settings",null,null,true,{kind:"catalog",baseline});
}
const ACTUAL_INCOME_TYPES=["Social Security","Self-Employment","W2 Wages","Pension","Interest","Dividends","Capital Gains","Other Taxable","Traditional Distribution","Roth Conversion","Non-Taxable","Ignore"];
function historicalMagiPeriod(asOf,year){if(!realDate(asOf)||!Number.isInteger(year)||year<1900||year>Number(asOf.slice(0,4)))throw Error("Invalid historical MAGI year.");return {year,through:year===Number(asOf.slice(0,4))?asOf:year+"-12-31",completed:true};}
async function saveActualIncomeTypes(input,baseline){
 const data=loadPlanning(),plan=data.plans.find(p=>p.id===input?.planId),general=data.general;
 if(!plan||!general||!realDate(input?.asOf))throw Error("Open a saved Plan first.");
 const completedYear=Object.hasOwn(general,"completedActionYear")?general.completedActionYear:2026;
 const period=historicalMagiPeriod(input.asOf,input.year);
 if(!period||input.year!==period.year)throw Error("The Plan does not use actuals for that year.");
 const entries=input.entries;if(!Array.isArray(entries)||entries.length>10000)throw Error("Invalid income classifications.");
 const existing=new Map(Object.entries(general.actualIncomeGroups?.[period.year]??{}));
 for(const item of entries){if(!item||typeof item.key!=="string"||!(/^(?:group|payee):/.test(item.key))||item.key.length>1000||!["",...ACTUAL_INCOME_TYPES].includes(item.type))throw Error("Invalid income classification.");if(item.type)existing.set(item.key,item.type);else existing.delete(item.key);}
 general.actualIncomeGroups={...general.actualIncomeGroups,[period.year]:Object.fromEntries(existing)};
 const overrides={};for(const k of ["grossSocialSecurity","taxableTraditional","taxableConversion","deductibleTraditionalIra"]){const n=input.overrides?.[k];if(n!=null&&(!Number.isFinite(n)||n<0))throw Error("Enter a nonnegative actual amount.");overrides[k]=n??null;}general.actualTaxOverrides={...general.actualTaxOverrides,[period.year]:overrides};
 let tax=null;
 if(input.calculateMagi===true){
  if(!baseline||baseline.revision!==revision)throw conflict();
  const {calculateHistoricalMagi}=await import("./mfp-retirement-adapter.js?v=20261215-606");
  if(baseline.revision!==revision)throw conflict();
  const inputActual=incomeForMagi(data,plan,period,Object.fromEntries(existing));tax={...calculateHistoricalMagi(inputActual,general,planningAssumptionDefaults(),loadPlanningReference()),projected:!!inputActual.projected};
  if(!Number.isFinite(tax?.magi))throw Error("MAGI calculation did not return a valid amount.");
  general.historicalMagi={...general.historicalMagi,[period.year]:Math.round(tax.magi*100)/100};
 }
 const committed=commitWorkingCopy(()=>{nx("UPDATE mfp_planning_general SET settings_json=? WHERE id=1",[JSON.stringify(general)]);backfillIncomeTypes(general,period.year);},"Classify "+period.year+" actual income"+(tax?" and calculate MAGI":""),null,null,true,{kind:"catalog",baseline});
 return {...committed,tax,_occ:occToken(revision)};
}
const PLANNING_INCOME_TYPES=["Social Security","W2 Wages","Self-Employment","Pension","Interest","Dividends","Capital Gains","Other Taxable","Non-Taxable","Traditional IRA Contribution","Nondeductible IRA Contribution","Roth IRA Contribution","Traditional 401(k) Contribution","Roth 401(k) Contribution","Employer Matching Contribution","Income Tax Withholding"];
function saveIncomeScenario(input,baseline){
 const name=String(input?.name??"").trim(),base=!!input?.base,id=input?.id?String(input.id):crypto.randomUUID();
 if(!name||name.length>120)throw Error("Enter a scenario name (1–120 characters).");
 const generalRow=no("SELECT settings_json FROM mfp_planning_general WHERE id=1");if(!generalRow)throw Error("Complete General Settings first.");
 const existing=no("SELECT id,name,kind,details_json FROM mfp_planning_scenarios WHERE id=?",[id]);
 const baseNames=["Base Income Scenario","Base Income","Default Income"],existingBase=existing&&baseNames.includes(existing.name);
 if(input.id&&(!existing||existing.kind!=="income"))throw Error("Income scenario not found.");
 if(existing&&base!==!!existingBase||base&&name!==baseNames[0]||!base&&baseNames.some(x=>x.toLowerCase()===name.toLowerCase()))throw Error("The Base Income Scenario name is reserved.");
 if(base&&!existing&&no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='income' AND name IN (?,?,?)",baseNames))throw Error("Base Income Scenario already exists.");
 if(no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='income' AND lower(name)=lower(?) AND id<>?",[name,id]))throw Error("An income scenario with that name already exists.");
 const rows=input.details?.rows;if(!Array.isArray(rows)||rows.length>1000)throw Error("Invalid income sources.");
 const clean=rows.map(r=>{const description=String(r.description??"").trim(),incomeType=String(r.incomeType??""),amount=Number(r.amount),frequency=String(r.frequency),startDate=String(r.startDate??""),endDate=r.endDate?String(r.endDate):null;if(!description||description.length>500||!PLANNING_INCOME_TYPES.includes(incomeType)||!Number.isFinite(amount)||amount<0||!["Monthly","Quarterly","Annual","Once"].includes(frequency)||!realDate(startDate)||endDate&&(!realDate(endDate)||endDate<startDate))throw Error("Enter a valid description, income type, gross amount, frequency and date range for every income source.");const accountId=incomeType.endsWith("Contribution")?String(r.accountId??""):null;if(accountId!==null){const match=loadPlanning().retirementAccounts.find(a=>a.id===accountId),cls=incomeType.startsWith("Roth")?"Roth":"Traditional",type=incomeType.includes("401(k)")||incomeType.startsWith("Employer")?"Employer Plan":"IRA";if(!match||match.cls!==cls||match.type!==type)throw Error("Choose a matching retirement destination for "+description);}return {description,incomeType,amount:Math.round(amount*100)/100,frequency,startDate,endDate,accountId};});
 const requested=input.details?.scheduledIncomeTypes??[];if(!Array.isArray(requested)||requested.some(t=>!globalThis.MFPScheduleCore.projectedTypes.includes(t)))throw Error("Invalid scheduled income types.");
 const details={...(existing?JSON.parse(existing.details_json):{}),rows:clean,scheduledIncomeTypes:[...new Set(requested)],reviewed:true,socialSecurity:JSON.parse(generalRow.settings_json).socialSecurity};
 const result=commitWorkingCopy(()=>{
  nx("INSERT INTO mfp_planning_scenarios(id,name,kind,details_json) VALUES(?,?,'income',?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,details_json=excluded.details_json",[id,name,JSON.stringify(details)]);
  if(base){const plan=no("SELECT id FROM mfp_planning_plans WHERE name IN ('Base Plan','My Financial Plan') ORDER BY rowid LIMIT 1");if(plan&&!no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE plan_id=? AND scenario_id=?",[plan.id,id]))nx("INSERT INTO mfp_planning_plan_scenarios(plan_id,scenario_id,position) VALUES(?,?,?)",[plan.id,id,no("SELECT COALESCE(MAX(position),-1)+1 AS n FROM mfp_planning_plan_scenarios WHERE plan_id=?",[plan.id]).n]);}
 },"Save income scenario",null,null,true,{kind:"catalog",baseline});return {...result,scenarioId:id};
}
function deleteIncomeScenario(id,baseline,currentPlanId=null){
 return commitWorkingCopy(()=>{
  const row=no("SELECT id,name,kind FROM mfp_planning_scenarios WHERE id=?",[id]);
  if(!row||row.kind!=="income")throw Error("Income scenario not found.");
  if(["Base Income Scenario","Base Income","Default Income"].includes(row.name))throw Error("The Base Income Scenario cannot be deleted.");
  if(no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE scenario_id=? LIMIT 1",[id]))throw Error("This scenario is used by a Plan. Remove it from every Plan and save before deleting.");
  nx("DELETE FROM mfp_planning_scenarios WHERE id=?",[id]);
 },"Delete income scenario",null,null,true,{kind:"catalog",baseline});
}
const PLANNING_EXPENSE_TYPES=["Living","Medical","Donations"];
function saveExpenseScenario(input,baseline){
 const name=String(input?.name??"").trim(),base=!!input?.base,id=input?.id?String(input.id):crypto.randomUUID();
 if(!name||name.length>120)throw Error("Enter a scenario name (1–120 characters).");
 if(!no("SELECT 1 AS ok FROM mfp_planning_general WHERE id=1"))throw Error("Complete General Settings first.");
 const existing=no("SELECT id,name,kind,details_json FROM mfp_planning_scenarios WHERE id=?",[id]);
 const baseNames=["Base Expense Scenario","Base Expenses","Default Expenses"],existingBase=existing&&baseNames.includes(existing.name);
 if(input.id&&(!existing||existing.kind!=="expense"))throw Error("Expense scenario not found.");
 if(existing&&base!==!!existingBase||base&&name!==baseNames[0]||!base&&baseNames.some(x=>x.toLowerCase()===name.toLowerCase()))throw Error("The Base Expense Scenario name is reserved.");
 if(base&&!existing&&no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='expense' AND name IN (?,?,?)",baseNames))throw Error("Base Expense Scenario already exists.");
 if(no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='expense' AND lower(name)=lower(?) AND id<>?",[name,id]))throw Error("An expense scenario with that name already exists.");
 const d=input.details||{},source=String(d.source),budgetMonth=String(d.budgetMonth||""),budgetYear=Number(d.budgetYear),historyStart=String(d.historyStart||""),historyMonths=Number(d.historyMonths);
 if(!["budgetMonth","budgetYear","history","none"].includes(source))throw Error("Choose an expense baseline.");
 if(source==="budgetMonth"&&(!/^\d{4}-\d{2}$/.test(budgetMonth)||!realDate(budgetMonth+"-01")))throw Error("Choose a valid budget month.");
 if(source==="budgetYear"&&(!Number.isInteger(budgetYear)||budgetYear<1900||budgetYear>2200))throw Error("Enter a valid budget year.");
 if(source==="history"&&(!realDate(historyStart)||!historyStart.endsWith("-01")||!Number.isInteger(historyMonths)||historyMonths<1||historyMonths>1200))throw Error("Choose a valid historical starting month and number of months.");
 if(!Array.isArray(d.rows)||d.rows.length>1000)throw Error("Invalid additional expenses.");
 const clean=d.rows.map(r=>{const description=String(r.description??"").trim(),expenseType=String(r.expenseType??""),amount=Number(r.amount),frequency=String(r.frequency),startDate=String(r.startDate??""),endDate=r.endDate?String(r.endDate):null;if(!description||description.length>500||!PLANNING_EXPENSE_TYPES.includes(expenseType)||!Number.isFinite(amount)||amount<0||!["Monthly","Quarterly","Annual","Once"].includes(frequency)||!realDate(startDate)||endDate&&(!realDate(endDate)||endDate<startDate))throw Error("Enter a valid description, expense type, amount, frequency and date range for each expense.");return {description,expenseType,amount:Math.round(amount*100)/100,frequency,startDate,endDate};});
 const details={...(existing?JSON.parse(existing.details_json):{}),source,budgetMonth:source==="none"?null:budgetMonth,budgetYear:source==="none"?null:budgetYear,historyStart:source==="none"?null:historyStart,historyMonths:source==="none"?null:historyMonths,rows:clean,reviewed:true};
 const result=commitWorkingCopy(()=>{
  nx("INSERT INTO mfp_planning_scenarios(id,name,kind,details_json) VALUES(?,?,'expense',?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,details_json=excluded.details_json",[id,name,JSON.stringify(details)]);
  if(base){const plan=no("SELECT id FROM mfp_planning_plans WHERE name IN ('Base Plan','My Financial Plan') ORDER BY rowid LIMIT 1");if(plan&&!no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE plan_id=? AND scenario_id=?",[plan.id,id]))nx("INSERT INTO mfp_planning_plan_scenarios(plan_id,scenario_id,position) VALUES(?,?,?)",[plan.id,id,no("SELECT COALESCE(MAX(position),-1)+1 AS n FROM mfp_planning_plan_scenarios WHERE plan_id=?",[plan.id]).n]);}
 },"Save expense scenario",null,null,true,{kind:"catalog",baseline});return {...result,scenarioId:id};
}
function deleteExpenseScenario(id,baseline,currentPlanId=null){
 return commitWorkingCopy(()=>{
  const row=no("SELECT id,name,kind FROM mfp_planning_scenarios WHERE id=?",[id]);
  if(!row||row.kind!=="expense")throw Error("Expense scenario not found.");
  if(["Base Expense Scenario","Base Expenses","Default Expenses"].includes(row.name))throw Error("The Base Expense Scenario cannot be deleted.");
  if(no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE scenario_id=? LIMIT 1",[id]))throw Error("This scenario is used by a Plan. Remove it from every Plan and save before deleting.");
  nx("DELETE FROM mfp_planning_scenarios WHERE id=?",[id]);
 },"Delete expense scenario",null,null,true,{kind:"catalog",baseline});
}
const PLANNING_ASSUMPTION_RATES=["CpiU","Cola","CboCpiU","AWI","CMS_Rate","Medical","ExpectedReturn","TaxableReturnsRate","RothReturnsRate"];
function planningAssumptionDefaults(){
 const files=loadPlanningReference()?.files||{},infl=files["Inputs/InflationTable.json"]?.[0]||{},returns=files["Inputs/ReturnCurve.json"]?.[0]||{};
 const val=(v,fallback)=>Number.isFinite(v)?v:fallback,r=val(returns.ExpectedReturn,.04);
 return {CpiU:val(infl.CpiU,.024),Cola:val(infl.Cola,.026),CboCpiU:val(infl.CboCpiU,.025),AWI:val(infl.AWI,.035),CMS_Rate:.06,Medical:val(infl.Medical,.05),ExpectedReturn:r,TaxableReturnsRate:r-.005,RothReturnsRate:r+.005,IrmaaSafetyMargin:1000,RmdStartAge:73};
}
function saveAssumptionScenario(input,baseline){
 const name=String(input?.name??"").trim(),base=!!input?.base,id=input?.id?String(input.id):crypto.randomUUID();
 if(!name||name.length>120)throw Error("Enter a scenario name (1–120 characters).");
 if(!no("SELECT 1 AS ok FROM mfp_planning_general WHERE id=1"))throw Error("Complete General Settings first.");
 const existing=no("SELECT id,name,kind,details_json FROM mfp_planning_scenarios WHERE id=?",[id]);
 const baseNames=["Base Economic Assumptions","Default Economic Assumptions","Base Assumption Scenario"],existingBase=existing&&baseNames.includes(existing.name);
 if(input.id&&(!existing||existing.kind!=="assumptions"))throw Error("Assumption scenario not found.");
 if(existing&&base!==!!existingBase||base&&name!==baseNames[0]||!base&&baseNames.some(x=>x.toLowerCase()===name.toLowerCase()))throw Error("The Base Economic Assumptions name is reserved.");
 if(base&&!existing&&no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='assumptions' AND name IN (?,?,?)",baseNames))throw Error("Base Economic Assumptions already exists.");
 if(no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='assumptions' AND lower(name)=lower(?) AND id<>?",[name,id]))throw Error("An assumption scenario with that name already exists.");
 const inputValues=input.details?.overrides||{},overrides={},defaults=planningAssumptionDefaults();
 if(!base){const baseRow=no("SELECT details_json FROM mfp_planning_scenarios WHERE kind='assumptions' AND name IN (?,?,?) ORDER BY rowid LIMIT 1",baseNames);const baseValues=baseRow?JSON.parse(baseRow.details_json).overrides||{}:{};for(const key of Object.keys(defaults))if(Number.isFinite(baseValues[key]))defaults[key]=baseValues[key];}
 for(const key of PLANNING_ASSUMPTION_RATES){const n=inputValues[key],min=["ExpectedReturn","TaxableReturnsRate","RothReturnsRate"].includes(key)?-1:0;if(n==null){overrides[key]=null;continue;}if(typeof n!=="number"||!Number.isFinite(n)||n<min||n>1)throw Error("Invalid assumption: "+key);overrides[key]=Math.round(n*1e8)===Math.round(defaults[key]*1e8)?null:n;}
 const margin=inputValues.IrmaaSafetyMargin,age=inputValues.RmdStartAge;
 if(margin!=null&&(typeof margin!=="number"||!Number.isFinite(margin)||margin<0))throw Error("Enter a valid IRMAA safety margin.");
 if(age!=null&&(!Number.isInteger(age)||age<73||age>115))throw Error("Enter an RMD start age from 73 to 115.");
 overrides.IrmaaSafetyMargin=margin==null||Math.round(margin*100)===Math.round(defaults.IrmaaSafetyMargin*100)?null:Math.round(margin*100)/100;overrides.RmdStartAge=age==null||age===defaults.RmdStartAge?null:age;
 const details={...(existing?JSON.parse(existing.details_json):{}),source:"troutfin",overrides,reviewed:true};
 const result=commitWorkingCopy(()=>{
  nx("INSERT INTO mfp_planning_scenarios(id,name,kind,details_json) VALUES(?,?,'assumptions',?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,details_json=excluded.details_json",[id,name,JSON.stringify(details)]);
  if(base){const plan=no("SELECT id FROM mfp_planning_plans WHERE name IN ('Base Plan','My Financial Plan') ORDER BY rowid LIMIT 1");if(plan&&!no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE plan_id=? AND scenario_id=?",[plan.id,id]))nx("INSERT INTO mfp_planning_plan_scenarios(plan_id,scenario_id,position) VALUES(?,?,?)",[plan.id,id,no("SELECT COALESCE(MAX(position),-1)+1 AS n FROM mfp_planning_plan_scenarios WHERE plan_id=?",[plan.id]).n]);}
 },"Save assumption scenario",null,null,true,{kind:"catalog",baseline});return {...result,scenarioId:id};
}
function deleteAssumptionScenario(id,baseline,currentPlanId=null){
 return commitWorkingCopy(()=>{
  const row=no("SELECT id,name,kind FROM mfp_planning_scenarios WHERE id=?",[id]);
  if(!row||row.kind!=="assumptions")throw Error("Assumption scenario not found.");
  if(["Base Economic Assumptions","Default Economic Assumptions","Base Assumption Scenario"].includes(row.name))throw Error("The Base Economic Assumptions cannot be deleted.");
  if(no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE scenario_id=? LIMIT 1",[id]))throw Error("This scenario is used by a Plan. Remove it from every Plan and save before deleting.");
  nx("DELETE FROM mfp_planning_scenarios WHERE id=?",[id]);
 },"Delete assumption scenario",null,null,true,{kind:"catalog",baseline});
}
function saveStrategyScenario(input,baseline){
 const name=String(input?.name??"").trim(),base=!!input?.base,id=input?.id?String(input.id):crypto.randomUUID();
 if(!name||name.length>120)throw Error("Enter a scenario name (1–120 characters).");
 if(!no("SELECT 1 AS ok FROM mfp_planning_general WHERE id=1"))throw Error("Complete General Settings first.");
 const existing=no("SELECT id,name,kind,details_json FROM mfp_planning_scenarios WHERE id=?",[id]);
 const baseNames=["Base Strategies","Default Strategies","Base Strategies"],existingBase=existing&&baseNames.includes(existing.name);
 if(input.id&&(!existing||existing.kind!=="strategies"))throw Error("Strategy scenario not found.");
 if(existing&&base!==!!existingBase||base&&name!==baseNames[0]||!base&&baseNames.some(x=>x.toLowerCase()===name.toLowerCase()))throw Error("The Base Strategies name is reserved.");
 if(base&&!existing&&no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='strategies' AND name IN (?,?,?)",baseNames))throw Error("Base Strategies already exists.");
 if(no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='strategies' AND lower(name)=lower(?) AND id<>?",[name,id]))throw Error("A strategy scenario with that name already exists.");
 const inputValues=input.details?.overrides||{},overrides={roth:null,qcd:null};
 const roth=inputValues.roth,qcd=inputValues.qcd;
 if(roth!=null){
  if(!["None","BracketFill","BracketFill_IRMAA","BracketFill_ACA_Ignore","BracketFill_IgnoreAllLimits","IRMAA_TargetTier","IRMAA_Ignore","RMD_Only","RMD_PlusBracket","PreSocialSecurity","PreRMD","TargetRothBalance","SmoothSpending"].includes(roth.type))throw Error("Invalid Roth conversion strategy.");
  const intensity=roth.type==="None"?1:roth.intensity;
  if(typeof intensity!=="number"||!Number.isFinite(intensity)||intensity<0||intensity>2)throw Error("Enter conversion intensity from 0 to 200%.");
  const tier=roth.type==="IRMAA_TargetTier"?roth.targetIrmaaTier:null,target=roth.type==="TargetRothBalance"?roth.targetRothPercent:null;
  if(roth.type==="IRMAA_TargetTier"&&(!Number.isInteger(tier)||tier<0||tier>5))throw Error("Choose a valid IRMAA tier.");
  if(roth.type==="TargetRothBalance"&&(typeof target!=="number"||!Number.isFinite(target)||target<0||target>1))throw Error("Enter a target Roth percentage from 0 to 100%.");
  overrides.roth={type:roth.type,intensity,targetIrmaaTier:tier,targetRothPercent:target};
 }
 if(qcd!=null){if(!["None","PlannedOnly","MaxAllowed","OptimizeToRMD","OptimizeToIRMAA","PlannedPlusOptimize"].includes(qcd.type))throw Error("Invalid QCD strategy.");overrides.qcd={type:qcd.type};}
 if(base&&overrides.roth?.type==="None")overrides.roth=null;
 if(base&&overrides.qcd?.type==="None")overrides.qcd=null;
 const details={overrides,reviewed:true};
 const result=commitWorkingCopy(()=>{
  nx("INSERT INTO mfp_planning_scenarios(id,name,kind,details_json) VALUES(?,?,'strategies',?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,details_json=excluded.details_json",[id,name,JSON.stringify(details)]);
  if(base){const plan=no("SELECT id FROM mfp_planning_plans WHERE name IN ('Base Plan','My Financial Plan') ORDER BY rowid LIMIT 1");if(plan&&!no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE plan_id=? AND scenario_id=?",[plan.id,id]))nx("INSERT INTO mfp_planning_plan_scenarios(plan_id,scenario_id,position) VALUES(?,?,?)",[plan.id,id,no("SELECT COALESCE(MAX(position),-1)+1 AS n FROM mfp_planning_plan_scenarios WHERE plan_id=?",[plan.id]).n]);}
 },"Save strategy scenario",null,null,true,{kind:"catalog",baseline});return {...result,scenarioId:id};
}
function deleteStrategyScenario(id,baseline,currentPlanId=null){
 return commitWorkingCopy(()=>{
  const row=no("SELECT id,name,kind FROM mfp_planning_scenarios WHERE id=?",[id]);
  if(!row||row.kind!=="strategies")throw Error("Strategy scenario not found.");
  if(["Base Strategies","Default Strategies","Base Strategies"].includes(row.name))throw Error("The Base Strategies cannot be deleted.");
  if(no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE scenario_id=? LIMIT 1",[id]))throw Error("This scenario is used by a Plan. Remove it from every Plan and save before deleting.");
  nx("DELETE FROM mfp_planning_scenarios WHERE id=?",[id]);
 },"Delete strategy scenario",null,null,true,{kind:"catalog",baseline});
}
function saveHouseholdScenario(input,baseline){
 const name=String(input?.name??"").trim(),base=!!input?.base,id=input?.id?String(input.id):crypto.randomUUID();
 if(!name||name.length>120)throw Error("Enter a scenario name (1–120 characters).");
 if(!no("SELECT 1 AS ok FROM mfp_planning_general WHERE id=1"))throw Error("Complete General Settings first.");
 const existing=no("SELECT id,name,kind,details_json FROM mfp_planning_scenarios WHERE id=?",[id]);
 const baseNames=["Base Household","Default Household","Base Household"],existingBase=existing&&baseNames.includes(existing.name);
 if(input.id&&(!existing||existing.kind!=="household"))throw Error("Household scenario not found.");
 if(existing&&base!==!!existingBase||base&&name!==baseNames[0]||!base&&baseNames.some(x=>x.toLowerCase()===name.toLowerCase()))throw Error("The Base Household name is reserved.");
 if(base&&!existing&&no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='household' AND name IN (?,?,?)",baseNames))throw Error("Base Household already exists.");
 if(no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='household' AND lower(name)=lower(?) AND id<>?",[name,id]))throw Error("A household scenario with that name already exists.");
 const vals=input.details?.overrides||{},overrides={};
 const today=new Date().toISOString().slice(0,10);
 for(const key of ["birthDate","spouseBirthDate"]){const v=vals[key];if(v!=null&&(typeof v!=="string"||!realDate(v)||v>today))throw Error("Enter a valid "+key+".");overrides[key]=v??null;}
 const choices={maritalStatus:["Single","Married","Divorced","Widowed"],filingStatus:["Single","Married Filing Jointly","Married Filing Separately","Head of Household","Qualifying Surviving Spouse"],state:"AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ")};
 for(const [key,options] of Object.entries(choices)){const v=vals[key];if(v!=null&&!options.includes(v))throw Error("Invalid "+key+".");overrides[key]=v??null;}
 for(const key of ["retired","spouseRetired"]){const v=vals[key];if(v!=null&&typeof v!=="boolean")throw Error("Invalid retirement status.");overrides[key]=v??null;}
 for(const key of ["retirementAge","spouseRetirementAge"]){const v=vals[key];if(v!=null&&(!Number.isInteger(v)||v<18||v>100))throw Error("Enter a retirement age from 18 to 100.");overrides[key]=v??null;}
 for(const key of ["acaYear","acaPremium","spouseAcaPremium"]){const v=vals[key];if(v!=null&&(!Number.isFinite(v)||v<0||key==="acaYear"&&(!Number.isInteger(v)||v<1900||v>2100)||key!=="acaYear"&&v>1000000))throw Error("Invalid ACA benchmark setting.");overrides[key]=v??null;}
 for(const key of ["primarySocialSecurity","spouseSocialSecurity"]){const v=vals[key];if(v==null){overrides[key]=null;continue;}if(!["receiving","known","none"].includes(v.mode))throw Error("Invalid Social Security benefit status.");if(v.mode==="none"){overrides[key]={mode:"none"};continue;}if(typeof v.monthly!=="number"||!Number.isFinite(v.monthly)||v.monthly<0)throw Error("Enter a valid gross monthly Social Security benefit.");if(v.mode==="known"&&!realDate(v.beginDate))throw Error("Enter a valid benefit starting date.");overrides[key]={mode:v.mode,monthly:Math.round(v.monthly*100)/100,beginDate:v.mode==="known"?v.beginDate:null,cola:true};}
 const estimate=vals.socialSecurityEstimate;
 if(estimate!=null){
  const inputs=estimate.inputs,selected=estimate.selection;
  if(estimate.mode!=="estimate"||!inputs||!realDate(inputs.birthDate)||inputs.birthDate>today||!choices.maritalStatus.includes(inputs.filingStatus)||inputs.filingStatus==="Married"&&(!realDate(inputs.spouseBirthDate)||inputs.spouseBirthDate>today)||!selected||!Array.isArray(selected.cumulativeByYear)||!selected.cumulativeByYear.length||selected.cumulativeByYear.some(r=>!Number.isInteger(r.year)||!Number.isFinite(r.primaryIncome)||!Number.isFinite(r.spouseIncome)||r.primaryIncome<0||r.spouseIncome<0))throw Error("Run the Social Security calculator and select a valid alternative.");
  for(const key of ["annualEarnings","spouseAnnualEarnings"])if((key==="annualEarnings"||inputs.filingStatus!=="Single")&&(typeof inputs[key]!=="number"||!Number.isFinite(inputs[key])||inputs[key]<0))throw Error("Invalid calculator earnings.");
  if(overrides.primarySocialSecurity!=null||overrides.spouseSocialSecurity!=null)throw Error("Choose either a household estimate or manual benefit overrides.");
  overrides.socialSecurityEstimate={mode:"estimate",inputs,selection:selected,reference:estimate.reference,cola:true};
 }else overrides.socialSecurityEstimate=null;
 const details={overrides,reviewed:true};
 const result=commitWorkingCopy(()=>{
  nx("INSERT INTO mfp_planning_scenarios(id,name,kind,details_json) VALUES(?,?,'household',?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,details_json=excluded.details_json",[id,name,JSON.stringify(details)]);
  if(base){const plan=no("SELECT id FROM mfp_planning_plans WHERE name IN ('Base Plan','My Financial Plan') ORDER BY rowid LIMIT 1");if(plan&&!no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE plan_id=? AND scenario_id=?",[plan.id,id]))nx("INSERT INTO mfp_planning_plan_scenarios(plan_id,scenario_id,position) VALUES(?,?,?)",[plan.id,id,no("SELECT COALESCE(MAX(position),-1)+1 AS n FROM mfp_planning_plan_scenarios WHERE plan_id=?",[plan.id]).n]);}
 },"Save household scenario",null,null,true,{kind:"catalog",baseline});return {...result,scenarioId:id};
}
function deleteHouseholdScenario(id,baseline,currentPlanId=null){
 return commitWorkingCopy(()=>{
  const row=no("SELECT id,name,kind FROM mfp_planning_scenarios WHERE id=?",[id]);
  if(!row||row.kind!=="household")throw Error("Household scenario not found.");
  if(["Base Household","Default Household","Base Household"].includes(row.name))throw Error("The Base Household cannot be deleted.");
  if(no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE scenario_id=? LIMIT 1",[id]))throw Error("This scenario is used by a Plan. Remove it from every Plan and save before deleting.");
  nx("DELETE FROM mfp_planning_scenarios WHERE id=?",[id]);
 },"Delete household scenario",null,null,true,{kind:"catalog",baseline});
}
function saveAssetsScenario(input,baseline){
 const name=String(input?.name??"").trim(),base=!!input?.base,id=input?.id?String(input.id):crypto.randomUUID();
 if(!name||name.length>120)throw Error("Enter a scenario name (1–120 characters).");
 if(!no("SELECT 1 AS ok FROM mfp_planning_general WHERE id=1"))throw Error("Complete General Settings first.");
 const existing=no("SELECT id,name,kind,details_json FROM mfp_planning_scenarios WHERE id=?",[id]);
 const baseNames=["Base Assets & Liabilities","Default Assets & Liabilities","Base Assets & Liabilities"],existingBase=existing&&baseNames.includes(existing.name);
 if(input.id&&(!existing||existing.kind!=="assets"))throw Error("Assets and liabilities scenario not found.");
 if(existing&&base!==!!existingBase||base&&name!==baseNames[0]||!base&&baseNames.some(x=>x.toLowerCase()===name.toLowerCase()))throw Error("The Base Assets & Liabilities name is reserved.");
 if(base&&!existing&&no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='assets' AND name IN (?,?,?)",baseNames))throw Error("Base Assets & Liabilities already exists.");
 if(no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE kind='assets' AND lower(name)=lower(?) AND id<>?",[name,id]))throw Error("A assets and liabilities scenario with that name already exists.");
 const raw=input.details?.rows;if(!Array.isArray(raw)||raw.length>1000)throw Error("Invalid asset and liability changes.");
 const ids=new Set(),opening=new Set(),rows=[],types=["opening","purchase","inherit","cashGift","sale","borrow","repay","revalue"];
 const account=(id)=>{const row=no("SELECT entity_id,name,account_type,planning_class FROM accounts WHERE CAST(entity_id AS TEXT)=? AND COALESCE(deleted,0)=0",[String(id??"")]);if(!row)throw Error("Choose an existing account.");return {id:String(row.entity_id),cls:row.planning_class??defaultAccountClass(row.account_type)};};
 const num=(v,min,max,label,nullable=false)=>{if(v==null&&nullable)return null;if(typeof v!=="number"||!Number.isFinite(v)||v<min||v>max)throw Error("Invalid "+label+".");return v;};
 const money=(v,label,nullable=false,min=0)=>{const n=num(v,min,1e12,label,nullable);return n==null?null:Math.round(n*100)/100;};
 for(const v of raw){const k=v?.kind,id=String(v?.id??"");if(!types.includes(k)||!id||id.length>120||ids.has(id))throw Error("Invalid or duplicate change.");ids.add(id);const r={id,kind:k};
  if(k==="opening"){const ac=account(v.accountId);r.accountId=ac.id;if(opening.has(ac.id))throw Error("Duplicate opening account override.");opening.add(ac.id);r.openingBalance=money(v.openingBalance,"starting balance",true,-1e12);if(v.excluded!=null&&typeof v.excluded!=="boolean")throw Error("Invalid include/exclude override.");r.excluded=v.excluded??null;if(v.protectAll!=null&&v.protectAll!==true)throw Error("Invalid full balance protection.");r.protectAll=v.protectAll===true?true:null;r.protectedCash=money(v.protectedCash,"protected reserve",true);if(r.protectAll&&r.protectedCash!=null)throw Error("Choose either full or fixed protection.");if((r.protectedCash!=null||r.protectAll)&&(ac.cls!=="Taxable"||r.excluded===true))throw Error("Protected reserve requires an included taxable account.");if(r.openingBalance==null&&r.excluded==null&&r.protectedCash==null&&!r.protectAll)throw Error("Enter an opening override.");}
  else{r.description=String(v.description??"").trim();if(!r.description||r.description.length>120||!realDate(v.date))throw Error("Enter a description and valid effective date.");r.date=v.date;
   if(["sale","repay","revalue"].includes(k)){const ac=account(v.accountId);r.accountId=ac.id;if(k==="repay"&&ac.cls!=="Liability")throw Error("Choose a liability account to pay off.");if((k==="sale"||k==="revalue")&&ac.cls!=="Other Asset")throw Error("Choose an Other Asset account.");}
   if(k!=="repay")r.amount=money(v.amount,"amount");if(k==="purchase"||k==="sale"||k==="borrow")r.fees=money(v.fees??0,"costs");
   if(k==="purchase"){r.loanAmount=money(v.loanAmount??0,"loan principal");if(r.loanAmount>r.amount)throw Error("Loan principal exceeds purchase price.");}
   if(k==="borrow"&&r.fees>r.amount)throw Error("Loan costs exceed proceeds.");
   if(k==="borrow"||k==="purchase"&&r.loanAmount>0){r.annualRate=num(v.annualRate,0,1,"loan interest rate");r.termMonths=num(v.termMonths,1,600,"loan term");if(!Number.isInteger(r.termMonths))throw Error("Loan term must be whole months.");}
   if(["purchase","inherit","revalue"].includes(k))r.appreciation=num(v.appreciation,-1,1,"appreciation",true);
   if(k==="sale"&&v.debtAccountId){const debt=account(v.debtAccountId);if(debt.cls!=="Liability"||debt.id===r.accountId)throw Error("Choose a separate liability for sale payoff.");r.debtAccountId=debt.id;}
  }rows.push(r);
 }
 const details={rows,reviewed:true};
 const result=commitWorkingCopy(()=>{
  nx("INSERT INTO mfp_planning_scenarios(id,name,kind,details_json) VALUES(?,?,'assets',?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,details_json=excluded.details_json",[id,name,JSON.stringify(details)]);
  if(base){const plan=no("SELECT id FROM mfp_planning_plans WHERE name IN ('Base Plan','My Financial Plan') ORDER BY rowid LIMIT 1");if(plan&&!no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE plan_id=? AND scenario_id=?",[plan.id,id]))nx("INSERT INTO mfp_planning_plan_scenarios(plan_id,scenario_id,position) VALUES(?,?,?)",[plan.id,id,no("SELECT COALESCE(MAX(position),-1)+1 AS n FROM mfp_planning_plan_scenarios WHERE plan_id=?",[plan.id]).n]);}
 },"Save assets and liabilities scenario",null,null,true,{kind:"catalog",baseline});return {...result,scenarioId:id};
}
function deleteAssetsScenario(id,baseline,currentPlanId=null){
 return commitWorkingCopy(()=>{
  const row=no("SELECT id,name,kind FROM mfp_planning_scenarios WHERE id=?",[id]);
  if(!row||row.kind!=="assets")throw Error("Assets and liabilities scenario not found.");
  if(["Base Assets & Liabilities","Default Assets & Liabilities","Base Assets & Liabilities"].includes(row.name))throw Error("The Base Assets & Liabilities cannot be deleted.");
  if(no("SELECT 1 AS ok FROM mfp_planning_plan_scenarios WHERE scenario_id=? LIMIT 1",[id]))throw Error("This scenario is used by a Plan. Remove it from every Plan and save before deleting.");
  nx("DELETE FROM mfp_planning_scenarios WHERE id=?",[id]);
 },"Delete assets and liabilities scenario",null,null,true,{kind:"catalog",baseline});
}
function readRetirementActuals(period){
 const accounts=nr("SELECT CAST(a.entity_id AS TEXT) id,a.name,a.account_type,a.planning_class,a.on_budget,COALESCE(r.owner,'Self') owner,COALESCE(r.retirement_type,'Unspecified') type FROM accounts a LEFT JOIN mfp_planning_retirement_accounts r ON r.account_id=CAST(a.entity_id AS TEXT) WHERE COALESCE(a.deleted,0)=0").map(a=>({...a,cls:a.planning_class??defaultAccountClass(a.account_type),onBudget:!!a.on_budget}));
 const args=[period.year+"-01-01",period.through],date="t.txn_date>=? AND t.txn_date<=? AND COALESCE(t.deleted,0)=0";
 const transfers=nr("SELECT CAST(t.account_id AS TEXT) sourceId,CAST(t.target_account_id AS TEXT) targetId,CAST(t.transfer_transaction_id AS TEXT) receiptId,-CAST(ROUND(t.amount_milliunits*100) AS INTEGER) cents,CAST(t.entity_id AS TEXT) sourceTransactionId,CAST(t.category_id AS TEXT) sourceCategoryId,CAST(dest.category_id AS TEXT) receiptCategoryId FROM transactions t JOIN transactions dest ON dest.entity_id=t.transfer_transaction_id AND COALESCE(dest.deleted,0)=0 WHERE "+date+" AND t.amount_milliunits<0 UNION ALL SELECT CAST(t.account_id AS TEXT),CAST(x.target_account_id AS TEXT),CAST(x.counterpart_id AS TEXT),-CAST(ROUND(s.amount_milliunits*100) AS INTEGER),CAST(t.entity_id AS TEXT),CAST(s.category_id AS TEXT),CAST(dest.category_id AS TEXT) FROM transactions t JOIN transaction_splits s ON s.parent_transaction_id=t.entity_id JOIN mfp_split_transfers x ON x.split_id=s.entity_id JOIN transactions dest ON dest.entity_id=x.counterpart_id AND COALESCE(dest.deleted,0)=0 WHERE "+date+" AND s.amount_milliunits<0 UNION ALL SELECT CAST(x.target_account_id AS TEXT),CAST(t.account_id AS TEXT),CAST(t.entity_id AS TEXT),CAST(ROUND(s.amount_milliunits*100) AS INTEGER),CAST(dest.entity_id AS TEXT),CAST(dest.category_id AS TEXT),CAST(s.category_id AS TEXT) FROM transactions t JOIN transaction_splits s ON s.parent_transaction_id=t.entity_id JOIN mfp_split_transfers x ON x.split_id=s.entity_id JOIN transactions dest ON dest.entity_id=x.counterpart_id AND COALESCE(dest.deleted,0)=0 WHERE "+date+" AND s.amount_milliunits>0",[...args,...args,...args]);
 const categoryLines=nr("WITH lines AS (SELECT t.account_id,t.category_id,CAST(ROUND(t.amount_milliunits*100) AS INTEGER) cents FROM transactions t WHERE "+date+" AND NOT EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id) AND NOT EXISTS(SELECT 1 FROM mfp_split_transfers x WHERE x.counterpart_id=t.entity_id) UNION ALL SELECT t.account_id,s.category_id,CAST(ROUND(s.amount_milliunits*100) AS INTEGER) FROM transactions t JOIN transaction_splits s ON s.parent_transaction_id=t.entity_id WHERE "+date+" AND NOT EXISTS(SELECT 1 FROM mfp_split_transfers x WHERE x.split_id=s.entity_id)) SELECT CAST(l.account_id AS TEXT) accountId,COALESCE(NULLIF(c.planning_class,''),NULLIF(g.planning_class,''),'Living') classification,l.cents FROM lines l JOIN categories c ON c.entity_id=l.category_id LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE COALESCE(NULLIF(c.planning_class,''),NULLIF(g.planning_class,''),'Living') IN ('Income Taxes','Donations','Employer Matching Contribution')",[...args,...args]);
 return retirementActuals(accounts,transfers,categoryLines);
}
function readActualIncome(data,period,pendingTypes=data.general.actualIncomeGroups?.[period?.year]??{}){
 if(!period)return null;
 const codes=["Category/__ImmediateIncome__","Category/__DeferredIncome__"];
 const categories=nr("SELECT CAST(c.entity_id AS TEXT) id,COALESCE(NULLIF(c.planning_class,''),NULLIF(g.planning_class,''),'Living') class FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE COALESCE(c.deleted,0)=0");
 const categoryIds=[...codes,...categories.filter(c=>ACTUAL_INCOME_TYPES.includes(c.class)&&c.class!=="Ignore").map(c=>c.id)];
 const accountIds=nr("SELECT CAST(entity_id AS TEXT) id FROM accounts WHERE COALESCE(deleted,0)=0").map(a=>a.id);
 const rows=loadReportPostings({from:period.year+"-01-01",to:period.through,categoryIds,accountIds,includeIncomeTypes:true});
 const categoryTypes=new Map(categories.map(c=>[c.id,c.class]));
 for(const r of rows){r.incomeType=codes.includes(r.categoryId)?r.incomeType:categoryTypes.get(r.categoryId);}
 const retirement=readRetirementActuals(period),receipts=[...retirement.receiptPostings],income=aggregateActualIncome(rows.filter(r=>{const i=receipts.findIndex(x=>x.id===String(r.id)&&x.cents===r.cents&&x.categoryId===r.categoryId);if(i<0)return true;receipts.splice(i,1);return false;}),period,ACTUAL_INCOME_TYPES,pendingTypes);
 const c=income.classifiedIncome;c["Traditional Distribution"]=(c["Traditional Distribution"]??0)+retirement.traditionalDistribution;c["Roth Conversion"]=(c["Roth Conversion"]??0)+retirement.rothConversion;
 const taxOverrides=data.general.actualTaxOverrides?.[period.year]??{},medicareIds=categories.filter(c=>c.class==="Medicare Withholding").map(c=>c.id),premiumRows=loadReportPostings({from:period.year+"-01-01",to:period.through,categoryIds:medicareIds,accountIds}),explicitPremiums=-premiumRows.reduce((sum,r)=>sum+Number(r.cents),0)/100;
 let socialSecurity=null,socialSecurityError=null;try{socialSecurity=actualSocialSecurity(c["Social Security"]??0,taxOverrides.grossSocialSecurity,explicitPremiums);}catch(e){socialSecurityError=e.message;}
 return {...period,...income,retirement,taxOverrides,socialSecurity,socialSecurityError};
}
// Current-year tax forecast: keep recorded retirement actions separate from expected ordinary income.
function projectOpenYearIncome(data,plan,actual,pendingTypes){
 if(actual.year!==Number(actual.through.slice(0,4)))throw Error("Invalid actual-year forecast.");
 const scheduledTypes=selectedScheduledTypes(data,plan),open=Number(actual.through.slice(5,7)),year=actual.year,first=actual.through.slice(0,7)+"-01",closedThrough=new Date(Date.parse(first)-86400000).toISOString().slice(0,10),closed=open===1?null:readActualIncome(data,{year,through:closedThrough,completed:false},pendingTypes),selected=new Set(plan.scenarioIds),rows=data.scenarios.filter(s=>selected.has(s.id)&&s.kind==="income").flatMap(s=>s.details?.rows??[]),manualSS=scheduledTypes.has("Social Security")||rows.some(r=>r.incomeType==="Social Security"),allowed=new Set(["Social Security","W2 Wages","Self-Employment","Pension","Interest","Dividends","Capital Gains","Other Taxable","Non-Taxable"]),months={};
 const households=plan.scenarioIds.map(id=>data.scenarios.find(s=>s.id===id)).filter(s=>s?.kind==="household"),overrides={};for(const s of households)for(const [k,v] of Object.entries(s.details?.overrides??{}))if(v!=null&&!Object.hasOwn(overrides,k))overrides[k]=v;
 const g={...data.general,...overrides},ss=g.socialSecurity,estimate=overrides.socialSecurityEstimate??(ss?.mode==="estimate"?ss:null),people=[overrides.primarySocialSecurity??ss?.primary,...(g.maritalStatus==="Married"?[overrides.spouseSocialSecurity??ss?.spouse]:[])],recordedSS=Number(actual.classifiedIncome?.["Social Security"]??0),closedSS=Number(closed?.classifiedIncome?.["Social Security"]??0),receivedThisMonth=recordedSS>closedSS,paidMonths=open-1+(receivedThisMonth?1:0);
 for(let m=open;m<=12;m++){const from=year+"-"+String(m).padStart(2,"0")+"-01",to=new Date(Date.parse(monthAt(from,1))-86400000).toISOString().slice(0,10),v=months[from.slice(0,7)]={};
  for(const r of rows)if(allowed.has(r.incomeType)&&!scheduledTypes.has(r.incomeType))v[r.incomeType]=(v[r.incomeType]??0)+r.amount*occurrences(r,from,to);
  if(!manualSS){
   let gross=0;
   if(estimate){const sel=estimate.selection??{},annual=(sel.planIncomeByYear??sel.cumulativeByYear??[]).find(r=>r.year===year);if(annual){const monthly=(amount,date)=>{if(date&&date.slice(0,4)>String(year))return 0;const begin=date?.slice(0,4)===String(year)?Number(date.slice(5,7)):1;return m>=begin?Number(amount??0)/(13-begin):0;};gross=monthly(annual.primaryIncome,sel.primaryClaimDate)+(g.maritalStatus==="Married"?monthly(annual.spouseIncome,sel.spouseClaimDate):0);}}
   else for(const p of people)if(p&&p.mode!=="none"&&(p.mode==="receiving"||p.beginDate?.slice(0,7)<=from.slice(0,7)))gross+=Number(p.monthly??0);
   // Household benefit may already be entered in next year's dollars. Prefer recorded current-year gross for ongoing benefits.
   if(!estimate&&people.filter(Boolean).length&&people.filter(Boolean).every(p=>p.mode==="receiving"||p.mode==="none")&&paidMonths>0&&actual.socialSecurity?.gross>0)gross=actual.socialSecurity.gross/paidMonths;
   v["Social Security"]=gross;
  }
 }
 if(scheduledTypes.size)for(const r of scheduledProjection(scheduleCore.addDays(actual.through,1),year+"-12-31"))if(scheduledTypes.has(r.incomeType)&&months[r.month])months[r.month][r.incomeType]=(months[r.month][r.incomeType]??0)+r.cents/100;
 return remainingIncomeForecast(actual,closed,months,scheduledTypes);
}
function incomeForMagi(data,plan,period,pendingTypes){
 const actual=readActualIncome(data,period,pendingTypes);
 if(!actual||period.through===period.year+"-12-31")return actual;
 const forecast=projectOpenYearIncome(data,plan,actual,pendingTypes);
 return {...actual,...forecast,projected:true};
}

async function loadPlanningPreparation(planId,asOf,options={}){
 const initial=revision,data=loadPlanning(),plan=data.plans.find(p=>p.id===planId);if(!plan)throw Error("Plan not found.");if(!data.householdReady)throw Error("Complete the Base Household Scenario before running this Plan.");if(!realDate(asOf))throw Error("Invalid plan date.");const actualYear=Number(asOf.slice(0,4)),useCurrentActuals=Number(asOf.slice(5,7))>6,start=useCurrentActuals?`${actualYear+1}-01-01`:asOf,openingCutoff=useCurrentActuals?new Date(Date.parse(asOf)+86400000).toISOString().slice(0,10):start,actualThrough=new Date(Date.parse(openingCutoff)-86400000).toISOString().slice(0,10),actualPeriod=useCurrentActuals?{year:actualYear,through:asOf,completed:false}:null;
 if(options.incomeOnly){const actual=readActualIncome(data,historicalMagiPeriod(asOf,options.historicalYear));if(options.calculateMagi){const {calculateHistoricalMagi}=await import("./mfp-retirement-adapter.js?v=20261215-606");const inputActual=incomeForMagi(data,plan,historicalMagiPeriod(asOf,options.historicalYear));return {actual,tax:{...calculateHistoricalMagi(inputActual,data.general,planningAssumptionDefaults(),loadPlanningReference()),projected:!!inputActual.projected},_occ:occToken(revision)};}return {actual,_occ:occToken(revision)};}
 const selected=new Set(plan.scenarioIds),expenses=data.scenarios.filter(s=>selected.has(s.id)&&s.kind==="expense"&&s.details.source!=="none");if(expenses.length>1)throw Error("Select only one imported expense baseline.");
 const metadata=await loadRecords(null,{metadataOnly:true}),catalog=await loadCategoryCatalog(),categoryRows=nr("SELECT CAST(c.entity_id AS TEXT) id,c.name name,g.name groupName,COALESCE(NULLIF(c.planning_class,\'\'),NULLIF(g.planning_class,\'\'),\'Living\') class FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE COALESCE(c.deleted,0)=0"),classes=new Map(categoryRows.map(c=>[c.id,c.class])),baselines={},baselineDetails=[];
 for(const s of expenses){const d=s.details,b={Living:0,Medical:0,Donations:0},totals=new Map(),add=(id,value)=>{id=String(id);const k=classes.get(id);if(Object.hasOwn(b,k))b[k]+=value;if(value!==0)totals.set(id,(totals.get(id)||0)+value);};
 if(d.source==="budgetMonth"||d.source==="budgetYear"){let month=d.source==="budgetMonth"?d.budgetMonth:String(d.budgetYear)+"-01";if(/^\d{4}-\d{2}$/.test(month||"")&&Number(month.slice(0,4))<Number(start.slice(0,4))&&/^(Base |Default )/.test(s.name))month=start.slice(0,4)+month.slice(4);if(!/^\d{4}-\d{2}$/.test(month||""))throw Error("Review expense baseline: "+s.name);const n=d.source==="budgetMonth"?1:12,from=month+"-01",to=monthAt(from,n);for(const row of nr("SELECT CAST(a.category_id AS TEXT) categoryId,SUM(CAST(ROUND(COALESCE(a.budgeted_milliunits,0)*100) AS INTEGER)) cents FROM monthly_allocations a JOIN monthly_budgets m ON m.entity_id=a.monthly_budget_id WHERE date(m.month,'start of month')>=? AND date(m.month,'start of month')<? GROUP BY a.category_id",[from,to]))add(row.categoryId,Number(row.cents)/100*(n===1?12:1));}
 else if(d.source==="history"){const from=d.historyStart,n=d.historyMonths;if(!from||!Number.isInteger(n)||n<1)throw Error("Review historical baseline: "+s.name);const to=new Date(Date.parse(monthAt(from,n))-86400000).toISOString().slice(0,10);if(to>=start)throw Error("Historical baseline must end before projection start.");const categoryIds=[...classes].filter(([id,k])=>Object.hasOwn(b,k)).map(([id])=>id),accountIds=metadata.accounts.filter(a=>a.onBudget).map(a=>String(a.id));for(const row of loadReportPostings({from,to,categoryIds,accountIds}))add(row.categoryId,-row.cents/100*12/n);}
 else throw Error("Unsupported baseline");baselines[s.id]=b;for(const [id,amount] of totals){const c=categoryRows.find(x=>x.id===id);baselineDetails.push({scenario:s.name,category:c?.name||id,group:c?.groupName||"",classification:c?.class||"Unclassified",annualAmount:Math.round(amount*100)/100,included:Object.hasOwn(b,c?.class)});}
 }if(initial!==revision)throw Error("Budget changed during preparation. Retry.");
 const year=Number(start.slice(0,4)),from=actualYear+"-01-01",balancesBefore=cutoff=>new Map(nr("SELECT CAST(account_id AS TEXT) id,COALESCE(SUM(amount_milliunits),0) raw FROM transactions WHERE COALESCE(deleted,0)=0 AND txn_date<? GROUP BY account_id",[cutoff]).map(r=>[r.id,accountBalanceCents(Number(r.raw))/100])),actualOpening=balancesBefore(from),openingBalances=balancesBefore(openingCutoff),priorBalances=balancesBefore(year+"-01-01");const accountOrder=new Map(nr("SELECT CAST(account_id AS TEXT) id,position FROM mfp_s6_account_order").map(r=>[r.id,r.position]));const ordered=metadata.accounts.map(a=>({...a,balance:openingBalances.get(String(a.id))??0,priorYearBalance:(useCurrentActuals?actualOpening:priorBalances).get(String(a.id))??0})).sort((a,b)=>(accountOrder.get(String(a.id))??999999)-(accountOrder.get(String(b.id))??999999));function readActuals(reportYear,reportThrough,reportCompleted,income=null){
 const reportFrom=reportYear+"-01-01",reportOpening=balancesBefore(reportFrom),reportEnding=balancesBefore(new Date(Date.parse(reportThrough)+86400000).toISOString().slice(0,10)),byCategory=new Map(categoryRows.map(c=>[c.id,c]));
 const actuals={year:reportYear,through:reportThrough,completed:reportCompleted,accounts:metadata.accounts.map(a=>({id:a.id,name:a.name,opening:reportOpening.get(String(a.id))??0,ending:reportEnding.get(String(a.id))??0})),taxesPaid:0,living:0,medical:0,donations:0};
 const categoryIds=categoryRows.filter(c=>["Income Taxes","Living","Medical","Donations"].includes(c.class)).map(c=>c.id),accountIds=metadata.accounts.filter(a=>a.onBudget).map(a=>String(a.id));
 const contributionPostings=[...(income?.retirement?.contributionPostings??[])];for(const r of (reportThrough<reportFrom?[]:loadReportPostings({from:reportFrom,to:reportThrough,categoryIds,accountIds}))){const index=contributionPostings.findIndex(x=>x.id===String(r.id)&&x.categoryId===r.categoryId&&x.cents===r.cents);if(index>=0){contributionPostings.splice(index,1);continue;}const k=byCategory.get(r.categoryId)?.class,v=r.cents/100;if(k==="Income Taxes")actuals.taxesPaid-=v;else if(k==="Living")actuals.living-=v;else if(k==="Medical")actuals.medical-=v;else if(k==="Donations")actuals.donations-=v;}
 if(income?.retirement){actuals.taxesPaid=income.retirement.taxesPaid;actuals.donations+=income.retirement.qcd;}
 return income?{...actuals,...income}:actuals;
 }
 const currentIncome=readActualIncome(data,actualPeriod),actuals=currentIncome?readActuals(actualYear,actualThrough,false,currentIncome):null;
 const projectionReference=loadPlanningReference(),scheduledTypes=selectedScheduledTypes(data,plan),prepared=prepareInputs({data:planningScheduleData(data,plan,start),planId,accounts:ordered,baselines,defaults:planningAssumptionDefaults(),reference:projectionReference,start});
 if(scheduledTypes.size)prepared.warnings.push("Scheduled income replaces manual projections for "+[...scheduledTypes].join(", ")+". Only eligible unfulfilled schedules are used, at their entered amounts without inflation. Use gross income amounts for tax planning; retirement transfers are excluded. Match posted income to its schedule.");
 if(actuals){
 const forecast=projectOpenYearIncome(data,plan,actuals),openMonth=asOf.slice(0,7),monthStart=openMonth+"-01",closedThrough=new Date(Date.parse(monthStart)-86400000).toISOString().slice(0,10),categoryIds=categoryRows.filter(c=>["Living","Medical","Donations"].includes(c.class)).map(c=>c.id),accountIds=metadata.accounts.filter(a=>a.onBudget).map(a=>String(a.id));
 const budgetRows=nr("SELECT strftime('%Y-%m',m.month) month,CAST(a.category_id AS TEXT) categoryId,SUM(CAST(ROUND(COALESCE(a.budgeted_milliunits,0)*100) AS INTEGER)) cents FROM monthly_allocations a JOIN monthly_budgets m ON m.entity_id=a.monthly_budget_id WHERE date(m.month,'start of month')>=? AND date(m.month,'start of month')<? GROUP BY 1,2",[monthStart,(actualYear+1)+"-01-01"]);
 const postedRows=loadReportPostings({from:monthStart,to:actualThrough,categoryIds,accountIds}),contributions=[...(actuals.retirement?.contributionPostings??[])],expensePostings=postedRows.filter(r=>!contributions.some(x=>x.id===String(r.id)&&x.categoryId===r.categoryId&&x.cents===r.cents)),currentQcdCents=Math.round(100*Math.max(0,(actuals.retirement?.qcd??0)-(readRetirementActuals({year:actualYear,through:closedThrough}).qcd??0))),remaining=remainingBudgetExpenses(budgetRows,expensePostings,classes,openMonth,currentQcdCents);
 actuals.forecast={...forecast,remainingExpenses:remaining,Living:Math.round((actuals.living+remaining.Living)*100)/100,Medical:Math.round((actuals.medical+remaining.Medical)*100)/100,Donations:Math.round((actuals.donations+remaining.Donations)*100)/100};
 const c=forecast.classifiedIncome,o=actuals.taxOverrides,n=k=>Number(c[k]??0),gross=forecast.socialSecurity.gross,pools=prepared.opening.pools;
 const I={Year:actualYear,Ssi:gross,ActualNetSsi:actuals.socialSecurity.net,ActualMedicare:actuals.socialSecurity.medicare,Pension:n("Pension"),Interest:n("Interest"),Dividend:n("Dividends"),Other:n("W2 Wages")+n("Other Taxable"),Wages:n("W2 Wages"),OtherTaxable:n("Other Taxable"),SelfEmployment:n("Self-Employment"),NonTaxable:n("Non-Taxable"),CapitalGains:n("Capital Gains"),TraditionalDeposit:actuals.retirement.traditionalContribution,RothDeposit:actuals.retirement.rothContribution,DeductibleDeposit:actuals.retirement.traditional401kContribution+(o.deductibleTraditionalIra??0),EmployerMatch:actuals.retirement.employerMatch,Withholding:actuals.taxesPaid};
 prepared.income.unshift(I);prepared.expenses.unshift({Year:actualYear,Living:actuals.forecast.Living,Medical:actuals.forecast.Medical,Donations:actuals.forecast.Donations,SpendingNeed:Math.round((actuals.forecast.Living+actuals.forecast.Medical)*100)/100});prepared.cashFlows.unshift({year:actualYear,nonTaxableIncome:I.NonTaxable,assetCashIn:0,capitalOutflow:0,loanPayments:0,loanInterest:0,cardPayoff:0,cardPayoffSpendable:0,cardPayoffProtected:0});prepared.asset.rows.unshift({year:actualYear,protectedCash:pools.Protected,otherAssets:pools.OtherAsset,liabilities:-pools.Liability,nonLiquidNetWorth:pools.Protected+pools.OtherAsset+pools.Liability,loanPrincipalPaid:0,events:[]});prepared.start=asOf;
 prepared.warnings.push(actualYear+" uses recorded transactions through "+actualThrough+", remaining open-month category budgets, and expected ordinary income from the selected Income and Household scenarios. Recorded expenses exceeding the current month's budget are retained. Recorded transfers, QCDs and withholding offset optimized current-year actions; future investment growth and unrecorded contributions are not estimated. "+year+" onward uses the selected plan. RMDs use recorded distributions and any explicit satisfaction confirmation.");
 const budgetMonths=new Set(budgetRows.map(r=>r.month));for(let m=Number(asOf.slice(5,7));m<=12;m++){const key=actualYear+"-"+String(m).padStart(2,"0");if(!budgetMonths.has(key))prepared.warnings.push("No expense budget found for "+key+"; unrecorded spending may be understated.");}
 }return {...prepared,asOf,actuals,historicalActuals:null,accountPlanningEnabled:true,assumeRmdMetYear:actuals&&(Object.hasOwn(data.general,"completedActionYear")?data.general.completedActionYear:2026)===actualYear?actualYear:null,projectionReference,baselineDetails,baselineTotals:Object.values(baselines)[0]??{Living:0,Medical:0,Donations:0}};
}
function savePlanningPlan(input,baseline){
 const id=input.id||crypto.randomUUID(),name=String(input.name||"").trim(),ids=input.scenarioIds;
 if(!name||name.length>120||!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(x=>typeof x!=="string"))throw Error("Enter a Plan name and select at least one distinct scenario.");
 const result=commitWorkingCopy(()=>{
  const existing=no("SELECT id,name FROM mfp_planning_plans WHERE id=?",[id]);
  if(input.id&&!existing)throw Error("Plan no longer exists.");
  if(existing&&["Base Plan","My Financial Plan"].includes(existing.name)&&name!==existing.name)throw Error("The Base Plan cannot be renamed.");
  if(!["Base Plan","My Financial Plan"].includes(existing?.name)&&["base plan","my financial plan"].includes(name.toLowerCase()))throw Error("Choose a different Plan name.");
  if(no("SELECT 1 AS ok FROM mfp_planning_plans WHERE lower(name)=lower(?) AND id<>?",[name,id]))throw Error("A Plan with that name already exists.");
  const household=no("SELECT id FROM mfp_planning_scenarios WHERE kind='household' AND name IN ('Base Household','Default Household') ORDER BY rowid LIMIT 1");if(!household)throw Error("Base Household is missing.");if(!ids.includes(household.id))ids.unshift(household.id);
  for(const scenarioId of ids)if(!no("SELECT 1 AS ok FROM mfp_planning_scenarios WHERE id=?",[scenarioId]))throw Error("A selected scenario no longer exists.");
  nx("INSERT INTO mfp_planning_plans(id,name) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name",[id,name]);
  if(typeof input.useHistoricalActuals==="boolean"){const row=no("SELECT settings_json FROM mfp_planning_general WHERE id=1");if(!row)throw Error("Complete General Settings first.");const general=JSON.parse(row.settings_json);general.actualIncomePlanOptions={...general.actualIncomePlanOptions,[id]:input.useHistoricalActuals};nx("UPDATE mfp_planning_general SET settings_json=? WHERE id=1",[JSON.stringify(general)]);}
  nx("DELETE FROM mfp_planning_plan_scenarios WHERE plan_id=?",[id]);
  ids.forEach((scenarioId,position)=>nx("INSERT INTO mfp_planning_plan_scenarios(plan_id,scenario_id,position) VALUES(?,?,?)",[id,scenarioId,position]));
 },"Save financial Plan",null,null,true,{kind:"catalog",baseline});return {...result,planId:id};
}
function deletePlanningPlan(id,baseline){
 return commitWorkingCopy(()=>{
  const existing=no("SELECT id,name FROM mfp_planning_plans WHERE id=?",[id]);if(!existing)throw Error("Plan no longer exists.");
  if(["Base Plan","My Financial Plan"].includes(existing.name))throw Error("The Base Plan cannot be deleted.");
  nx("DELETE FROM mfp_planning_plan_scenarios WHERE plan_id=?",[id]);nx("DELETE FROM mfp_planning_plans WHERE id=?",[id]);
 },"Delete financial Plan",null,null,true,{kind:"catalog",baseline});
}
const scheduleCore=globalThis.MFPScheduleCore;
function scheduleCategoryId(label){const income=window.TransactionLookups.incomeCode(label);if(income)return income;const matches=nr("SELECT c.entity_id FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE COALESCE(c.deleted,0)=0 AND (CASE WHEN g.name IS NOT NULL AND g.name<>c.name THEN g.name||' → '||c.name ELSE c.name END)=?",[label||""]);return matches.length===1?String(matches[0].entity_id):null;}
function scheduleCategoryLabel(id,fallback){if(!id)return fallback||"";return window.TransactionLookups.incomeCategory(id)||no("SELECT CASE WHEN g.name IS NOT NULL AND g.name<>c.name THEN g.name||' → '||c.name ELSE c.name END label FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE c.entity_id=? AND COALESCE(c.deleted,0)=0",[id])?.label||fallback||"";}
function scheduleAccount(name){const a=no("SELECT a.entity_id FROM accounts a WHERE a.name=? AND COALESCE(a.deleted,0)=0 AND COALESCE(a.hidden,0)=0 AND NOT EXISTS(SELECT 1 FROM mfp_closed_accounts cl WHERE cl.account_id=a.entity_id)",[name]);if(!a)throw Error("Select an open account: "+name);return String(a.entity_id);}
function scheduleTemplate(row){const payload=JSON.parse(row.payload_json||"{}"),account=id=>no("SELECT name FROM accounts WHERE entity_id=? AND COALESCE(deleted,0)=0",[id])?.name,payee=row.payee_id?no("SELECT name FROM payees WHERE entity_id=? AND COALESCE(deleted,0)=0",[row.payee_id])?.name:null;
 const result={account:account(row.account_id)||payload.account||"",payee:payee||payload.payee||"",category:scheduleCategoryLabel(row.category_id,payload.category),incomeType:payload.incomeType??null,amount:Number(row.amount_milliunits),date:row.txn_date,notes:row.memo||"",cleared:false};
 if(row.target_account_id){result.type="transfer";result.transferTo=account(row.target_account_id)||payload.transferTo;result.transferCategory=scheduleCategoryLabel(row.category_id,payload.transferCategory);result.category=result.transferCategory;}
 if(payload.splits?.length){result.category="Split";result.splits=payload.splits.map(s=>({...s,category:scheduleCategoryLabel(s.categoryId,s.category),transferTo:s.targetId?account(s.targetId)||s.transferTo:s.transferTo}));}return result;}
function loadScheduledTransactions(){if(!native)throw Error("Open a budget first.");return {revision,rows:nr("SELECT * FROM scheduled_transactions WHERE deleted=0 ORDER BY txn_date,entity_id").map(r=>({...r,template:scheduleTemplate(r)}))};}
function scheduledProjection(from,to,budget=false){
 const accounts=nr("SELECT CAST(a.entity_id AS TEXT) id,a.name,a.on_budget AS onBudget FROM accounts a WHERE COALESCE(a.deleted,0)=0 AND NOT EXISTS(SELECT 1 FROM mfp_closed_accounts c WHERE c.account_id=a.entity_id)");
 return scheduleCore.projectedIncome(nr("SELECT * FROM scheduled_transactions WHERE deleted=0 AND paused=0 AND include_forecast=1 AND txn_date<=?",[to]),accounts,from,to,{budget});
}
function selectedScheduledTypes(data,plan){const ids=new Set(plan.scenarioIds);return new Set(data.scenarios.filter(s=>ids.has(s.id)&&s.kind==="income").flatMap(s=>s.details?.scheduledIncomeTypes??[]).filter(t=>scheduleCore.projectedTypes.includes(t)));}
function planningScheduleData(data,plan,start){
 const types=selectedScheduledTypes(data,plan);if(!types.size)return data;
 const endYear=Number(start.slice(0,4))+115,totals=new Map();
 for(const r of scheduledProjection(start,endYear+"-12-31"))if(types.has(r.incomeType)){const key=r.date.slice(0,4)+"|"+r.incomeType;totals.set(key,(totals.get(key)||0)+r.cents);}
 const imported=[...totals].map(([key,cents])=>{const [year,incomeType]=key.split("|");return {description:"Scheduled "+incomeType,incomeType,amount:cents/100,frequency:"Once",startDate:year===start.slice(0,4)?start:year+"-01-01",endDate:null};});
 if(types.has("Social Security")&&!imported.some(r=>r.incomeType==="Social Security"))imported.push({description:"Scheduled Social Security",incomeType:"Social Security",amount:0,frequency:"Once",startDate:start});
 let added=false;const ids=new Set(plan.scenarioIds);
 return {...data,scenarios:data.scenarios.map(s=>{if(!ids.has(s.id)||s.kind!=="income")return s;const rows=(s.details?.rows??[]).filter(r=>!types.has(r.incomeType));if(!added){rows.push(...imported);added=true;}return {...s,details:{...s.details,rows}};})};
}
function validateSchedule(t,rule,previous){
 const date=t.date,frequency=String(rule.frequency||"Once"),anchor=Number(rule.anchor_day)||Number(date?.slice(8,10));
 if(!scheduleCore.validDate(date)||!Object.hasOwn(scheduleCore.frequencies,frequency)||!Number.isFinite(t.amount)||!Number.isInteger(anchor)||anchor<1||anchor>31)throw Error("Invalid schedule date, frequency or amount.");
 const accountId=scheduleAccount(t.account),targetId=t.transferTo?scheduleAccount(t.transferTo):null;if(targetId===accountId)throw Error("Choose a different transfer account.");
 // Blank payees are allowed in planning templates; actual postings still use normal validation.
 const payeeId=no("SELECT entity_id FROM payees WHERE lower(trim(name))=lower(trim(?)) AND COALESCE(deleted,0)=0",[t.payee||""])?.entity_id??null,categoryId=scheduleCategoryId(targetId?t.transferCategory:t.category);
 const splits=t.splits?.map(s=>({...s,incomeType:checkedIncomeType(s.category,s.incomeType,!s.transferTo),categoryId:scheduleCategoryId(s.category),targetId:s.transferTo?scheduleAccount(s.transferTo):null}))||null;
 if(splits&&(!splits.length||splits.some(s=>!Number.isFinite(s.amount)||!s.amount||s.targetId===accountId)||splits.reduce((a,s)=>a+Math.round(s.amount*100),0)!==Math.round(t.amount*100)))throw Error("Invalid scheduled splits.");
 const end=rule.end_date||null,remaining=rule.remaining==null||rule.remaining===""?null:Number(rule.remaining),reminder=Number(rule.reminder_days??7),first=Number(rule.twice_a_month_start_day||1),second=Number(rule.second_day||15),interval=Number(rule.interval_count||1),unit=String(rule.interval_unit||"months");
 if(end&&(!scheduleCore.validDate(end)||end<date))throw Error("End date must not precede the next date.");
 if(remaining!=null&&(!Number.isInteger(remaining)||remaining<1||remaining>100000))throw Error("Invalid remaining occurrences.");
 if(!Number.isInteger(reminder)||reminder< -1||reminder>365)throw Error("Invalid reminder days.");
 if(frequency==="TwiceAMonth"&&(!Number.isInteger(first)||!Number.isInteger(second)||first<1||second>31||first>=second))throw Error("Choose two distinct days in ascending order.");
 const row={entity_id:previous?.entity_id||crypto.randomUUID(),account_id:accountId,payee_id:payeeId,category_id:categoryId,target_account_id:targetId,amount_milliunits:Math.round(t.amount*100)/100,txn_date:date,regular_date:previous&&date===previous.txn_date&&frequency===previous.frequency&&anchor===previous.anchor_day?previous.regular_date:date,frequency,twice_a_month_start_day:first,second_day:second,anchor_day:anchor,interval_count:interval,interval_unit:unit,end_date:end,remaining,reminder_days:reminder,estimate:rule.estimate?1:0,include_forecast:rule.include_forecast===false||rule.include_forecast===0?0:1,match_enabled:rule.match_enabled===false||rule.match_enabled===0?0:1,paused:rule.paused?1:0,deleted:0,memo:String(t.notes||""),payload_json:JSON.stringify({account:t.account,payee:t.payee,category:t.category,transferTo:t.transferTo,transferCategory:t.transferCategory,incomeType:checkedIncomeType(targetId?t.transferCategory:t.category,t.incomeType,!targetId&&!splits),splits})};
 if(frequency!=="Once")scheduleCore.nextDate(row.regular_date,row);return row;}
function advanceSchedule(scheduleId,expectedDate,action,transactionId=null){
 const row=no("SELECT * FROM scheduled_transactions WHERE entity_id=? AND deleted=0",[scheduleId]);if(!row||row.txn_date!==expectedDate||row.paused)throw Error("Schedule changed, is completed or is paused. Refresh and retry.");
 if(action==="fulfilled"&&transactionId==null)throw Error("Choose an actual transaction.");if(transactionId!=null){const actual=no("SELECT entity_id,account_id,transfer_transaction_id FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[transactionId]);if(!actual||String(actual.account_id)!==String(row.account_id))throw Error("Choose an actual transaction in the scheduled account.");const ids=[String(transactionId),String(actual.transfer_transaction_id||transactionId)];if(no("SELECT 1 FROM mfp_scheduled_occurrences WHERE transaction_id IN (?,?)",ids))throw Error("That transaction or its linked transfer already fulfills a schedule.");}
 nx("INSERT INTO mfp_scheduled_occurrences(entity_id,schedule_id,due_date,action,transaction_id,recorded_at) VALUES(?,?,?,?,?,?)",[crypto.randomUUID(),scheduleId,row.txn_date,action,transactionId==null?null:String(transactionId),new Date().toISOString()]);
 let remaining=row.remaining==null?null:row.remaining-1,next=scheduleCore.nextDate(row.regular_date||row.txn_date,row);while(next&&next<=row.txn_date)next=scheduleCore.nextDate(next,row);const finished=!next||remaining===0||(row.end_date&&next>row.end_date);
 nx("UPDATE scheduled_transactions SET txn_date=?,regular_date=?,remaining=?,deleted=? WHERE entity_id=?",[finished?row.txn_date:next,finished?row.regular_date:next,remaining,finished?1:0,scheduleId]);}
function maintainScheduled(input,baseline){
 if(!input||typeof input.action!=="string")throw Error("Invalid schedule action.");
 return commitWorkingCopy(()=>{const row=input.id?no("SELECT * FROM scheduled_transactions WHERE entity_id=? AND deleted=0",[input.id]):null;if(input.id&&!row)throw Error("Schedule no longer exists.");
  if(input.action==="save"){const next=validateSchedule(input.template,input.rule||{},row),keys=Object.keys(next);nx("INSERT INTO scheduled_transactions("+keys.join(",")+") VALUES("+keys.map(()=>"?").join(",")+") ON CONFLICT(entity_id) DO UPDATE SET "+keys.filter(k=>k!=="entity_id").map(k=>k+"=excluded."+k).join(","),keys.map(k=>next[k]));}
  else if(!row)throw Error("Select a schedule.");
  else if(input.action==="delete")nx("UPDATE scheduled_transactions SET deleted=1 WHERE entity_id=?",[row.entity_id]);
  else if(input.action==="pause"&&row.paused)nx("UPDATE scheduled_transactions SET paused=0 WHERE entity_id=?",[row.entity_id]);
  else if(input.action==="reschedule"){const next=scheduleCore.nextDate(row.regular_date||row.txn_date,row);if(!scheduleCore.validDate(input.date)||row.end_date&&input.date>row.end_date)throw Error("Invalid occurrence date.");if(next&&input.date>=next)throw Error("Reschedule before the next regular occurrence, or edit the recurring schedule instead.");nx("UPDATE scheduled_transactions SET txn_date=? WHERE entity_id=?",[input.date,row.entity_id]);}
  else if(input.action==="skip")advanceSchedule(row.entity_id,input.date,"skipped",null);
  else throw Error("Unknown schedule action.");
 },"Scheduled transaction: "+input.action,null,null,true,{kind:"catalog",baseline});}
function matchScheduledTransaction(t){if(!t||!scheduleCore.validDate(t.date)||!Number.isFinite(t.amount))return [];const account=no("SELECT entity_id FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[t.account]);if(!account)return [];
 const norm=s=>String(s||"").trim().toLowerCase(),groupFor=name=>no("SELECT pg.id FROM payees p JOIN mfp_payee_group_members m ON m.payee_id=CAST(p.entity_id AS TEXT) JOIN mfp_payee_groups pg ON pg.id=m.group_id WHERE COALESCE(p.deleted,0)=0 AND (lower(trim(p.name))=lower(trim(?)) OR lower(trim(pg.name))=lower(trim(?)))",[name,name])?.id,group=groupFor(t.payee||"");
 return nr("SELECT * FROM scheduled_transactions WHERE account_id=? AND deleted=0 AND paused=0 AND match_enabled=1 AND txn_date BETWEEN ? AND ?",[account.entity_id,scheduleCore.addDays(t.date,-7),scheduleCore.addDays(t.date,7)]).filter(r=>{const x=scheduleTemplate(r);if(!!x.transferTo!==!!t.transferTo||x.transferTo&&x.transferTo!==t.transferTo)return false;if(!x.transferTo&&norm(x.payee)!==norm(t.payee)&&!(group&&group===groupFor(x.payee)))return false;if(Math.sign(x.amount)!==Math.sign(t.amount))return false;return r.estimate||Math.round(x.amount*100)===Math.round(t.amount*100);}).map(r=>({id:r.entity_id,date:r.txn_date,payee:scheduleTemplate(r).payee,amount:r.amount_milliunits}));}

function loadPayeeCatalog(){
 if(!native)throw Error("Open a budget first.");
 return {revision,groups:nr("SELECT id,name,parent_id AS parentId FROM mfp_payee_groups ORDER BY name COLLATE NOCASE"),payees:nr("SELECT CAST(p.entity_id AS TEXT) AS id,p.name,m.group_id AS groupId,COALESCE(t.count,0) AS count,t.firstDate,t.lastDate FROM payees p LEFT JOIN (SELECT payee_id,COUNT(entity_id) AS count,MIN(txn_date) AS firstDate,MAX(txn_date) AS lastDate FROM transactions WHERE COALESCE(deleted,0)=0 GROUP BY payee_id) t ON t.payee_id=p.entity_id LEFT JOIN mfp_payee_group_members m ON m.payee_id=CAST(p.entity_id AS TEXT) WHERE trim(COALESCE(p.name,''))<>'' ORDER BY p.name COLLATE NOCASE")};
}
function assignPayeeGroup(input,baseline){
 if(input?.rename===true){
  const groupId=String(input.groupId||""),name=String(input.name??"").trim();
  if(!groupId||!name||name.length>200)throw Error("Enter a group name (1–200 characters).");
  return commitWorkingCopy(()=>{
   if(!no("SELECT id FROM mfp_payee_groups WHERE id=?",[groupId]))throw Error("Group no longer exists.");
   nx("UPDATE mfp_payee_groups SET name=? WHERE id=? AND name<>?",[name,groupId,name]);
  },"Rename payee group to "+name,null,false,true,{kind:"catalog",baseline});
 }
 const ids=[...new Set((Array.isArray(input?.payeeIds)?input.payeeIds:[]).map(String))];
 if(!ids.length||ids.length>20000)throw Error("Select at least one payee.");
 if(input.unlink===true){
  const groupId=String(input.groupId||"");if(!groupId)throw Error("Select a group to unlink from.");
  return commitWorkingCopy(()=>{
   if(!no("SELECT id FROM mfp_payee_groups WHERE id=?",[groupId]))throw Error("Group no longer exists.");
   for(const id of ids){
    if(!no("SELECT payee_id FROM mfp_payee_group_members WHERE payee_id=? AND group_id=?",[id,groupId]))throw Error("Payee is no longer linked to this group.");
    nx("DELETE FROM mfp_payee_group_members WHERE payee_id=? AND group_id=?",[id,groupId]);
   }
  },"Unlink "+ids.length+" payee(s) from group",null,false,true,{kind:"catalog",baseline});
 }
 const groupId=input.groupId?String(input.groupId):crypto.randomUUID(),name=String(input.name??"").trim(),parentId=input.parentId?String(input.parentId):null;
 return commitWorkingCopy(()=>{
  if(input.groupId){if(!no("SELECT id FROM mfp_payee_groups WHERE id=?",[groupId]))throw Error("Group no longer exists.");}
  else{if(!name||name.length>200)throw Error("Enter a group name (1–200 characters).");if(parentId&&!no("SELECT id FROM mfp_payee_groups WHERE id=?",[parentId]))throw Error("Parent group no longer exists.");nx("INSERT INTO mfp_payee_groups(id,name,parent_id) VALUES(?,?,?)",[groupId,name,parentId]);}
  for(const id of ids){if(!no("SELECT entity_id FROM payees WHERE CAST(entity_id AS TEXT)=?",[id]))throw Error("Payee no longer exists.");nx("INSERT INTO mfp_payee_group_members(payee_id,group_id) VALUES(?,?) ON CONFLICT(payee_id) DO UPDATE SET group_id=excluded.group_id",[id,groupId]);}
 },"Assign "+ids.length+" payee(s) to group",null,false,true,{kind:"catalog",baseline});
}
let auditTables=new Map();
function encoded(side,col){
 const v=side+"."+qi(col);
 return "json_array(typeof("+v+"),CASE typeof("+v+") WHEN 'blob' THEN hex("+v+") WHEN 'text' THEN hex(CAST("+v+" AS BLOB)) WHEN 'null' THEN NULL WHEN 'real' THEN printf('%!.26g',"+v+") ELSE CAST("+v+" AS TEXT) END)";
}
function snapshotExpr(side,cols){return "json_array("+[encoded(side,"rowid"),...cols.map(c=>encoded(side,c))].join(",")+")";}
function installAudit(){
 tx(()=>{nx("CREATE TABLE IF NOT EXISTS mfp_category_order (entity_id TEXT PRIMARY KEY,position INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS mfp_closed_accounts (account_id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS mfp_s6_account_order (account_id PRIMARY KEY,position INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS mfp_s6_reconciliation_statement (account_id TEXT PRIMARY KEY,statement_date TEXT NOT NULL,statement_cents INTEGER NOT NULL)");if(!nr("PRAGMA table_info(accounts)").some(c=>["note","notes","memo"].includes(c.name)))nx("ALTER TABLE accounts ADD COLUMN note TEXT");});
 auditTables=new Map();
 nx("CREATE TEMP TABLE IF NOT EXISTS mfp_s6_capture(seq INTEGER PRIMARY KEY,table_name TEXT NOT NULL,old_json TEXT,new_json TEXT); CREATE TEMP TABLE IF NOT EXISTS mfp_s6_recording(onoff INTEGER NOT NULL); DELETE FROM mfp_s6_recording; INSERT INTO mfp_s6_recording VALUES(0);");
 for(const table of TRACKED){
  const cols=nr("PRAGMA table_info("+qi(table)+")").map(x=>x.name);
  if(!cols.length)throw Error("History table unavailable: "+table);
  if(cols.some(c=>["rowid","_rowid_","oid"].includes(c.toLowerCase())))throw Error("Unsupported rowid alias: "+table);
  auditTables.set(table,cols);
  for(const [event,oldv,newv] of [["INSERT","NULL",snapshotExpr("NEW",cols)],["UPDATE",snapshotExpr("OLD",cols),snapshotExpr("NEW",cols)],["DELETE",snapshotExpr("OLD",cols),"NULL"]]){
   nx("CREATE TEMP TRIGGER IF NOT EXISTS "+qi("mfp_s6_audit_"+table+"_"+event)+" AFTER "+event+" ON main."+qi(table)+" WHEN (SELECT onoff FROM mfp_s6_recording)=1 BEGIN INSERT INTO mfp_s6_capture(table_name,old_json,new_json) VALUES("+qs(table)+","+oldv+","+newv+"); END;");
  }
 }
 // SQLite REPLACE can delete an existing row; enable recursive triggers so the
 // deletion is captured, along with the replacement insert.
 nx("PRAGMA recursive_triggers=ON");
}
function startCapture(){nx("DELETE FROM temp.mfp_s6_capture; UPDATE temp.mfp_s6_recording SET onoff=1; DELETE FROM mfp_s6_dirty_month;");}
function endCapture(){nx("UPDATE temp.mfp_s6_recording SET onoff=0");return nr("SELECT table_name,old_json,new_json FROM temp.mfp_s6_capture ORDER BY seq").filter(x=>x.old_json!==x.new_json);}
function scalar(v){
 if(!Array.isArray(v)||v.length!==2)throw Error("Invalid history value");
 const [type,x]=v;
 if(type==="null"&&x===null)return "NULL";
 if((type==="text"||type==="blob")&&typeof x==="string"&&/^(?:[0-9a-fA-F]{2})*$/.test(x))return type==="blob"?"X'"+x+"'":"CAST(X'"+x+"' AS TEXT)";
 if(type==="integer"&&typeof x==="string"&&/^-?\d+$/.test(x))return x;
 if(type==="real"&&typeof x==="string"&&/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(x)&&Number.isFinite(Number(x)))return x;
 throw Error("Unsupported history value");
}
function replayChange(change,forward){
 const table=change.table_name,cols=auditTables.get(table);if(!cols)throw Error("Unrecognized history table");
 const before=forward?change.old_json:change.new_json,after=forward?change.new_json:change.old_json;
 const parse=x=>{if(x===null)return null;const a=JSON.parse(x);if(!Array.isArray(a)||a.length!==cols.length+1)throw Error("History columns no longer match");return a.map(scalar);};
 const a=parse(before),b=parse(after),names=["rowid",...cols.map(qi)],tn=qi(table);
 if(a){
  const where=names.map((c,i)=>c+" IS "+a[i]).join(" AND ");
  if(no("SELECT COUNT(*) AS n FROM "+tn+" WHERE "+where).n!==1)throw Error("History conflict: original row no longer matches.");
  if(!b)nx("DELETE FROM "+tn+" WHERE rowid="+a[0]);
  else nx("UPDATE "+tn+" SET "+names.map((c,i)=>c+"="+b[i]).join(",")+" WHERE rowid="+a[0]);
 }else if(b)nx("INSERT INTO "+tn+"("+names.join(",")+") VALUES("+b.join(",")+")");
 else throw Error("Empty history change.");
}
function saveHistory(description,changes,scope="transaction"){
 if(!changes.length)return;
 nx("DELETE FROM mfp_s6_history WHERE applied=0");
 nx("INSERT INTO mfp_s6_history(description,created,scope,changes_json,applied) VALUES(?,?,?,?,1)",[description||"Edit transaction",new Date().toISOString(),scope,JSON.stringify(changes)]);
 nx("DELETE FROM mfp_s6_history WHERE id NOT IN (SELECT id FROM mfp_s6_history ORDER BY id DESC LIMIT 50)");
}
function historyInfo(){if(!native)throw Error("No open database");return {undo:no("SELECT COUNT(*) AS n FROM mfp_s6_history WHERE applied=1").n,redo:no("SELECT COUNT(*) AS n FROM mfp_s6_history WHERE applied=0").n,revision};}
function moveHistory(forward,atomic=false){
 if(!native)throw Error("No open database");const start=performance.now();
 const entry=no("SELECT * FROM mfp_s6_history WHERE applied=? ORDER BY id "+(forward?"ASC":"DESC")+" LIMIT 1",[forward?0:1]);
 if(!entry)return {changed:false,...historyInfo()};
 const next=crypto.randomUUID(),scope=historyTestScope(entry.scope),old=scope?testEditorRow(scope.id):null;let calculation,calcMs=0;
 (atomic?fn=>fn():tx)(()=>{
  nx("UPDATE temp.mfp_s6_recording SET onoff=0; DELETE FROM mfp_s6_dirty_month;");
  const changes=JSON.parse(entry.changes_json);if(!Array.isArray(changes))throw Error("Invalid history entry");
  for(const change of forward?changes:[...changes].reverse())replayChange(change,forward);
  const after=scope?testEditorRow(scope.id):null;
  const delta=eligibleTestRow(old)&&eligibleTestRow(after)&&old.month===after.month&&old.category_id===after.category_id&&old.account_id===after.account_id?{month:old.month,category:old.on_budget===1?old.category_id:null,cents:Number(after.cents)-Number(old.cents)}:null;
  const calcStart=performance.now();const maintenance=historyMaintenanceScope(entry.scope);calculation=maintenance?refreshMaintenance(maintenance,changes):refreshDirtyMonths(delta);calcMs=performance.now()-calcStart;
  if(nr("PRAGMA foreign_key_check").length)throw Error("History would violate foreign keys");
  nx("UPDATE mfp_s6_history SET applied=? WHERE id=?",[forward?1:0,entry.id]);
  nx("UPDATE mfp_opfs_stage1_meta SET revision=? WHERE id=1",[next]);
 });
 revision=next;readerImages.set(adapter,occToken(revision));
 const commitMs=performance.now()-start;return {changed:true,description:entry.description,commitMs,calculation,calcMs,patch:scope?editPatch(scope.id):null,...historyInfo()};
}

/* One amount-only edit cannot change the historical month range, category
   membership, split membership, or number of source lines. Propagate only
   changed balances and stop as soon as the old and new carry agree. */
function calcReport(path,reason=""){return {path,reason,dirtyMonths:0,activityWrites:0,balanceVisited:0,balanceWrites:0,summaryVisited:0,summaryWrites:0,batches:0};}
function writeCalcBatch(table,keys,columns,changes,stats){
 // All table/column names are fixed by the caller; values are bound.
 if(!changes.length)return;
 const names=[...keys,...columns];
 for(let i=0;i<changes.length;i+=80){
  const part=changes.slice(i,i+80),marks=part.map(()=> "("+names.map(()=>"?").join(",")+")").join(",");
  nx("WITH patch("+names.join(",")+") AS (VALUES "+marks+") UPDATE "+table+" AS dest SET "+columns.map(c=>c+"=patch."+c).join(",")+" FROM patch WHERE "+keys.map(k=>"dest."+k+"=patch."+k).join(" AND "),part.flat());
  stats.batches++;
 }
}
function refreshAmountDelta(delta,months){
 const stats=calcReport("amount-delta");stats.dirtyMonths=months.length;
 if(months.length!==1||months[0]!==delta.month||delta.month==="!"||!Number.isSafeInteger(delta.cents))return {fallback:"delta does not match dirty month"};
 const m=delta.month,cat=delta.category,immediate="Category/__ImmediateIncome__",deferred="Category/__DeferredIncome__",split="Category/__Split__";
 // A changed amount cannot move the bounds, but a calendar rollover can.
 const bounds=no("SELECT MIN(month) AS lo,MAX(month) AS hi FROM mfp_monthly_summary");
 if(!bounds?.lo||m<bounds.lo||m>bounds.hi)return {fallback:"month outside cached range"};
 const current=no("SELECT date('now','localtime','start of month') AS month").month;
 if(current<bounds.lo||current>bounds.hi)return {fallback:"calendar month outside cached range"};
 if(cat==null||cat===split||delta.cents===0){nx("DELETE FROM mfp_s6_dirty_month");stats.path="no-budget-effect";return stats;}
 const first=no("SELECT * FROM mfp_monthly_summary WHERE month=?",[m]);
 if(!first)return {fallback:"missing summary month"};
 const effects=new Map(),updates=[];
 if(cat!==immediate&&cat!==deferred){
  const prior=no("SELECT activity_cents FROM mfp_monthly_activity WHERE month=? AND category_id=?",[m,cat]);
  if(!prior||!Number.isSafeInteger(Number(prior.activity_cents)+delta.cents))return {fallback:"missing or invalid activity bucket"};
  const newActivity=Number(prior.activity_cents)+delta.cents;
  // Preflight before changing cache rows. Invalid category IDs may have an
  // activity row without any category balance; keep that activity only.
  if(no("SELECT 1 AS ok FROM categories WHERE entity_id=?",[cat])){
   const list=nr("SELECT month,beginning,budgeted,activity,ending,handling,next_buffer_reduction FROM mfp_monthly_balances WHERE category_id=? AND month>=? ORDER BY month",[cat,m]);
   if(!list.length||list[0].month!==m||list.at(-1).month!==bounds.hi)return {fallback:"missing category balance range"};
   let beginning=Number(list[0].beginning);
   for(let i=0;i<list.length;i++){
    const r=list[i];stats.balanceVisited++;
    const activity=i===0?newActivity:Number(r.activity),ending=beginning+Number(r.budgeted)+activity,reduction=ending<0&&r.handling==="AffectsBuffer"?-ending:0;
    if(beginning!==Number(r.beginning)||activity!==Number(r.activity)||ending!==Number(r.ending)||reduction!==Number(r.next_buffer_reduction)){
     updates.push([r.month,cat,beginning,activity,ending,reduction]);
     const e=ending-Number(r.ending),d=reduction-Number(r.next_buffer_reduction);
     if(e||d)effects.set(r.month,{ending:e,reduction:d});
    }
    beginning=reduction?0:ending;
    // No later activity changed. Once the next beginning matches its
    // existing value, all subsequent category rows remain valid.
    if(i+1<list.length&&beginning===Number(list[i+1].beginning))break;
   }
  }
  nx("UPDATE mfp_monthly_activity SET activity_cents=? WHERE month=? AND category_id=?",[newActivity,m,cat]);stats.activityWrites++;
 }
 writeCalcBatch("mfp_monthly_balances",["month","category_id"],["beginning","activity","ending","next_buffer_reduction"],updates,stats);stats.balanceWrites=updates.length;
 if(!effects.size&&cat!==immediate&&cat!==deferred){nx("DELETE FROM mfp_s6_dirty_month");return stats;}
 const summaries=nr("SELECT * FROM mfp_monthly_summary WHERE month>=? ORDER BY month",[m]);
 // Start with the exact cached opening available amount; prior months cannot
 // have changed. Every overspending delta is released in the following month.
 let available=Number(first.available)-Number(first.immediate)-Number(first.deferred_released)+Number(first.budgeted)+Number(first.previous_overspending);
 let priorReduction=0,priorDeferred=0;
 const summaryUpdates=[],lastEffect=[...effects.keys()].at(-1)||m;
 for(let i=0;i<summaries.length;i++){
  const r=summaries[i],effect=effects.get(r.month)||{ending:0,reduction:0};stats.summaryVisited++;
  const immediateNow=Number(r.immediate)+(i===0&&cat===immediate?delta.cents:0);
  const deferredNow=Number(r.deferred_received)+(i===0&&cat===deferred?delta.cents:0);
  const released=Number(r.deferred_released)+priorDeferred;
  const previous=Number(r.previous_overspending)+priorReduction;
  const bucket=Number(r.bucket_total)+effect.ending,budgeted=Number(r.budgeted);
  available+=immediateNow+released-budgeted-previous;
  const carry=available-immediateNow-released+budgeted;
  const vals=[immediateNow,deferredNow,released,bucket,previous,available,carry],keys=["immediate","deferred_received","deferred_released","bucket_total","previous_overspending","available","carryover"];
  if(keys.some((k,j)=>Number(r[k])!==vals[j]))summaryUpdates.push([r.month,...vals]);
  priorReduction=effect.reduction;priorDeferred=i===0&&cat===deferred?delta.cents:0;
  if(r.month>=lastEffect&&!priorReduction&&!priorDeferred&&available===Number(r.available))break;
 }
 writeCalcBatch("mfp_monthly_summary",["month"],["immediate","deferred_received","deferred_released","bucket_total","previous_overspending","available","carryover"],summaryUpdates,stats);stats.summaryWrites=summaryUpdates.length;
 nx("DELETE FROM mfp_s6_dirty_month");return stats;
}

function refreshDirtyMonths(delta=null){
 const months=nr("SELECT month FROM mfp_s6_dirty_month ORDER BY month").map(r=>r.month);
 if(!months.length)return calcReport("no-dirty-months");
 let reason=delta?"":"general transaction or legacy history";
 if(delta){const result=refreshAmountDelta(delta,months);if(!result.fallback)return result;reason=result.fallback;}
 const stats=calcReport("month-view",reason);stats.dirtyMonths=months.length;
 const fallback=why=>{refreshBudgetCache(adapter);nx("DELETE FROM mfp_s6_dirty_month");stats.path="full-rebuild";stats.reason=why;return stats;};
 if(reason==="calendar month outside cached range"||reason==="month outside cached range")return fallback(reason);
 const summaries=nr("SELECT * FROM mfp_monthly_summary ORDER BY month");
 if(!summaries.length||months.includes("!"))return fallback("missing summary or invalid date");
 const lo=summaries[0].month,hi=summaries.at(-1).month;
 if(months.some(m=>m<=lo||m>=hi)){
  const bounds=no("SELECT MIN(month) AS lo,MAX(month) AS hi FROM mfp_budget_months");
  if(bounds.lo!==lo||bounds.hi!==hi)return fallback("budget month range changed");
 }
 const immediate="Category/__ImmediateIncome__",deferred="Category/__DeferredIncome__",split="Category/__Split__";
 const touched=new Map(),income=new Map(summaries.map(r=>[r.month,{immediate:Number(r.immediate)||0,deferred_received:Number(r.deferred_received)||0}]));
 for(const month of months){
  if(!income.has(month))return fallback("dirty month missing from summary");
  const old=new Map(nr("SELECT category_id,activity_cents FROM mfp_monthly_activity WHERE month=?",[month]).map(x=>[x.category_id,x.activity_cents]));
  const values=new Map(nr("SELECT category_id,SUM(cents) AS activity_cents FROM mfp_budget_lines WHERE month=? AND category_id IS NOT NULL GROUP BY category_id",[month]).map(x=>[x.category_id,x.activity_cents]));
  income.set(month,{immediate:Number(values.get(immediate))||0,deferred_received:Number(values.get(deferred))||0});
  values.delete(immediate);values.delete(deferred);values.delete(split);
  for(const cat of new Set([...old.keys(),...values.keys()])){
   if(old.has(cat)&&values.has(cat)&&Number(old.get(cat))===Number(values.get(cat)))continue;
   if(values.has(cat))nx("INSERT OR REPLACE INTO mfp_monthly_activity(month,category_id,activity_cents) VALUES(?,?,?)",[month,cat,values.get(cat)]);
   else nx("DELETE FROM mfp_monthly_activity WHERE month=? AND category_id=?",[month,cat]);
   stats.activityWrites++;
   if(!touched.has(cat)||month<touched.get(cat))touched.set(cat,month);
  }
 }
 if(!touched.size&&summaries.every(r=>{const inc=income.get(r.month);return inc.immediate===Number(r.immediate)&&inc.deferred_received===Number(r.deferred_received); })){nx("DELETE FROM mfp_s6_dirty_month");return stats;}
 const deltas=new Map(),cats=new Set(nr("SELECT entity_id FROM categories").map(r=>r.entity_id));
 const updateBalance=adapter.prepare("UPDATE mfp_monthly_balances SET beginning=?,activity=?,ending=?,next_buffer_reduction=? WHERE month=? AND category_id=?");
 try{for(const [cat,month] of touched){
  if(!cats.has(cat))continue;
  const list=nr("SELECT b.*,COALESCE(a.activity_cents,0) AS new_activity FROM mfp_monthly_balances b LEFT JOIN mfp_monthly_activity a ON a.month=b.month AND a.category_id=b.category_id WHERE b.category_id=? AND b.month>=? ORDER BY b.month",[cat,month]);
  if(!list.length||list[0].month!==month||list.at(-1).month!==hi)return fallback("category balance range missing");
  let beginning=Number(list[0].beginning);
  for(const r of list){
   stats.balanceVisited++;
   const activity=Number(r.new_activity),ending=beginning+Number(r.budgeted)+activity,reduction=ending<0&&r.handling==="AffectsBuffer"?-ending:0;
   if(beginning!==Number(r.beginning)||activity!==Number(r.activity)||ending!==Number(r.ending)||reduction!==Number(r.next_buffer_reduction)){
    updateBalance.run([beginning,activity,ending,reduction,r.month,cat]);stats.balanceWrites++;
    const d=deltas.get(r.month)||{ending:0,reduction:0};d.ending+=ending-Number(r.ending);d.reduction+=reduction-Number(r.next_buffer_reduction);deltas.set(r.month,d);
   }
   beginning=reduction?0:ending;
  }
 }}finally{updateBalance.free();}
 let available=0,previous=0;
 const updateSummary=adapter.prepare("UPDATE mfp_monthly_summary SET immediate=?,deferred_received=?,deferred_released=?,bucket_total=?,previous_overspending=?,available=?,carryover=? WHERE month=?");
 try{for(let i=0;i<summaries.length;i++){
  const r=summaries[i],m=r.month,inc=income.get(m),d=deltas.get(m)||{ending:0,reduction:0};stats.summaryVisited++;
  // At the first cached month the view can still release deferred income
  // from the preceding month only if that month exists in the source.
  const released=i?income.get(summaries[i-1].month).deferred_received:Number(r.deferred_released)||0;
  const bucket=Number(r.bucket_total)+d.ending,budgeted=Number(r.budgeted);
  available+=inc.immediate+released-budgeted-previous;
  const carry=available-inc.immediate-released+budgeted;
  const vals=[inc.immediate,inc.deferred_received,released,bucket,previous,available,carry];
  const keys=["immediate","deferred_received","deferred_released","bucket_total","previous_overspending","available","carryover"];
  if(keys.some((k,j)=>Number(r[k])!==vals[j])){updateSummary.run([...vals,m]);stats.summaryWrites++;}
  previous=(Number(summaries[i+1]?.previous_overspending)||0)+d.reduction;
 }}finally{updateSummary.free();}
 nx("DELETE FROM mfp_s6_dirty_month");return stats;
}


function installPerformanceIndexes(){
 if(no("SELECT value FROM mfp_s6_settings WHERE key='performance-v282'")?.value==="1")return;
 tx(()=>{
  nx("CREATE INDEX IF NOT EXISTS mfp_s6_grid_date ON transactions(txn_date DESC,entity_id) WHERE COALESCE(deleted,0)=0; CREATE INDEX IF NOT EXISTS mfp_s6_grid_account_date ON transactions(account_id,txn_date DESC,entity_id) WHERE COALESCE(deleted,0)=0; CREATE INDEX IF NOT EXISTS mfp_s6_counterpart ON mfp_split_transfers(counterpart_id);");
  nx("INSERT OR REPLACE INTO mfp_s6_settings VALUES('performance-v282','1')");
 });
}
function testEditorRow(id){
 return no("SELECT t.entity_id AS id,t.account_id,t.category_id,t.amount_milliunits AS amount,CAST(ROUND(t.amount_milliunits*100) AS INTEGER) AS cents,date(t.txn_date,'start of month') AS month,t.cleared,t.target_account_id,t.transfer_transaction_id,CASE WHEN a.on_budget=1 THEN 1 ELSE 0 END AS on_budget,a.deleted AS account_deleted,COALESCE(a.hidden,0) AS account_hidden,COALESCE(n.notes,'') AS notes,EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id) AS is_split,EXISTS(SELECT 1 FROM mfp_split_transfers x WHERE x.counterpart_id=t.entity_id) AS is_counterpart FROM transactions t JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN mfp_transaction_notes n ON n.transaction_id=t.entity_id WHERE t.entity_id=? AND COALESCE(t.deleted,0)=0",[id]);
}
function eligibleTestRow(r){return !!r&&!Number(r.account_deleted)&&!Number(r.account_hidden)&&!r.target_account_id&&!r.transfer_transaction_id&&!r.is_split&&!r.is_counterpart&&!/reconciled/i.test(String(r.cleared||""));}
function accountPatch(id){const r=no("SELECT account_id,balance FROM mfp_s6_account_balance WHERE account_id=?",[id]);return r?{id:r.account_id,balance:r.balance}:null;}
function editPatch(id){const r=testEditorRow(id);if(!r)return null;return {id:r.id,amount:Number(r.amount),notes:r.notes,account:accountPatch(r.account_id)};}
function editTestTransaction(id,amount,notes,baseline){
 if(!native)throw Error("No open database");
 if(!baseline||baseline.revision!==revision)throw conflict();
 if(typeof amount!=="number"||!Number.isFinite(amount)||!Number.isSafeInteger(Math.round(amount*100)))throw Error("Invalid amount");
 amount=Math.round(amount*100)/100;notes=String(notes??"");
 const start=performance.now(),old=testEditorRow(id);if(!eligibleTestRow(old))throw Error("This editor only changes ordinary unreconciled transactions.");
 if(no("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='mfp_closed_accounts'")&&no("SELECT 1 AS ok FROM mfp_closed_accounts WHERE account_id=?",[old.account_id]))throw Error("Reopen this account before editing transactions.");
 if(Number(old.amount)===amount&&old.notes===notes)return {revision,commitMs:0,calcMs:0,changeCount:0,unchanged:true,patch:editPatch(id),history:historyInfo()};
 const next=crypto.randomUUID();let calcMs=0,changeCount=0,mutationMs=0,historyMs=0,flushMs=0,calculation=calcReport("note-only");
 nx("BEGIN IMMEDIATE");
 try{
  const m=performance.now();startCapture();
  if(Number(old.amount)!==amount)nx("UPDATE transactions SET amount_milliunits=? WHERE entity_id=?",[amount,id]);
  if(old.notes!==notes)nx("INSERT INTO mfp_transaction_notes(transaction_id,notes) VALUES(?,?) ON CONFLICT(transaction_id) DO UPDATE SET notes=excluded.notes",[String(id),notes]);
  const changes=endCapture();changeCount=changes.length;mutationMs=performance.now()-m;
  const t=performance.now();
  if(Number(old.amount)!==amount){
   const newCents=no("SELECT CAST(ROUND(amount_milliunits*100) AS INTEGER) AS cents FROM transactions WHERE entity_id=?",[id]).cents;
   // The editor cannot modify date, category, account, splits or transfers.
   // Exactly one existing source line changes its amount; no row-count changes.
   calculation=refreshDirtyMonths({month:old.month,category:old.on_budget===1?old.category_id:null,cents:Number(newCents)-Number(old.cents)});
  }
  calcMs=performance.now()-t;
  const h=performance.now();saveHistory("Edit transaction amount/notes",changes,JSON.stringify({kind:"testAmountNotes",id}));nx("UPDATE mfp_opfs_stage1_meta SET revision=? WHERE id=1",[next]);historyMs=performance.now()-h;
  const f=performance.now();nx("COMMIT");flushMs=performance.now()-f;
 }catch(e){try{nx("ROLLBACK");}catch{}throw e;}
 revision=next;readerImages.set(adapter,occToken(revision));const commitMs=performance.now()-start;
 return {revision,commitMs,calcMs,changeCount,mutationMs,historyMs,flushMs,calculation,patch:editPatch(id),history:historyInfo()};
}
function historyTestScope(scope){try{const x=JSON.parse(scope);if(x.kind==="testAmountNotes"&&(typeof x.id==="string"||typeof x.id==="number"))return x;}catch{}return null;}

function openDb(full=false){
 native=new pool.OpfsSAHPoolDb(PATH,"w");native.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-4096;");
 // Maintain original schema-5 foreign key enforcement behavior; domain routines
 // already check foreign_key_check. Schema 6 will explicitly review constraints.
 const counts=verify(native,full||one(native,"PRAGMA user_version").user_version===5);native.exec("CREATE TABLE IF NOT EXISTS mfp_opfs_stage1_meta(id INTEGER PRIMARY KEY CHECK(id=1), revision TEXT NOT NULL); INSERT OR IGNORE INTO mfp_opfs_stage1_meta VALUES(1,lower(hex(randomblob(16))));");
 installSchema6();installSchema7();installSchema8();installSchema9();installSchema10();revision=one(native,"SELECT revision FROM mfp_opfs_stage1_meta WHERE id=1").revision;adapter=compat(native);installAudit();if(no("SELECT COUNT(*) AS n FROM mfp_s6_dirty_month").n)tx(refreshDirtyMonths);installPerformanceIndexes();invalidActivityCache=null;return counts;
}
async function initializeStorage(){await init();if(!native&&CHECKOUT_MODE&&pool.getFileNames().includes(RESTORE_ROLLBACK))await recoverRestore();if(native)return {connected:true,revision};if(!pool.getFileNames().includes(PATH))return {connected:false};progress("Open existing budget copy (structural validation)");
 let from=null;const backup="/pre-ds10-upgrade.sqlite";let probe;
 try{
  probe=new pool.OpfsSAHPoolDb(PATH,"r");from=one(probe,"PRAGMA user_version").user_version;verify(probe,false);probe.close();probe=null;
  if(from<SCHEMA&&!pool.getFileNames().includes(backup)){const bytes=pool.exportFile(PATH);await pool.importDb(backup,bytes);probe=new pool.OpfsSAHPoolDb(backup,"r");verify(probe);probe.close();probe=null;}
  return {connected:true,counts:openDb(),revision,schema:SCHEMA,upgradedFrom:from<SCHEMA?from:null};
 }catch(e){probe?.close();closeDb();throw e;}}
async function importCopy(bytes,checkoutTest=false){await init();if(native||pool.getFileNames().includes(PATH))throw Error("An OPFS budget copy already exists. Export it first; this stage refuses overwrites.");
 // Stage under a unique name and validate before installing. The input file is
 // only read by the UI, never given a writable handle.
 const stage="/candidate-"+crypto.randomUUID()+".sqlite";let candidate;
 try{progress("Import budget copy into isolated OPFS");await pool.importDb(stage,new Uint8Array(bytes));candidate=new pool.OpfsSAHPoolDb(stage,"r");const counts=checkoutTest?requireCheckoutTest(candidate):verify(candidate);candidate.close();candidate=null;
 progress("Install validated budget copy");await pool.importDb(PATH,new Uint8Array(bytes));openDb();return {connected:true,counts,revision,schema:SCHEMA};}
 catch(e){closeDb();if(pool.getFileNames().includes(PATH))pool.unlink(PATH);throw e;}
 finally{candidate?.close();if(pool.getFileNames().includes(stage))pool.unlink(stage);}
}
async function exportCopy(){if(!native)throw Error("No open database");progress("Export explicit SQLite copy");return new Uint8Array(verifiedSchema10Bytes(sqlite.capi.sqlite3_js_db_export(native.pointer)));}
async function discardCopy(){await init();closeDb();if(pool.getFileNames().includes(PATH))pool.unlink(PATH);return {connected:false};}
function commitWorkingCopy(mutator,description,afterContext,budgetEdit,skipBudgetRefresh,scope){
 if(!native)throw Error("No open database");
 if(!["transaction","budget","category","catalog","account","copy"].includes(scope?.kind))throw Error("Unsupported maintenance scope.");
 if(!scope.baseline||scope.baseline.revision!==revision)throw conflict();
 const start=performance.now(),next=crypto.randomUUID();let changeCount=0,calcMs=0,calculation;
 tx(()=>{
  startCapture();const value=mutator(adapter);if(value?.then)throw Error("Mutator must be synchronous");
  const changes=endCapture();changeCount=changes.length;
  const t=performance.now();calculation=refreshMaintenance(scope,changes);calcMs=performance.now()-t;if(nr("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");
  saveHistory(description,changes,scope.kind==="transaction"?"transaction":JSON.stringify({kind:scope.kind,month:scope.month,categoryId:scope.categoryId,categoryIds:scope.categoryIds}));
  nx("UPDATE mfp_opfs_stage1_meta SET revision=? WHERE id=1",[next]);
 });
 revision=next;readerImages.set(adapter,occToken(revision));
 return {revision,description,commitMs:performance.now()-start,calcMs,changeCount,calculation,history:historyInfo()};
}

function verifyTransactionLinks(){return verifyLinks(native);}
function verifyBudget(){return verifyBudgetImage(native,revision,progress);}
/* Port of v278 domain SQL routines to persistent OPFS. All database operations run in the worker. */
const window={MFPMemoryDiagnostics:null};
/* Shared demo lookup tables. Replace with imported payee/category records when local database is ready. */
window.TransactionLookups=(()=>{
const payees=["Paycheck","Grocery Store","Utility Company","Supermarket","Deposit","Interest","Gas Station","Sample Contribution","Dividend"];
const groups=[
 {name:"Income",children:["Income","Interest Income","Investment Income"]},
 {name:"Everyday Expenses",children:["Groceries","Household","Utilities","Transportation"]},
 {name:"Other",children:["Transfer"]}
];
const incomeCategories=["Income Available This Month","Income Available Next Month"];
const INCOME_THIS="Category/__ImmediateIncome__",INCOME_NEXT="Category/__DeferredIncome__";
function incomeCode(name){const v=String(name||"").trim();if(v===INCOME_THIS)return INCOME_THIS;if(v===INCOME_NEXT)return INCOME_NEXT;const label=incomeCategory(v);return label===incomeCategories[0]?INCOME_THIS:label===incomeCategories[1]?INCOME_NEXT:null;}
function incomeCategory(name){const raw=String(name||"").trim();if(raw===INCOME_THIS)return incomeCategories[0];if(raw===INCOME_NEXT)return incomeCategories[1];const n=raw.toLowerCase().replace(/[^a-z]/g,"");return /^(?:income)?(?:available)?nextmonth$|^incomeincomenextmonth$|^incomeincomeavailablenextmonth$/.test(n)?incomeCategories[1]:/^(?:income)?(?:available)?thismonth$|^incomeincome(?:available)?thismonth$/.test(n)?incomeCategories[0]:null;}
const categories=groups.flatMap(g=>g.children.map(name=>({group:g.name,name,key:g.name+" → "+name})));
function payeeMatches(query){const q=query.trim().toLocaleLowerCase();return [...new Set(payees)].filter(p=>!q||p.toLocaleLowerCase().includes(q)).sort((a,b)=>a.localeCompare(b));}
function categoryMatches(query){const q=query.trim().toLocaleLowerCase();return [...incomeCategories.map(key=>({key,name:key,group:"Income"})),...(importedVisible?[...importedVisible].map(key=>({key,name:key,group:key.split(" → ")[0]})):categories).filter(c=>!incomeCategory(c.key))].filter(c=>!q||c.key.toLocaleLowerCase().includes(q)||c.name.toLocaleLowerCase().includes(q));}
function addPayee(name){if(name&&!payees.some(p=>p.toLocaleLowerCase()===name.toLocaleLowerCase()))payees.push(name);}
let importedKnown=null,importedVisible=null;
function setImportedPayees(names){payees.splice(0,payees.length,...names);}
function setImportedCategories(all,visible){importedKnown=all?new Set(all):null;importedVisible=visible?new Set(visible):null;}
function isVisibleCategory(name){return !!incomeCategory(name)||!importedVisible||importedVisible.has(name);}
function findCategory(name){const income=incomeCategory(name);if(income)return {name:income,key:income};if(importedKnown)return importedKnown.has(name)?{name,key:name}:undefined;return categories.find(c=>c.name===name||c.key===name);}
function categoryProblem(t,accounts){
 const account=accounts.find(a=>a.name===t.account);
 if(!account?.onBudget||t.type==="transfer")return "";

 if(t.splits){const bad=t.splits.filter(s=>s.type!=="transfer"&&!s.transferTo&&!findCategory(s.category));return bad.length?"Invalid split category: "+bad.map(s=>s.category||"(missing)").join(", "):"";}
 return !t.category?"Missing category":!findCategory(t.category)?"Invalid category: "+t.category:"";
}
return {incomeCategory,incomeCode,setImportedPayees,payeeMatches,categoryMatches,addPayee,findCategory,categoryProblem,setImportedCategories,isVisibleCategory};
})();

function refreshTransactionBudgetCache(db){
 const q=(sql,args=[])=>{const st=db.prepare(sql),out=[];try{st.bind(args);while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const bounds=q("SELECT MIN(month) lo,MAX(month) hi FROM mfp_budget_months")[0],cached=q("SELECT MIN(month) lo,MAX(month) hi FROM mfp_monthly_summary")[0];
 if(!bounds?.lo||bounds.lo!==cached?.lo||bounds.hi!==cached.hi){refreshBudgetCache(db);return;}
 const key=(m,c)=>JSON.stringify([m,c]);
 const incomeNow=new Map(),activity=new Map(),immediate="Category/__ImmediateIncome__",deferred="Category/__DeferredIncome__",split="Category/__Split__";
 for(const r of q("SELECT month,category_id,SUM(cents) AS activity_cents FROM mfp_budget_lines WHERE category_id IS NOT NULL GROUP BY month,category_id")){
  if(r.month==null){refreshBudgetCache(db);return;}
  if(r.category_id===immediate||r.category_id===deferred){
   if(!incomeNow.has(r.month))incomeNow.set(r.month,{immediate:0,deferred:0});
   incomeNow.get(r.month)[r.category_id===immediate?"immediate":"deferred"]=Number(r.activity_cents)||0;
  }else if(r.category_id!==split)activity.set(key(r.month,r.category_id),r);
 }
 const old=new Map(q("SELECT month,category_id,activity_cents FROM mfp_monthly_activity").map(r=>[key(r.month,r.category_id),r]));
 const changes=[],affected=new Map();
 for(const k of new Set([...old.keys(),...activity.keys()])){
  const a=old.get(k),b=activity.get(k);
  if(a&&b&&Number(a.activity_cents)===Number(b.activity_cents))continue;
  const row=b||a;
  if(row.month==null){refreshBudgetCache(db);return;}
  changes.push({row,newRow:b});
  if(!affected.has(row.category_id)||row.month<affected.get(row.category_id))affected.set(row.category_id,row.month);
 }
 const summaries=q("SELECT * FROM mfp_monthly_summary ORDER BY month");
 const prevMonth=m=>{const [y,n]=m.split("-").map(Number);return new Date(Date.UTC(y,n-2,1)).toISOString().slice(0,10);};
 const incomeFor=m=>({immediate:incomeNow.get(m)?.immediate||0,deferred_received:incomeNow.get(m)?.deferred||0,deferred_released:incomeNow.get(prevMonth(m))?.deferred||0});
 const incomeChanged=summaries.some(r=>{const x=incomeFor(r.month);return ["immediate","deferred_received","deferred_released"].some(k=>Number(r[k])!==x[k]);});
 if(!changes.length&&!incomeChanged)return;
 const categories=new Set(q("SELECT entity_id FROM categories").map(r=>r.entity_id));
 const updates=[];
 for(const [categoryId,month] of affected){
  if(!categories.has(categoryId))continue; // invalid categories have activity but no budget bucket
  const rows=q("SELECT * FROM mfp_monthly_balances WHERE category_id=? AND month>=? ORDER BY month",[categoryId,month]);
  if(!rows.length||rows[0].month!==month||rows.at(-1).month!==bounds.hi){refreshBudgetCache(db);return;}
  let beginning=Number(rows[0].beginning);
  for(const row of rows){
   const amount=Number(activity.get(key(row.month,categoryId))?.activity_cents)||0,ending=beginning+Number(row.budgeted)+amount,reduction=ending<0&&row.handling==="AffectsBuffer"?-ending:0;
   if(beginning!==Number(row.beginning)||amount!==Number(row.activity)||ending!==Number(row.ending)||reduction!==Number(row.next_buffer_reduction))updates.push([beginning,amount,ending,reduction,row.month,categoryId]);
   beginning=reduction?0:ending;
  }
 }
 for(const {row,newRow} of changes){
  if(newRow)db.run("INSERT OR REPLACE INTO mfp_monthly_activity(month,category_id,activity_cents) VALUES (?,?,?)",[row.month,row.category_id,newRow.activity_cents]);
  else db.run("DELETE FROM mfp_monthly_activity WHERE month=? AND category_id=?",[row.month,row.category_id]);
 }
 const update=db.prepare("UPDATE mfp_monthly_balances SET beginning=?,activity=?,ending=?,next_buffer_reduction=? WHERE month=? AND category_id=?");
 try{for(const args of updates){update.run(args);}}finally{update.free();}
 const totals=new Map(q("SELECT month,SUM(budgeted) budgeted,SUM(ending) bucket_total,SUM(next_buffer_reduction) next_buffer FROM mfp_monthly_balances GROUP BY month").map(r=>[r.month,r]));
 let available=0,previous=0;
 const summaryUpdate=db.prepare("UPDATE mfp_monthly_summary SET immediate=?,deferred_received=?,deferred_released=?,budgeted=?,bucket_total=?,previous_overspending=?,available=?,carryover=? WHERE month=?");
 try{for(const row of summaries){
  const income=incomeFor(row.month),t=totals.get(row.month),budgeted=Number(t?.budgeted)||0,bucket=Number(t?.bucket_total)||0;
  available+=income.immediate+income.deferred_released-budgeted-previous;
  const carryover=available-income.immediate-income.deferred_released+budgeted;
  const vals=[income.immediate,income.deferred_received,income.deferred_released,budgeted,bucket,previous,available,carryover];
  const cols=["immediate","deferred_received","deferred_released","budgeted","bucket_total","previous_overspending","available","carryover"];
  if(cols.some((c,i)=>Number(row[c])!==vals[i]))summaryUpdate.run([...vals,row.month]);
  previous=Number(t?.next_buffer)||0;
 }}finally{summaryUpdate.free();}
}

function refreshBudgetCache(db){db.run("DELETE FROM mfp_monthly_activity; INSERT INTO mfp_monthly_activity SELECT * FROM mfp_category_activity; DELETE FROM mfp_monthly_balances; INSERT INTO mfp_monthly_balances SELECT * FROM mfp_bucket_month; DELETE FROM mfp_monthly_summary; INSERT INTO mfp_monthly_summary SELECT * FROM mfp_budget_summary;");}
function refreshBudgetAssignment(db,{month,categoryId}){
 const m=month+"-01", bounds=db.exec("SELECT MIN(month),MAX(month) FROM mfp_monthly_summary")[0]?.values[0];
 if(!bounds||!bounds[0]||m<bounds[0]||m>bounds[1]){refreshBudgetCache(db);return;}
 const q=(sql,args)=>{const st=db.prepare(sql),rows=[];try{st.bind(args);while(st.step())rows.push(st.getAsObject());return rows;}finally{st.free();}};
 const rows=q("SELECT * FROM mfp_monthly_balances WHERE category_id=? AND month>=? ORDER BY month",[categoryId,m]);
 if(!rows.length){refreshBudgetCache(db);return;}
 const allocation=q("SELECT budgeted_cents,handling FROM mfp_category_allocations WHERE category_id=? AND month=?",[categoryId,m])[0];
 let beginning=rows[0].beginning;
 for(const row of rows){const budgeted=row.month===m?(allocation?.budgeted_cents||0):row.budgeted,handling=row.month===m?(allocation?.handling||"AffectsBuffer"):row.handling,ending=beginning+budgeted+row.activity,reduction=ending<0&&handling==="AffectsBuffer"?-ending:0;
 db.run("UPDATE mfp_monthly_balances SET beginning=?,budgeted=?,handling=?,ending=?,next_buffer_reduction=? WHERE month=? AND category_id=?",[beginning,budgeted,handling,ending,reduction,row.month,categoryId]);beginning=reduction?0:ending;}
 const summaries=q("SELECT * FROM mfp_monthly_summary WHERE month>=? ORDER BY month",[m]);
 let available=summaries[0].available-summaries[0].immediate-summaries[0].deferred_released+summaries[0].budgeted+summaries[0].previous_overspending;
 let previous=summaries[0].previous_overspending;
 for(const row of summaries){const t=q("SELECT COALESCE(SUM(budgeted),0) b,COALESCE(SUM(ending),0) e,COALESCE(SUM(next_buffer_reduction),0) n FROM mfp_monthly_balances WHERE month=?",[row.month])[0];available+=row.immediate+row.deferred_released-t.b-previous;db.run("UPDATE mfp_monthly_summary SET budgeted=?,bucket_total=?,previous_overspending=?,available=?,carryover=? WHERE month=?",[t.b,t.e,previous,available,available-row.immediate-row.deferred_released+t.b,row.month]);previous=t.n;}
}
function readBudgetWindow(db,months){
 const read=(q,args)=>{const st=db.prepare(q),out=[];try{st.bind(args);while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const args=months.map(m=>m+"-01"),marks=args.map(()=>"?").join(","),maps=new Map(months.map(m=>[m,new Map()]));
 for(const row of read("SELECT month,category_id,beginning,budgeted,activity,ending FROM mfp_monthly_balances WHERE month IN ("+marks+")",args))maps.get(row.month.slice(0,7)).set(String(row.category_id),row);
 return {monthMaps:months.map(m=>maps.get(m)),summaries:new Map(read("SELECT * FROM mfp_monthly_summary WHERE month IN ("+marks+")",args).map(row=>[row.month.slice(0,7),row]))};
}
async function loadRecords(candidate,options={}){const db=await getBlockReader();if(!db)return null;const saved=revision;try{
const rows=q=>{const st=db.prepare(q),out=[];try{while(st.step())out.push(st.getAsObject());}finally{st.free();}return out;};
const noteColumn=["note","notes","memo"].find(n=>rows("PRAGMA table_info(accounts)").some(c=>c.name===n));
const accounts=rows("SELECT entity_id AS id,name,account_type AS type,planning_class AS planningClass,on_budget AS onBudget,hidden AS legacyHidden,"+(noteColumn?noteColumn:"NULL")+" AS note FROM accounts WHERE COALESCE(deleted,0)=0");
const accountOrder=new Map(rows("SELECT account_id,position FROM mfp_s6_account_order").map(r=>[String(r.account_id),Number(r.position)]));const accountOriginal=new Map(accounts.map((a,i)=>[String(a.id),i]));accounts.sort((a,b)=>(accountOrder.get(String(a.id))??accountOriginal.get(String(a.id)))-(accountOrder.get(String(b.id))??accountOriginal.get(String(b.id))));
const closedIds=new Set(rows("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_closed_accounts'").length?rows("SELECT account_id FROM mfp_closed_accounts").map(r=>r.account_id):[]);
const lastReconciled=new Map(rows("SELECT account_id,statement_date FROM mfp_s6_reconciliation_statement").map(r=>[String(r.account_id),r.statement_date]));
const balances=rows("SELECT account_id,balance FROM mfp_s6_account_balance");
const byBalance=new Map(balances.map(r=>[r.account_id,r.balance]));const loanTerms=new Map(rows("SELECT account_id,annual_rate,term_months FROM mfp_planning_loan_terms").map(r=>[String(r.account_id),{annualRate:r.annual_rate,termMonths:r.term_months}]));const debtRepayment=new Map(rows("SELECT account_id,mode,payment_account_id FROM mfp_planning_debt_repayment").map(r=>[String(r.account_id),{mode:r.mode,paymentAccountId:r.payment_account_id}]));
const retirementSettings=new Map(rows("SELECT account_id,owner,retirement_type FROM mfp_planning_retirement_accounts").map(r=>[String(r.account_id),r]));
const byAccount=new Map(accounts.map(r=>[r.id,r.name]));
const categoryRows=rows("SELECT * FROM categories");
const categoryColumns=new Set(categoryRows.length?Object.keys(categoryRows[0]):[]);
const groupTable=["category_groups","master_categories","category_group"].find(name=>rows("SELECT name FROM sqlite_master WHERE type='table' AND name='"+name+"'").length);
const groupRows=groupTable?rows('SELECT * FROM "'+groupTable+'"'):[];
const groupNames=new Map(groupRows.map(r=>[r.entity_id??r.id,r.name]));
const categoryNames=new Map(categoryRows.map(r=>[r.entity_id??r.id,r.name]));
const categories=new Map(categoryRows.map(r=>{
 const parentId=r.parent_category_id??r.parent_id??r.master_category_id??r.category_group_id??r.group_id;
 const groupName=(r.group_name??r.master_category_name??r.category_group_name??groupNames.get(parentId)??(parentId!==undefined?categoryNames.get(parentId):null))||"";
 const name=r.name||"";
 return [r.entity_id??r.id,groupName&&groupName!==name?groupName+" → "+name:name];
}));
categories.set("Category/__ImmediateIncome__","Income Available This Month");
categories.set("Category/__DeferredIncome__","Income Available Next Month");
const categoryVisible=new Set(categoryRows.filter(r=>{
 const hidden=r.hidden??r.is_hidden??r.isHidden??0;
 const deleted=r.deleted??r.is_deleted??r.isDeleted??0;
 const parentId=r.parent_category_id??r.parent_id??r.master_category_id??r.category_group_id??r.group_id;
 const parent=groupRows.find(g=>(g.entity_id??g.id)===parentId)||categoryRows.find(g=>(g.entity_id??g.id)===parentId);
 const parentHidden=parent?(parent.hidden??parent.is_hidden??parent.isHidden??0):0;
 const parentDeleted=parent?(parent.deleted??parent.is_deleted??parent.isDeleted??0):0;
 const active=v=>v===true||v===1||String(v).toLowerCase()==="true";
 const groupLabel=String(r.group_name??r.master_category_name??r.category_group_name??groupNames.get(parentId)??parent?.name??"");
 const hiddenGroup=/^hidden(?:\s+categories)?$/i.test(groupLabel.trim())||/^hidden\s+categories\b/i.test(groupLabel.trim());
 return !active(hidden)&&!active(deleted)&&!active(parentHidden)&&!active(parentDeleted)&&!hiddenGroup;
}).map(r=>categories.get(r.entity_id??r.id)).filter(Boolean));
const payees=new Map(rows("SELECT entity_id,name FROM payees").map(r=>[r.entity_id,r.name]));
// Metadata-only loader for the array-free register migration. This returns
// account balances, category labels and payee suggestions without reading
// transaction rows or split rows into JavaScript memory.
if(options.metadataOnly){
 return {payeeNames:[...new Set(payees.values())].filter(Boolean),
 categoryNames:[...new Set(categories.values())],
 visibleCategoryNames:[...categoryVisible],
 accounts:accounts.map(a=>({_occ:occToken(saved),id:a.id,name:a.name,note:a.note||"",type:(a.type||"other").toLowerCase(),planningClass:a.planningClass??null,effectivePlanningClass:a.planningClass??defaultAccountClass(a.type),loanTerms:loanTerms.get(String(a.id))??null,repaymentMode:debtRepayment.get(String(a.id))?.mode??(loanTerms.has(String(a.id))?"amortized":/^(credit|creditcard|lineofcredit|revolvingcredit|heloc)$/.test(String(a.type??"").toLowerCase().replace(/[\s_\-/&]+/g,""))?"monthly":"carry"),paymentAccountId:debtRepayment.get(String(a.id))?.paymentAccountId??null,retirementOwner:retirementSettings.get(String(a.id))?.owner??"Self",retirementType:retirementSettings.get(String(a.id))?.retirement_type??"Unspecified",onBudget:!!a.onBudget,closed:closedIds.has(a.id)||!!a.legacyHidden,balance:accountBalanceCents(Number(byBalance.get(a.id))||0)/100,rawBalance:Number(byBalance.get(a.id))||0,lastReconciled:lastReconciled.get(String(a.id))??null})),
 transactions:[]};
}

const splits=new Map();
const splitTransferRows=rows("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_split_transfers'").length?rows("SELECT x.split_id,x.counterpart_id,x.target_account_id,t.category_id,t.income_type FROM mfp_split_transfers x JOIN transactions t ON t.entity_id=x.counterpart_id"):[];const splitTransferMap=new Map(splitTransferRows.map(r=>[r.split_id,r]));const splitCounterparts=new Set(splitTransferRows.map(r=>r.counterpart_id));const splitCounterpartParents=new Map();if(splitTransferRows.length){const parents=new Map(rows("SELECT entity_id,parent_transaction_id FROM transaction_splits").map(r=>[r.entity_id,r.parent_transaction_id]));for(const link of splitTransferRows){const parent=parents.get(link.split_id);if(parent)splitCounterpartParents.set(link.counterpart_id,parent);}}
for(const r of rows("SELECT entity_id,parent_transaction_id,category_id,amount_milliunits FROM transaction_splits")){if(!splits.has(r.parent_transaction_id))splits.set(r.parent_transaction_id,[]);splits.get(r.parent_transaction_id).push({category:window.TransactionLookups.incomeCategory(r.category_id??splitTransferMap.get(r.entity_id)?.category_id)||categories.get(r.category_id??splitTransferMap.get(r.entity_id)?.category_id)||"",amount:r.amount_milliunits,...(splitTransferMap.has(r.entity_id)?{type:"transfer",transferTo:byAccount.get(splitTransferMap.get(r.entity_id).target_account_id),counterpartId:splitTransferMap.get(r.entity_id).counterpart_id}:{})});}
const invalidCategories=new Map(rows("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_invalid_categories'").length?rows("SELECT transaction_id,label FROM mfp_invalid_categories").map(r=>[r.transaction_id,r.label]):[]);
const transactions=rows("SELECT entity_id AS id,account_id,category_id,payee_id,amount_milliunits,txn_date,cleared,accepted,target_account_id,transfer_transaction_id FROM transactions WHERE COALESCE(deleted,0)=0").filter(r=>byAccount.has(r.account_id)).map(r=>({splitCounterpart:splitCounterparts.has(r.id),splitParentId:splitCounterpartParents.get(r.id)||null,id:r.id,account:byAccount.get(r.account_id),date:r.txn_date,payee:payees.get(r.payee_id)||"",category:window.TransactionLookups.incomeCategory(invalidCategories.get(r.id)||categories.get(r.category_id)||r.category_id)||invalidCategories.get(r.id)||categories.get(r.category_id)||"",amount:r.amount_milliunits,cleared:/^(cleared|reconciled)$/i.test(r.cleared||""),reconciled:/reconciled/i.test(r.cleared||""),transferId:r.transfer_transaction_id,transferTo:byAccount.get(r.target_account_id)||null,type:r.target_account_id?"transfer":undefined,splits:splits.get(r.id)||undefined}));
return {payeeNames:[...new Set(payees.values())].filter(Boolean),categoryNames:[...new Set(categories.values())],visibleCategoryNames:[...categoryVisible],accounts:accounts.map(a=>({id:a.id,name:a.name,note:a.note||"",type:(a.type||"other").toLowerCase(),onBudget:!!a.onBudget,closed:closedIds.has(a.id)||!!a.legacyHidden,balance:accountBalanceCents(Number(byBalance.get(a.id))||0)/100,rawBalance:Number(byBalance.get(a.id))||0,lastReconciled:lastReconciled.get(String(a.id))??null})),transactions};
}finally{db.close();}}
// Accept all, YYYY-MM, YYYY, or MM for transaction register date filtering.
function appendTransactionPeriod(where,args,period){
 if(!period||period==="all")return;
 if(/^\d{4}-(0[1-9]|1[0-2])$/.test(period)){where.push("substr(t.txn_date,1,7)=?");args.push(period);}
 else if(/^\d{4}$/.test(period)){where.push("substr(t.txn_date,1,4)=?");args.push(period);}
 else if(/^(0[1-9]|1[0-2])$/.test(period)){where.push("substr(t.txn_date,6,2)=?");args.push(period);}
 else throw Error("Invalid transaction period");
}
async function queryTransactionBlock(options={}){
 const started=performance.now(),db=await getBlockReader();if(!db)return {rows:[],total:0};
 {
 const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const where=["COALESCE(t.deleted,0)=0","COALESCE(a.deleted,0)=0"],args=[];
 if(options.accountId!=null){where.push("t.account_id=?");args.push(options.accountId);}
 appendTransactionPeriod(where,args,options.month);
 if(options.id!=null){where.push("t.entity_id=?");args.push(options.id);}
 const orders={"date-asc":"t.txn_date ASC","date-desc":"t.txn_date DESC","amount-asc":"t.amount_milliunits ASC","amount-desc":"t.amount_milliunits DESC","payee-asc":"COALESCE(pg.name,p.name,'') COLLATE NOCASE ASC","payee-desc":"COALESCE(pg.name,p.name,'') COLLATE NOCASE DESC"};
 const order=orders[options.sort]||orders["date-desc"];
 const from=" FROM transactions t JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN mfp_payee_group_members pm ON pm.payee_id=CAST(t.payee_id AS TEXT) LEFT JOIN mfp_payee_groups pg ON pg.id=pm.group_id WHERE "+where.join(" AND ");
 const total=q("SELECT COUNT(*) AS n"+from,args)[0].n;
 const limit=Math.max(1,Math.min(100,Math.trunc(Number(options.limit)||100))),offset=Math.max(0,Math.trunc(Number(options.offset)||0));
 const rows=q("SELECT t.entity_id AS id,t.account_id,t.category_id,t.txn_date,t.amount_milliunits,t.cleared,t.accepted,t.target_account_id,t.transfer_transaction_id,a.name AS account,p.name AS payee,COALESCE(pg.name,p.name,'') AS displayPayee"+from+" ORDER BY "+order+",t.entity_id LIMIT ? OFFSET ?",[...args,limit,offset]);
 window.MFPMemoryDiagnostics?.record("SQLite block",{rows:rows.length,total,offset,ms:Math.round(performance.now()-started)});
 return {rows,total};
 }
}

// The same definition is used by the budget warning and transaction filter.
function invalidBudgetLineCondition(alias="l"){
 return `(${alias}.category_id IS NULL OR ${alias}.category_id='Category/__Split__' OR (${alias}.category_id NOT IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__') AND NOT EXISTS(SELECT 1 FROM categories ic WHERE ic.entity_id=${alias}.category_id AND COALESCE(ic.deleted,0)=0)))`;
}
let invalidActivityCache=null;
function readInvalidBudgetActivity(db,months){
 if(!months.length)return new Map();
 if(!invalidActivityCache||invalidActivityCache.revision!==revision){
  const st=db.prepare("SELECT l.month,SUM(l.cents) activity,COUNT(DISTINCT l.transaction_id) count FROM mfp_budget_lines l WHERE l.month IS NOT NULL AND "+invalidBudgetLineCondition()+" GROUP BY l.month ORDER BY l.month");
  const data=[];try{while(st.step())data.push(st.getAsObject());}finally{st.free();}
  invalidActivityCache={revision,data};
 }
 const data=invalidActivityCache.data;
 return new Map(months.map(m=>{const key=m+"-01",r=data.find(x=>x.month===key),beginning=data.reduce((sum,x)=>sum+(x.month<key?Number(x.activity)||0:0),0),activity=Number(r?.activity)||0;return [m,{beginning,budgeted:0,activity,ending:beginning+activity,count:Number(r?.count)||0}];}));
}

async function queryGridBlock(options={}){
 const db=await getBlockReader();if(!db)return {rows:[],total:0};
 const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const tables=new Set(q("SELECT name FROM sqlite_master WHERE type='table'").map(x=>x.name));
 const where=["COALESCE(t.deleted,0)=0","COALESCE(a.deleted,0)=0"],args=[];
 if(options.accountId!=null){where.push("t.account_id=?");args.push(options.accountId);}
 if(options.editableOnly&&!options.fullMaintenance){
  where.push("LOWER(COALESCE(t.cleared,'')) NOT LIKE '%reconciled%'","(t.target_account_id IS NULL OR t.target_account_id='')","(t.transfer_transaction_id IS NULL OR t.transfer_transaction_id='')","COALESCE(a.hidden,0)=0","NOT EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id)","NOT EXISTS(SELECT 1 FROM mfp_split_transfers x WHERE x.counterpart_id=t.entity_id)");
  if(tables.has("mfp_closed_accounts"))where.push("NOT EXISTS(SELECT 1 FROM mfp_closed_accounts cl WHERE cl.account_id=a.entity_id)");
 }
 if(options.fullMaintenance&&options.editableOnly){where.push("LOWER(COALESCE(t.cleared,'')) NOT LIKE '%reconciled%'","COALESCE(a.hidden,0)=0");if(tables.has("mfp_closed_accounts"))where.push("NOT EXISTS(SELECT 1 FROM mfp_closed_accounts cl WHERE cl.account_id=a.entity_id)");}
 if(options.accountIds?.length){where.push("t.account_id IN ("+options.accountIds.map(()=>"?").join(",")+")");args.push(...options.accountIds);}
 if(options.yearsOnly)return {years:q("SELECT DISTINCT substr(t.txn_date,1,4) AS year FROM transactions t JOIN accounts a ON a.entity_id=t.account_id WHERE "+where.join(" AND ")+" ORDER BY year DESC",args).map(r=>r.year).filter(y=>/^\d{4}$/.test(y))};
 appendTransactionPeriod(where,args,options.month);
 if(options.id!=null){where.push("t.entity_id=?");args.push(options.id);}
 if(options.search){where.push("(LOWER(COALESCE(p.name,'')) LIKE ? OR LOWER(COALESCE(pg.name,'')) LIKE ? OR LOWER(COALESCE(a.name,'')) LIKE ? OR LOWER(COALESCE(c.name,'')) LIKE ? OR LOWER(CASE t.category_id WHEN 'Category/__ImmediateIncome__' THEN 'Income Available This Month' WHEN 'Category/__DeferredIncome__' THEN 'Income Available Next Month' ELSE '' END) LIKE ?)");const v="%"+String(options.search).toLowerCase()+"%";args.push(v,v,v,v,v);}
 if(options.category==="__all_income__"){
  const incomeIds=["Category/__ImmediateIncome__","Category/__DeferredIncome__"];
  const clauses=["t.category_id IN (?,?)"];args.push(...incomeIds);
  if(tables.has("transaction_splits")){clauses.push("EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id AND s.category_id IN (?,?))");args.push(...incomeIds);}
  if(tables.has("transaction_splits")&&tables.has("mfp_split_transfers")){clauses.push("EXISTS(SELECT 1 FROM transaction_splits s JOIN mfp_split_transfers x ON x.split_id=s.entity_id JOIN transactions ct ON ct.entity_id=x.counterpart_id WHERE s.parent_transaction_id=t.entity_id AND COALESCE(ct.deleted,0)=0 AND ct.category_id IN (?,?))");args.push(...incomeIds);}
  where.push("("+clauses.join(" OR ")+")");
 }else if(options.category&&options.category!=="all"&&options.category!=="__invalid_categories__"){const incomeCode=window.TransactionLookups.incomeCode(options.category);if(incomeCode){where.push("t.category_id=?");args.push(incomeCode);}else{where.push("(CASE WHEN cg.name IS NOT NULL AND cg.name<>c.name THEN cg.name || ' → ' || c.name ELSE c.name END)=?");args.push(options.category);}}
 if(options.category==="__invalid_categories__")where.push("EXISTS(SELECT 1 FROM mfp_budget_lines l WHERE l.transaction_id=t.entity_id AND "+invalidBudgetLineCondition()+")");
 if(options.status&&options.status!=="all"){
 const cleared="LOWER(CAST(COALESCE(t.cleared,'') AS TEXT))";
 if(options.status==="uncleared")where.push(cleared+" NOT IN ('cleared','reconciled')");
 if(options.status==="cleared")where.push(cleared+"='cleared'");
 if(options.status==="reconciled")where.push(cleared+"='reconciled'");
 if(options.status==="cleared-or-reconciled")where.push(cleared+" IN ('cleared','reconciled')");
 }
 const order=({"date-asc":"t.txn_date ASC","date-desc":"t.txn_date DESC","amount-asc":"t.amount_milliunits ASC","amount-desc":"t.amount_milliunits DESC","payee-asc":"COALESCE(pg.name,p.name,'') COLLATE NOCASE ASC","payee-desc":"COALESCE(pg.name,p.name,'') COLLATE NOCASE DESC"})[options.sort]||"t.txn_date DESC";
 const from=" FROM transactions t JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN mfp_payee_group_members pm ON pm.payee_id=CAST(t.payee_id AS TEXT) LEFT JOIN mfp_payee_groups pg ON pg.id=pm.group_id LEFT JOIN categories c ON c.entity_id=t.category_id LEFT JOIN category_groups cg ON cg.entity_id=c.group_id WHERE "+where.join(" AND ");
 const total=q("SELECT COUNT(*) AS n"+from,args)[0]?.n||0;
 if(options.idsOnly)return {_occ:readerImages.get(db),ids:q("SELECT t.entity_id AS id"+from+" ORDER BY "+order+",t.entity_id",args).map(x=>String(x.id)),total};
 const limit=Math.max(1,Math.min(100,Number(options.limit)||100)),offset=Math.max(0,Number(options.offset)||0);
 const notesTable=tables.has("mfp_transaction_notes");
 const raw=q("SELECT t.entity_id AS id,t.account_id,t.category_id,t.income_type,(SELECT p.income_type FROM transactions p WHERE p.entity_id=t.transfer_transaction_id) counterpart_income_type,t.txn_date AS date,t.amount_milliunits AS amount,t.cleared,t.accepted,t.target_account_id,t.transfer_transaction_id AS transferId,a.name AS account,a.on_budget AS onBudget,p.name AS payee,COALESCE(pg.name,p.name,'') AS displayPayee,"+(notesTable?"(SELECT n.notes FROM mfp_transaction_notes n WHERE n.transaction_id=t.entity_id)":"NULL")+" AS notes,c.name AS category,CASE WHEN cg.name IS NOT NULL AND cg.name<>c.name THEN cg.name || ' → ' || c.name ELSE c.name END AS fullCategory"+from+" ORDER BY "+order+",t.entity_id LIMIT ? OFFSET ?",[...args,limit,offset]);
 const accountNames=new Map(q("SELECT entity_id,name FROM accounts").map(x=>[x.entity_id,x.name]));
 const ids=raw.map(x=>x.id),splitMap=new Map();
 if(ids.length&&tables.has("transaction_splits")){
 const splits=q("SELECT entity_id,parent_transaction_id,category_id,income_type,amount_milliunits FROM transaction_splits WHERE parent_transaction_id IN ("+ids.map(()=>"?").join(",")+")",ids);
 const categoryNames=splits.length?new Map(q("SELECT c.entity_id,CASE WHEN g.name IS NOT NULL AND g.name<>c.name THEN g.name || ' → ' || c.name ELSE c.name END AS name FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id").map(x=>[x.entity_id,x.name])):new Map();
 const links=splits.length&&tables.has("mfp_split_transfers")?new Map(q("SELECT x.split_id,x.counterpart_id,x.target_account_id,t.category_id,t.income_type FROM mfp_split_transfers x JOIN transactions t ON t.entity_id=x.counterpart_id WHERE x.split_id IN ("+splits.map(()=>"?").join(",")+")",splits.map(x=>x.entity_id)).map(x=>[x.split_id,x])):new Map();
 for(const x of splits){if(!splitMap.has(x.parent_transaction_id))splitMap.set(x.parent_transaction_id,[]);const link=links.get(x.entity_id);splitMap.get(x.parent_transaction_id).push({category:window.TransactionLookups.incomeCategory(x.category_id??link?.category_id)||categoryNames.get(x.category_id??link?.category_id)||"",amount:Number(x.amount_milliunits)||0,incomeType:x.income_type??link?.income_type??null,...(link?{type:"transfer",transferTo:accountNames.get(link.target_account_id),counterpartId:link.counterpart_id}:{})});}
 }
 const invalid=tables.has("mfp_invalid_categories")&&ids.length?new Map(q("SELECT transaction_id,label FROM mfp_invalid_categories WHERE transaction_id IN ("+ids.map(()=>"?").join(",")+")",ids).map(x=>[x.transaction_id,x.label])):new Map();
 const counterpartParents=tables.has("mfp_split_transfers")&&ids.length?new Map(q("SELECT m.counterpart_id AS id,s.parent_transaction_id AS parentId FROM mfp_split_transfers m JOIN transaction_splits s ON s.entity_id=m.split_id WHERE m.counterpart_id IN ("+ids.map(()=>"?").join(",")+")",ids).map(x=>[String(x.id),x.parentId])):new Map();
 const rows=raw.map(x=>({_occ:readerImages.get(db),splitCounterpart:counterpartParents.has(String(x.id)),splitParentId:counterpartParents.get(String(x.id))||null,id:x.id,account_id:x.account_id,account:x.account,date:x.date,notes:x.notes||"",payee:x.payee||"",displayPayee:x.displayPayee||x.payee||"",category:invalid.get(x.id)||window.TransactionLookups.incomeCategory(x.category_id)||x.fullCategory||"",amount:Number(x.amount)||0,incomeType:x.income_type??x.counterpart_income_type??null,cleared:/^(cleared|reconciled)$/i.test(String(x.cleared||"")),reconciled:/reconciled/i.test(String(x.cleared||"")),transferId:x.transferId,transferTo:accountNames.get(x.target_account_id)||null,type:x.target_account_id?"transfer":undefined,splits:splitMap.get(x.id)||undefined}));
 return {rows,total,_occ:readerImages.get(db)};
}
async function locateTransaction(id,options={}){
 if(id==null)throw Error("A transaction ID is required.");
 const db=await getBlockReader();if(!db)return null;
 try{
 const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const result=[];while(st.step())result.push(st.getAsObject());return result;}finally{st.free();}};
 const rows=q("SELECT t.entity_id AS id,t.account_id,a.name AS account,t.txn_date AS date,t.amount_milliunits AS amount,t.transfer_transaction_id AS transferId,t.target_account_id AS targetAccountId FROM transactions t JOIN accounts a ON a.entity_id=t.account_id WHERE t.entity_id=? AND COALESCE(t.deleted,0)=0 AND COALESCE(a.deleted,0)=0",[id]);
 if(!rows.length)return null;
 const row=rows[0];
 const sort=options.sort||"date-asc",asc=!sort.endsWith("-desc");
 const parts=sort.split("-"),field=parts[0];
 const col={date:"t.txn_date",amount:"t.amount_milliunits",payee:"COALESCE(pg.name,p.name,'') COLLATE NOCASE"}[field]||"t.txn_date";
 const joined=field==="payee"?" LEFT JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN mfp_payee_group_members pm ON pm.payee_id=CAST(t.payee_id AS TEXT) LEFT JOIN mfp_payee_groups pg ON pg.id=pm.group_id":"";
 const current=q("SELECT "+col+" AS v FROM transactions t"+joined+" WHERE t.entity_id=?",[id])[0].v;
 const where=["t.account_id=?","COALESCE(t.deleted,0)=0"],args=[row.account_id];appendTransactionPeriod(where,args,options.month);args.push(current,current,id);
 const before="SELECT COUNT(*) AS n FROM transactions t"+joined+" WHERE "+where.join(" AND ")+" AND ("+col+(asc?" < ? OR (":" > ? OR (")+col+" = ? AND t.entity_id < ?))";
 row.index=q(before,args)[0].n;
 return row;
 }finally{db.close();}
}

function openAccount(name){
 const list=nr("SELECT * FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[name]);
 if(list.length!==1)throw Error("Select one existing account: "+name);
 const a=list[0];if(Number(a.hidden)||no("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='mfp_closed_accounts'")&&no("SELECT 1 AS ok FROM mfp_closed_accounts WHERE account_id=?",[a.entity_id]))throw Error("Account is closed: "+name);
 return a;
}
// Account balances are stored in dollars; compare and display at cent precision.
function accountBalanceCents(value){const n=Number(value);return Number.isFinite(n)?(Math.sign(n)*Math.round(Math.abs(n)*100)||0):NaN;}
function moneyValue(value){if(typeof value!=="number"||!Number.isFinite(value)||!Number.isSafeInteger(Math.round(value*100)))throw Error("Enter a valid amount.");return Math.round(value*100)/100;}
function realDate(value){if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(value+"T00:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;}
function resolveTestCategory(label,allowIncome=true){
 if(allowIncome&&window.TransactionLookups.incomeCode(label))return label;
 const list=nr("SELECT c.entity_id,c.name,g.name AS group_name FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE COALESCE(c.deleted,0)=0");
 const exact=list.filter(c=>(c.group_name&&c.group_name!==c.name?c.group_name+" → "+c.name:c.name)===label);const matches=exact.length?exact:list.filter(c=>c.name===label);
 if(matches.length!==1||["Category/__ImmediateIncome__","Category/__DeferredIncome__","Category/__Split__"].includes(String(matches[0]?.entity_id)))throw Error("Choose one existing expense category: "+label);
 return matches[0].group_name&&matches[0].group_name!==matches[0].name?matches[0].group_name+" → "+matches[0].name:matches[0].name;
}
function checkedGraph(id){
 const row=no("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[id]);if(!row)throw Error("Transaction not found.");
 const parent=no("SELECT s.parent_transaction_id AS id FROM mfp_split_transfers m JOIN transaction_splits s ON s.entity_id=m.split_id WHERE m.counterpart_id=?",[id]);
 if(parent)throw Error("Open the parent split transaction to edit its receiving side.");
 const related=[row],lines=nr("SELECT * FROM transaction_splits WHERE parent_transaction_id=?",[id]);
 if(row.target_account_id||row.transfer_transaction_id){
  const other=no("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[row.transfer_transaction_id]);
  if(!other||String(other.transfer_transaction_id)!==String(id)||other.account_id!==row.target_account_id||other.target_account_id!==row.account_id||Math.round((Number(other.amount_milliunits)+Number(row.amount_milliunits))*100)!==0)throw Error("Inconsistent transfer pair.");
  related.push(other);
 }
 if(lines.length){
  if(row.target_account_id||row.transfer_transaction_id)throw Error("Mixed transfer/split graph is not supported.");
  if(lines.reduce((n,l)=>n+Math.round(Number(l.amount_milliunits)*100),0)!==Math.round(Number(row.amount_milliunits)*100))throw Error("Existing split total does not match parent.");
  for(const l of lines){const x=no("SELECT * FROM mfp_split_transfers WHERE split_id=?",[l.entity_id]);if(!x)continue;const other=no("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[x.counterpart_id]);if(!other||other.account_id!==x.target_account_id||Math.round((Number(l.amount_milliunits)+Number(other.amount_milliunits))*100)!==0)throw Error("Inconsistent split transfer.");related.push(other);}
 }
 for(const t of related){
  if(/reconciled/i.test(String(t.cleared||"")))throw Error("A transaction or its linked side is reconciled. Unreconcile it before editing.");
  const a=no("SELECT name FROM accounts WHERE entity_id=?",[t.account_id]);if(!a)throw Error("Missing account.");openAccount(a.name);
 }
 return {row,lines,related,kind:lines.length?"split":row.target_account_id||row.transfer_transaction_id?"transfer":"ordinary"};
}
async function fullEditorRecord(id){
 let row=await getTransactionForEdit(id);
 const graph=checkedGraph(row.id);
 if(graph.kind==="transfer"){
  const side=graph.related.find(t=>Number(no("SELECT on_budget FROM accounts WHERE entity_id=?",[t.account_id])?.on_budget)===1);
  if(side){const code=window.TransactionLookups.incomeCategory(side.category_id);const c=no("SELECT c.name,g.name AS group_name FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE c.entity_id=?",[side.category_id]);row.transferCategory=code||(c?(c.group_name&&c.group_name!==c.name?c.group_name+" → "+c.name:c.name):"");}
 }
 return {...row,kind:graph.kind};
}
function saveFullTransaction(values,id,baseline){
 if(!native||baseline?.revision!==revision)throw conflict();
 if(!values||!["ordinary","transfer","split"].includes(values.kind))throw Error("Choose a transaction type.");
 const a=openAccount(values.account),amount=moneyValue(values.amount);
 if(!realDate(values.date))throw Error("Enter a valid transaction date.");
 const next={account:a.name,date:values.date,payee:String(values.payee||"").trim(),amount,notes:String(values.notes??""),cleared:!!values.cleared,category:"",incomeType:values.incomeType??null,splits:[]};
 const graph=id==null?null:checkedGraph(id);
 if(graph&&graph.kind!==values.kind)throw Error("Changing an existing transaction's type is not supported.");
 if(graph?.kind==="split"&&graph.related.slice(1).some(t=>/^cleared$/i.test(String(t.cleared||""))))throw Error("Unclear the receiving split transfer before editing this split; the existing writer replaces receiving rows.");
 if(graph&&graph.kind!=="ordinary"&&graph.row.account_id!==a.entity_id)throw Error("Changing the source of a split or transfer is not enabled.");
 if(values.kind==="ordinary"){
  if(!next.payee)throw Error("Enter a payee.");
  next.category=values.category?resolveTestCategory(values.category):"";
  if(Number(a.on_budget)&&!next.category)throw Error("Choose a category for an on-budget transaction.");
 }else if(values.kind==="transfer"){
  const b=openAccount(values.transferTo);if(a.entity_id===b.entity_id)throw Error("Choose a different destination.");
  if(graph&&graph.row.target_account_id!==b.entity_id)throw Error("Changing an existing transfer destination is not enabled.");
  next.type="transfer";next.transferTo=b.name;
  if(Number(a.on_budget)!==Number(b.on_budget))next.transferCategory=resolveTestCategory(values.transferCategory);
 }else{
  if(!next.payee)throw Error("Enter a payee.");
  if(!Array.isArray(values.splits)||values.splits.length<2||values.splits.length>100)throw Error("Enter between 2 and 100 split lines.");
  next.splits=values.splits.map(line=>{
   const amount=moneyValue(line.amount);if(!amount)throw Error("Split amounts must be nonzero.");
   if(line.type==="transfer"){const b=openAccount(line.transferTo);if(b.entity_id===a.entity_id)throw Error("Choose a different split transfer destination.");const cross=!!a.on_budget!==!!b.on_budget;return {type:"transfer",transferTo:b.name,amount,category:cross?resolveTestCategory(line.category):"",incomeType:line.incomeType??null};}
   return {category:resolveTestCategory(line.category,true),amount,incomeType:line.incomeType??null};
  });
  if(next.splits.reduce((n,l)=>n+Math.round(l.amount*100),0)!==Math.round(amount*100))throw Error("Split lines must add up to the transaction amount.");
 }
 return ordinaryTransaction(next,graph?{id:graph.row.entity_id,_occ:baseline}:null,false,baseline);
}
function removeFullTransaction(id,baseline){if(baseline?.revision!==revision)throw conflict();const parent=no("SELECT s.parent_transaction_id AS id FROM mfp_split_transfers m JOIN transaction_splits s ON s.entity_id=m.split_id WHERE m.counterpart_id=?",[id]);const graph=checkedGraph(parent?.id??id);return deleteSelectedTransactions([graph.row.entity_id],baseline);}
function changeTestStatus(id,field,value,baseline){
 if(baseline?.revision!==revision)throw conflict();
 const row=no("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[id]);if(!row)throw Error("Transaction not found.");
 const account=no("SELECT name FROM accounts WHERE entity_id=?",[row.account_id]);if(!account)throw Error("Account not found.");openAccount(account.name);
 if(field!=="bank"||!["uncleared","cleared","reconciled"].includes(value))throw Error("Invalid status.");
 return commitWorkingCopy(db=>{db.run("UPDATE transactions SET cleared=? WHERE entity_id=?",[value[0].toUpperCase()+value.slice(1),id]);},"Set transaction "+value,null,null,false,{kind:"transaction",baseline,ids:[id]});
}

function ordinaryTransaction(next,old,remove=false,baseline=null){if(next?.scheduleLink&&old)throw Error("Skip the occurrence if the actual transaction already exists.");if(remove)return deleteSelectedTransactions([old.id],old._occ||baseline);return commitWorkingCopy(db=>{
const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
const cols=t=>q("PRAGMA table_info("+t+")");
const insert=(t,d)=>{const keys=Object.keys(d).filter(k=>cols(t).some(c=>c.name===k));db.run("INSERT INTO "+t+" ("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")",keys.map(k=>d[k]));};
const nextIds=new Map();const id=t=>{if(!/INT/i.test(cols(t).find(c=>c.name==="entity_id")?.type||""))return crypto.randomUUID();const n=nextIds.has(t)?nextIds.get(t):q("SELECT COALESCE(MAX(entity_id),0)+1 AS id FROM "+t)[0].id;nextIds.set(t,Number(n)+1);return n;};

const applyPayeeGroup=payeeId=>{
 const choice=next?.payeeGroup;if(!choice)return;
 if(!payeeId||String(choice.payee??"").trim().toLowerCase()!==String(next.payee??"").trim().toLowerCase())throw Error("Payee changed; select its group again.");
 if(next.type==="transfer"||next.transferTo)throw Error("Payee groups cannot be assigned to transfers.");
 const matches=q("SELECT entity_id FROM payees WHERE lower(trim(name))=lower(trim(?)) AND COALESCE(deleted,0)=0",[next.payee]);
 if(matches.length!==1||String(matches[0].entity_id)!==String(payeeId))throw Error("Payee name is ambiguous; use Payees management.");
 let groupId=choice.groupId?String(choice.groupId):null;
 if(choice.create===true){const name=String(choice.name??"").trim();if(!name||name.length>200)throw Error("Enter a group name (1–200 characters).");groupId=crypto.randomUUID();db.run("INSERT INTO mfp_payee_groups(id,name,parent_id) VALUES(?,?,NULL)",[groupId,name]);}
 if(groupId){if(!q("SELECT id FROM mfp_payee_groups WHERE id=?",[groupId]).length)throw Error("Payee group no longer exists.");db.run("INSERT INTO mfp_payee_group_members(payee_id,group_id) VALUES(?,?) ON CONFLICT(payee_id) DO UPDATE SET group_id=excluded.group_id WHERE group_id<>excluded.group_id",[String(payeeId),groupId]);}
 else db.run("DELETE FROM mfp_payee_group_members WHERE payee_id=?",[String(payeeId)]);
};

const isClosed=accountId=>q("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_closed_accounts'").length&&q("SELECT 1 FROM mfp_closed_accounts WHERE account_id=?",[accountId]).length;
if(next&&!remove){const source=q("SELECT entity_id FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[next.account])[0];if(source&&isClosed(source.entity_id))throw Error("Reopen this account before adding or editing transactions.");for(const destination of [next.transferTo,...(next.splits||[]).map(x=>x.transferTo)].filter(Boolean)){const target=q("SELECT entity_id FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[destination])[0];if(target&&isClosed(target.entity_id))throw Error("Reopen the destination account before transferring to it.");}}
const row=old?q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[old.id])[0]:null;
const saveNotes=transactionId=>{db.run("CREATE TABLE IF NOT EXISTS mfp_transaction_notes (transaction_id TEXT PRIMARY KEY,notes TEXT NOT NULL DEFAULT '')");db.run("INSERT OR REPLACE INTO mfp_transaction_notes(transaction_id,notes) VALUES (?,?)",[String(transactionId),String(next?.notes??"")]);};
if(old&&!row)throw Error("Transaction not found");
if(row&&q("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_split_transfers'").length&&q("SELECT 1 FROM mfp_split_transfers WHERE counterpart_id=?",[old.id]).length)throw Error("Split transfer counterpart is protected; edit the parent split.");

const linked=row?.transfer_transaction_id?q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[row.transfer_transaction_id])[0]:null;
if((row?.target_account_id||row?.transfer_transaction_id)&&(!linked||linked.transfer_transaction_id!==row.entity_id||linked.account_id!==row.target_account_id||linked.target_account_id!==row.account_id||Math.round((linked.amount_milliunits+row.amount_milliunits)*100)!==0||q("SELECT 1 FROM transaction_splits WHERE parent_transaction_id=?",[linked.entity_id]).length))throw Error("Split or inconsistent transfer link; no changes saved.");

if(remove){db.run("UPDATE transactions SET deleted=1 WHERE entity_id=?",[old.id]);if(linked)db.run("UPDATE transactions SET deleted=1 WHERE entity_id=?",[linked.entity_id]);return;}
if(next?.payeeGroup&&(next.type==="transfer"||next.transferTo))throw Error("Payee groups cannot be assigned to transfers.");
if(next?.splits?.length){
 
 if(row&&row.account_id!==q("SELECT entity_id FROM accounts WHERE name=?",[next.account])[0]?.entity_id)throw Error("Changing the source account of an existing split is not supported.");
 if(row){
  const existing=q("SELECT * FROM transaction_splits WHERE parent_transaction_id=?",[row.entity_id]);
  if(!existing.length)throw Error("Cannot convert an ordinary transaction into a split yet.");
  if(existing.reduce((n,l)=>n+Math.round(Number(l.amount_milliunits)*100),0)!==Math.round(Number(row.amount_milliunits)*100))throw Error("Existing split total mismatch.");
  const hasLinks=q("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_split_transfers'").length>0;
  for(const line of existing){
   const link=hasLinks?q("SELECT * FROM mfp_split_transfers WHERE split_id=?",[line.entity_id])[0]:null;
   if(link){const other=q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[link.counterpart_id])[0];if(!other||other.account_id!==link.target_account_id||Math.round((Number(other.amount_milliunits)+Number(line.amount_milliunits))*100)!==0)throw Error("Existing split transfer linkage mismatch.");if(/reconciled/i.test(other.cleared||""))throw Error("Receiving split transfer is reconciled.");db.run("UPDATE transactions SET deleted=1 WHERE entity_id=?",[other.entity_id]);db.run("DELETE FROM mfp_split_transfers WHERE split_id=?",[line.entity_id]);}
   db.run("DELETE FROM transaction_splits WHERE entity_id=?",[line.entity_id]);
  }
 }
 const account=q("SELECT * FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[next.account])[0];
 if(!account||!next.payee?.trim()||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(next.date))throw Error("Invalid split transaction.");
 const cents=n=>Math.round(Number(n)*100);
 if(next.splits.reduce((n,line)=>n+cents(line.amount),0)!==cents(next.amount))throw Error("Split total does not match transaction amount.");
 const payeeName=next.payee.trim();let payee=q("SELECT entity_id FROM payees WHERE name=? COLLATE NOCASE",[payeeName])[0]?.entity_id;
 if(!payee){payee=id("payees");insert("payees",{entity_id:payee,name:payeeName});}
 applyPayeeGroup(payee);
 const parent=row?.entity_id||id("transactions"),saved=[];
 const cats=q("SELECT * FROM categories WHERE COALESCE(deleted,0)=0");
 const groupNames=new Map(q("SELECT * FROM category_groups").map(g=>[g.entity_id,g.name]));
 const resolveCategory=name=>{const income=window.TransactionLookups.incomeCode(name);if(income)return income;const found=cats.filter(c=>{const g=groupNames.get(c.group_id)||"";return (g&&g!==c.name?g+" → "+c.name:c.name)===name||c.name===name;});if(found.length!==1)throw Error("Select an existing, unambiguous category for each split: "+name);return found[0].entity_id;};
 if(row)db.run("UPDATE transactions SET payee_id=?,category_id=NULL,income_type=NULL,amount_milliunits=?,txn_date=?,cleared=? WHERE entity_id=?",[payee,next.amount,next.date,row&&/reconciled/i.test(row.cleared||"")?row.cleared:next.cleared?"Cleared":"Uncleared",parent]);
 else insert("transactions",{entity_id:parent,account_id:account.entity_id,payee_id:payee,category_id:null,amount_milliunits:next.amount,txn_date:next.date,cleared:row&&/reconciled/i.test(row.cleared||"")?row.cleared:next.cleared?"Cleared":"Uncleared",accepted:1,deleted:0});
 db.run("CREATE TABLE IF NOT EXISTS mfp_split_transfers (split_id TEXT PRIMARY KEY, counterpart_id TEXT NOT NULL, target_account_id TEXT NOT NULL)");
 for(const line of next.splits){
  if(!Number.isFinite(line.amount)||!line.amount)throw Error("Split lines require a nonzero amount.");
  const splitId=id("transaction_splits");
  if(line.type==="transfer"||line.transferTo){
   const target=q("SELECT * FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[line.transferTo])[0];
   if(!target||target.entity_id===account.entity_id)throw Error("Invalid split transfer destination.");
   const cross=!!target.on_budget!==!!account.on_budget,categoryId=cross?resolveCategory(line.category):null;if(cross&&!categoryId)throw Error("Choose a budget category for cross-budget split transfer.");
   const counterpart=id("transactions");
   insert("transactions",{entity_id:counterpart,account_id:target.entity_id,target_account_id:account.entity_id,payee_id:payee,category_id:cross&&target.on_budget?categoryId:null,income_type:cross&&target.on_budget?checkedIncomeType(categoryId,line.incomeType):null,amount_milliunits:-line.amount,txn_date:next.date,cleared:"Uncleared",accepted:1,deleted:0});
   insert("transaction_splits",{entity_id:splitId,parent_transaction_id:parent,category_id:cross&&account.on_budget?categoryId:null,income_type:cross&&account.on_budget?checkedIncomeType(categoryId,line.incomeType):null,amount_milliunits:line.amount,payload_json:JSON.stringify({mfpTransferTo:target.entity_id,mfpTransferCategory:categoryId})});
   db.run("INSERT INTO mfp_split_transfers VALUES (?,?,?)",[splitId,counterpart,target.entity_id]);saved.push(counterpart);
  }else insert("transaction_splits",{entity_id:splitId,parent_transaction_id:parent,category_id:resolveCategory(line.category),income_type:checkedIncomeType(line.category,line.incomeType,true),amount_milliunits:line.amount});
 }
 saveNotes(parent);if(next.scheduleLink)advanceSchedule(next.scheduleLink.id,next.scheduleLink.date,"fulfilled",parent);if(q("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");return;
}
if(next?.type==="transfer"||next?.transferTo){
if(next.splits?.length)throw Error("Splits are not enabled yet.");
const a=q("SELECT * FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[next.account])[0],b=q("SELECT * FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[next.transferTo])[0];
if(!a||!b||a.entity_id===b.entity_id||!Number.isFinite(next.amount)||!next.date)throw Error("Invalid transfer.");
if(row&&row.account_id!==a.entity_id)throw Error("Changing the source account of an existing transaction is not supported.");
if(linked&&linked.account_id!==b.entity_id)throw Error("Changing the destination of an existing transfer is not supported.");
if(row&&!linked&&q("SELECT 1 FROM transaction_splits WHERE parent_transaction_id=?",[row.entity_id]).length)throw Error("Cannot convert a split transaction into a transfer.");
const crossesBudget=!!a.on_budget!==!!b.on_budget;
const budgetAccount=!!a.on_budget?a:!!b.on_budget?b:null;
const budgetCategory=()=>{
 if(!crossesBudget)return null;
 const requested=String(next.transferCategory||"").trim();
 if(!requested)throw Error("Choose a budget category for this transfer between on-budget and off-budget accounts.");
 const income=window.TransactionLookups.incomeCode(requested);
 if(income)return income;
 const cats=q("SELECT c.entity_id,c.name,g.name AS group_name FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE COALESCE(c.deleted,0)=0");
 const matches=cats.filter(c=>c.name===requested||(c.group_name&&c.group_name+" → "+c.name===requested));
 if(matches.length!==1)throw Error("Choose an existing, unambiguous budget category: "+requested);
 return matches[0].entity_id;
};
const categoryId=budgetCategory();
const name=String(next.payee||"").trim();let transferPayee=q("SELECT entity_id FROM payees WHERE name=? COLLATE NOCASE",[name])[0]?.entity_id??null;if(name&&!transferPayee){transferPayee=id("payees");insert("payees",{entity_id:transferPayee,name});}
const amount=Math.round(next.amount*100)/100;
const pending=row&&!linked&&row.import_id&&q("SELECT label FROM mfp_invalid_categories WHERE transaction_id=?",[row.entity_id])[0]?.label;
let reused=null;
if(pending&&/^Transfer(?:\s*:|\s*\()/i.test(pending)){
 if(!amount)throw Error("A transfer requires a nonzero amount.");
 const candidates=q("SELECT t.* FROM transactions t WHERE t.account_id=? AND t.txn_date=? AND ROUND(t.amount_milliunits*100)=? AND COALESCE(t.deleted,0)=0",[b.entity_id,next.date,-Math.round(amount*100)]);
 if(candidates.length>1)throw Error("Multiple matching destination postings. Resolve them before saving this transfer.");
 if(candidates.length){const t=candidates[0];if(t.target_account_id||t.transfer_transaction_id||q("SELECT 1 FROM transaction_splits WHERE parent_transaction_id=?",[t.entity_id]).length||q("SELECT 1 FROM mfp_split_transfers WHERE counterpart_id=?",[t.entity_id]).length)throw Error("Matching destination posting is already linked or split.");reused=t;}
}
const x=row?.entity_id||id("transactions"),y=linked?.entity_id||reused?.entity_id||id("transactions");
const write=(key,d,existing)=>{if(existing){const keys=Object.keys(d);db.run("UPDATE transactions SET "+keys.map(k=>k+"=?").join(",")+" WHERE entity_id=?",[...keys.map(k=>d[k]),key]);}else insert("transactions",{...d,entity_id:key,deleted:0});};
write(x,{account_id:a.entity_id,target_account_id:b.entity_id,transfer_transaction_id:y,payee_id:transferPayee,category_id:crossesBudget&&budgetAccount.entity_id===a.entity_id?categoryId:null,income_type:crossesBudget&&budgetAccount.entity_id===a.entity_id?checkedIncomeType(categoryId,next.incomeType):null,amount_milliunits:amount,txn_date:next.date,cleared:row&&/reconciled/i.test(row.cleared||"")?row.cleared:next.cleared?"Cleared":"Uncleared",...(row?{}:{accepted:1})},row);
if(reused)db.run("UPDATE transactions SET target_account_id=?,transfer_transaction_id=?,category_id=?,income_type=? WHERE entity_id=?",[a.entity_id,x,crossesBudget&&budgetAccount.entity_id===b.entity_id?categoryId:null,crossesBudget&&budgetAccount.entity_id===b.entity_id?checkedIncomeType(categoryId,next.incomeType):null,y]);else write(y,{account_id:b.entity_id,target_account_id:a.entity_id,transfer_transaction_id:x,payee_id:transferPayee,category_id:crossesBudget&&budgetAccount.entity_id===b.entity_id?categoryId:null,income_type:crossesBudget&&budgetAccount.entity_id===b.entity_id?checkedIncomeType(categoryId,next.incomeType):null,amount_milliunits:-amount,txn_date:linked&&row.txn_date===next.date?linked.txn_date:next.date,cleared:linked?.cleared||"Uncleared",...(linked?{}:{accepted:1})},linked);
db.run("DELETE FROM mfp_invalid_categories WHERE transaction_id IN (?,?)",[x,y]);
const pair=q("SELECT * FROM transactions WHERE entity_id IN (?,?)",[x,y]);if(pair.length!==2||pair.some(t=>!pair.some(u=>u.entity_id===t.transfer_transaction_id&&u.transfer_transaction_id===t.entity_id&&u.account_id===t.target_account_id&&u.amount_milliunits===-t.amount_milliunits)))throw Error("Transfer validation failed.");
saveNotes(x);if(next.scheduleLink)advanceSchedule(next.scheduleLink.id,next.scheduleLink.date,"fulfilled",x);if(q("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");return;
}
// Converting a linked transfer keeps the edited posting and removes only its
// opposite posting. Both updates are captured in the same history transaction.
if(linked){
 if(q("SELECT 1 FROM transaction_splits WHERE parent_transaction_id=?",[row.entity_id]).length)throw Error("Split transfers must be edited in the parent split.");
 if(/reconciled/i.test(String(linked.cleared||""))&&Number(linked.amount_milliunits)!==0)throw Error("The linked transfer is reconciled. Unreconcile the linked posting before converting it.");
 if(isClosed(linked.account_id))throw Error("Reopen the linked account before converting this transfer.");
}
if(next.type==="transfer"||next.transferTo||next.splits?.length)throw Error("Transfers and splits are not enabled yet.");
const acct=q("SELECT * FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[next.account])[0];if(!acct)throw Error("Account not found.");
if(!Number.isFinite(next.amount)||!next.payee.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(next.date))throw Error("Invalid transaction.");
// Payee names may equal account names; only explicit transfer fields indicate a transfer.
let p=q("SELECT * FROM payees WHERE lower(name)=lower(?)",[next.payee]).find(p=>!p.deleted);if(!p){p={entity_id:id("payees"),name:next.payee,deleted:0,hidden:0};insert("payees",p);}
applyPayeeGroup(p.entity_id);
let category=null,invalidLabel=null;const incomeCode=window.TransactionLookups.incomeCode(next.category);if(incomeCode){category=incomeCode;}else if(next.category){const cats=q("SELECT * FROM categories");const table=["category_groups","master_categories","category_group"].find(t=>q("SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]).length);const groups=table?q("SELECT * FROM "+table):[];const names=new Map([...cats,...groups].map(c=>[c.entity_id??c.id,c.name]));const matches=cats.filter(c=>{const parent=c.parent_category_id??c.parent_id??c.master_category_id??c.category_group_id??c.group_id;const g=c.group_name??c.master_category_name??c.category_group_name??names.get(parent)??"";const label=g&&g!==c.name?g+" → "+c.name:c.name;const income=window.TransactionLookups.incomeCategory(next.category);return (label===next.category||(income&&window.TransactionLookups.incomeCategory(label)===income))&&!c.deleted;});if(matches.length!==1)invalidLabel=next.category;else category=matches[0].entity_id??matches[0].id;}
const status=q("SELECT DISTINCT cleared FROM transactions").map(r=>r.cleared).find(v=>String(v).toLowerCase()===(next.cleared?"cleared":"uncleared"));if(status===undefined)throw Error("Unrecognized clearing status.");
const d={account_id:acct.entity_id,payee_id:p.entity_id,category_id:category,income_type:checkedIncomeType(category,next.incomeType,true),amount_milliunits:Math.round(next.amount*100)/100,txn_date:next.date,cleared:row&&/reconciled/i.test(row.cleared||"")?row.cleared:status,...(row?{}:{accepted:1})};
if(linked){
 if(row.account_id!==acct.entity_id)throw Error("Keep the original account when converting a transfer.");
 if(/reconciled/i.test(String(row.cleared||""))&&(row.txn_date!==next.date||Math.round(Number(row.amount_milliunits)*100)!==Math.round(next.amount*100)))throw Error("Unreconcile the original posting before changing its date or amount.");
 if(invalidLabel)throw Error("Choose an existing category before converting the transfer.");
 if(Number(acct.on_budget)&&!category)throw Error("Choose a budget category before converting the transfer.");
 d.target_account_id=null;
 d.transfer_transaction_id=null;
 db.run("UPDATE transactions SET deleted=1,target_account_id=NULL,transfer_transaction_id=NULL WHERE entity_id=?",[linked.entity_id]);
}
const txId=row?old.id:id("transactions");if(row){const keys=Object.keys(d);db.run("UPDATE transactions SET "+keys.map(k=>k+"=?").join(",")+" WHERE entity_id=?",[...keys.map(k=>d[k]),old.id]);}else insert("transactions",{...d,entity_id:txId,deleted:0,target_account_id:null});
if(invalidLabel){db.run("CREATE TABLE IF NOT EXISTS mfp_invalid_categories (transaction_id PRIMARY KEY,label TEXT NOT NULL)");db.run("INSERT OR REPLACE INTO mfp_invalid_categories VALUES (?,?)",[txId,invalidLabel]);}else if(q("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_invalid_categories'").length)db.run("DELETE FROM mfp_invalid_categories WHERE transaction_id=?",[txId]);
saveNotes(txId);if(next.scheduleLink)advanceSchedule(next.scheduleLink.id,next.scheduleLink.date,"fulfilled",txId);
if(linked){const saved=q("SELECT * FROM transactions WHERE entity_id=?",[txId])[0],removed=q("SELECT * FROM transactions WHERE entity_id=?",[linked.entity_id])[0];if(!saved||saved.deleted||saved.target_account_id||saved.transfer_transaction_id||!removed||!removed.deleted||removed.target_account_id||removed.transfer_transaction_id)throw Error("Transfer conversion validation failed.");}
if(q("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");
},(remove?"Delete transaction: ":old?"Edit transaction: ":"Add transaction: ")+(next?.payee||old?.payee||""),context(),null,false,{kind:"transaction",baseline:old?old._occ:baseline,ids:old?[old.id]:[],accountNames:[next?.account,next?.transferTo,...(next?.splits||[]).map(s=>s.transferTo)].filter(Boolean),categoryNames:[next?.category,next?.transferCategory,...(next?.splits||[]).map(s=>s.category)].filter(Boolean)});}
function changeSelectedTransactionCategory(ids,category,baseline,incomeType=null){
 if(!Array.isArray(ids)||!ids.length)throw Error("Select transactions first.");
 return commitWorkingCopy(db=>{
 const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const cats=q("SELECT c.entity_id,c.name,g.name AS groupName FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE COALESCE(c.deleted,0)=0");
 const matches=cats.filter(c=>(c.groupName&&c.groupName!==c.name?c.groupName+" → "+c.name:c.name)===category);
 const incomeCode=window.TransactionLookups.incomeCode(category);if(!incomeCode&&matches.length!==1)throw Error("Select an existing full category and subcategory.");const target=incomeCode??matches[0].entity_id,type=checkedIncomeType(target,incomeType,true);
 for(const id of new Set(ids)){
  const t=q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[id])[0];
  if(!t)throw Error("Transaction not found: "+id);
  if(t.target_account_id||t.transfer_transaction_id)throw Error("Transfer categories cannot be changed.");
  if(q("SELECT 1 FROM transaction_splits WHERE parent_transaction_id=?",[id]).length)throw Error("Split categories must be edited in the transaction editor.");
  db.run("UPDATE transactions SET category_id=?,income_type=? WHERE entity_id=?",[target,type,id]);
 }
 },"Change category for "+ids.length+" transaction(s)",null,null,false,{kind:"transaction",baseline,ids,categoryNames:[category]});
}
function moveSelectedTransactions(ids,destination,baseline){
 if(!Array.isArray(ids)||!ids.length)throw Error("Select transactions first.");
 return commitWorkingCopy(db=>{
 const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const target=q("SELECT entity_id FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[destination])[0];
 if(!target)throw Error("Destination account not found.");
 for(const id of new Set(ids)){
  const t=q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[id])[0];
  if(!t)throw Error("Transaction not found: "+id);
  if(t.target_account_id||t.transfer_transaction_id||q("SELECT 1 FROM transaction_splits WHERE parent_transaction_id=?",[id]).length)throw Error("Transfers and splits must be moved in the transaction editor.");
  db.run("UPDATE transactions SET account_id=? WHERE entity_id=?",[target.entity_id,id]);
 }
 },"Move "+ids.length+" transaction(s) to "+destination,null,null,false,{kind:"transaction",baseline,ids,accountNames:[destination]});
}

// Reconciliation amounts are integer cents throughout. Read the source ledger,
// not the cached account balance, and include outstanding historical entries.
function reconciliationCents(amount){const cents=Math.round(Number(amount)*100);if(!Number.isSafeInteger(cents))throw Error("Invalid transaction amount.");return cents;}
function reconciliationDate(value){if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error("Enter a valid reconciliation date.");const d=new Date(value+"T00:00:00Z");if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value)throw Error("Enter a valid reconciliation date.");return value;}
function loadReconciliation(accountId){
 if(!native)throw Error("Open a budget first.");
 const account=no("SELECT a.entity_id AS id,a.name,a.account_type AS type FROM accounts a WHERE a.entity_id=? AND COALESCE(a.deleted,0)=0 AND COALESCE(a.hidden,0)=0 AND NOT EXISTS(SELECT 1 FROM mfp_closed_accounts c WHERE c.account_id=a.entity_id)",[accountId]);
 if(!account)throw Error("Choose an open account.");
 const raw=nr("SELECT t.entity_id AS id,t.txn_date AS date,t.amount_milliunits AS amount,COALESCE(t.cleared,'') AS bank,p.name AS payee,CASE WHEN t.target_account_id IS NOT NULL AND t.target_account_id<>'' THEN 'Transfer : '||COALESCE(dest.name,'Unknown account') ELSE COALESCE(g.name||' → ','')||COALESCE(c.name,'') END AS category,t.accepted FROM transactions t LEFT JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN categories c ON c.entity_id=t.category_id LEFT JOIN category_groups g ON g.entity_id=c.group_id LEFT JOIN accounts dest ON dest.entity_id=t.target_account_id WHERE t.account_id=? AND COALESCE(t.deleted,0)=0 ORDER BY t.txn_date,t.entity_id",[account.id]);
 let previousCents=0,lastDate=null,ledgerCents=0;const rows=[];
 for(const t of raw){const cents=reconciliationCents(t.amount),bank=String(t.bank).trim().toLowerCase(),date=String(t.date||"").trim().slice(0,10);ledgerCents+=cents;if(bank==="reconciled"){previousCents+=cents;if(date&&(!lastDate||date>lastDate))lastDate=date;}else rows.push({id:t.id,date,cents,payee:t.payee||"",category:t.category||"",cleared:bank==="cleared"});}
 const statement=no("SELECT statement_date AS date,statement_cents AS cents FROM mfp_s6_reconciliation_statement WHERE account_id=?",[account.id]);
 return {account,previousCents,lastDate,lastStatementDate:statement?.date??null,lastStatementCents:statement?.cents??null,ledgerCents,rows,_occ:{...occToken(revision),checkoutId:no("SELECT value FROM mfp_s6_settings WHERE key='local-checkout-session'")?.value??null}};
}
function reconciliationPlan(data,date,bankCents,clearedIds){
 reconciliationDate(date);
 if(data.lastDate&&date<data.lastDate)throw Error("The reconciliation date precedes the last reconciled transaction.");
 if(data.lastStatementDate&&date<data.lastStatementDate)throw Error("The reconciliation date precedes the last completed statement.");
 if(!Number.isSafeInteger(bankCents)||!Array.isArray(clearedIds)||new Set(clearedIds.map(String)).size!==clearedIds.length)throw Error("Invalid reconciliation balance or selections.");
 const eligible=data.rows.filter(t=>t.date&&t.date<=date),byId=new Map(eligible.map(t=>[String(t.id),t])),selected=new Set(clearedIds.map(String));
 if(!selected.size&&data.lastStatementDate&&date<=data.lastStatementDate)throw Error("Choose a later statement date or mark at least one eligible transaction cleared.");
 let calculated=data.previousCents;
 for(const id of selected){const t=byId.get(id);if(!t)throw Error("A selected transaction is no longer eligible. Refresh and review.");calculated+=t.cents;}
 if(!Number.isSafeInteger(calculated)||calculated!==bankCents)throw Error("The cleared balance must exactly match the bank balance.");
 return {reconcile:eligible.filter(t=>selected.has(String(t.id))),unclear:eligible.filter(t=>t.cleared&&!selected.has(String(t.id)))};
}
function finishReconciliation(accountId,date,bankCents,clearedIds,baseline){
 const data=loadReconciliation(accountId);
 if(!baseline||baseline.revision!==revision||baseline.checkoutId!==data._occ.checkoutId)throw conflict();
 const plan=reconciliationPlan(data,date,bankCents,clearedIds);
 const result=commitWorkingCopy(()=>{for(const t of plan.reconcile)nx("UPDATE transactions SET cleared='Reconciled' WHERE entity_id=?",[t.id]);for(const t of plan.unclear)nx("UPDATE transactions SET cleared='Uncleared' WHERE entity_id=?",[t.id]);nx("INSERT INTO mfp_s6_reconciliation_statement(account_id,statement_date,statement_cents) VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET statement_date=excluded.statement_date,statement_cents=excluded.statement_cents",[String(data.account.id),date,bankCents]);},"Reconcile "+data.account.name+" through "+date+" · "+(bankCents/100).toFixed(2),null,null,false,{kind:"transaction",baseline,ids:[...plan.reconcile,...plan.unclear].map(t=>t.id)});
 return {...result,reconciled:plan.reconcile.length,uncleared:plan.unclear.length};
}

function setReconciliationCleared(accountId,date,ids,value,baseline){
 reconciliationDate(date);
 const data=loadReconciliation(accountId);
 if(!baseline||baseline.revision!==revision||baseline.checkoutId!==data._occ.checkoutId)throw conflict();
 if(typeof value!=="boolean"||!Array.isArray(ids)||!ids.length||new Set(ids.map(String)).size!==ids.length)throw Error("Invalid cleared status selection.");
 const eligible=new Map(data.rows.filter(t=>t.date&&t.date<=date).map(t=>[String(t.id),t]));
 const rows=ids.map(id=>{const t=eligible.get(String(id));if(!t)throw Error("Transaction is no longer eligible for reconciliation. Refresh and review.");return t;});
 const changed=rows.filter(t=>t.cleared!==value);
 if(changed.length)commitWorkingCopy(()=>{for(const t of changed)nx("UPDATE transactions SET cleared=? WHERE entity_id=?",[value?"Cleared":"Uncleared",t.id]);},(value?"Clear ":"Unclear ")+changed.length+" transaction(s) in "+data.account.name,null,null,false,{kind:"transaction",baseline,ids:changed.map(t=>t.id)});
 return {_occ:{...occToken(revision),checkoutId:data._occ.checkoutId},changed:changed.map(t=>String(t.id)),cleared:value};
}

function setSelectedTransactionStatus(ids,field,value,baseline){
 if(!Array.isArray(ids)||!ids.length)throw Error("Select at least one transaction.");
 const bank={uncleared:"Uncleared",cleared:"Cleared",reconciled:"Reconciled"};
 if(field!=="bank"||!Object.hasOwn(bank,value))throw Error("Invalid status.");
 return commitWorkingCopy(db=>{for(const id of new Set(ids)){if(!no("SELECT entity_id FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[id]))throw Error("Selected transaction no longer exists: "+id);db.run("UPDATE transactions SET cleared=? WHERE entity_id=?",[bank[value],id]);}}, "Set "+ids.length+" transaction(s) "+value,context(),null,false,{kind:"transaction",baseline,ids});
}
function deleteSelectedTransactions(ids,baseline){return commitWorkingCopy(db=>{
const protectedReconciled=row=>/reconciled/i.test(row.cleared||"")&&(row.amount_milliunits==null||Number(row.amount_milliunits)!==0);
if(!Array.isArray(ids)||!ids.length)throw Error("Select at least one transaction.");
const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
const pending=new Set(ids.map(String)),checked=new Set(),adjustments=new Map(),removedSplits=new Set();
const hasSplitLinks=q("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_split_transfers'").length>0;
const rows=new Map();
if(hasSplitLinks){for(const id of [...pending]){const linked=q("SELECT s.parent_transaction_id AS parentId FROM mfp_split_transfers m JOIN transaction_splits s ON s.entity_id=m.split_id WHERE m.counterpart_id=?",[id])[0];if(linked){pending.delete(id);pending.add(String(linked.parentId));}}}
for(const id of pending){const row=q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[id])[0];if(!row)throw Error("Selected transaction no longer exists: "+id);rows.set(id,row);}
for(const [id,row] of rows){
 if(protectedReconciled(row))throw Error("Non-zero reconciled transactions cannot be deleted.");
 const splitCounterpart=hasSplitLinks?q("SELECT m.*,s.parent_transaction_id,s.amount_milliunits AS split_amount FROM mfp_split_transfers m JOIN transaction_splits s ON s.entity_id=m.split_id WHERE m.counterpart_id=?",[id])[0]:null;
 if(splitCounterpart){
  const parent=q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[splitCounterpart.parent_transaction_id])[0];
  if(!parent)throw Error("Original split transaction is missing.");
  if(pending.has(String(parent.entity_id))){checked.add(id);continue;}
  if(/reconciled/i.test(parent.cleared||""))throw Error("Original split is reconciled; cannot adjust it.");
  if(row.account_id!==splitCounterpart.target_account_id||Math.round((Number(row.amount_milliunits)+Number(splitCounterpart.split_amount))*100)!==0)throw Error("Split transfer link is inconsistent.");
  const all=q("SELECT * FROM transaction_splits WHERE parent_transaction_id=?",[parent.entity_id]);
  const sum=all.reduce((n,line)=>n+Math.round(Number(line.amount_milliunits)*100),0);
  if(sum!==Math.round(Number(parent.amount_milliunits)*100))throw Error("Original split total is inconsistent.");
  if(removedSplits.has(String(splitCounterpart.split_id)))throw Error("Duplicate split transfer.");
  removedSplits.add(String(splitCounterpart.split_id));
  adjustments.set(String(parent.entity_id),(adjustments.get(String(parent.entity_id))||0)+Math.round(Number(splitCounterpart.split_amount)*100));
  checked.add(id);continue;
 }
 const splitLines=q("SELECT * FROM transaction_splits WHERE parent_transaction_id=?",[id]);
 if(splitLines.length){
  const sum=splitLines.reduce((n,line)=>n+Math.round(Number(line.amount_milliunits)*100),0);
  if(sum!==Math.round(Number(row.amount_milliunits)*100))throw Error("Split total does not match parent.");
  for(const line of splitLines){
   if(!hasSplitLinks)continue;
   const links=q("SELECT * FROM mfp_split_transfers WHERE split_id=?",[line.entity_id]);
   for(const link of links){
    const other=q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[link.counterpart_id])[0];
    if(!other||other.account_id!==link.target_account_id||Math.round((Number(other.amount_milliunits)+Number(line.amount_milliunits))*100)!==0)throw Error("Split transfer counterpart is inconsistent.");
    if(protectedReconciled(other))throw Error("Linked split transfer is reconciled and non-zero.");
    checked.add(String(other.entity_id));
   }
  }
 }
 if(row.target_account_id||row.transfer_transaction_id){
  const pair=q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[row.transfer_transaction_id])[0];
  if(!pair||pair.transfer_transaction_id!==row.entity_id||pair.account_id!==row.target_account_id||pair.target_account_id!==row.account_id||Math.round((Number(pair.amount_milliunits)+Number(row.amount_milliunits))*100)!==0)throw Error("Transfer linkage validation failed.");
  if(protectedReconciled(pair)||q("SELECT 1 FROM transaction_splits WHERE parent_transaction_id=?",[pair.entity_id]).length)throw Error("Linked transfer is non-zero and reconciled, or split.");
  checked.add(String(pair.entity_id));
 }
 checked.add(id);
}
for(const [parentId,delta] of adjustments){
 if(checked.has(parentId))continue;
 const parent=q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[parentId])[0];
 if(!parent)throw Error("Original split missing.");
 const remaining=Math.round(Number(parent.amount_milliunits)*100)-delta;
 const lines=q("SELECT * FROM transaction_splits WHERE parent_transaction_id=?",[parentId]).filter(line=>!removedSplits.has(String(line.entity_id)));
 const remainingSum=lines.reduce((n,line)=>n+Math.round(Number(line.amount_milliunits)*100),0);
 if(remaining!==remainingSum)throw Error("Adjusted split total mismatch.");
 db.run("UPDATE transactions SET amount_milliunits=? WHERE entity_id=?",[remaining/100,parentId]);
}
for(const splitId of removedSplits){db.run("DELETE FROM mfp_split_transfers WHERE split_id=?",[splitId]);db.run("DELETE FROM transaction_splits WHERE entity_id=?",[splitId]);}
for(const id of checked){db.run("UPDATE transactions SET deleted=1 WHERE entity_id=?",[id]);if(q("SELECT 1 FROM transaction_splits WHERE parent_transaction_id=?",[id]).length){if(hasSplitLinks)db.run("DELETE FROM mfp_split_transfers WHERE split_id IN (SELECT entity_id FROM transaction_splits WHERE parent_transaction_id=?)",[id]);db.run("DELETE FROM transaction_splits WHERE parent_transaction_id=?",[id]);}}
if(q("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");
},"Delete "+ids.length+" selected transaction(s)",null,null,false,{kind:"transaction",baseline,ids});}
async function getTransactionForEdit(id){
 const found=await queryGridBlock({id,limit:1});const row=found.rows[0];if(!row)throw Error("Transaction no longer exists.");
 if(row.splitCounterpart&&row.splitParentId){const parent=await queryGridBlock({id:row.splitParentId,limit:1});if(!parent.rows.length)throw Error("Original split transaction no longer exists.");return parent.rows[0];}
 return row;
}
function saveAccount(account,values,baseline){return commitWorkingCopy(db=>{const name=values.name.trim();if(!name)throw Error("Account name is required");const query=(sql,args)=>{const st=db.prepare(sql);try{st.bind(args);const rows=[];while(st.step())rows.push(st.getAsObject());return rows;}finally{st.free();}};if(query("SELECT entity_id FROM accounts WHERE lower(name)=lower(?) AND COALESCE(deleted,0)=0",[name]).some(r=>r.entity_id!==account?.id))throw Error("Another account already has that name.");let noteColumn=["note","notes","memo"].find(n=>query("PRAGMA table_info(accounts)",[]).some(c=>c.name===n));if(!noteColumn){db.run("ALTER TABLE accounts ADD COLUMN note TEXT");noteColumn="note";}if(account){const current=query("SELECT * FROM accounts WHERE entity_id=? AND COALESCE(deleted,0)=0",[account.id])[0];if(!current)throw Error("Account no longer exists");
db.run("CREATE TABLE IF NOT EXISTS mfp_closed_accounts (account_id TEXT PRIMARY KEY)");
const wasClosed=query("SELECT 1 FROM mfp_closed_accounts WHERE account_id=?",[account.id]).length>0||!!current.hidden;
if(values.closed&&!wasClosed){const balance=query("SELECT COALESCE(SUM(amount_milliunits),0) AS balance FROM transactions WHERE account_id=? AND COALESCE(deleted,0)=0",[account.id])[0].balance;if(accountBalanceCents(balance)!==0)throw Error("An account can only be closed when its balance is exactly $0.00.");db.run("INSERT INTO mfp_closed_accounts(account_id) VALUES (?)",[account.id]);}
if(!values.closed&&wasClosed){db.run("DELETE FROM mfp_closed_accounts WHERE account_id=?",[account.id]);db.run("UPDATE accounts SET hidden=0 WHERE entity_id=?",[account.id]);}if((!!current.on_budget!==values.onBudget||String(current.account_type||"other").toLowerCase()!==values.type)&&query("SELECT 1 FROM transactions WHERE COALESCE(deleted,0)=0 AND (account_id=? OR target_account_id=?) LIMIT 1",[account.id,account.id]).length)throw Error("Account type and budget status cannot be changed for an account with transactions.");db.run("UPDATE accounts SET name=?,account_type=?,on_budget=? WHERE entity_id=?",[name,String(current.account_type||"other").toLowerCase()===values.type?current.account_type:values.type,Number(values.onBudget),account.id]);db.run("UPDATE accounts SET "+noteColumn+"=? WHERE entity_id=?",[values.note||"",account.id]);}else{if(values.closed)throw Error("Create the account first, then close it.");if(values.balance!==0)throw Error("Use a zero beginning balance for now; opening balance transactions will be enabled with transaction maintenance.");const columns=query("PRAGMA table_info(accounts)",[]);const idColumn=columns.find(c=>c.name==="entity_id");const id=/INT/i.test(idColumn?.type||"")?query("SELECT COALESCE(MAX(entity_id),0)+1 AS id FROM accounts",[])[0].id:crypto.randomUUID();const data={entity_id:id,name,account_type:values.type,on_budget:Number(values.onBudget),deleted:0,hidden:0,[noteColumn]:values.note||""};const keys=Object.keys(data).filter(k=>columns.some(c=>c.name===k));db.run("INSERT INTO accounts ("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")",keys.map(k=>data[k]));}const check=query("PRAGMA foreign_key_check",[]);if(check.length)throw Error("Foreign key validation failed; no changes saved.");},account?"Edit account: "+account.name:"Add account: "+values.name,{...context(),screen:"Accounts"},null,false,{kind:"account",baseline:account?account._occ:baseline,ids:account?[account.id]:[],name:values.name});}
async function loadCategoryCatalog(){
 const bytes=revision;if(!bytes)return null;
 const db=await getBlockReader();
 try{
  const read=(statement,args=[])=>{const st=db.prepare(statement),out=[];try{st.bind(args);while(st.step())out.push(st.getAsObject());}finally{st.free();}return out;};
  const tables=new Set(read("SELECT name FROM sqlite_master WHERE type='table'").map(r=>r.name));
  const groupsTable=["category_groups","master_categories","category_group"].find(t=>tables.has(t));
  const groups=groupsTable?read('SELECT * FROM "'+groupsTable+'"').filter(g=>!Number(g.deleted||0)).map((g,i)=>({id:String(g.entity_id??g.id),name:String(g.name||""),planningClass:g.planning_class??null,effectivePlanningClass:g.planning_class??"Living",hidden:!!Number(g.hidden||0)||String(g.entity_id??g.id)==="MasterCategory/__Hidden__",position:i})):[];
  const groupNames=new Map(groups.map(g=>[g.id,g.name]));
  const categoryRows=read("SELECT * FROM categories");
  const categoryNames=new Map(categoryRows.map(r=>[String(r.entity_id??r.id),r.name]));
  const counts=new Map(read("SELECT category_id,COUNT(*) AS n FROM transactions WHERE COALESCE(deleted,0)=0 AND category_id IS NOT NULL GROUP BY category_id").map(r=>[String(r.category_id),Number(r.n)]));
  if(tables.has("transaction_splits"))for(const r of read("SELECT category_id,COUNT(*) AS n FROM transaction_splits WHERE category_id IS NOT NULL GROUP BY category_id"))counts.set(String(r.category_id),(counts.get(String(r.category_id))||0)+Number(r.n));
  const categories=categoryRows.filter(r=>!Number(r.deleted||0)).map((r,index)=>{
    const id=String(r.entity_id??r.id),parent=r.group_id??r.parent_category_id??r.parent_id??r.master_category_id??r.category_group_id;
    const groupId=parent==null?"":String(parent);
    const group=String(r.group_name??r.master_category_name??r.category_group_name??groupNames.get(groupId)??categoryNames.get(groupId)??"Uncategorized");
    const hidden=!!Number(r.hidden||0)||groups.some(g=>g.id===groupId&&g.hidden)||/^hidden(?:\\s+categories)?$/i.test(group);
    return {id,name:String(r.name||""),group,groupId,planningClass:r.planning_class??null,effectivePlanningClass:r.planning_class??groups.find(g=>g.id===groupId)?.effectivePlanningClass??"Living",hidden,ownHidden:!!Number(r.hidden||0),transactionCount:counts.get(id)||0,position:index};
  });
  const order=tables.has("mfp_category_order")?new Map(read("SELECT entity_id,position FROM mfp_category_order").map(r=>[String(r.entity_id),Number(r.position)])):new Map();
  const income=x=>/^(income|inflow)/i.test(x.name||"");
  groups.sort((a,b)=>(order.get(a.id)??a.position)-(order.get(b.id)??b.position));
  categories.sort((a,b)=>(order.get(a.id)??a.position)-(order.get(b.id)??b.position));
  return {groups,categories,_occ:occToken(bytes)};
 }finally{db.close();}
}
function buildReconciliationHistory(summaries,ledger,categoryTotals,fresh,lines,invalid){
 const maps=arr=>new Map(arr.map(r=>[r.month,r]));
 const L=maps(ledger),C=maps(categoryTotals),F=maps(fresh),B=maps(lines),I=maps(invalid);
 const months=[...new Set([...summaries,...ledger,...fresh,...categoryTotals].map(r=>r.month).filter(Boolean))].sort(),S=maps(summaries);
 let account=0,priorDifference=0,priorAccounted=0,priorKnown=true;
 return months.map(month=>{
  const s=S.get(month),f=F.get(month),c=C.get(month),activity=Number(L.get(month)?.cents||0);account+=activity;
  const bucket=Number(c?.cents||0),available=Number(s?.available||0),deferred=Number(s?.deferred_received||0),accounted=bucket+available+deferred;
  const complete=!!s&&!!f&&!!c,difference=complete?account-accounted:null,change=complete&&priorKnown?difference-priorDifference:null;
  const lineActivity=Number(B.get(month)?.cents||0),ledgerVsLines=activity-lineActivity,budgetVsLines=complete&&priorKnown?lineActivity-(accounted-priorAccounted):null;
  const cacheMismatch=!complete||["immediate","deferred_received","deferred_released","budgeted","bucket_total","previous_overspending","available","carryover"].some(k=>Number(s?.[k]||0)!==Number(f?.[k]||0))||bucket!==Number(s?.bucket_total||0);
  const result={month:month.slice(0,7),account,bucket,available,deferred,accounted,difference,change,cacheMismatch,complete,activity,lineActivity,ledgerVsLines,budgetVsLines,invalidCents:Number(I.get(month)?.cents||0),invalidCount:Number(I.get(month)?.count||0),freshAccounted:f?Number(f.bucket_total)+Number(f.available)+Number(f.deferred_received):null};
  priorKnown=complete;priorDifference=difference;priorAccounted=accounted;return result;
 });
}
async function loadBudgetReconciliation(month=null,detail=null){
 if(month!==null&&(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!realDate(month+"-01")))throw Error("Choose a valid month.");
 const db=await getBlockReader();if(!db)throw Error("Open a budget first.");
 const query=(sql,args=[])=>{const st=db.prepare(sql),out=[];try{if(args.length)st.bind(args);while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const ledgerWhere="a.on_budget=1 AND COALESCE(a.deleted,0)=0 AND COALESCE(t.deleted,0)=0";
 const txnSelect="SELECT t.entity_id AS id,t.txn_date AS date,a.name AS account,COALESCE(p.name,'') AS payee,COALESCE(c.name,t.category_id,'Unassigned') AS category,CAST(ROUND(t.amount_milliunits*100) AS INTEGER) cents";
 const txnFrom=" FROM transactions t JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN categories c ON c.entity_id=t.category_id";
 try{
  if(month===null){
   const summaries=query("SELECT * FROM mfp_monthly_summary ORDER BY month"),ledger=query("SELECT date(t.txn_date,'start of month') month,SUM(CAST(ROUND(t.amount_milliunits*100) AS INTEGER)) cents FROM transactions t JOIN accounts a ON a.entity_id=t.account_id WHERE "+ledgerWhere+" GROUP BY 1 ORDER BY 1"),categories=query("SELECT month,SUM(ending) cents FROM mfp_monthly_balances GROUP BY month"),fresh=query("SELECT * FROM mfp_budget_summary ORDER BY month"),lines=query("SELECT month,SUM(cents) cents FROM mfp_budget_lines GROUP BY month"),invalid=query("SELECT l.month,SUM(l.cents) cents,COUNT(DISTINCT l.transaction_id) count FROM mfp_budget_lines l WHERE "+invalidBudgetLineCondition()+" GROUP BY l.month");
   return {history:buildReconciliationHistory(summaries,ledger,categories,fresh,lines,invalid),undated:ledger.filter(x=>!x.month).reduce((n,x)=>n+Number(x.cents||0),0),revision};
  }
  const m=month+"-01";
  if(detail?.kind==="account")return {rows:query(txnSelect+txnFrom+" WHERE "+ledgerWhere+" AND t.account_id=? AND date(t.txn_date)<date(?,'+1 month') ORDER BY t.txn_date DESC,t.entity_id",[String(detail.id),m]),revision};
  if(detail?.kind==="category"||detail?.kind==="deferred"||detail?.kind==="income"||detail?.kind==="invalid"){
   let where="l.month=?",args=[m];
   if(detail.kind==="category"){where+=" AND l.category_id=?";args.push(String(detail.id));}
   if(detail.kind==="deferred")where+=" AND l.category_id='Category/__DeferredIncome__'";
   if(detail.kind==="income"){where="((l.month=? AND l.category_id='Category/__ImmediateIncome__') OR (l.month=date(?,'-1 month') AND l.category_id='Category/__DeferredIncome__'))";args=[m,m];}
   if(detail.kind==="invalid")where+=" AND "+invalidBudgetLineCondition();
   return {rows:query("SELECT l.transaction_id id,t.txn_date date,a.name account,COALESCE(p.name,'') payee,COALESCE(c.name,l.category_id,'Unassigned') category,l.cents cents FROM mfp_budget_lines l JOIN transactions t ON t.entity_id=l.transaction_id JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN categories c ON c.entity_id=l.category_id WHERE "+where+" ORDER BY t.txn_date,t.entity_id",args),revision};
  }
  const accounts=query("SELECT a.entity_id id,a.name name,COALESCE(SUM(CAST(ROUND(t.amount_milliunits*100) AS INTEGER)),0) cents, SUM(CASE WHEN date(t.txn_date)>=date(?) AND CAST(ROUND(t.amount_milliunits*100) AS INTEGER)<>0 THEN 1 ELSE 0 END) activityCount FROM accounts a LEFT JOIN transactions t ON t.account_id=a.entity_id AND COALESCE(t.deleted,0)=0 AND date(t.txn_date)<date(?,'+1 month') WHERE a.on_budget=1 AND COALESCE(a.deleted,0)=0 GROUP BY a.entity_id,a.name ORDER BY a.name COLLATE NOCASE",[m,m]);
  const categories=query("SELECT b.category_id id,COALESCE(c.name,b.category_id) name,COALESCE(c.group_id,b.group_id) groupId,COALESCE(g.name,'Other categories') groupName,COALESCE(g.hidden,0) groupHidden,b.beginning,b.budgeted,b.activity,b.ending cents,b.handling,COALESCE(c.hidden,0) hidden,CASE WHEN c.entity_id IS NULL OR COALESCE(c.deleted,0)<>0 THEN 1 ELSE 0 END deleted FROM mfp_monthly_balances b LEFT JOIN categories c ON c.entity_id=b.category_id LEFT JOIN category_groups g ON g.entity_id=COALESCE(c.group_id,b.group_id) LEFT JOIN mfp_category_order go ON go.entity_id=g.entity_id LEFT JOIN mfp_category_order co ON co.entity_id=c.entity_id WHERE b.month=? ORDER BY COALESCE(go.position,2147483647),g.name COLLATE NOCASE,COALESCE(co.position,2147483647),c.name COLLATE NOCASE",[m]);
  const invalid=query("SELECT l.transaction_id id,t.txn_date date,a.name account,COALESCE(p.name,'') payee,COALESCE(c.name,l.category_id,'Unassigned') category,l.cents cents FROM mfp_budget_lines l JOIN transactions t ON t.entity_id=l.transaction_id JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN categories c ON c.entity_id=l.category_id WHERE l.month=? AND "+invalidBudgetLineCondition()+" ORDER BY t.txn_date,t.entity_id",[m]);
  const candidates=query(txnSelect+txnFrom+" WHERE "+ledgerWhere+" AND date(t.txn_date,'start of month')=? AND (COALESCE(t.target_account_id,'')<>'' OR EXISTS(SELECT 1 FROM transaction_splits sp WHERE sp.parent_transaction_id=t.entity_id)) ORDER BY t.txn_date,t.entity_id",[m]);
  const summary=query("SELECT * FROM mfp_monthly_summary WHERE month=?",[m])[0]||null;
  return {accounts,categories,invalid,candidates,summary,revision};
 }finally{db.close();}
}
function overlayScheduledBudget(summaries,months,read){
 const current=scheduleCore.today().slice(0,7),future=months.filter(m=>m>current).sort();if(!future.length)return;
 const first=monthAt(current+"-01",1),last=future.at(-1),end=scheduleCore.addDays(monthAt(last+"-01",1),-1),items=scheduledProjection(first,end,true),byMonth=new Map();
 for(const r of items){if(r.month>last)continue;const list=byMonth.get(r.month)||[];list.push(r);byMonth.set(r.month,list);}
 // The cache may stop before a not-yet-budgeted future month. Carry forward
 // the last real summary, including its deferred income and overspending once.
 let cumulative=0;
 for(let m=first.slice(0,7);m<=last;m=monthAt(m+"-01",1).slice(0,7)){
  const lines=byMonth.get(m)||[],projected=lines.reduce((s,r)=>s+r.cents,0);
  if(future.includes(m)){
   let base=summaries.get(m);
   if(!base){
    const prior=read("SELECT * FROM mfp_monthly_summary WHERE month<? ORDER BY month DESC LIMIT 1",[m+"-01"])[0];
    const deferred=Number(prior?.deferred_received)||0,overspent=prior?Number(read("SELECT COALESCE(SUM(next_buffer_reduction),0) AS n FROM mfp_monthly_balances WHERE month=?",[prior.month])[0]?.n)||0:0,available=(Number(prior?.available)||0)-overspent+deferred;
    const adjacent=prior&&m===monthAt(prior.month,1).slice(0,7);
    base={carryover:adjacent?(Number(prior.available)||0)-overspent:available,previous_overspending:adjacent?overspent:0,immediate:0,deferred_released:adjacent?deferred:0,budgeted:0,available};
   }
   summaries.set(m,{...base,carryover:Number(base.carryover||0)+cumulative,available:Number(base.available||0)+cumulative+projected,projected_income:projected,projected_details:lines});
  }
  cumulative+=projected;
 }
}
async function loadBudgetWindow(months,includeProjected=false){
 const bytes=revision;if(!bytes)return {monthMaps:months.map(()=>new Map()),summaries:new Map()};
 const db=await getBlockReader();
 try{
 
 const read=(q,args)=>{const st=db.prepare(q),out=[];try{st.bind(args);while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const args=months.map(m=>m+"-01"),marks=args.map(()=>"?").join(",");
 const maps=new Map(months.map(m=>[m,new Map()]));
 for(const row of read("SELECT month,category_id,beginning,budgeted,activity,ending,handling FROM mfp_monthly_balances WHERE month IN ("+marks+")",args))maps.get(row.month.slice(0,7)).set(String(row.category_id),row);
 const summaries=new Map(read("SELECT * FROM mfp_monthly_summary WHERE month IN ("+marks+")",args).map(row=>[row.month.slice(0,7),row]));
 if(includeProjected)overlayScheduledBudget(summaries,months,read);
 return {monthMaps:months.map(m=>maps.get(m)),summaries,invalidActivity:readInvalidBudgetActivity(db,months),_occ:{...occToken(bytes),checkoutId:no("SELECT value FROM mfp_s6_settings WHERE key='local-checkout-session'")?.value??null}};
 }finally{db.close();}
}
async function loadBudgetMonth(month){
 if(!/^\d{4}-\d{2}$/.test(month))throw Error("Invalid budget month");
 const bytes=revision;if(!bytes)return null;
 const db=await getBlockReader();
 try{
  const query=(q,a=[])=>{const st=db.prepare(q),out=[];try{st.bind(a);while(st.step())out.push(st.getAsObject());}finally{st.free();}return out;};
  const rows=query("SELECT category_id,beginning,budgeted,activity,ending FROM mfp_monthly_balances WHERE month=?",[month+"-01"]);
  return new Map(rows.map(r=>[String(r.category_id),r]));
 }finally{db.close();}
}
async function loadBudgetSummary(months){
 const bytes=revision;if(!bytes)return new Map();
 const db=await getBlockReader();
 try{const all=months==null;if(!all&&(!Array.isArray(months)||!months.length))return new Map();const st=db.prepare("SELECT month,carryover,immediate,deferred_released,budgeted,previous_overspending,available FROM mfp_monthly_summary"+(all?" ORDER BY month":" WHERE month IN ("+months.map(()=>"?").join(",")+")"));try{if(!all)st.bind(months.map(m=>m+"-01"));const out=new Map();while(st.step()){const x=st.getAsObject();out.set(String(x.month).slice(0,7),x);}return out;}finally{st.free();}}finally{db.close();}
}
async function loadBudgetActivityTransactions(month,categoryIds=null,income=false){
 if(!/^\d{4}-\d{2}$/.test(month))throw Error("Invalid budget month");
 const db=await getBlockReader();if(!db)return [];
 const query=(sql,args=[])=>{const st=db.prepare(sql),rows=[];try{st.bind(args);while(st.step())rows.push(st.getAsObject());return rows;}finally{st.free();}};
 const ids=Array.isArray(categoryIds)?categoryIds.map(String):[];
 if(!income&&!ids.length)return [];
 const conditions=[],args=[];
 if(income){
  conditions.push("((l.month=? AND l.category_id='Category/__ImmediateIncome__') OR (l.month=date(?,'-1 month') AND l.category_id='Category/__DeferredIncome__'))");
  args.push(month+"-01",month+"-01");
 }else{
  conditions.push("l.month=?","l.category_id IN ("+ids.map(()=>"?").join(",")+")");args.push(month+"-01",...ids);
 }
 const sql="SELECT l.transaction_id AS id,t.txn_date AS date,a.name AS account,COALESCE(p.name,'') AS payee,COALESCE(c.name,l.category_id,'') AS category,l.cents AS cents,l.month AS activity_month FROM mfp_budget_lines l JOIN transactions t ON t.entity_id=l.transaction_id JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN categories c ON c.entity_id=l.category_id WHERE "+conditions.join(" AND ")+" ORDER BY t.txn_date ASC,t.entity_id ASC";
 return query(sql,args);
}
async function saveOverspendingHandling(month,categoryId,handling,baseline){return saveBudgetAllocation(month,categoryId,null,handling,baseline);}
async function saveBudgetOrder(groups,categories,baseline){
 return commitWorkingCopy(db=>{
  db.run("CREATE TABLE IF NOT EXISTS mfp_category_order (entity_id TEXT PRIMARY KEY, position INTEGER NOT NULL)");
  groups.forEach((g,i)=>db.run("INSERT OR REPLACE INTO mfp_category_order(entity_id,position) VALUES (?,?)",[String(g.id),i]));
  const cols=db.exec("PRAGMA table_info(categories)")[0]?.values.map(v=>v[1])||[];
  const parent=["group_id","parent_category_id","parent_id","master_category_id","category_group_id"].find(c=>cols.includes(c));
  const idCol=cols.includes("entity_id")?"entity_id":"id";
  categories.forEach((c,i)=>{
   db.run("INSERT OR REPLACE INTO mfp_category_order(entity_id,position) VALUES (?,?)",[String(c.id),i]);
   if(parent)db.run("UPDATE categories SET "+parent+"=?, hidden=CASE WHEN EXISTS(SELECT 1 FROM category_groups g WHERE g.entity_id=? AND (COALESCE(g.hidden,0)=1 OR g.entity_id='MasterCategory/__Hidden__')) THEN 1 ELSE 0 END WHERE "+idCol+"=? AND COALESCE("+parent+",'')<>?",[String(c.groupId),String(c.groupId),String(c.id),String(c.groupId)]);
  });
 },"Reorder budget categories",null,null,true,{kind:"catalog",baseline});
}
async function saveBudgetCategory(action,values,baseline){
 return commitWorkingCopy(db=>{
  const read=(q,a=[])=>{const st=db.prepare(q),out=[];try{st.bind(a);while(st.step())out.push(st.getAsObject());}finally{st.free();}return out;};
  const table=action.endsWith("Group")?"category_groups":"categories";
  const columns=read("PRAGMA table_info("+table+")");
  if(!columns.length)throw Error("Category table unavailable");
  const idCol=columns.some(c=>c.name==="entity_id")?"entity_id":"id";
  const name=String(values.name||"").trim();
  const current=values.id==null?null:read("SELECT * FROM "+table+" WHERE "+idCol+"=?",[values.id])[0];
  const qid=values.id;
  if(action==="addCategory"||action==="addGroup"){
    if(!name)throw Error("Name is required");
    const id=freshEntity(table);
    const data={[idCol]:id,name,planning_class:checkedClass(values.planningClass,CATEGORY_CLASSES)};
    if(columns.some(c=>c.name==="deleted"))data.deleted=0;
    if(columns.some(c=>c.name==="hidden"))data.hidden=values.hidden?1:0;
    if(action==="addCategory"){
      const col=["group_id","parent_category_id","category_group_id","parent_id"].find(k=>columns.some(c=>c.name===k));
      if(!col)throw Error("Category grouping column unavailable");
      if(!read("SELECT entity_id FROM category_groups WHERE entity_id=? AND COALESCE(deleted,0)=0",[values.groupId]).length)throw Error("Choose a valid category group");
      data[col]=values.groupId;
      if(values.groupId==="MasterCategory/__Hidden__")data.hidden=1;
    }
    const keys=Object.keys(data);
    db.run("INSERT INTO "+table+" ("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")",keys.map(k=>data[k]));
  }else{
    if(!current)throw Error("Category not found");
    if(action==="editCategory"||action==="editGroup"){
      if(!name)throw Error("Name is required");
      if(action==="editGroup"){
       if(qid==="MasterCategory/__Hidden__")throw Error("The built-in Hidden Categories group cannot be edited");
       db.run("UPDATE category_groups SET name=?,hidden=? WHERE entity_id=?",[name,values.hidden?1:0,qid]);
      }else{
       const dest=read("SELECT entity_id,hidden FROM category_groups WHERE entity_id=? AND COALESCE(deleted,0)=0",[values.groupId])[0];
       if(!dest)throw Error("Choose a valid destination group");
       db.run("UPDATE categories SET name=?,group_id=?,hidden=? WHERE entity_id=?",[name,dest.entity_id,(values.hidden||dest.entity_id==="MasterCategory/__Hidden__")?1:0,qid]);
      }
     if(Object.prototype.hasOwnProperty.call(values,"planningClass"))db.run("UPDATE "+table+" SET planning_class=? WHERE "+idCol+"=?",[checkedClass(values.planningClass,CATEGORY_CLASSES),qid]);
    }else if(action==="renameCategory"||action==="renameGroup"){if(!name)throw Error("Name is required");db.run("UPDATE "+table+" SET name=? WHERE "+idCol+"=?",[name,qid]);}
    else if(action==="moveCategory"){
      const col=["group_id","parent_category_id","category_group_id","parent_id"].find(k=>columns.some(c=>c.name===k));
      if(!col)throw Error("Category grouping column unavailable");
      const dest=read("SELECT entity_id,hidden FROM category_groups WHERE entity_id=? AND COALESCE(deleted,0)=0",[values.groupId])[0];if(!dest)throw Error("Choose a valid destination group");
      db.run("UPDATE categories SET "+col+"=?,hidden=? WHERE "+idCol+"=?",[dest.entity_id,(dest.hidden||dest.entity_id==="MasterCategory/__Hidden__")?1:0,qid]);
    }else if(action==="hideCategory"||action==="hideGroup"){
      const col=columns.some(c=>c.name==="hidden")?"hidden":"deleted";
      if(!columns.some(c=>c.name===col))throw Error("Category hide flag unavailable");
      db.run("UPDATE "+table+" SET "+col+"=? WHERE "+idCol+"=?",[values.hidden?1:0,qid]);
    }else if(action==="deleteCategory"||action==="deleteGroup"){
      if(action==="deleteGroup"&&read("SELECT 1 FROM categories WHERE group_id=? LIMIT 1",[qid]).length)throw Error("Move or delete subcategories before deleting their group");
      if(action==="deleteGroup"&&qid==="MasterCategory/__Hidden__")throw Error("The built-in Hidden Categories group cannot be deleted");
      if(action==="deleteCategory"&&(read("SELECT 1 FROM transactions WHERE category_id=? LIMIT 1",[qid]).length||read("SELECT 1 FROM transaction_splits WHERE category_id=? LIMIT 1",[qid]).length||read("SELECT 1 FROM monthly_allocations WHERE category_id=? LIMIT 1",[qid]).length))throw Error("Category has transaction or budget history; hide it instead");
      db.run("DELETE FROM "+table+" WHERE "+idCol+"=?",[qid]);
    }else throw Error("Unknown category operation");
  }
 },action+" "+(values.name||values.id||""),null,null,false,{kind:"category",baseline,action,values});
}


function historyMaintenanceScope(scope){try{const x=JSON.parse(scope);if(["budget","category","catalog","account","copy"].includes(x.kind))return x;}catch{}return null;}
function budgetMonth(value){if(typeof value!=="string"||!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)||!realDate(value+"-01"))throw Error("Choose a valid budget month.");return value+"-01";}
function budgetCategory(id){const c=no("SELECT entity_id,name FROM categories WHERE entity_id=? AND COALESCE(deleted,0)=0",[id]);if(!c||["Category/__ImmediateIncome__","Category/__DeferredIncome__","Category/__Split__"].includes(String(id)))throw Error("Choose an existing budget category.");return c;}
function freshEntity(table){const col=nr("PRAGMA table_info("+qi(table)+")").find(c=>c.name==="entity_id");return /INT/i.test(col?.type||"")?no("SELECT COALESCE(MAX(entity_id),0)+1 AS id FROM "+qi(table)).id:crypto.randomUUID();}
function saveBudgetAllocation(month,categoryId,amount,handling,baseline){
 if(baseline?.revision!==revision)throw conflict();
 const m=budgetMonth(month),category=budgetCategory(categoryId);
 if(amount!==null)amount=moneyValue(amount);
 if(handling!==null&&!["AffectsBuffer","Carryover"].includes(handling))throw Error("Invalid overspending handling.");
 if(amount===null&&handling===null)throw Error("No budget values supplied.");
 return commitWorkingCopy(db=>{
  const existing=nr("SELECT a.* FROM monthly_allocations a JOIN monthly_budgets b ON b.entity_id=a.monthly_budget_id WHERE date(b.month,'start of month')=? AND a.category_id=?",[m,categoryId]);
  if(existing.length>1)throw Error("Multiple source allocations for this category/month; no changes saved.");
  if(existing.length){
   const row=existing[0],v=amount===null?row.budgeted_milliunits:amount,h=handling===null?row.overspending_handling:handling;
   if(Number(v)!==Number(row.budgeted_milliunits)||h!==row.overspending_handling)nx("UPDATE monthly_allocations SET budgeted_milliunits=?,overspending_handling=? WHERE entity_id=?",[v,h,row.entity_id]);
  }else{
   if((amount===null||amount===0)&&(handling===null||handling==="AffectsBuffer"))return;
   let budget=no("SELECT entity_id FROM monthly_budgets WHERE date(month,'start of month')=? ORDER BY entity_id LIMIT 1",[m])?.entity_id;
   if(budget==null){budget=freshEntity("monthly_budgets");nx("INSERT INTO monthly_budgets(entity_id,month) VALUES(?,?)",[budget,m]);}
   nx("INSERT INTO monthly_allocations(entity_id,monthly_budget_id,category_id,budgeted_milliunits,overspending_handling) VALUES(?,?,?,?,?)",[freshEntity("monthly_allocations"),budget,categoryId,amount??0,handling??"AffectsBuffer"]);
  }
 },"Budget "+month+" · "+category.name,null,null,false,{kind:"budget",month,categoryId,baseline});
}
function refreshMaintenance(scope,changes){
 if(!changes.length)return calcReport("no-changes");
 if(scope.kind==="transaction")return refreshDirtyMonths();
 const rebuild=reason=>{refreshBudgetCache(adapter);nx("DELETE FROM mfp_s6_dirty_month");return calcReport("full-rebuild",reason);};
 if(scope.kind==="budget"){
  const result=refreshAllocationDelta(scope.month,scope.categoryId);
  return result.fallback?rebuild(result.fallback):result;
 }
 if(scope.kind==="account")return refreshAccountMaintenance(changes);
 if(scope.kind==="copy"){const result=refreshCopyAllocations(scope.month,scope.categoryIds);return result.fallback?rebuild(result.fallback):result;}
 const result=refreshCategoryMembership(changes);
 return result.fallback?rebuild(result.fallback):result;
}
function refreshCategoryMembership(changes){
 const stats=calcReport("catalog-only");
 const categoryChanges=changes.filter(c=>c.table_name==="categories");
 if(!categoryChanges.length)return stats;
 const cols=auditTables.get("categories"),idIndex=cols.indexOf("entity_id")+1,groupIndex=cols.indexOf("group_id")+1;
 if(idIndex<=0||groupIndex<=0)return {fallback:"category history columns missing"};
 // Determine affected IDs from both row images. Read final source state, so
 // the same code works after forward maintenance, undo and redo.
 const affected=new Map();
 for(const c of categoryChanges){
  const before=c.old_json===null?null:JSON.parse(c.old_json),after=c.new_json===null?null:JSON.parse(c.new_json);
  if([before,after].some(x=>x&&x.length!==cols.length+1))return {fallback:"category history columns changed"};
  const same=before&&after&&JSON.stringify(before[idIndex])===JSON.stringify(after[idIndex])&&JSON.stringify(before[groupIndex])===JSON.stringify(after[groupIndex]);
  if(same)continue;
  for(const row of [before,after])if(row){
   const id=row[idIndex],literal=scalar(id);
   if(literal==="NULL")return {fallback:"null category identifier"};
   affected.set(JSON.stringify(id),literal);
  }
 }
 if(!affected.size)return stats;
 const cached=no("SELECT MIN(month) lo,MAX(month) hi,COUNT(*) n FROM mfp_monthly_summary");
 const current=no("SELECT date('now','localtime','start of month') AS month").month;
 if(!cached?.n||current<cached.lo||current>cached.hi)return {fallback:"budget month range changed"};
 const plans=[];
 for(const literal of affected.values()){
  // scalar() validates every history literal before it reaches SQL.
  const source=no("SELECT entity_id AS id,group_id FROM categories WHERE entity_id IS "+literal+" AND entity_id NOT IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__','Category/__Split__')");
  const key=source?.id??no("SELECT "+literal+" AS id").id;
  const old=no("SELECT COUNT(*) AS n,MIN(month) AS lo,MAX(month) AS hi,COALESCE(SUM(CASE WHEN beginning<>0 OR budgeted<>0 OR activity<>0 OR ending<>0 OR next_buffer_reduction<>0 THEN 1 ELSE 0 END),0) AS nonzero FROM mfp_monthly_balances WHERE category_id=?",[key]);
  if(old.n&&(old.n!==cached.n||old.lo!==cached.lo||old.hi!==cached.hi))return {fallback:"incomplete category balance range"};
  if(source&&old.n){
   // Movement between groups never changes allocations or carry-forward.
   const changed=no("SELECT COUNT(*) AS n FROM mfp_monthly_balances WHERE category_id=? AND group_id IS NOT ?",[key,source.group_id]).n;
   if(changed)plans.push({kind:"move",key,group:source.group_id,n:changed});
  }else if(source){
   // A newly created or restored empty category contributes zero in every
   // month. Historical activity/allocations can exist for an orphaned ID;
   // if so use independent full rebuild rather than inventing zeros.
   if(no("SELECT 1 AS ok FROM monthly_allocations WHERE category_id=? LIMIT 1",[key])||no("SELECT 1 AS ok FROM mfp_monthly_activity WHERE category_id=? LIMIT 1",[key]))return {fallback:"added category has financial history"};
   plans.push({kind:"add",key,group:source.group_id,n:cached.n});
  }else if(old.n){
   if(old.nonzero||no("SELECT 1 AS ok FROM monthly_allocations WHERE category_id=? LIMIT 1",[key])||no("SELECT 1 AS ok FROM mfp_monthly_activity WHERE category_id=? LIMIT 1",[key]))return {fallback:"removed category has financial history"};
   plans.push({kind:"delete",key,n:old.n});
  }
 }
 // All checks precede writes. The original source rows and derived updates
 // are in one SQLite transaction, including on undo/redo.
 for(const p of plans){
  if(p.kind==="move")nx("UPDATE mfp_monthly_balances SET group_id=? WHERE category_id=? AND group_id IS NOT ?",[p.group,p.key,p.group]);
  else if(p.kind==="add")nx("INSERT INTO mfp_monthly_balances(month,category_id,group_id,beginning,budgeted,activity,handling,ending,next_buffer_reduction) SELECT month,?,?,0,0,0,'AffectsBuffer',0,0 FROM mfp_monthly_summary",[p.key,p.group]);
  else nx("DELETE FROM mfp_monthly_balances WHERE category_id=?",[p.key]);
  stats.balanceWrites+=p.n;stats.batches++;
 }
 if(plans.length){stats.path="category-membership";stats.reason=plans.map(p=>p.kind+" "+p.n+" rows").join(", ");}
 return stats;
}
function refreshAllocationDelta(month,cat){
 const m=budgetMonth(month),stats=calcReport("budget-allocation");stats.dirtyMonths=1;
 const cached=no("SELECT MIN(month) lo,MAX(month) hi FROM mfp_monthly_summary"),bounds=no("SELECT MIN(month) lo,MAX(month) hi FROM mfp_budget_months");
 if(!cached?.lo||bounds.lo!==cached.lo||bounds.hi!==cached.hi||m<cached.lo||m>cached.hi)return {fallback:"budget month range changed"};
 const first=no("SELECT * FROM mfp_monthly_summary WHERE month=?",[m]);
 const list=nr("SELECT * FROM mfp_monthly_balances WHERE category_id=? AND month>=? ORDER BY month",[cat,m]);
 if(!first||!list.length||list[0].month!==m||list.at(-1).month!==cached.hi)return {fallback:"allocation cache range missing"};
 const allocation=no("SELECT budgeted_cents,handling FROM mfp_category_allocations WHERE month=? AND category_id=?",[m,cat]);
 const newBudget=Number(allocation?.budgeted_cents??0),newHandling=allocation?.handling??"AffectsBuffer",budgetDelta=newBudget-Number(list[0].budgeted);
 let beginning=Number(list[0].beginning);const effects=new Map(),updates=[];
 for(let i=0;i<list.length;i++){
  const r=list[i];stats.balanceVisited++;
  const budgeted=i===0?newBudget:Number(r.budgeted),handling=i===0?newHandling:r.handling,ending=beginning+budgeted+Number(r.activity),reduction=ending<0&&handling==="AffectsBuffer"?-ending:0;
  if(beginning!==Number(r.beginning)||budgeted!==Number(r.budgeted)||handling!==r.handling||ending!==Number(r.ending)||reduction!==Number(r.next_buffer_reduction)){
   updates.push([r.month,cat,beginning,budgeted,handling,ending,reduction]);
   const e=ending-Number(r.ending),d=reduction-Number(r.next_buffer_reduction);if(e||d)effects.set(r.month,{ending:e,reduction:d});
  }
  beginning=reduction?0:ending;if(i+1<list.length&&beginning===Number(list[i+1].beginning))break;
 }
 writeCalcBatch("mfp_monthly_balances",["month","category_id"],["beginning","budgeted","handling","ending","next_buffer_reduction"],updates,stats);stats.balanceWrites=updates.length;
 if(!effects.size&&!budgetDelta)return stats;
 const summaries=nr("SELECT * FROM mfp_monthly_summary WHERE month>=? ORDER BY month",[m]),patches=[];
 let available=Number(first.available)-Number(first.immediate)-Number(first.deferred_released)+Number(first.budgeted)+Number(first.previous_overspending),priorReduction=0;
 const lastEffect=[...effects.keys()].at(-1)||m;
 for(let i=0;i<summaries.length;i++){
  const r=summaries[i],effect=effects.get(r.month)||{ending:0,reduction:0};stats.summaryVisited++;
  const budgeted=Number(r.budgeted)+(i===0?budgetDelta:0),bucket=Number(r.bucket_total)+effect.ending,previous=Number(r.previous_overspending)+priorReduction;
  available+=Number(r.immediate)+Number(r.deferred_released)-budgeted-previous;
  const carry=available-Number(r.immediate)-Number(r.deferred_released)+budgeted;
  const values=[budgeted,bucket,previous,available,carry],keys=["budgeted","bucket_total","previous_overspending","available","carryover"];
  if(keys.some((k,j)=>Number(r[k])!==values[j]))patches.push([r.month,...values]);
  priorReduction=effect.reduction;if(r.month>=lastEffect&&!priorReduction&&available===Number(r.available))break;
 }
 writeCalcBatch("mfp_monthly_summary",["month"],["budgeted","bucket_total","previous_overspending","available","carryover"],patches,stats);stats.summaryWrites=patches.length;
 return stats;
}
async function budgetTestWindow(month){
 const m=budgetMonth(month),catalog=await loadCategoryCatalog(),result=await loadBudgetWindow([month]);
 return {catalog,summary:result.summaries.get(month)||null,rows:[...result.monthMaps[0]].map(([id,row])=>({id,...row})),invalidActivity:result.invalidActivity.get(month),_occ:occToken(revision)};
}
async function maintainCatalog(action,values,baseline){
 if(baseline?.revision!==revision)throw conflict();
 if(!["addCategory","addGroup","editCategory","editGroup","deleteCategory","deleteGroup"].includes(action))throw Error("Unsupported category operation.");
 const group=action.endsWith("Group"),table=group?"category_groups":"categories",id=values.id;
 if(id==="MasterCategory/__Hidden__"||["Category/__ImmediateIncome__","Category/__DeferredIncome__","Category/__Split__"].includes(String(id)))throw Error("Built-in entry is protected.");
 const current=id==null?null:no("SELECT * FROM "+table+" WHERE entity_id=? AND COALESCE(deleted,0)=0",[id]);
 if(!action.startsWith("add")&&!current)throw Error("Entry not found.");
 if(!action.startsWith("delete")){
  values={...values,name:String(values.name??"").trim(),hidden:!!values.hidden};
  if(!values.name)throw Error("Enter a name.");
  if(!group&&!no("SELECT 1 AS ok FROM category_groups WHERE entity_id=? AND COALESCE(deleted,0)=0",[values.groupId]))throw Error("Choose a valid group.");
  const duplicates=nr("SELECT entity_id FROM "+table+" WHERE lower(name)=lower(?) AND COALESCE(deleted,0)=0"+(group?"":" AND group_id=?"),group?[values.name]:[values.name,values.groupId]);
  if(duplicates.some(r=>String(r.entity_id)!==String(id)))throw Error("An entry with that name already exists in this group.");
 }
 return saveBudgetCategory(action,values,baseline);
}
async function reorderCatalog(kind,id,direction,baseline){
 if(baseline?.revision!==revision)throw conflict();if(!["group","category"].includes(kind)||![-1,1].includes(direction))throw Error("Invalid ordering request.");
 const catalog=await loadCategoryCatalog(),all=kind==="group"?catalog.groups:catalog.categories;
 const current=all.find(x=>x.id===id);if(!current)throw Error("Entry not found.");
 const peers=kind==="group"?all.filter(x=>x.id!=="MasterCategory/__Hidden__"):all.filter(x=>x.groupId===current.groupId&&!["Category/__ImmediateIncome__","Category/__DeferredIncome__","Category/__Split__"].includes(x.id));
 const i=peers.findIndex(x=>x.id===id),j=i+direction;if(i<0||j<0||j>=peers.length)throw Error("Already at the edge of this group.");
 const reordered=[...all],a=all.indexOf(peers[i]),b=all.indexOf(peers[j]);[reordered[a],reordered[b]]=[reordered[b],reordered[a]];
 return commitWorkingCopy(db=>{reordered.forEach((entry,index)=>nx("INSERT INTO mfp_category_order(entity_id,position) VALUES(?,?) ON CONFLICT(entity_id) DO UPDATE SET position=excluded.position WHERE position<>excluded.position",[entry.id,index]));},"Reorder "+current.name,null,null,true,{kind:"catalog",baseline});
}


function accountRecord(id){
 return no("SELECT a.*,COALESCE(b.balance,0) AS balance,CASE WHEN COALESCE(a.hidden,0)=1 OR EXISTS(SELECT 1 FROM mfp_closed_accounts c WHERE c.account_id=a.entity_id) THEN 1 ELSE 0 END AS closed FROM accounts a LEFT JOIN mfp_s6_account_balance b ON b.account_id=a.entity_id WHERE a.entity_id=? AND COALESCE(a.deleted,0)=0",[id]);
}
function accountHasHistory(id){return !!no("SELECT 1 AS ok FROM transactions WHERE account_id=? OR target_account_id=? LIMIT 1",[id,id])||!!no("SELECT 1 AS ok FROM mfp_split_transfers WHERE target_account_id=? LIMIT 1",[id]);}
function maintainAccount(id,values,baseline){
 if(!native||baseline?.revision!==revision)throw conflict();
 const name=String(values.name??"").trim(),type=String(values.type??"").trim().toLowerCase();
 if(!name||!type)throw Error("Enter account name and type.");
 if(nr("SELECT entity_id FROM accounts WHERE lower(name)=lower(?) AND COALESCE(deleted,0)=0",[name]).some(r=>String(r.entity_id)!==String(id)))throw Error("Another account already has that name.");
 const old=id==null?null:accountRecord(id),onBudget=!!values.onBudget,closed=!!values.closed,note=String(values.note??"");
 if(id!=null&&!old)throw Error("Account not found.");
 if(!old&&closed)throw Error("Create the account before closing it.");
 if(old&&closed&&!old.closed&&accountBalanceCents(old.balance)!==0)throw Error("An account can only be closed when its balance is exactly zero.");
 if(old&&(!!old.on_budget!==onBudget||String(old.account_type||"other").toLowerCase()!==type)&&accountHasHistory(id))throw Error("Account type and budget status cannot change when transaction history exists.");
 const noteCol=nr("PRAGMA table_info(accounts)").find(c=>["note","notes","memo"].includes(c.name)).name;
 const hasTerms=Object.hasOwn(values,"loanTerms"),terms=values.loanTerms;if(hasTerms&&terms!=null&&(defaultAccountClass(type)!=="Liability"||typeof terms.annualRate!=="number"||!Number.isFinite(terms.annualRate)||terms.annualRate<0||terms.annualRate>1||!Number.isInteger(terms.termMonths)||terms.termMonths<1||terms.termMonths>600))throw Error("Enter a valid APR and remaining term (1–600 months).");
 const hasRepay=Object.hasOwn(values,"repaymentMode"),mode=values.repaymentMode,paymentId=values.paymentAccountId==null||values.paymentAccountId===""?null:String(values.paymentAccountId);
 if(hasRepay&&mode!=null){if(defaultAccountClass(type)!=="Liability"||!["monthly","amortized","carry"].includes(mode))throw Error("Invalid repayment method.");if(mode==="amortized"&&!terms)throw Error("Enter loan terms.");if(mode!=="amortized"&&terms)throw Error("Loan terms require Amortized Loan.");if(paymentId!=null){if(mode!=="monthly"||paymentId===String(id))throw Error("Choose a separate bank payment account.");const pay=no("SELECT entity_id,account_type,planning_class FROM accounts WHERE CAST(entity_id AS TEXT)=? AND COALESCE(deleted,0)=0",[paymentId]);if(!pay||defaultAccountClass(pay.account_type)!=="Taxable"||(pay.planning_class??defaultAccountClass(pay.account_type))!=="Taxable"||no("SELECT 1 AS ok FROM mfp_closed_accounts WHERE account_id=?",[paymentId]))throw Error("Choose an open Taxable bank account.");}}
 const hasRetirement=Object.hasOwn(values,"retirementOwner")||Object.hasOwn(values,"retirementType"),retirementOwner=values.retirementOwner??"Self",retirementType=values.retirementType??"Unspecified";if(hasRetirement&&(!["Self","Spouse"].includes(retirementOwner)||!["IRA","Employer Plan","Unspecified"].includes(retirementType)))throw Error("Invalid retirement account settings.");const saveRetirement=accountId=>{if(!hasRetirement)return;if(!["Traditional","Roth"].includes(values.planningClass))nx("DELETE FROM mfp_planning_retirement_accounts WHERE account_id=?",[String(accountId)]);else nx("INSERT INTO mfp_planning_retirement_accounts(account_id,owner,retirement_type) VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET owner=excluded.owner,retirement_type=excluded.retirement_type",[String(accountId),retirementOwner,retirementType]);};
 const saveRepayment=accountId=>{if(!hasRepay)return;if(mode==null)nx("DELETE FROM mfp_planning_debt_repayment WHERE account_id=?",[String(accountId)]);else nx("INSERT INTO mfp_planning_debt_repayment(account_id,mode,payment_account_id) VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET mode=excluded.mode,payment_account_id=excluded.payment_account_id",[String(accountId),mode,paymentId]);};
 const saveTerms=accountId=>{if(!hasTerms)return;if(terms==null)nx("DELETE FROM mfp_planning_loan_terms WHERE account_id=?",[String(accountId)]);else nx("INSERT INTO mfp_planning_loan_terms(account_id,annual_rate,term_months) VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET annual_rate=excluded.annual_rate,term_months=excluded.term_months",[String(accountId),terms.annualRate,terms.termMonths]);};
 return commitWorkingCopy(db=>{
  if(old){
   nx("UPDATE accounts SET name=?,account_type=?,on_budget=?,"+qi(noteCol)+"=? WHERE entity_id=?",[name,String(old.account_type||"other").toLowerCase()===type?old.account_type:type,Number(onBudget),note,id]);
   if(Object.prototype.hasOwnProperty.call(values,"planningClass"))nx("UPDATE accounts SET planning_class=? WHERE entity_id=?",[checkedClass(values.planningClass,ACCOUNT_CLASSES),id]);
    if(closed&&!old.closed)nx("INSERT INTO mfp_closed_accounts(account_id) VALUES(?)",[id]);
   if(!closed&&old.closed){nx("DELETE FROM mfp_closed_accounts WHERE account_id=?",[id]);nx("UPDATE accounts SET hidden=0 WHERE entity_id=?",[id]);}saveTerms(id);saveRepayment(id);saveRetirement(id);
  }else{
   const data={entity_id:freshEntity("accounts"),name,account_type:type,on_budget:Number(onBudget),hidden:0,deleted:0,planning_class:checkedClass(values.planningClass,ACCOUNT_CLASSES),[noteCol]:note};
   const columns=new Set(nr("PRAGMA table_info(accounts)").map(c=>c.name)),keys=Object.keys(data).filter(k=>columns.has(k));
   nx("INSERT INTO accounts("+keys.map(qi).join(",")+") VALUES("+keys.map(()=>"?").join(",")+")",keys.map(k=>data[k]));saveTerms(data.entity_id);saveRepayment(data.entity_id);saveRetirement(data.entity_id);
  }
 },(old?"Edit account: ":"Add account: ")+name,null,null,false,{kind:"account",baseline});
}
function refreshAccountMaintenance(changes){
 const stats=calcReport("account-only"),cols=auditTables.get("accounts"),index=cols.indexOf("entity_id")+1,ids=new Set();
 for(const c of changes)if(c.table_name==="accounts"){
  for(const v of [c.old_json,c.new_json])if(v!==null){const row=JSON.parse(v);if(index<=0||row.length!==cols.length+1)throw Error("Account history columns changed.");ids.add(scalar(row[index]));}
 }
 for(const literal of ids){
  const source=no("SELECT entity_id AS id FROM accounts WHERE entity_id IS "+literal);
  if(source)nx("INSERT INTO mfp_s6_account_balance(account_id,balance) SELECT ?,COALESCE(SUM(amount_milliunits),0) FROM transactions WHERE account_id=? AND COALESCE(deleted,0)=0 ON CONFLICT(account_id) DO UPDATE SET balance=excluded.balance",[source.id,source.id]);
  else nx("DELETE FROM mfp_s6_account_balance WHERE account_id IS "+literal);
  stats.batches++;
 }
 stats.reason=ids.size+" account balance rows synchronized";return stats;
}
async function reorderAccount(id,direction,baseline){
 if(baseline?.revision!==revision)throw conflict();if(![-1,1].includes(direction))throw Error("Invalid direction.");
 const metadata=await loadRecords(null,{metadataOnly:true}),all=metadata.accounts,current=all.find(a=>String(a.id)===String(id));
 if(!current)throw Error("Account not found.");
 const peers=all.filter(a=>a.closed===current.closed&&a.onBudget===current.onBudget),i=peers.indexOf(current),j=i+direction;
 if(j<0||j>=peers.length)throw Error("Already at the edge of this account section.");
 const a=all.indexOf(peers[i]),b=all.indexOf(peers[j]);[all[a],all[b]]=[all[b],all[a]];
 return commitWorkingCopy(db=>{all.forEach((r,k)=>nx("INSERT INTO mfp_s6_account_order(account_id,position) VALUES(?,?) ON CONFLICT(account_id) DO UPDATE SET position=excluded.position WHERE position<>excluded.position",[r.id,k]));},"Reorder account: "+current.name,null,null,true,{kind:"account",baseline});
}
function copyPlan(source,destination){
 const protectedIds=new Set(destination.filter(r=>Number(r.budgeted_milliunits||0)!==0).map(r=>String(r.category_id))),zeroRows=new Map(),changes=[];let skipped=0;
 for(const r of destination)if(!protectedIds.has(String(r.category_id))&&!Number(r.deleted||0)&&!zeroRows.has(String(r.category_id)))zeroRows.set(String(r.category_id),r.entity_id);
 for(const r of source){const cents=Number(r.budgeted_cents||0),id=String(r.category_id);if(!Number.isSafeInteger(cents))throw Error("Invalid source allocation.");if(!cents)continue;if(protectedIds.has(id)){skipped++;continue;}changes.push({id:r.category_id,cents,existing:zeroRows.get(id)??null});}
 return {changes,skipped};
}
function insertBudgetRow(table,data){
 const cols=nr("PRAGMA table_info("+qi(table)+")");
 for(const col of cols)if(col.notnull&&col.dflt_value==null&&!(col.name in data)){if(table==="monthly_budgets"&&col.name==="budget_id")data[col.name]=data.entity_id;else throw Error("Required budget field: "+col.name);}
 const keys=Object.keys(data).filter(k=>cols.some(c=>c.name===k));nx("INSERT INTO "+qi(table)+"("+keys.map(qi).join(",")+") VALUES("+keys.map(()=>"?").join(",")+")",keys.map(k=>data[k]));
}
function copyBudgetForward(month,baseline){
 if(baseline?.revision!==revision)throw conflict();
 const m=budgetMonth(month),target=no("SELECT date(?,'+1 month') AS month",[m]).month;
 const source=nr("SELECT a.category_id,a.budgeted_cents FROM mfp_category_allocations a JOIN categories c ON c.entity_id=a.category_id LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE a.month=? AND COALESCE(c.deleted,0)=0 AND c.entity_id NOT IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__','Category/__Split__') AND LOWER(COALESCE(c.name,''))<>'__internal__' AND LOWER(COALESCE(g.name,''))<>'__internal__' AND LOWER(COALESCE(c.group_id,''))<>'mastercategory/__internal__'",[m]);
 const dest=nr("SELECT a.* FROM monthly_allocations a JOIN monthly_budgets b ON b.entity_id=a.monthly_budget_id WHERE date(b.month,'start of month')=?",[target]),plan=copyPlan(source,dest),targetMonth=target.slice(0,7);
 if(!plan.changes.length)return {copied:0,skipped:plan.skipped,target:targetMonth,commitMs:0,calcMs:0,changeCount:0,calculation:calcReport("no-changes"),history:historyInfo()};
 const result=commitWorkingCopy(db=>{
  let budget=no("SELECT entity_id FROM monthly_budgets WHERE date(month,'start of month')=? AND COALESCE(deleted,0)=0 ORDER BY entity_id LIMIT 1",[target])?.entity_id;
  if(budget==null){budget=freshEntity("monthly_budgets");insertBudgetRow("monthly_budgets",{entity_id:budget,month:target});}
  for(const c of plan.changes){
   if(c.existing!=null)nx("UPDATE monthly_allocations SET budgeted_milliunits=? WHERE entity_id=? AND COALESCE(budgeted_milliunits,0)=0",[c.cents/100,c.existing]);
   else insertBudgetRow("monthly_allocations",{entity_id:freshEntity("monthly_allocations"),monthly_budget_id:budget,category_id:c.id,budgeted_milliunits:c.cents/100,overspending_handling:"AffectsBuffer"});
  }
 },"Copy budget "+month+" to "+targetMonth,null,null,false,{kind:"copy",month:targetMonth,categoryIds:plan.changes.map(c=>c.id),baseline});
 return {...result,copied:plan.changes.length,skipped:plan.skipped,target:targetMonth};
}
function refreshCopyAllocations(month,ids){
 const m=budgetMonth(month),stats=calcReport("copy-budget"),cached=no("SELECT MIN(month) lo,MAX(month) hi FROM mfp_monthly_summary"),bounds=no("SELECT MIN(month) lo,MAX(month) hi FROM mfp_budget_months");
 if(!Array.isArray(ids)||!ids.length||!cached?.lo||bounds.lo!==cached.lo||bounds.hi!==cached.hi||m<cached.lo||m>cached.hi)return {fallback:"copy changed budget month range"};
 stats.dirtyMonths=1;
 const wanted=new Set(ids.map(String)),allocations=new Map(nr("SELECT category_id,budgeted_cents,handling FROM mfp_category_allocations WHERE month=?",[m]).filter(r=>wanted.has(String(r.category_id))).map(r=>[String(r.category_id),r]));
 const rows=nr("SELECT * FROM mfp_monthly_balances WHERE month>=? AND category_id IN ("+ids.map(()=>"?").join(",")+") ORDER BY category_id,month",[m,...ids]),byCat=new Map();
 for(const r of rows)if(wanted.has(String(r.category_id))){const id=String(r.category_id);if(!byCat.has(id))byCat.set(id,[]);byCat.get(id).push(r);}
 const first=no("SELECT * FROM mfp_monthly_summary WHERE month=?",[m]);if(!first)return {fallback:"copy summary missing"};
 let budgetDelta=0;const effects=new Map(),updates=[];
 for(const id of wanted){
  const list=byCat.get(id),a=allocations.get(id);if(!list?.length||list[0].month!==m||list.at(-1).month!==cached.hi)return {fallback:"copy category range missing"};
  const amount=Number(a?.budgeted_cents??0),handling=a?.handling??"AffectsBuffer";budgetDelta+=amount-Number(list[0].budgeted);
  let beginning=Number(list[0].beginning);
  for(let i=0;i<list.length;i++){
   const r=list[i],b=i===0?amount:Number(r.budgeted),h=i===0?handling:r.handling,e=beginning+b+Number(r.activity),red=e<0&&h==="AffectsBuffer"?-e:0;stats.balanceVisited++;
   if(beginning!==Number(r.beginning)||b!==Number(r.budgeted)||h!==r.handling||e!==Number(r.ending)||red!==Number(r.next_buffer_reduction)){
    updates.push([r.month,r.category_id,beginning,b,h,e,red]);const d=effects.get(r.month)||{ending:0,reduction:0};d.ending+=e-Number(r.ending);d.reduction+=red-Number(r.next_buffer_reduction);effects.set(r.month,d);
   }
   beginning=red?0:e;if(i+1<list.length&&beginning===Number(list[i+1].beginning))break;
  }
 }
 writeCalcBatch("mfp_monthly_balances",["month","category_id"],["beginning","budgeted","handling","ending","next_buffer_reduction"],updates,stats);stats.balanceWrites=updates.length;
 const summaries=nr("SELECT * FROM mfp_monthly_summary WHERE month>=? ORDER BY month",[m]),patches=[];
 let available=Number(first.available)-Number(first.immediate)-Number(first.deferred_released)+Number(first.budgeted)+Number(first.previous_overspending),prior=0;
 for(let i=0;i<summaries.length;i++){
  const r=summaries[i],d=effects.get(r.month)||{ending:0,reduction:0},b=Number(r.budgeted)+(i===0?budgetDelta:0),e=Number(r.bucket_total)+d.ending,p=Number(r.previous_overspending)+prior;
  available+=Number(r.immediate)+Number(r.deferred_released)-b-p;const carry=available-Number(r.immediate)-Number(r.deferred_released)+b,vals=[b,e,p,available,carry];stats.summaryVisited++;
  if(["budgeted","bucket_total","previous_overspending","available","carryover"].some((k,j)=>Number(r[k])!==vals[j]))patches.push([r.month,...vals]);prior=d.reduction;
 }
 writeCalcBatch("mfp_monthly_summary",["month"],["budgeted","bucket_total","previous_overspending","available","carryover"],patches,stats);stats.summaryWrites=patches.length;return stats;
}


function checkoutOnly(){if(!CHECKOUT_MODE)throw Error("Checkout operations require the separate local-file workspace.");}
function requireCheckoutTest(db){
 const schema=one(db,"PRAGMA user_version").user_version;
 if(![6,7,8,9,10].includes(schema)||!one(db,"SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='mfp_opfs_stage1_meta'")||!one(db,"SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='mfp_s6_settings'"))throw Error("Select a verified schema-6 through schema-10 budget. Use Upgrade Schema 5 in Backup & Recovery for older files.");
 const marker=one(db,"SELECT revision FROM mfp_opfs_stage1_meta WHERE id=1");
 if(typeof marker?.revision!=="string"||!marker.revision)throw Error("The schema-6 database marker is missing.");
 return verify(db);
}
async function validateCheckoutFile(bytes){
 checkoutOnly();await init();
 const stage="/checkout-validation-"+crypto.randomUUID()+".sqlite";let candidate;
 try{await pool.importDb(stage,new Uint8Array(bytes));candidate=new pool.OpfsSAHPoolDb(stage,"r");return requireCheckoutTest(candidate);}
 finally{candidate?.close();if(pool.getFileNames().includes(stage))pool.unlink(stage);}
}

function checkoutIdentity(){checkoutOnly();return {schema:native?no("PRAGMA user_version").user_version:null,connected:!!native,id:native?no("SELECT value FROM mfp_s6_settings WHERE key='local-checkout-session'")?.value??null:null,revision};}
async function checkoutImport(bytes,id){
 checkoutOnly();if(typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id))throw Error("Invalid checkout session.");
 const result=await importCopy(bytes,true);
 tx(()=>nx("INSERT INTO mfp_s6_settings(key,value) VALUES('local-checkout-session',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[id]));
 return {...result,checkoutId:id};
}
function assertCheckout(id,expectedRevision){
 const identity=checkoutIdentity();if(!identity.connected||identity.id!==id)throw Error("Checkout session does not match the installed working copy. Export it for recovery.");
 if(expectedRevision!=null&&identity.revision!==expectedRevision)throw conflict();
 return identity;
}
// Dispatcher serializes just this snapshot capture with committed edits.
// Integrity verification and external writes use a different worker.
async function checkoutSnapshot(id){
 assertCheckout(id);
 const rev=revision;
 progress("Capture consistent SQLite snapshot");
 const bytes=await exportCopy();assertCheckout(id,rev);
 return {bytes,revision:rev};
}
async function checkoutExport(id,expectedRevision){
 assertCheckout(id,expectedRevision);
 progress("Verify working database before check-in");
 const verification=verifyBudget(),links=verifyTransactionLinks();
 if(Object.values(verification.checks).some(n=>n!==0)||Object.values(links).some(n=>n!==0))throw Error("Working database failed integrity checks; external file was not changed.");
 const rev=revision,bytes=await exportCopy();assertCheckout(id,rev);
 return {bytes,revision:rev};
}
const RESTORE_ROLLBACK="/restore-rollback.sqlite",RESTORE_STAGE="/restore-rollback-staging.sqlite";
async function recoverRestore(){
 progress("Recover previous working database after interrupted restore");
 closeDb();let old,verifyOld;try{verifyOld=new pool.OpfsSAHPoolDb(RESTORE_ROLLBACK,"r");requireCheckoutTest(verifyOld);verifyOld.close();verifyOld=null;old=pool.exportFile(RESTORE_ROLLBACK);}catch(e){verifyOld?.close();if(!pool.getFileNames().includes(PATH))throw e;openDb();requireCheckoutTest(native);pool.unlink(RESTORE_ROLLBACK);return;}
 if(pool.getFileNames().includes(PATH))pool.unlink(PATH);
 await pool.importDb(PATH,old);openDb();requireCheckoutTest(native);
 pool.unlink(RESTORE_ROLLBACK);
}
async function restoreCheckout(bytes,id,expectedRevision,newId=id){
 assertCheckout(id,expectedRevision);if(typeof newId!=="string"||!/^[0-9a-f-]{36}$/i.test(newId))throw Error("Invalid new checkout identity.");await validateCheckoutFile(bytes);
 if(pool.getFileNames().includes(RESTORE_ROLLBACK))throw Error("Previous restore recovery is pending; reopen the application.");
 if(pool.getFileNames().includes(RESTORE_STAGE))pool.unlink(RESTORE_STAGE);
 // The original remains open until a complete, validated rollback image exists.
 progress("Protect current working database");
 const previous=await exportCopy();let stage;
 try{await pool.importDb(RESTORE_STAGE,previous);stage=new pool.OpfsSAHPoolDb(RESTORE_STAGE,"r");requireCheckoutTest(stage);stage.close();stage=null;await pool.importDb(RESTORE_ROLLBACK,previous);let copy;try{copy=new pool.OpfsSAHPoolDb(RESTORE_ROLLBACK,"r");requireCheckoutTest(copy);}finally{copy?.close();}}
 catch(e){if(pool.getFileNames().includes(RESTORE_ROLLBACK))pool.unlink(RESTORE_ROLLBACK);throw e;}
 finally{stage?.close();if(pool.getFileNames().includes(RESTORE_STAGE))pool.unlink(RESTORE_STAGE);}
 try{
  progress("Replace local working database");closeDb();pool.unlink(PATH);
  await pool.importDb(PATH,new Uint8Array(bytes));openDb();
  const fresh=crypto.randomUUID();tx(()=>{nx("INSERT INTO mfp_s6_settings(key,value) VALUES('local-checkout-session',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[newId]);nx("UPDATE mfp_opfs_stage1_meta SET revision=? WHERE id=1",[fresh]);});revision=fresh;readerImages.set(adapter,occToken(revision));
  progress("Verify restored working database");const v=verifyBudget(),links=verifyTransactionLinks();if([...Object.values(v.checks),...Object.values(links)].some(n=>n!==0))throw Error("Restored budget failed integrity checks.");
  assertCheckout(newId,fresh);pool.unlink(RESTORE_ROLLBACK);return {revision:fresh,id:newId};
 }catch(e){try{await recoverRestore();}catch(r){closeDb();throw Error("Restore failed; rollback copy retained in OPFS. Reopen to recover: "+r.message);}throw Error("Restore failed; previous working database recovered: "+e.message);}
}
async function checkoutRelease(id,expectedRevision){
 assertCheckout(id,expectedRevision);
 return discardCopy();
}

function historyList(){
 if(!native)return {revision:null,undo:[],redo:[]};
 const entries=forward=>nr("SELECT description,created AS time FROM mfp_s6_history WHERE applied=? ORDER BY id "+(forward?"ASC":"DESC"),[forward?0:1]);
 return {revision,undo:entries(false),redo:entries(true)};
}
function historyDetails(forward,count){
 if(!native||!Number.isInteger(count)||count<1)throw Error("History entry unavailable");
 const entry=nr("SELECT changes_json FROM mfp_s6_history WHERE applied=? ORDER BY id "+(forward?"ASC":"DESC")+" LIMIT 1 OFFSET ?",[forward?0:1,count-1])[0];
 if(!entry)throw Error("History entry unavailable");
 const decode=pair=>{if(pair[0]==="null")return null;if(pair[0]==="text")return new TextDecoder().decode(Uint8Array.from(pair[1].match(/../g)||[],x=>parseInt(x,16)));return pair[1];};
 const cols=auditTables.get("transactions"),fields=["entity_id","account_id","payee_id","txn_date","amount_milliunits","cleared","accepted","category_id","deleted"];
 const format=json=>{if(json===null)return "Not present";const row=JSON.parse(json);return fields.map(k=>{const i=cols.indexOf(k);return i<0?"":k+": "+(decode(row[i+1])??"");}).filter(Boolean).join(" · ");};
 const changes=JSON.parse(entry.changes_json).filter(c=>c.table_name==="transactions").map(c=>"Before: "+format(forward?c.old_json:c.new_json)+"\nAfter: "+format(forward?c.new_json:c.old_json));
 return {count:changes.length,changes:changes.slice(0,100)};
}
function changeHistory(forward,count=1,expected){
 if(expected!==revision)throw conflict();
 if(!Number.isInteger(count)||count<1||count>(forward?historyInfo().redo:historyInfo().undo))throw Error("No such history operation.");
 const previous=revision;
 try{return tx(()=>{let result;for(let i=0;i<count;i++)result=moveHistory(forward,true);return result;});}
 catch(e){revision=previous;readerImages.set(adapter,occToken(revision));invalidActivityCache=null;throw e;}
}
function clearHistory(expected){
 if(expected!==revision)throw conflict();
 const next=crypto.randomUUID();tx(()=>{nx("DELETE FROM mfp_s6_history");nx("UPDATE mfp_opfs_stage1_meta SET revision=? WHERE id=1",[next]);});revision=next;readerImages.set(adapter,occToken(revision));return historyList();
}
async function saveAccountOrder(ids,baseline){
 if(baseline?.revision!==revision)throw conflict();
 const all=nr("SELECT entity_id AS id,on_budget AS onBudget,hidden AS legacyHidden FROM accounts WHERE COALESCE(deleted,0)=0");
 const order=new Map(nr("SELECT account_id,position FROM mfp_s6_account_order").map(r=>[String(r.account_id),Number(r.position)]));const original=new Map(all.map((a,i)=>[String(a.id),i]));all.sort((a,b)=>(order.get(String(a.id))??original.get(String(a.id)))-(order.get(String(b.id))??original.get(String(b.id))));const closed=new Set(nr("SELECT account_id FROM mfp_closed_accounts").map(r=>r.account_id));for(const a of all){a.closed=closed.has(a.id)||!!a.legacyHidden;a.onBudget=!!a.onBudget;}
 if(!Array.isArray(ids)||!ids.length||new Set(ids.map(String)).size!==ids.length)throw Error("Invalid account order.");
 const wanted=new Set(ids.map(String)),positions=all.map((x,i)=>wanted.has(String(x.id))?i:-1).filter(i=>i>=0);
 if(positions.length!==ids.length)throw Error("Account order contains missing accounts.");
 const rows=new Map(all.map(x=>[String(x.id),x])),ordered=ids.map(id=>rows.get(String(id)));
 if(ordered.some(x=>x.onBudget!==ordered[0].onBudget||x.closed!==ordered[0].closed))throw Error("Reorder accounts within one section.");
 positions.forEach((pos,i)=>all[pos]=ordered[i]);
 return commitWorkingCopy(()=>all.forEach((x,i)=>nx("INSERT INTO mfp_s6_account_order(account_id,position) VALUES(?,?) ON CONFLICT(account_id) DO UPDATE SET position=excluded.position WHERE position<>excluded.position",[x.id,i])),"Reorder accounts",null,null,true,{kind:"account",baseline});
}
// A budget cell is its own conflict scope. An unrelated committed edit
// can advance the revision while this cell is waiting in the worker queue.
function canSaveBudgetCell(baseline,currentRevision,checkoutId,previous,previousHandling,currentAmount,currentHandling){
 if(!baseline)return false;
 if(baseline.checkoutId!=null&&baseline.checkoutId!==checkoutId)return false;
 if(baseline.revision===currentRevision)return true;
 return !!checkoutId&&baseline.checkoutId===checkoutId&&Number.isSafeInteger(previous)
   &&previous===currentAmount&&previousHandling===currentHandling;
}
async function saveBudgetAssignment(month,categoryId,amount,months,baseline,previous,previousHandling,includeProjected=false){
 if(!native)throw Error("No open budget.");
 const m=budgetMonth(month);budgetCategory(categoryId);
 const checkoutId=no("SELECT value FROM mfp_s6_settings WHERE key='local-checkout-session'")?.value??null;
 const existing=nr("SELECT a.budgeted_milliunits,a.overspending_handling FROM monthly_allocations a JOIN monthly_budgets b ON b.entity_id=a.monthly_budget_id WHERE date(b.month,'start of month')=? AND a.category_id=?",[m,categoryId]);
 if(existing.length>1)throw Error("Multiple source allocations for this category/month; no changes saved.");
 const currentAmount=Math.round(Number(existing[0]?.budgeted_milliunits??0)*100),currentHandling=existing[0]?.overspending_handling||"AffectsBuffer";
 if(!canSaveBudgetCell(baseline,revision,checkoutId,previous,previousHandling,currentAmount,currentHandling))throw Object.assign(Error("This category/month has changed since you edited it. Review the current value before trying again."),{code:"MFP_OCC"});
 // No asynchronous gap between the comparison and journaled write.
 saveBudgetAllocation(month,categoryId,amount,null,occToken(revision));
 return loadBudgetWindow(months,includeProjected);
}

async function readImportConfiguration(){if(!native)throw Error("Load a budget first.");const data=await loadRecords(null,{metadataOnly:true}),catalog=await loadCategoryCatalog();const raw=no("SELECT config_json FROM mfp_import_configuration WHERE source=?",["Empower"]);const x=raw?JSON.parse(raw.config_json):{};return {draftBudgetId:no("SELECT value FROM mfp_s6_settings WHERE key='local-checkout-session'")?.value??null,lastCompletedEmpowerDraft:no("SELECT value FROM mfp_s6_settings WHERE key='empower-last-completed-draft'")?.value??null,accounts:data.accounts.filter(a=>!a.closed),categories:catalog?.categories||[],groups:catalog?.groups||[],config:{accounts:Array.isArray(x.accounts)?x.accounts:[],categoryMappings:Array.isArray(x.categoryMappings)?x.categoryMappings:[],rules:Array.isArray(x.rules)?x.rules:[],matchTransfers:x.matchTransfers!==false,customFormats:Array.isArray(x.customFormats)?x.customFormats:[]},_occ:occToken(revision)};}
async function readImportPreviewData(){
 const data=await readImportConfiguration();
 const tx=nr("SELECT t.entity_id id,t.account_id account,t.txn_date date,t.amount_milliunits amount,t.import_id,p.name payee,t.category_id,t.target_account_id,t.transfer_transaction_id,EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id) AS is_split,EXISTS(SELECT 1 FROM mfp_split_transfers s WHERE s.counterpart_id=t.entity_id) AS is_split_counterpart FROM transactions t LEFT JOIN payees p ON p.entity_id=t.payee_id WHERE COALESCE(t.deleted,0)=0");
 const payeeHistory=nr("SELECT t.entity_id id,t.txn_date date,t.amount_milliunits amount,t.category_id,t.income_type,p.name payee,pg.name AS groupPayee FROM transactions t JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN mfp_payee_group_members pm ON pm.payee_id=CAST(t.payee_id AS TEXT) LEFT JOIN mfp_payee_groups pg ON pg.id=pm.group_id JOIN accounts a ON a.entity_id=t.account_id WHERE COALESCE(t.deleted,0)=0 AND COALESCE(p.deleted,0)=0 AND a.on_budget=1 AND t.category_id IS NOT NULL AND COALESCE(t.target_account_id,\'\')=\'\' AND COALESCE(t.transfer_transaction_id,\'\')=\'\' AND NOT EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id) AND NOT EXISTS(SELECT 1 FROM mfp_split_transfers s WHERE s.counterpart_id=t.entity_id) AND NOT EXISTS(SELECT 1 FROM mfp_invalid_categories c WHERE c.transaction_id=t.entity_id)");
 const payees=nr("SELECT p.name,pm.group_id AS groupId FROM payees p LEFT JOIN mfp_payee_group_members pm ON pm.payee_id=CAST(p.entity_id AS TEXT) WHERE COALESCE(p.deleted,0)=0 ORDER BY p.rowid");
 const payeeGroups=nr("SELECT id,name,parent_id AS parentId FROM mfp_payee_groups ORDER BY name COLLATE NOCASE");
 return {...data,tx,payeeHistory,payees,payeeGroups,schedules:loadScheduledTransactions().rows};
}
function importHistoryLabel(rows,config){
 const sources=new Set(rows.map(r=>{const type=String(r.sourceType||"");if(!type)return "Empower";if(type.startsWith("ofx:"))return "QFX/OFX";if(type.startsWith("csv:")){const id=type.split(":")[1],format=(config.customFormats||[]).find(f=>String(f.id)===id),name=String(format?.name||"").trim();return name?"CSV ("+name+")":"Custom CSV";}return "Transaction";}));
 return (sources.size===1?[...sources][0]:"Mixed-source")+" import: "+rows.length+" transaction"+(rows.length===1?"":"s");
}
function commitEmpowerImport(raw,selection,baseline,draftId=null){
 if(!native||baseline?.revision!==revision)throw conflict();
 if(draftId!==null&&(typeof draftId!=="string"||!/^[0-9a-f-]{36}$/i.test(draftId)))throw Error("Invalid import draft ID.");
 if(draftId&&no("SELECT value FROM mfp_s6_settings WHERE key='empower-last-completed-draft'")?.value===draftId)throw Error("This draft was already successfully imported. Reopen Transaction Import.");
 return readImportPreviewData().then(data=>{
  if(baseline.revision!==revision||data._occ?.revision!==revision)throw conflict();
  const core=globalThis.MFPEmpowerPreviewCore;
  const selected=core.validateEmpowerPlan(core,raw,data,selection),incomeSelections=new Map(selection.map(x=>[x.id,x.incomeType])),requested=new Map(selection.filter(r=>r.scheduleLink).map(r=>[r.id,r.scheduleLink])),claims=new Set();let fulfilled=0;
  for(const r of selected){const link=requested.get(r.id);if(!link)continue;const candidates=scheduleCore.importMatches(r,data.schedules,data.payees,data.payeeGroups);if(!candidates.some(c=>c.id===link.id&&c.date===link.date)||claims.has(link.id))throw Error("Scheduled occurrence changed or is selected more than once. Reprocess the import.");claims.add(link.id);}
  for(const r of selected)r.incomeType=checkedIncomeType(r.categoryId,incomeSelections.get(r.id),!core.isTransfer(r));
  const out=commitWorkingCopy(()=>{
   const accountIds=new Map(data.accounts.map(a=>[String(a.id),a.id]));
   const categoryIds=new Map(core.categoryChoices(data).map(c=>[String(c.id),c.id]));
   const idFactory=table=>{
    const col=nr("PRAGMA table_info("+qi(table)+")").find(c=>c.name==="entity_id");
    if(!col)throw Error("Missing import entity ID.");
    if(!/INT/i.test(col.type||""))return ()=>crypto.randomUUID();
    let next=Number(no("SELECT COALESCE(MAX(entity_id),0)+1 AS id FROM "+qi(table)).id);
    return ()=>{if(!Number.isSafeInteger(next))throw Error("Import entity ID exhausted.");return next++;};
   };
   const txId=idFactory("transactions"),payeeId=idFactory("payees");
   const newIds=new Map(selected.map(r=>[r.id,txId()])),existingIds=new Map(data.tx.map(t=>[String(t.id),t.id])),generatedIds=new Map(selected.filter(r=>r.createTransferCounterpart).map(r=>[r.id,txId()])),accountById=new Map(data.accounts.map(a=>[String(a.id),a]));
   const payees=new Map();for(const p of nr("SELECT entity_id,name FROM payees WHERE COALESCE(deleted,0)=0 ORDER BY rowid")){const key=core.payeeKey(p.name);if(key&&!payees.has(key))payees.set(key,p.entity_id);}
   const groupIndex=core.payeeIndex(data.payees,data.payeeGroups);
   const payeeFor=name=>{name=String(name??"").trim();const key=core.payeeKey(name);if(!key)return null;if(!payees.has(key)){const id=payeeId();nx("INSERT INTO payees(entity_id,name,deleted,hidden) VALUES(?,?,0,0)",[id,name]);payees.set(key,id);}const id=payees.get(key),groupId=groupIndex.canonicalGroups.get(key);if(groupId)nx("INSERT INTO mfp_payee_group_members(payee_id,group_id) VALUES(?,?) ON CONFLICT(payee_id) DO NOTHING",[String(id),groupId]);return id;};
   for(const r of selected){
    const id=newIds.get(r.id);
    nx("INSERT INTO transactions(entity_id,account_id,payee_id,category_id,income_type,amount_milliunits,txn_date,cleared,accepted,deleted,target_account_id,transfer_transaction_id,import_id) VALUES(?,?,?,?,?,?,?,'Cleared',1,0,NULL,NULL,?)",[id,accountIds.get(String(r.accountId)),payeeFor(r.mfpPayee),r.categoryId?categoryIds.get(String(r.categoryId)):null,r.incomeType,r.cents/100,r.date,r.importId]);
    if(r.pendingTransferLabel)nx("INSERT INTO mfp_invalid_categories(transaction_id,label) VALUES(?,?)",[id,r.pendingTransferLabel]);
    if(r.mfpNotes||r.importReviewNote)nx("INSERT INTO mfp_transaction_notes(transaction_id,notes) VALUES(?,?)",[id,[r.mfpNotes,r.importReviewNote].filter(Boolean).join("\n")]);
   }
   for(const r of selected){
    if(!r.transferTargetId)continue;
    const sourceId=newIds.get(r.id),targetAccount=accountIds.get(String(r.transferTargetId)),sourceAccount=accountIds.get(String(r.accountId));
    const otherId=r.transferPairId?newIds.get(r.transferPairId):r.existingTransferId?existingIds.get(r.existingTransferId):generatedIds.get(r.id);
    if(otherId==null||targetAccount==null)throw Error("Missing transfer counterpart.");
    if(r.createTransferCounterpart){
     nx("INSERT INTO transactions(entity_id,account_id,payee_id,category_id,amount_milliunits,txn_date,cleared,accepted,deleted,target_account_id,transfer_transaction_id,import_id) VALUES(?,?,?,NULL,?,?,'Uncleared',1,0,?,?,NULL)",[otherId,targetAccount,payeeFor(r.mfpPayee),-r.cents/100,r.date,sourceAccount,sourceId]);
    }else if(r.existingTransferId){
     const old=no("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[otherId]);
     if(!old||old.account_id!==targetAccount||old.txn_date!==r.date||Math.round(Number(old.amount_milliunits)*100)!==-r.cents||old.target_account_id||old.transfer_transaction_id||no("SELECT 1 AS found FROM transaction_splits WHERE parent_transaction_id=?",[otherId])||no("SELECT 1 AS found FROM mfp_split_transfers WHERE counterpart_id=?",[otherId]))throw Error("Existing transfer counterpart changed.");
     const a=accountById.get(String(r.accountId)),b=accountById.get(String(r.transferTargetId)),cross=Boolean(a.onBudget??a.on_budget)!==Boolean(b.onBudget??b.on_budget);
     const keepCategory=cross&&(b.onBudget??b.on_budget)?old.category_id:null;
     nx("UPDATE transactions SET target_account_id=?,transfer_transaction_id=?,category_id=?,income_type=? WHERE entity_id=?",[sourceAccount,sourceId,keepCategory,keepCategory?old.income_type:null,otherId]);
     nx("DELETE FROM mfp_invalid_categories WHERE transaction_id=?",[otherId]);
    }
    if(r.counterpartReviewNote){const notes=no("SELECT notes FROM mfp_transaction_notes WHERE transaction_id=?",[otherId])?.notes||"";nx("INSERT OR REPLACE INTO mfp_transaction_notes(transaction_id,notes) VALUES(?,?)",[otherId,[notes,r.counterpartReviewNote].filter(Boolean).join("\n")]);}
    nx("UPDATE transactions SET target_account_id=?,transfer_transaction_id=?,category_id=NULL,income_type=NULL WHERE entity_id=?",[targetAccount,otherId,sourceId]);
   }
   for(const r of selected)if(r.transferTargetId){
    const a=no("SELECT entity_id,account_id,target_account_id,transfer_transaction_id,amount_milliunits FROM transactions WHERE entity_id=?",[newIds.get(r.id)]),b=a&&no("SELECT entity_id,account_id,target_account_id,transfer_transaction_id,amount_milliunits FROM transactions WHERE entity_id=?",[a.transfer_transaction_id]);
    if(!a||!b||a.transfer_transaction_id!==b.entity_id||b.transfer_transaction_id!==a.entity_id||a.target_account_id!==b.account_id||b.target_account_id!==a.account_id||Math.round((Number(a.amount_milliunits)+Number(b.amount_milliunits))*100)!==0)throw Error("Imported transfer verification failed.");
   }
   for(const r of selected){const link=requested.get(r.id);if(link){advanceSchedule(link.id,link.date,"fulfilled",newIds.get(r.id));fulfilled++;}}
   if(draftId)nx("INSERT INTO mfp_s6_settings(key,value) VALUES('empower-last-completed-draft',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[draftId]);
  },importHistoryLabel(selected,data.config),null,null,false,{kind:"transaction",baseline});
  return {...out,fulfilled,imported:selected.length,createdCounterparts:selected.filter(r=>r.createTransferCounterpart).length,linkedExisting:selected.filter(r=>r.existingTransferId).length,pendingTransfers:selected.filter(r=>r.pendingTransferLabel).length,needsTransferCategory:selected.filter(r=>r.transferTargetId&&(r.importReviewNote||r.counterpartReviewNote)).length};
 });
}
function saveImportConfiguration(config,baseline){if(!config||!Array.isArray(config.accounts)||!Array.isArray(config.rules)||(config.categoryMappings!==undefined&&(!Array.isArray(config.categoryMappings)||config.categoryMappings.some(m=>!m||typeof (m.category??m.source)!=="string"||typeof m.target!=="string"||(m.account!==undefined&&typeof m.account!=="string")||(m.description!==undefined&&typeof m.description!=="string")||(m.payee!==undefined&&typeof m.payee!=="string"))))||typeof config.matchTransfers!=="boolean")throw Error("Invalid Empower configuration.");const core=globalThis.MFPEmpowerPreviewCore,mappings=(config.categoryMappings||[]).map(core.categoryMapping).filter(m=>m.target),keys=new Set();for(const m of mappings){const key=core.categoryMappingKey(m);if(keys.has(key))throw Error("Duplicate category mapping conditions.");keys.add(key);}const json=JSON.stringify({...config,categoryMappings:mappings});return commitWorkingCopy(()=>nx("INSERT INTO mfp_import_configuration(source,config_json) VALUES(?,?) ON CONFLICT(source) DO UPDATE SET config_json=excluded.config_json WHERE config_json<>excluded.config_json",["Empower",json]),"Save Empower import configuration",null,null,true,{kind:"catalog",baseline});}
function verifiedSchema10Bytes(value){
 if(!(value instanceof Uint8Array)&&!(value instanceof ArrayBuffer))throw Error("Migration did not return a SQLite database.");
 const bytes=value instanceof Uint8Array?value:new Uint8Array(value);
 if(bytes.byteLength<100||String.fromCharCode(...bytes.subarray(0,16))!=="SQLite format 3\u0000"||new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(60)!==10)throw Error("Migration did not produce a valid, nonempty schema-10 database. No destination file was written.");
 return bytes;
}
async function prepareBudgetFile(bytes){
 checkoutOnly();await init();const stage="/prepare-budget-"+crypto.randomUUID()+".sqlite", check=stage+"-verify";
 const saved={native,adapter,revision,auditTables,invalidActivityCache};let candidate=null;
 try{
  await pool.importDb(stage,new Uint8Array(bytes));candidate=new pool.OpfsSAHPoolDb(stage,"w");
  const before=verify(candidate),version=one(candidate,"PRAGMA user_version").user_version;
  if(version===6||version===7||version===8||version===9||version===10)requireCheckoutTest(candidate);
  native=candidate;adapter=compat(native);
  native.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA temp_store=MEMORY; CREATE TABLE IF NOT EXISTS mfp_opfs_stage1_meta(id INTEGER PRIMARY KEY CHECK(id=1),revision TEXT NOT NULL); INSERT OR IGNORE INTO mfp_opfs_stage1_meta VALUES(1,lower(hex(randomblob(16))));");
  installSchema6();installSchema7();installSchema8();installSchema9();installSchema10();revision=one(native,"SELECT revision FROM mfp_opfs_stage1_meta WHERE id=1").revision;
  installAudit();installPerformanceIndexes();
  if(version===5&&!no("SELECT COUNT(*) n FROM mfp_s6_account_order").n&&nr("PRAGMA table_info(accounts)").some(x=>x.name==="sortable_index")){
   tx(()=>nr("SELECT entity_id FROM accounts ORDER BY sortable_index IS NULL,sortable_index,rowid").forEach((a,i)=>nx("INSERT INTO mfp_s6_account_order(account_id,position) VALUES(?,?)",[a.entity_id,i])));
  }
  // Calendar-relative budget views can have changed since the backup date.
  tx(()=>{refreshBudgetCache(adapter);nx("DELETE FROM mfp_s6_dirty_month");});
  const result=verifyBudgetImage(candidate,revision,progress),links=verifyLinks(candidate);
  if(Object.keys(before).some(k=>before[k]!==result.counts[k])||[...Object.values(result.checks),...Object.values(links)].some(n=>n!==0))throw Error("Prepared budget failed integrity verification; no existing budget was modified.");
  // Serialize the verified open database, rather than relying on a staged
  // OPFS file after closing it. Own the bytes before closing or unlinking.
  progress("Export converted schema-10 database");
  const output=new Uint8Array(verifiedSchema10Bytes(sqlite.capi.sqlite3_js_db_export(candidate.pointer)));
  candidate.close();candidate=null;
  // Reopen the exact exported image before reporting success.
  progress("Reopen and verify converted database");
  await pool.importDb(check,output);candidate=new pool.OpfsSAHPoolDb(check,"r");
  const counts=requireCheckoutTest(candidate);
  if(Object.keys(before).some(k=>before[k]!==counts[k]))throw Error("Exported database row counts differ from source.");
  candidate.close();candidate=null;
  progress("Verified schema-10 export: "+output.byteLength+" bytes");
  return output;
 }finally{
  try{candidate?.close();}finally{({native,adapter,revision,auditTables,invalidActivityCache}=saved);for(const path of [check,stage])if(pool.getFileNames().includes(path))pool.unlink(path);}
 }
}


function normalizeReportCategories(categories,groups){
 const fold=s=>String(s??"").trim().replace(/\s+/g," ").toLowerCase(),strip=s=>String(s??"").replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,"").trim(),hiddenRoot=s=>/^hidden(?:\s+categories)?$/i.test(String(s??"").trim());
 const preferred=new Map();for(const [i,g] of groups.entries()){if(hiddenRoot(g.name)||g.id==="MasterCategory/__Hidden__")continue;const k=fold(strip(g.name)),prev=preferred.get(k);if(!prev||prev.hidden&&!g.hidden)preferred.set(k,{name:strip(g.name),rank:i,hidden:g.hidden});}
 const normalized=categories.map(c=>{
  if(c.income||c.optional)return {...c,logicalGroup:c.groupId,logicalCategory:c.id};
  const parts=String(c.name??"").split(String.fromCharCode(96)).map(x=>x.trim()),legacy=(c.hidden||hiddenRoot(c.group)||c.groupId==="MasterCategory/__Hidden__")&&parts.length===3&&parts.every(Boolean);
  const label=strip(legacy?parts[0]:hiddenRoot(c.group)||c.groupId==="MasterCategory/__Hidden__"?"Other categories":c.group)||"Other categories",name=strip(legacy?parts[1]:c.name)||"Uncategorized",key=fold(label),preferredGroup=preferred.get(key);
  return {...c,group:preferredGroup?.name||label,name,logicalGroup:"group:"+key,logicalCategory:JSON.stringify([key,fold(name)]),groupOrder:preferredGroup?.rank??c.groupOrder};
 });
 const rank=new Map();for(const c of normalized){const old=rank.get(c.logicalCategory);if(!old||old.hidden&&!c.hidden||old.hidden===c.hidden&&c.categoryOrder<old.categoryOrder)rank.set(c.logicalCategory,c);}
 for(const c of normalized){const r=rank.get(c.logicalCategory);c.name=r.name;c.categoryOrder=r.categoryOrder;}
 return normalized.sort((a,b)=>a.groupOrder-b.groupOrder||a.categoryOrder-b.categoryOrder);
}

async function loadReportCatalog(){
 if(!native)throw Error("Open a budget first.");
 const metadata=await loadRecords(null,{metadataOnly:true}),catalog=await loadCategoryCatalog();
 const groups=new Map(catalog.groups.map(g=>[String(g.id),g]));
 const groupRank=new Map(catalog.groups.map((g,i)=>[String(g.id),i]));
 const categories=catalog.categories.map((c,i)=>({...c,id:String(c.id),deleted:false,groupOrder:groupRank.get(String(c.groupId))??catalog.groups.length,categoryOrder:i}));
 const known=new Set(categories.map(c=>c.id));
 for(const r of nr("SELECT * FROM categories WHERE COALESCE(deleted,0)<>0")){
  const id=String(r.entity_id??r.id),groupId=String(r.group_id??r.parent_category_id??r.parent_id??r.master_category_id??r.category_group_id??"");
  if(!known.has(id)){categories.push({id,name:String(r.name||id),group:groups.get(groupId)?.name||"Deleted categories",groupId,hidden:true,deleted:true,groupOrder:groupRank.get(groupId)??catalog.groups.length,categoryOrder:categories.length});known.add(id);}
 }
 for(const [id,name] of [["Category/__ImmediateIncome__","Income this month"],["Category/__DeferredIncome__","Income next month"]]){
  const existing=categories.find(c=>c.id===id),fields={id,name,group:"Income",groupId:"__income__",hidden:false,deleted:false,income:true,groupOrder:-1,categoryOrder:id==="Category/__ImmediateIncome__"?-2:-1};
  if(existing)Object.assign(existing,fields);else categories.unshift(fields);
 }
 categories.push({id:"__unassigned__",name:"Unassigned / invalid categories",group:"Unassigned",groupId:"__unassigned__",hidden:false,deleted:false,optional:true,groupOrder:catalog.groups.length+1,categoryOrder:categories.length});
 // Keep the report filter grouped in the same order as the Budget screen as well.
 categories.sort((a,b)=>a.groupOrder-b.groupOrder||a.categoryOrder-b.categoryOrder);
 const bounds=no("SELECT MIN(txn_date) AS first,MAX(txn_date) AS last FROM transactions WHERE COALESCE(deleted,0)=0")||{};
 return {accounts:metadata.accounts,categories:normalizeReportCategories(categories,catalog.groups),payeeGroups:nr("SELECT id,name,parent_id AS parentId FROM mfp_payee_groups ORDER BY name COLLATE NOCASE"),first:bounds.first,last:bounds.last};
}
function loadReportPostings(filter){
 if(!native)throw Error("Open a budget first.");
 if(!filter||!Array.isArray(filter.accountIds)||!Array.isArray(filter.categoryIds))throw Error("Invalid report filter.");
 const valid=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
 if(!valid(filter.from)||!valid(filter.to)||filter.from>filter.to)throw Error("Invalid date range.");
 const accounts=[...new Set(filter.accountIds.map(String))],categories=[...new Set(filter.categoryIds.map(String))];
 if(!accounts.length||!categories.length)return [];
 const marks=a=>a.map(()=>"?").join(",");
 // On-budget activity uses exactly the same SQL view as the budget. It includes
 // categorized transfers crossing the budget boundary and excludes internal transfers.
 // Explicitly selected off-budget accounts contribute only ordinary non-transfer postings.
 const budgetLines=filter.includeIncomeTypes?"SELECT t.entity_id id,t.category_id,CAST(ROUND(t.amount_milliunits*100) AS INTEGER) cents,t.income_type incomeType FROM transactions t JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN accounts dest ON dest.entity_id=t.target_account_id WHERE a.on_budget=1 AND COALESCE(a.deleted,0)=0 AND COALESCE(t.deleted,0)=0 AND COALESCE(dest.on_budget,0)=0 AND NOT EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id) UNION ALL SELECT t.entity_id,s.category_id,CAST(ROUND(s.amount_milliunits*100) AS INTEGER),s.income_type FROM transactions t JOIN accounts a ON a.entity_id=t.account_id JOIN transaction_splits s ON s.parent_transaction_id=t.entity_id LEFT JOIN mfp_split_transfers x ON x.split_id=s.entity_id LEFT JOIN accounts dest ON dest.entity_id=x.target_account_id WHERE a.on_budget=1 AND COALESCE(a.deleted,0)=0 AND COALESCE(t.deleted,0)=0 AND COALESCE(dest.on_budget,0)=0":"SELECT l.transaction_id id,l.category_id,l.cents,NULL incomeType FROM mfp_budget_lines l";
 const sql="WITH lines AS ("+budgetLines+" UNION ALL SELECT t.entity_id,t.category_id,CAST(ROUND(t.amount_milliunits*100) AS INTEGER),t.income_type FROM transactions t JOIN accounts a ON a.entity_id=t.account_id WHERE COALESCE(a.on_budget,0)=0 AND COALESCE(t.deleted,0)=0 AND COALESCE(t.target_account_id,'')='' AND COALESCE(t.transfer_transaction_id,'')='' AND NOT EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id) AND NOT EXISTS(SELECT 1 FROM mfp_split_transfers x WHERE x.counterpart_id=t.entity_id) UNION ALL SELECT t.entity_id,s.category_id,CAST(ROUND(s.amount_milliunits*100) AS INTEGER),s.income_type FROM transactions t JOIN accounts a ON a.entity_id=t.account_id JOIN transaction_splits s ON s.parent_transaction_id=t.entity_id WHERE COALESCE(a.on_budget,0)=0 AND COALESCE(t.deleted,0)=0 AND COALESCE(t.target_account_id,'')='' AND COALESCE(t.transfer_transaction_id,'')='' AND NOT EXISTS(SELECT 1 FROM mfp_split_transfers x WHERE x.split_id=s.entity_id)), selected AS (SELECT CAST(t.entity_id AS TEXT) AS id,t.txn_date AS date,a.name AS account,COALESCE(p.name,'') AS payee,COALESCE(pg.name,p.name,'') AS displayPayee,CASE WHEN pg.id IS NOT NULL THEN 'group:'||pg.id ELSE 'payee:'||COALESCE(CAST(p.entity_id AS TEXT),'') END AS payeeKey,COALESCE(CAST(p.entity_id AS TEXT),'') AS payeeId,pg.id AS payeeGroupId,CASE WHEN l.category_id IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__') OR EXISTS(SELECT 1 FROM categories c WHERE c.entity_id=l.category_id) THEN CAST(l.category_id AS TEXT) ELSE '__unassigned__' END AS categoryId,l.cents,l.incomeType FROM lines l JOIN transactions t ON t.entity_id=l.id JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN mfp_payee_group_members pm ON pm.payee_id=CAST(t.payee_id AS TEXT) LEFT JOIN mfp_payee_groups pg ON pg.id=pm.group_id WHERE COALESCE(a.deleted,0)=0 AND COALESCE(t.deleted,0)=0 AND t.txn_date>=? AND t.txn_date<=? AND CAST(t.account_id AS TEXT) IN ("+marks(accounts)+")) SELECT * FROM selected WHERE categoryId IN ("+marks(categories)+") ORDER BY date,id,categoryId,cents";
 return nr(sql,[filter.from,filter.to,...accounts,...categories]).map((r,i)=>({...r,lineId:String(i)}));
}


function netWorthRange(filter){
 if(!native)throw Error("Open a budget first.");
 const valid=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
 if(!filter||!Array.isArray(filter.accountIds)||!valid(filter.from)||!valid(filter.to)||filter.from>filter.to)throw Error("Invalid net worth filter.");
 return [...new Set(filter.accountIds.map(String))];
}
function loadNetWorthForecast(asOf,opening){
 const start=asOf.slice(0,7)+"-01";
 const budgets=nr("SELECT substr(a.month,1,7) month,CAST(a.category_id AS TEXT) categoryId,a.budgeted_cents cents FROM mfp_category_allocations a JOIN categories c ON c.entity_id=a.category_id LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE a.month>=? AND a.budgeted_cents>0 AND COALESCE(c.deleted,0)=0 AND a.category_id NOT IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__','Category/__Split__') AND COALESCE(c.group_id,'')<>'MasterCategory/__Internal__' AND lower(COALESCE(c.name,''))<>'__internal__' AND lower(COALESCE(g.name,''))<>'__internal__' ORDER BY month",[start]);
 const end=budgets.at(-1)?.month;
 if(!end)return scheduleCore.netWorthForecast({asOf,opening,budgets,postings:[],booked:[],rows:[],accounts:[]});
 const through=scheduleCore.addDays(monthAt(end+"-01",1),-1);
 const postings=nr("SELECT substr(l.month,1,7) month,CAST(l.category_id AS TEXT) categoryId,SUM(l.cents) cents FROM mfp_budget_lines l WHERE l.month>=? AND l.month<=? GROUP BY 1,2",[start,end+"-01"]);
 const booked=nr("SELECT substr(t.txn_date,1,7) month,SUM(CAST(ROUND(t.amount_milliunits*100) AS INTEGER)) cents FROM transactions t JOIN accounts a ON a.entity_id=t.account_id WHERE COALESCE(t.deleted,0)=0 AND COALESCE(a.deleted,0)=0 AND t.txn_date>? AND t.txn_date<=? GROUP BY 1",[asOf,through]);
 const accounts=nr("SELECT CAST(a.entity_id AS TEXT) id,a.on_budget onBudget,CASE WHEN COALESCE(a.hidden,0)<>0 OR EXISTS(SELECT 1 FROM mfp_closed_accounts c WHERE c.account_id=a.entity_id) THEN 1 ELSE 0 END closed FROM accounts a WHERE COALESCE(a.deleted,0)=0");
 const rows=nr("SELECT * FROM scheduled_transactions WHERE deleted=0 AND paused=0 AND include_forecast=1 AND txn_date<=?",[through]);
 return scheduleCore.netWorthForecast({asOf,opening,budgets,postings,booked,rows,accounts});
}
function loadNetWorth(filter){
 const ids=netWorthRange(filter);if(!ids.length)return {opening:[],periods:[]};
 const where=" FROM transactions t JOIN accounts a ON a.entity_id=t.account_id WHERE COALESCE(t.deleted,0)=0 AND COALESCE(a.deleted,0)=0 AND CAST(t.account_id AS TEXT) IN ("+ids.map(()=>"?").join(",")+")";
 const amount="CAST(ROUND(t.amount_milliunits*100) AS INTEGER)";
 const opening=nr("SELECT CAST(t.account_id AS TEXT) accountId,COALESCE(SUM("+amount+"),0) cents"+where+" AND t.txn_date<? GROUP BY t.account_id",[...ids,filter.from]);
 const periods=nr("SELECT CAST(t.account_id AS TEXT) accountId,substr(t.txn_date,1,7) period,SUM(CASE WHEN "+amount+"<0 THEN -"+amount+" ELSE 0 END) debits,SUM(CASE WHEN "+amount+">0 THEN "+amount+" ELSE 0 END) credits,COUNT(*) count"+where+" AND t.txn_date>=? AND t.txn_date<=? GROUP BY t.account_id,substr(t.txn_date,1,7) ORDER BY period",[...ids,filter.from,filter.to]);
 let forecast=null;
 if(filter.includeForecast){
  const today=scheduleCore.today(),all=nr("SELECT CAST(entity_id AS TEXT) id FROM accounts WHERE COALESCE(deleted,0)=0"),selected=new Set(ids);
  if(filter.to!==today||all.some(a=>!selected.has(a.id))||selected.size!==all.length)throw Error("Net worth projection requires all accounts and actuals through today.");
  const balance=opening.reduce((sum,r)=>sum+Number(r.cents||0),0)+periods.reduce((sum,r)=>sum+Number(r.credits||0)-Number(r.debits||0),0);
  forecast=loadNetWorthForecast(today,balance);
 }
 return {opening,periods,forecast};
}
function loadNetWorthActivity(filter){
 const ids=netWorthRange(filter);if(!ids.length)return [];
 const kind=filter.kind;if(!["debits","credits","balance","activity"].includes(kind))throw Error("Invalid net worth activity.");
 const sign=kind==="debits"?" AND t.amount_milliunits<0":kind==="credits"?" AND t.amount_milliunits>0":"";
 const dateWhere=kind==="balance"?" AND t.txn_date<=?":" AND t.txn_date>=? AND t.txn_date<=?";
 const args=kind==="balance"?[...ids,filter.to]:[...ids,filter.from,filter.to];
 return nr("SELECT CAST(t.entity_id AS TEXT) id,t.txn_date date,a.name account,COALESCE(p.name,'') payee,CASE WHEN COALESCE(t.target_account_id,'')<>'' THEN 'Transfer : '||COALESCE(dest.name,'') WHEN EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id) THEN 'Split' WHEN t.category_id='Category/__ImmediateIncome__' THEN 'Income Available This Month' WHEN t.category_id='Category/__DeferredIncome__' THEN 'Income Available Next Month' ELSE COALESCE(c.name,'') END category,CAST(ROUND(t.amount_milliunits*100) AS INTEGER) cents FROM transactions t JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN accounts dest ON dest.entity_id=t.target_account_id LEFT JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN categories c ON c.entity_id=t.category_id WHERE COALESCE(t.deleted,0)=0 AND COALESCE(a.deleted,0)=0 AND CAST(t.account_id AS TEXT) IN ("+ids.map(()=>"?").join(",")+")"+dateWhere+sign+" ORDER BY t.txn_date,t.entity_id",args);
}

const operations={loadPlanningReference,savePlanningReference,loadPlanning,loadPlanningPreparation,savePlanningGeneral,saveActualIncomeTypes,saveIncomeScenario,deleteIncomeScenario,saveExpenseScenario,deleteExpenseScenario,saveAssumptionScenario,deleteAssumptionScenario,saveStrategyScenario,deleteStrategyScenario,saveHouseholdScenario,deleteHouseholdScenario,saveAssetsScenario,deleteAssetsScenario,savePlanningPlan,deletePlanningPlan,loadScheduledTransactions,maintainScheduled,matchScheduledTransaction,loadNetWorth,loadNetWorthActivity,loadReportCatalog,loadReportPostings,loadPayeeCatalog,assignPayeeGroup,restoreCheckout,loadBudgetReconciliation,loadReconciliation,finishReconciliation,setReconciliationCleared,prepareBudgetFile,commitEmpowerImport,readImportPreviewData,readImportConfiguration,saveImportConfiguration,checkoutSnapshot,historyList,historyDetails,clearHistory,saveAccountOrder,saveBudgetAssignment,saveBudgetOrder,saveBudgetCategory,validateCheckoutFile,checkoutIdentity,checkoutImport,checkoutExport,checkoutRelease,maintainAccount,reorderAccount,copyBudgetForward,saveBudgetAllocation,budgetTestWindow,maintainCatalog,reorderCatalog,verifyTransactionLinks,fullEditorRecord,saveFullTransaction,removeFullTransaction,changeTestStatus,editTestTransaction,historyInfo,undo:(count,expected)=>changeHistory(false,count,expected),redo:(count,expected)=>changeHistory(true,count,expected),initializeStorage,importCopy,exportCopy,discardCopy,verifyBudget,captureConcurrency,loadMetadata:()=>loadRecords(null,{metadataOnly:true}),queryGridBlock,queryTransactionBlock,locateTransaction,getTransactionForEdit,loadCategoryCatalog,loadBudgetWindow,loadBudgetMonth,loadBudgetSummary,loadBudgetActivityTransactions,ordinaryTransaction,deleteSelectedTransactions,changeSelectedTransactionCategory,moveSelectedTransactions,setSelectedTransactionStatus,saveOverspendingHandling};
const dispatch=createDispatcher(operations,{getRevision:()=>native?revision:null,guard:method=>{if(CHECKOUT_MODE&&["importCopy","discardCopy"].includes(method))throw Error("Use the checkout controls.");}});
self.onmessage=async e=>{
 const reply=await dispatch(e.data);
 if(e.data?.method==="prepareBudgetFile"&&reply.ok){
   try{const owned=verifiedSchema10Bytes(reply.value);reply.value=owned;postMessage(reply,[owned.buffer]);}
   catch(e){const {value,...rest}=reply;postMessage({...rest,ok:false,error:e.message});}
  }else if(e.data?.method==="checkoutSnapshot"&&reply.ok){
  const bytes=reply.value.bytes;
  // Transfer an owned byte buffer, not the WASM heap.
  const owned=new Uint8Array(bytes);
  reply.value.bytes=owned;postMessage(reply,[owned.buffer]);
 }else postMessage(reply);
};
