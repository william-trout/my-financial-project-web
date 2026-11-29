/* One-time, device-local installation of an existing YNAB4 SQLite database.
   Never sends the selected file to a server. Keeps source schema unchanged. */
(function(){
"use strict";
const NAME="mfp-installed-ynab4",STORE="files",KEY="source";
function openStore(){return new Promise((resolve,reject)=>{const r=indexedDB.open(NAME,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function getFile(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get(KEY);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
async function getFilename(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get("source-filename");r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
async function putFile(bytes,filename){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite");tx.objectStore(STORE).put(bytes,KEY);tx.objectStore(STORE).put(filename,"source-filename");tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};});}
let engine;
function sql(){if(!engine)engine=new Promise((resolve,reject)=>{if(window.initSqlJs)return window.initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f}).then(resolve,reject);const s=document.createElement("script");s.src="https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/sql-wasm.js";s.onload=()=>window.initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f}).then(resolve,reject);s.onerror=()=>reject(Error("Could not load SQLite engine"));document.head.append(s);});return engine;}
async function inspect(bytes){if(bytes.byteLength<100||new TextDecoder().decode(bytes.slice(0,16))!=="SQLite format 3\u0000")throw Error("Not a SQLite database");const SQL=await sql(),db=new SQL.Database(bytes);try{const tables=db.exec("SELECT name FROM sqlite_master WHERE type='table'");const names=new Set((tables[0]?.values||[]).map(r=>r[0]));for(const required of ["accounts","transactions","categories","monthly_allocations"])if(!names.has(required))throw Error("Missing required table: "+required);const integrity=db.exec("PRAGMA integrity_check")[0]?.values?.[0]?.[0];if(integrity!=="ok")throw Error("SQLite integrity check failed: "+integrity);const counts={};for(const name of ["accounts","transactions","categories","monthly_allocations"])counts[name]=db.exec('SELECT COUNT(*) FROM "'+name+'"')[0].values[0][0];return counts;}finally{db.close();}}
let picker;let selectedFile=null;
function installPanel(){const page=document.getElementById("pageTitle");if(!page||page.textContent!=="Settings")return;const host=document.getElementById("accountContent");if(!host||host.querySelector("#local-database-setup"))return;const panel=document.createElement("section");panel.id="local-database-setup";panel.className="panel";const heading=document.createElement("h3");heading.textContent="Local SQLite database setup";const info=document.createElement("p");info.textContent="One-time installation of your existing YNAB4 SQLite file. The file stays on this device; this does not import Empower transactions.";const status=document.createElement("p");status.setAttribute("role","status");status.textContent="Checking local database…";if(!picker){picker=document.createElement("input");picker.type="file";picker.style.cssText="position:fixed;left:-10000px;top:0;width:1px;height:1px";picker.setAttribute("aria-label","Choose existing YNAB4 SQLite database");document.body.append(picker);}const input=picker;const choose=document.createElement("button");choose.type="button";choose.textContent="Choose SQLite file";choose.onclick=()=>{input.value="";input.click();};const install=document.createElement("button");install.type="button";install.textContent="Verify and install selected file";install.disabled=true;panel.append(heading,info,choose,install,status);host.append(panel);let selectionStarted=!!selectedFile;getFile().then(async bytes=>{if(bytes){const counts=await inspect(new Uint8Array(bytes));const filename=await getFilename();if(selectionStarted)return;status.textContent="Verified SQLite database: "+counts.accounts+" accounts, "+counts.transactions+" transactions. File: "+(filename||"Unknown (installed before filename tracking; reselect the original file to record its name)."); }else if(!selectionStarted)status.textContent="No database installed on this browser yet.";}).catch(e=>status.textContent="Could not check database: "+e.message);const selected=()=>{const file=input.files?.[0]||selectedFile;if(!file)return;selectedFile=file;selectionStarted=true;install.disabled=false;status.textContent="Selected file: "+file.name+". Tap Verify and install selected file.";};input.onchange=selected;input.oninput=selected;if(selectedFile)selected();install.onclick=async()=>{const file=selectedFile||input.files?.[0];if(!file)return;selectionStarted=true;status.textContent="Validating "+file.name+" locally…";choose.disabled=true;install.disabled=true;try{const bytes=new Uint8Array(await file.arrayBuffer());const counts=await inspect(bytes);if(!confirm("Install this SQLite file locally? "+counts.accounts+" accounts and "+counts.transactions+" transactions found. This replaces any previously installed local copy, but does not modify your original file.")){status.textContent="Installation cancelled; no data changed.";return;}await putFile(bytes,file.name);window.dispatchEvent(new Event("mfp-database-installed"));status.textContent="Verified SQLite database: "+counts.accounts+" accounts, "+counts.transactions+" transactions. File: "+file.name;}catch(e){status.textContent="Installation failed; existing database unchanged. "+e.message;}finally{choose.disabled=false;install.disabled=true;selectedFile=null;input.value="";}};}
async function loadRecords(){const saved=await getFile();if(!saved)return null;const SQL=await sql();const db=new SQL.Database(new Uint8Array(saved));try{
const rows=q=>{const st=db.prepare(q),out=[];try{while(st.step())out.push(st.getAsObject());}finally{st.free();}return out;};
const accounts=rows("SELECT entity_id AS id,name,account_type AS type,on_budget AS onBudget FROM accounts WHERE COALESCE(deleted,0)=0 AND COALESCE(hidden,0)=0");
const balances=rows("SELECT account_id,SUM(amount_milliunits) AS balance FROM transactions WHERE COALESCE(deleted,0)=0 GROUP BY account_id");
const byBalance=new Map(balances.map(r=>[r.account_id,r.balance]));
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
const splits=new Map();
for(const r of rows("SELECT parent_transaction_id,category_id,amount_milliunits FROM transaction_splits")){if(!splits.has(r.parent_transaction_id))splits.set(r.parent_transaction_id,[]);splits.get(r.parent_transaction_id).push({category:categories.get(r.category_id)||"",amount:r.amount_milliunits});}
const transactions=rows("SELECT entity_id AS id,account_id,category_id,payee_id,amount_milliunits,txn_date,cleared,accepted,target_account_id FROM transactions WHERE COALESCE(deleted,0)=0").filter(r=>byAccount.has(r.account_id)).map(r=>({id:r.id,account:byAccount.get(r.account_id),date:r.txn_date,payee:payees.get(r.payee_id)||"",category:categories.get(r.category_id)||"",amount:r.amount_milliunits,approved:r.accepted===1,cleared:/cleared|reconciled/i.test(r.cleared||""),reconciled:/reconciled/i.test(r.cleared||""),transferTo:byAccount.get(r.target_account_id)||null,type:r.target_account_id?"transfer":undefined,splits:splits.get(r.id)||undefined}));
return {categoryNames:[...new Set(categories.values())],visibleCategoryNames:[...categoryVisible],accounts:accounts.map(a=>({name:a.name,type:(a.type||"other").toLowerCase(),onBudget:!!a.onBudget,balance:byBalance.get(a.id)||0})),transactions};
}finally{db.close();}}
window.MFPInstalledDatabase={getFile,inspect,loadRecords};
const observer=new MutationObserver(()=>installPanel());document.addEventListener("DOMContentLoaded",()=>{observer.observe(document.getElementById("detail"),{subtree:true,childList:true,characterData:true});installPanel();});
})();
