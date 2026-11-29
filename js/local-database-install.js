/* One-time, device-local installation of an existing YNAB4 SQLite database.
   Never sends the selected file to a server. Keeps source schema unchanged. */
(function(){
"use strict";
const NAME="mfp-installed-ynab4",STORE="files",KEY="source";
function openStore(){return new Promise((resolve,reject)=>{const r=indexedDB.open(NAME,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function getFile(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get(KEY);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
async function getFilename(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get("source-filename");r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
async function putFile(bytes,filename,version=filename){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite");tx.objectStore(STORE).put(bytes,KEY);tx.objectStore(STORE).put(filename,"source-filename");tx.objectStore(STORE).put(version,"source-version");tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};});}
async function getVersion(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get("source-version");r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
let engine;
function sql(){if(!engine)engine=new Promise((resolve,reject)=>{if(window.initSqlJs)return window.initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f}).then(resolve,reject);const s=document.createElement("script");s.src="https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/sql-wasm.js";s.onload=()=>window.initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f}).then(resolve,reject);s.onerror=()=>reject(Error("Could not load SQLite engine"));document.head.append(s);});return engine;}
async function inspect(bytes){if(bytes.byteLength<100||new TextDecoder().decode(bytes.slice(0,16))!=="SQLite format 3\u0000")throw Error("Not a SQLite database");const SQL=await sql(),db=new SQL.Database(bytes);try{const tables=db.exec("SELECT name FROM sqlite_master WHERE type='table'");const names=new Set((tables[0]?.values||[]).map(r=>r[0]));for(const required of ["accounts","transactions","categories","monthly_allocations"])if(!names.has(required))throw Error("Missing required table: "+required);const integrity=db.exec("PRAGMA integrity_check")[0]?.values?.[0]?.[0];if(integrity!=="ok")throw Error("SQLite integrity check failed: "+integrity);const counts={};for(const name of ["accounts","transactions","categories","monthly_allocations"])counts[name]=db.exec('SELECT COUNT(*) FROM "'+name+'"')[0].values[0][0];return counts;}finally{db.close();}}
// Serialize working-copy updates and reject stale writes across tabs.
let writeQueue=Promise.resolve();
function commitWorkingCopy(mutator){
 const task=writeQueue.then(async()=>{
  await ensureDailyBackup();const original=await getFile();if(!original)throw Error("No installed database");
  const SQL=await sql(),db=new SQL.Database(new Uint8Array(original));let next;
  try{db.run("BEGIN");mutator(db);db.run("COMMIT");next=db.export();await inspect(next);}finally{db.close();}
  const store=await openStore();
  await new Promise((resolve,reject)=>{const tx=store.transaction(STORE,"readwrite"),os=tx.objectStore(STORE),req=os.get(KEY);let conflict=false;
   req.onsuccess=()=>{const current=new Uint8Array(req.result||[]),prior=new Uint8Array(original);if(current.length!==prior.length||current.some((v,i)=>v!==prior[i])){conflict=true;tx.abort();return;}os.put(next,KEY);};
   tx.oncomplete=()=>{store.close();resolve();};tx.onabort=()=>{store.close();reject(Error(conflict?"Database changed in another tab; retry.":tx.error?.message||"Save aborted"));};});
  window.dispatchEvent(new Event("mfp-database-installed"));
 });writeQueue=task.catch(()=>{});return task;
}
function showDatabaseStatus(status,counts,filename,version){if(!status)return;status.style.whiteSpace="pre-line";status.replaceChildren();for(const [label,value] of [["Current budget:",filename||"Unknown"],["Current version:",version||filename||"Unknown"],["Verified:",counts.accounts+" accounts, "+counts.transactions+" transactions"]]){const group=document.createElement("div");group.style.marginBottom="12px";const title=document.createElement("strong");title.textContent=label;const body=document.createElement("div");body.style.fontWeight="400";body.textContent=value;group.append(title,body);status.append(group); }}
const backupMagic="MFPBACKUP1";
async function backupKey(password,salt){const material=typeof password==="string"?await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveKey"]):password;return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:600000,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);}
async function encryptedBackup(password,snapshot){
 const bytes=snapshot?.bytes||await getFile();if(!bytes)throw Error("No installed database");await inspect(new Uint8Array(bytes));
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),key=await backupKey(password,salt);
 const filename=new TextEncoder().encode(snapshot?.filename||await getFilename()||"restored.sqlite"),header=new Uint8Array(4);new DataView(header.buffer).setUint32(0,filename.length);
 const payload=await new Blob([header,filename,bytes]).arrayBuffer();
 const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:new TextEncoder().encode(backupMagic)},key,payload);
 return new Blob([backupMagic,salt,iv,encrypted],{type:"application/octet-stream"});
}
async function decryptBackup(file,password){
 const bytes=new Uint8Array(await file.arrayBuffer());if(new TextDecoder().decode(bytes.slice(0,10))!==backupMagic||bytes.length<54)throw Error("Not a supported encrypted backup");
 const key=await backupKey(password,bytes.slice(10,26));let plain;
 try{plain=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(26,38),additionalData:new TextEncoder().encode(backupMagic)},key,bytes.slice(38)));}catch{throw Error("Incorrect password or damaged backup");}
 const len=new DataView(plain.buffer).getUint32(0);if(len>plain.length-4)throw Error("Invalid backup header");
 const filename=new TextDecoder().decode(plain.slice(4,4+len)),data=plain.slice(4+len);await inspect(data);return {filename,data};
}
async function readLocal(key){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
async function writeLocal(key,value){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite");tx.objectStore(STORE).put(value,key);tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>{db.close();reject(tx.error||Error("Storage write failed"));};});}
async function budgetSnapshot(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),os=tx.objectStore(STORE),b=os.get(KEY),n=os.get("source-filename");tx.oncomplete=()=>{db.close();resolve({bytes:b.result,filename:n.result});};tx.onabort=()=>{db.close();reject(tx.error);};});}
function backupName(filename,automatic=false){return filename.replace(/\.(sqlite3?|db)$/i,"").replace(/[^\p{L}\p{N} _.-]/gu,"_").slice(0,100)+(automatic?"-auto-":"-backup-")+new Date().toISOString().replace(/[:.]/g,"-")+".mfpbackup";}
function localDay(){const d=new Date();return [d.getFullYear(),d.getMonth()+1,d.getDate()].join("-");}
let dailyQueue=Promise.resolve();
function ensureDailyBackup(){const task=dailyQueue.then(async()=>{const key=await readLocal("backup-key"),snapshot=await budgetSnapshot();if(!key||!snapshot.bytes||!snapshot.filename)return;const day=localDay(),id="daily:"+snapshot.filename;const existing=await readLocal(id)||[];if(existing.some(x=>x.day===day))return;const blob=await encryptedBackup(key,snapshot);await decryptBackup(blob,key);const db=await openStore();await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite"),os=tx.objectStore(STORE),req=os.get(id);req.onsuccess=()=>{const list=req.result||[];if(!list.some(x=>x.day===day))os.put([{day,name:backupName(snapshot.filename,true),blob},...list].slice(0,7),id);};tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>{db.close();reject(tx.error||Error("Daily backup failed"));};});});dailyQueue=task.catch(()=>{});return task;}
function dailyOnOpen(){ensureDailyBackup().catch(e=>{console.error("Automatic backup failed",e);const status=document.getElementById("mfp-backup-status");if(status)status.textContent="Automatic backup failed: "+e.message;else alert("Automatic backup failed: "+e.message);});}
let restorePicker;
function backupPanel(panel){
 const heading=document.createElement("h3");heading.textContent="Encrypted backup and recovery";
 const info=document.createElement("p");info.textContent="Create a password-protected backup in Downloads, then move it to a safe location of your choice. Keep the password safe; it cannot be recovered.";
 const password=document.createElement("input");password.type="password";password.placeholder="Backup password";password.autocomplete="new-password";password.setAttribute("aria-label","Backup password");
 const save=document.createElement("button");save.type="button";save.textContent="Create encrypted backup";
 const restore=document.createElement("button");restore.type="button";restore.textContent="Restore encrypted backup";
 
 const status=document.createElement("p");status.id="mfp-backup-status";status.setAttribute("role","status");
 const passwordRow=document.createElement("div");passwordRow.style.cssText="display:flex;align-items:center;gap:8px;flex-wrap:wrap";password.style.cssText="flex:1;min-width:0";const visibility=document.createElement("button");visibility.type="button";visibility.textContent="Show";visibility.setAttribute("aria-label","Show backup password");visibility.setAttribute("aria-pressed","false");visibility.onclick=()=>{const visible=password.type==="password";password.type=visible?"text":"password";visibility.textContent=visible?"Hide":"Show";visibility.setAttribute("aria-label",visible?"Hide backup password":"Show backup password");visibility.setAttribute("aria-pressed",String(visible));};passwordRow.append(password,visibility);const actions=document.createElement("div");actions.style.cssText="display:flex;flex-direction:column;align-items:stretch;gap:12px;margin-top:12px";for(const b of [save,restore]){b.style.cssText="min-height:44px;padding:10px 12px;border:1px solid #173852;border-radius:8px;background:#173852;color:white;font-size:16px";actions.append(b);}const config=document.createElement("button");config.type="button";config.textContent="Set backup password";const dailyInfo=document.createElement("p");dailyInfo.textContent="Automatic daily backups: checking…";panel.append(heading,info,dailyInfo,passwordRow,config,actions,status);
 function pass(){if(password.value.length<12)throw Error("Use a password of at least 12 characters");return password.value;}
 async function refreshConfig(){const key=await readLocal("backup-key");config.textContent=key?"Change backup password":"Set backup password";dailyInfo.textContent=key?"Automatic daily backups enabled — keep 7 per budget.":"Set a backup password to enable automatic daily backups.";password.placeholder=key?"Optional: original password for older backup":"Backup password";}
 config.onclick=()=>run(async()=>{const p=pass();if(!confirm("Save this backup password on this device? Older backups retain their original password."))return;const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(p),"PBKDF2",false,["deriveKey"]);await writeLocal("backup-key",key);password.value="";await refreshConfig();await ensureDailyBackup();status.textContent="Backup password configured.";});
 refreshConfig().catch(e=>status.textContent=e.message);
 async function configuredKey(){const key=await readLocal("backup-key");if(!key)throw Error("Set a backup password first.");return key;}
 async function recoveryKey(){return password.value?pass():configuredKey();}
 async function run(fn){config.disabled=save.disabled=restore.disabled=true;try{await fn();}catch(e){status.textContent=e.message;}finally{config.disabled=save.disabled=restore.disabled=false;}}
 save.onclick=()=>run(async()=>{const p=await configuredKey();const blob=await encryptedBackup(p,await budgetSnapshot());const verified=await decryptBackup(blob,p);const name=verified.filename.replace(/\.(sqlite3?|db)$/i,"").replace(/[^\p{L}\p{N} _.-]/gu,"_").slice(0,100)||"Budget";const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name+"-backup-"+new Date().toISOString().replace(/[:.]/g,"-")+".mfpbackup";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);status.textContent="Encrypted backup verified; download requested. Move the downloaded file to a safe location of your choice.";});
 if(!restorePicker){restorePicker=document.createElement("input");restorePicker.type="file";restorePicker.accept=".mfpbackup,application/octet-stream";restorePicker.style.cssText="position:fixed;left:-10000px;top:0;width:1px;height:1px";document.body.append(restorePicker);}
 let restorePassword;
 const options=document.createElement("div");options.hidden=true;options.style.cssText="margin-top:12px";const external=document.createElement("button");external.type="button";external.textContent="Restore backup file";const list=document.createElement("div");options.append(external,list);panel.append(options);
 restore.onclick=()=>run(async()=>{options.hidden=!options.hidden;if(options.hidden)return;list.replaceChildren();const name=await getFilename();const entries=name?await readLocal("daily:"+name)||[]:[];const label=document.createElement("p");label.textContent=entries.length?"Automatic backups for current budget:":"No automatic backups for current budget.";list.append(label);for(const entry of entries){const b=document.createElement("button");b.type="button";b.style.cssText="display:block;width:100%;margin:8px 0;overflow-wrap:anywhere";b.textContent=entry.name;b.onclick=()=>run(async()=>restoreFile(entry.blob,entry.name,await recoveryKey()));list.append(b);}});
 external.onclick=()=>{try{restorePassword=password.value?pass():null;status.textContent="Choose an encrypted backup file…";restorePicker.value="";restorePicker.click();}catch(e){status.textContent=e.message;}};
 async function restoreFile(file,name,p){status.textContent="Decrypting and verifying "+name+"…";await new Promise(resolve=>setTimeout(resolve,50));const result=await decryptBackup(file,p);const counts=await inspect(result.data);if(!confirm("Replace local working budget with backup containing "+counts.transactions+" transactions?")){status.textContent="Restore cancelled.";return;}await ensureDailyBackup();await putFile(result.data,result.filename,name);window.dispatchEvent(new Event("mfp-database-installed"));showDatabaseStatus(panel.querySelector("[data-database-status]"),counts,result.filename,name);status.textContent="Backup restored from "+name+".";options.hidden=true;}
 const selectedBackup=()=>{const file=restorePicker.files?.[0];if(!file)return;restorePicker.value="";const p=restorePassword;restorePassword=null;run(async()=>restoreFile(file,file.name,p||await configuredKey()));};restorePicker.onchange=selectedBackup;restorePicker.oninput=selectedBackup;
}
let picker;let selectedFile=null;let installing=false;
function installPanel(){const page=document.getElementById("pageTitle");if(!page||page.textContent!=="Settings")return;const host=document.getElementById("accountContent");if(!host||host.querySelector("#local-database-setup"))return;const panel=document.createElement("section");panel.id="local-database-setup";panel.className="panel";const heading=document.createElement("h3");heading.textContent="Load budget";const info=document.createElement("p");info.textContent="One-time installation of your existing YNAB4 SQLite file. The file stays on this device; this does not import Empower transactions.";const status=document.createElement("div");status.setAttribute("role","status");status.dataset.databaseStatus="true";status.textContent="Checking local database…";if(!picker){picker=document.createElement("input");picker.type="file";picker.accept=".sqlite,.sqlite3,.db,application/octet-stream";picker.style.cssText="position:fixed;left:-10000px;top:0;width:1px;height:1px";picker.setAttribute("aria-label","Choose existing YNAB4 SQLite database");document.body.append(picker);}const input=picker;const choose=document.createElement("button");choose.type="button";choose.textContent="Choose budget file";choose.style.cssText="display:block;width:100%;box-sizing:border-box;min-height:44px;padding:10px 12px;border:1px solid #173852;border-radius:8px;background:#173852;color:white;font-size:16px;margin-top:12px";choose.onclick=()=>{input.value="";input.click();};panel.append(heading,status,choose);status.style.cssText="font-weight:600;overflow-wrap:anywhere";host.append(panel);backupPanel(panel);let selectionStarted=!!selectedFile;getFile().then(async bytes=>{if(bytes){const counts=await inspect(new Uint8Array(bytes));const filename=await getFilename();const version=await getVersion();if(selectionStarted)return;showDatabaseStatus(status,counts,filename,version); }else if(!selectionStarted)status.textContent="No database installed on this browser yet.";}).catch(e=>status.textContent="Could not check database: "+e.message);const selected=async()=>{const file=input.files?.[0];if(!file||installing)return;installing=true;selectedFile=file;selectionStarted=true;status.textContent="Validating "+file.name+" locally…";choose.disabled=true;try{const bytes=new Uint8Array(await file.arrayBuffer());const counts=await inspect(bytes);if(!confirm("Install "+file.name+" locally? "+counts.accounts+" accounts and "+counts.transactions+" transactions found. This replaces any previously installed local copy, but does not modify your original file.")){status.textContent="Installation cancelled; no data changed.";return;}await ensureDailyBackup();await putFile(bytes,file.name);window.dispatchEvent(new Event("mfp-database-installed"));showDatabaseStatus(status,counts,file.name,file.name);}catch(e){status.textContent="Installation failed; existing database unchanged. "+e.message;}finally{choose.disabled=false;installing=false;selectedFile=null;input.value="";}};input.onchange=selected;input.oninput=selected;}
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
window.MFPInstalledDatabase={getFile,inspect,loadRecords,commitWorkingCopy};
window.addEventListener("mfp-database-installed",dailyOnOpen);document.addEventListener("DOMContentLoaded",dailyOnOpen);document.addEventListener("visibilitychange",()=>{if(!document.hidden)dailyOnOpen();});
const observer=new MutationObserver(()=>installPanel());document.addEventListener("DOMContentLoaded",()=>{observer.observe(document.getElementById("detail"),{subtree:true,childList:true,characterData:true});installPanel();});
})();
