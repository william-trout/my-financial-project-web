/* SQLite v1 storage foundation. Financial data stays on this device. */
(function(global){
"use strict";
const DB_NAME="mfp-sqlite-v1", STORE="databases", KEY="primary";
let SQLPromise;
function library(){
 if(!SQLPromise) SQLPromise=new Promise((resolve,reject)=>{
  if(global.initSqlJs)return global.initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f}).then(resolve,reject);
  const s=document.createElement("script");s.src="https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/sql-wasm.js";
  s.onload=()=>global.initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f}).then(resolve,reject);
  s.onerror=()=>reject(new Error("SQLite engine unavailable; no financial data was changed"));document.head.append(s);
 });
 return SQLPromise;
}
function storage(){
 return new Promise((resolve,reject)=>{
  const r=indexedDB.open(DB_NAME,1);
  r.onupgradeneeded=()=>r.result.createObjectStore(STORE);
  r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result);
 });
}
async function readSnapshot(){
 const db=await storage();
 return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readonly"),r=tx.objectStore(STORE).get(KEY);
  r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});
}
async function writeSnapshot(bytes){
 const db=await storage();
 return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite");
  tx.objectStore(STORE).put(bytes,KEY);tx.oncomplete=()=>{db.close();resolve();};
  tx.onerror=()=>{db.close();reject(tx.error);};});
}
const schema=`
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,name TEXT NOT NULL,type TEXT,on_budget INTEGER NOT NULL DEFAULT 1,metadata_json TEXT);
CREATE TABLE IF NOT EXISTS transactions(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,date TEXT NOT NULL,payee TEXT,memo TEXT,amount_milli INTEGER NOT NULL DEFAULT 0,category_id TEXT,cleared INTEGER NOT NULL DEFAULT 0,reconciled INTEGER NOT NULL DEFAULT 0,approved INTEGER NOT NULL DEFAULT 0,metadata_json TEXT,FOREIGN KEY(account_id) REFERENCES accounts(id));
CREATE INDEX IF NOT EXISTS tx_account_date ON transactions(account_id,date DESC,id);
CREATE INDEX IF NOT EXISTS tx_date ON transactions(date DESC,id);
CREATE INDEX IF NOT EXISTS tx_payee ON transactions(payee);
CREATE TABLE IF NOT EXISTS categories(id TEXT PRIMARY KEY,name TEXT NOT NULL,parent_id TEXT,metadata_json TEXT);
CREATE TABLE IF NOT EXISTS allocations(id TEXT PRIMARY KEY,transaction_id TEXT NOT NULL,category_id TEXT,amount_milli INTEGER NOT NULL,metadata_json TEXT,FOREIGN KEY(transaction_id) REFERENCES transactions(id));
CREATE INDEX IF NOT EXISTS allocation_transaction ON allocations(transaction_id);
CREATE TABLE IF NOT EXISTS monthly_budgets(month TEXT NOT NULL,category_id TEXT NOT NULL,amount_milli INTEGER NOT NULL DEFAULT 0,metadata_json TEXT,PRIMARY KEY(month,category_id));
CREATE TABLE IF NOT EXISTS app_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
PRAGMA user_version=1;`;
function rows(db,sql,params=[]){const stmt=db.prepare(sql);try{stmt.bind(params);const out=[];while(stmt.step())out.push(stmt.getAsObject());return out;}finally{stmt.free();}}
async function open(){
 const SQL=await library(),snapshot=await readSnapshot(),db=snapshot?new SQL.Database(new Uint8Array(snapshot)):new SQL.Database();
 db.exec(schema);
 let closed=false;
 const ensure=()=>{if(closed)throw Error("SQLite database is closed");};
 const api={
  query(sql,params=[]){ensure();return rows(db,sql,params);},
  async save(){ensure();await writeSnapshot(db.export());},
  async transaction(callback){ensure();db.exec("BEGIN IMMEDIATE");try{const result=await callback(api);db.exec("COMMIT");await api.save();return result;}catch(e){try{db.exec("ROLLBACK");}catch(_){}throw e;}},
  upsertAccount(a){ensure();db.run("INSERT INTO accounts(id,name,type,on_budget,metadata_json) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,type=excluded.type,on_budget=excluded.on_budget,metadata_json=excluded.metadata_json",[String(a.id),a.name,a.type||null,a.on_budget===false?0:1,JSON.stringify(a.metadata||{})]);},
  upsertTransaction(t){ensure();db.run("INSERT INTO transactions(id,account_id,date,payee,memo,amount_milli,category_id,cleared,reconciled,approved,metadata_json) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET account_id=excluded.account_id,date=excluded.date,payee=excluded.payee,memo=excluded.memo,amount_milli=excluded.amount_milli,category_id=excluded.category_id,cleared=excluded.cleared,reconciled=excluded.reconciled,approved=excluded.approved,metadata_json=excluded.metadata_json",[String(t.id),String(t.account_id),t.date,t.payee||null,t.memo||null,t.amount_milli,t.category_id||null,t.cleared?1:0,t.reconciled?1:0,t.approved?1:0,JSON.stringify(t.metadata||{})]);},
  page(accountId,{limit=100,offset=0,search=""}={}){ensure();limit=Math.max(1,Math.min(500,Math.trunc(limit)));offset=Math.max(0,Math.trunc(offset));const term="%"+search.replace(/[\\%_]/g,"\\$&")+"%";const where="account_id=? AND (payee LIKE ? ESCAPE '\\' OR memo LIKE ? ESCAPE '\\' OR date LIKE ? ESCAPE '\\')";const params=[String(accountId),term,term,term];return {total:rows(db,"SELECT COUNT(*) AS n FROM transactions WHERE "+where,params)[0].n,items:rows(db,"SELECT * FROM transactions WHERE "+where+" ORDER BY date DESC,id LIMIT ? OFFSET ?",[...params,limit,offset])};},
  close(){if(!closed){db.close();closed=true;}}
 };
 return api;
}
global.MFP_SQLite={open};
})(window);
