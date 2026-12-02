/* YNAB4 .yfull -> standalone SQLite download. Never touches the installed budget. */
(function(){
"use strict";
const BASE=String.raw\`
CREATE TABLE accounts(entity_id TEXT PRIMARY KEY,name TEXT,account_type TEXT,on_budget INTEGER,hidden INTEGER,deleted INTEGER DEFAULT 0,sortable_index INTEGER,note TEXT,last_reconciled_date TEXT,last_reconciled_balance REAL);
CREATE TABLE payees(entity_id TEXT PRIMARY KEY,name TEXT,deleted INTEGER DEFAULT 0,hidden INTEGER DEFAULT 0,target_account_id TEXT);
CREATE TABLE category_groups(entity_id TEXT PRIMARY KEY,name TEXT,hidden INTEGER DEFAULT 0,deleted INTEGER DEFAULT 0,sortable_index INTEGER);
CREATE TABLE categories(entity_id TEXT PRIMARY KEY,name TEXT,group_id TEXT,hidden INTEGER DEFAULT 0,deleted INTEGER DEFAULT 0,sortable_index INTEGER);
CREATE TABLE transactions(entity_id TEXT PRIMARY KEY,account_id TEXT,payee_id TEXT,category_id TEXT,amount_milliunits REAL,txn_date TEXT,cleared TEXT,accepted INTEGER,deleted INTEGER DEFAULT 0,target_account_id TEXT,transfer_transaction_id TEXT,memo TEXT,check_number TEXT);
CREATE TABLE transaction_splits(entity_id TEXT PRIMARY KEY,parent_transaction_id TEXT,category_id TEXT,amount_milliunits REAL,payload_json TEXT,memo TEXT);
CREATE TABLE monthly_budgets(entity_id TEXT PRIMARY KEY,month TEXT,deleted INTEGER DEFAULT 0);
CREATE TABLE monthly_allocations(entity_id TEXT PRIMARY KEY,monthly_budget_id TEXT,category_id TEXT,budgeted_milliunits REAL,overspending_handling TEXT,deleted INTEGER DEFAULT 0,note TEXT);
CREATE TABLE mfp_transaction_notes(transaction_id TEXT PRIMARY KEY,notes TEXT NOT NULL DEFAULT '');
CREATE TABLE schema_upgrade_history(schema_version INTEGER PRIMARY KEY,previous_schema INTEGER,app_version INTEGER NOT NULL,js_version INTEGER NOT NULL,upgraded_at TEXT NOT NULL,database_id TEXT NOT NULL,previous_database_id TEXT,description TEXT NOT NULL,verification TEXT NOT NULL);
CREATE TABLE mfp_migration_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
\`;
const bool=v=>v?1:0;
const yieldUI=()=>new Promise(r=>setTimeout(r,0));
function queryOne(db,q){const result=db.exec(q);return result[0]?.values?.[0]?.[0]??0;}
function validateSource(x){
 if(!x||!Array.isArray(x.accounts)||!Array.isArray(x.transactions)||!Array.isArray(x.masterCategories)||!Array.isArray(x.monthlyBudgets)||!Array.isArray(x.payees))throw Error("Not a supported YNAB4 .yfull budget.");
 for(const [key,field] of [["accounts","entityId"],["transactions","entityId"],["masterCategories","entityId"],["monthlyBudgets","entityId"]]){
  const seen=new Set();for(const item of x[key]){if(!item?.[field]||seen.has(item[field]))throw Error("Missing or duplicate "+field+" in "+key);seen.add(item[field]);}
 }
}
function countSplits(x){return x.transactions.reduce((n,t)=>n+(t.subTransactions?.length||0),0);}
function importInto(db,x,progress){
 const run=(q,values)=>{db.run(q,values);};
 db.run("BEGIN");
 try{
  for(const a of x.accounts)run("INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?,?,?)",[a.entityId,a.accountName,a.accountType||null,bool(a.onBudget),bool(a.hidden),bool(a.isTombstone),a.sortableIndex??null,a.note??null,a.lastReconciledDate??null,a.lastReconciledBalance??null]);
  progress("Importing payees and categories…");
  for(const p of x.payees)run("INSERT INTO payees VALUES (?,?,?,?,?)",[p.entityId,p.name??null,bool(p.isTombstone),bool(p.enabled===false),p.targetAccountId??null]);
  for(const g of x.masterCategories){
   const hidden=bool(g.entityId==="MasterCategory/__Hidden__"||g.hidden);
   run("INSERT INTO category_groups VALUES (?,?,?,?,?)",[g.entityId,g.name??null,hidden,bool(g.isTombstone),g.sortableIndex??null]);
   for(const c of g.subCategories||[])run("INSERT INTO categories VALUES (?,?,?,?,?,?)",[c.entityId,c.name??null,c.masterCategoryId||g.entityId,bool(c.hidden||hidden),bool(c.isTombstone),c.sortableIndex??null]);
  }
  progress("Importing transactions and splits…");
  for(const t of x.transactions){
   run("INSERT INTO transactions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",[t.entityId,t.accountId??null,t.payeeId??null,t.categoryId??null,t.amount??0,t.date??null,t.cleared??null,bool(t.accepted),bool(t.isTombstone),t.targetAccountId??null,t.transferTransactionId??null,t.memo??null,t.checkNumber??null]);
   if(t.memo)run("INSERT INTO mfp_transaction_notes VALUES (?,?)",[t.entityId,t.memo]);
   for(const s of t.subTransactions||[]){
    const payload={...s};for(const key of ["entityId","parentTransactionId","categoryId","amount","memo"])delete payload[key];
    run("INSERT INTO transaction_splits VALUES (?,?,?,?,?,?)",[s.entityId,t.entityId,s.categoryId??null,s.amount??0,Object.keys(payload).length?JSON.stringify(payload):null,s.memo??null]);
    if(s.transferTransactionId&&s.targetAccountId)run("INSERT OR REPLACE INTO mfp_split_transfers VALUES (?,?,?)",[s.entityId,s.transferTransactionId,s.targetAccountId]);
   }
  }
  progress("Importing monthly budgets…");
  for(const m of x.monthlyBudgets){
   run("INSERT INTO monthly_budgets VALUES (?,?,?)",[m.entityId,m.month,bool(m.isTombstone)]);
   for(const a of m.monthlySubCategoryBudgets||[])run("INSERT INTO monthly_allocations VALUES (?,?,?,?,?,?,?)",[a.entityId,m.entityId,a.categoryId??null,a.budgeted??0,a.overspendingHandling??null,bool(a.isTombstone),a.note??null]);
  }
  db.run("COMMIT");
 }catch(e){db.run("ROLLBACK");throw e;}
}
async function convert(file,progress){
 const schema=window.MFPImportSchema?.();if(!schema||schema.version!==4)throw Error("Import schema is unavailable or unsupported. Please update the application.");
 progress("Reading YNAB4 file…");await yieldUI();
 const raw=await file.text();let x;try{x=JSON.parse(raw);}catch{throw Error("Could not parse YNAB4 JSON.");}
 validateSource(x);progress("Creating new SQLite database…");await yieldUI();
 const SQL=await window.initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f});
 const db=new SQL.Database();
 try{
  db.run(BASE);
  // Use the same schema-3 and schema-4 SQL definitions as the application's loader.
  db.run(schema.sql3);db.run(schema.sql4);
  importInto(db,x,progress);
  progress("Building budget calculations (this may take a minute)…");await yieldUI();
  db.run("INSERT INTO mfp_monthly_activity SELECT * FROM mfp_category_activity");
  await yieldUI();
  db.run("INSERT INTO mfp_monthly_balances SELECT * FROM mfp_bucket_month");
  await yieldUI();
  db.run("INSERT INTO mfp_monthly_summary SELECT * FROM mfp_budget_summary");
  db.run("INSERT INTO schema_upgrade_history VALUES (?,?,?,?,?,?,?,?,?)",[4,null,229,229,new Date().toISOString(),crypto.randomUUID(),null,"YNAB4 import into schema 4","Integrity and source record count checks"]);
  db.run("INSERT INTO mfp_migration_metadata VALUES (?,?)",["source_file",file.name]);
  db.run("INSERT INTO mfp_migration_metadata VALUES (?,?)",["imported_at",new Date().toISOString()]);
  db.run("PRAGMA user_version=4");
  progress("Validating imported records…");await yieldUI();
  if(queryOne(db,"PRAGMA integrity_check")!=="ok")throw Error("SQLite integrity check failed.");
  const expected={accounts:x.accounts.length,transactions:x.transactions.length,transaction_splits:countSplits(x),monthly_budgets:x.monthlyBudgets.length};
  for(const [table,n] of Object.entries(expected))if(queryOne(db,"SELECT COUNT(*) FROM "+table)!==n)throw Error("Validation failed for "+table);
  // Compare source and SQLite balances, including tombstones, in integer cents.
  const expectedBalances=new Map();
  for(const t of x.transactions)if(!t.isTombstone&&t.accountId)expectedBalances.set(t.accountId,(expectedBalances.get(t.accountId)||0)+Math.round(Number(t.amount||0)*100));
  const balanceRows=db.exec("SELECT account_id,CAST(ROUND(SUM(amount_milliunits)*100) AS INTEGER) FROM transactions WHERE COALESCE(deleted,0)=0 GROUP BY account_id")[0]?.values||[];
  for(const [id,cents] of balanceRows)if(cents!==(expectedBalances.get(id)||0))throw Error("Account balance validation failed.");
  const result=db.export();return {bytes:result,counts:expected};
 }finally{db.close();}
}
function cleanName(value){
 const name=value.trim();if(!name||name.length>160||/[\\/:*?"<>|]/.test(name)||/\.sqlite$/i.test(name)||name==="."||name==="..")throw Error("Enter a budget name without an extension or path characters.");
 return name+".sqlite";
}
function registry(){try{return JSON.parse(localStorage.getItem("mfp-ynab4-exported-names")||"[]");}catch{return [];}}
function reserveName(name){const names=registry();if(names.some(x=>x.toLowerCase()===name.toLowerCase()))throw Error("A budget named "+name+" has already been exported from this application. Choose a different name.");}
function rememberName(name){const names=registry();if(!names.some(x=>x.toLowerCase()===name.toLowerCase()))localStorage.setItem("mfp-ynab4-exported-names",JSON.stringify([...names,name]));}
async function saveFile(bytes,name){
 const blob=new Blob([bytes],{type:"application/x-sqlite3"});
 // Android Chrome normally uses Downloads; browser ultimately controls the destination.
 // showSaveFilePicker could silently overwrite a file, so never use it here.
 const url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download=name;a.style.display="none";document.body.append(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function panel(){
 if(document.getElementById("pageTitle")?.textContent!=="Settings")return;
 const host=document.getElementById("accountContent");if(!host||host.querySelector("#ynab4-import-settings"))return;
 const section=document.createElement("section");section.id="ynab4-import-settings";section.className="panel";
 const heading=document.createElement("h3");heading.textContent="Import YNAB4";
 const info=document.createElement("p");info.textContent="Create a new SQLite file from a .yfull budget. Your working database will not be changed. The result is offered for download; load it separately in Load Budget.";
 const label=document.createElement("label");label.textContent="New budget name (without .sqlite)";label.style.cssText="display:block;font-weight:600;margin:10px 0 4px";
 const name=document.createElement("input");name.type="text";name.placeholder="Personal Budget";name.maxLength=160;name.style.cssText="display:block;box-sizing:border-box;width:100%;padding:10px;border:1px solid #9aafc0;border-radius:7px";
 const picker=document.createElement("input");picker.type="file";picker.accept=".yfull,application/json";picker.style.cssText="display:block;max-width:100%;margin:12px 0";
 const button=document.createElement("button");button.type="button";button.textContent="Import and download SQLite";button.style.cssText="min-height:44px;padding:10px 14px;border:0;border-radius:8px;background:#173852;color:white;font-weight:600";
 const status=document.createElement("p");status.setAttribute("role","status");status.style.cssText="overflow-wrap:anywhere";
 const warning=document.createElement("p");warning.textContent="For privacy, conversion runs on this device. Android Chrome chooses the download destination. The app can detect names it previously exported, but cannot inspect your Downloads folder for existing filenames. Check there before importing; Chrome may rename a duplicate download.";warning.style.cssText="font-size:12px;color:#555";
 button.onclick=async()=>{
  if(button.disabled)return;let filename;
  try{filename=cleanName(name.value);reserveName(filename);if(!picker.files?.[0])throw Error("Select a YNAB4 .yfull file.");if(!/\.yfull$/i.test(picker.files[0].name))throw Error("Choose a .yfull file.");
   button.disabled=true;const result=await convert(picker.files[0],message=>{status.textContent=message;});
   // Repeat check immediately before offering the file.
   reserveName(filename);await saveFile(result.bytes,filename);rememberName(filename);
   status.textContent="Download requested: "+filename+" — "+result.counts.accounts+" accounts, "+result.counts.transactions+" transactions. Verify the file in Downloads before using Load Budget. Current budget unchanged.";
  }catch(e){status.textContent="Import failed: "+(e?.message||String(e));alert(status.textContent);}
  finally{button.disabled=false;}
 };
 section.append(heading,info,label,name,picker,button,status,warning);
 const load=host.querySelector("#local-database-setup");if(load)load.after(section);else host.append(section);
}
const observer=new MutationObserver(panel);observer.observe(document.getElementById("accountContent"),{childList:true,subtree:false});
document.addEventListener("DOMContentLoaded",panel);
})();