/* One-time, device-local installation of an existing YNAB4 SQLite database.
   Never sends the selected file to a server. Keeps source schema unchanged. */
(function(){
"use strict";
const NAME="mfp-installed-ynab4",STORE="files",KEY="source";
function openStore(){return new Promise((resolve,reject)=>{const r=indexedDB.open(NAME,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function getFile(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get(KEY);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
async function getFilename(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get("source-filename");r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
async function putFile(bytes,filename,version=filename){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite");tx.objectStore(STORE).put(bytes,KEY);tx.objectStore(STORE).put(filename,"source-filename");tx.objectStore(STORE).put(version,"source-version");tx.objectStore(STORE).put({revision:crypto.randomUUID(),undo:[],redo:[]},"undo-journal");tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};});}
async function getVersion(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get("source-version");r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
let engine;
function sql(){if(!engine)engine=new Promise((resolve,reject)=>{if(window.initSqlJs)return window.initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f}).then(resolve,reject);const s=document.createElement("script");s.src="https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/sql-wasm.js";s.onload=()=>window.initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f}).then(resolve,reject);s.onerror=()=>reject(Error("Could not load SQLite engine"));document.head.append(s);});return engine;}
async function inspect(bytes){if(bytes.byteLength<100||new TextDecoder().decode(bytes.slice(0,16))!=="SQLite format 3\u0000")throw Error("Not a SQLite database");const SQL=await sql(),db=new SQL.Database(bytes);try{const tables=db.exec("SELECT name FROM sqlite_master WHERE type='table'");const names=new Set((tables[0]?.values||[]).map(r=>r[0]));for(const required of ["accounts","transactions","categories","monthly_allocations"])if(!names.has(required))throw Error("Missing required table: "+required);const integrity=db.exec("PRAGMA integrity_check")[0]?.values?.[0]?.[0];if(integrity!=="ok")throw Error("SQLite integrity check failed: "+integrity);const counts={};for(const name of ["accounts","transactions","categories","monthly_allocations"])counts[name]=db.exec('SELECT COUNT(*) FROM "'+name+'"')[0].values[0][0];return counts;}finally{db.close();}}
// Serialize working-copy updates and reject stale writes across tabs.
let writeQueue=Promise.resolve();
const JOURNAL="undo-journal",LIMIT=50,PAGE=4096;
function queued(fn){const task=writeQueue.then(fn);writeQueue=task.catch(()=>{});return task;}
async function journalSnapshot(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),os=tx.objectStore(STORE),b=os.get(KEY),j=os.get(JOURNAL),n=os.get("source-filename");tx.oncomplete=()=>{db.close();resolve({bytes:b.result,filename:n.result,journal:j.result||{revision:null,undo:[],redo:[]}});};tx.onabort=()=>{db.close();reject(tx.error);};});}
function delta(a,b){const pages=[];for(let i=0;i<Math.max(a.length,b.length);i+=PAGE){const x=a.slice(i,i+PAGE),y=b.slice(i,i+PAGE);if(x.length!==y.length||x.some((v,k)=>v!==y[k]))pages.push({offset:i,before:x,after:y});}return {beforeLength:a.length,afterLength:b.length,pages};}
function applyDelta(bytes,entry,forward){const out=new Uint8Array(forward?entry.afterLength:entry.beforeLength);out.set(bytes.subarray(0,out.length));for(const p of entry.pages){const part=forward?p.after:p.before;if(part.length)out.set(part,p.offset);}return out;}
async function persistJournal(snapshot,next,journal,upgrade=false){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite"),os=tx.objectStore(STORE),b=os.get(KEY),j=os.get(JOURNAL),n=os.get("source-filename");let conflict=false;function check(){if([b,j,n].some(r=>r.readyState!=="done"))return;const current=new Uint8Array(b.result||[]),prior=new Uint8Array(snapshot.bytes||[]);if(n.result!==snapshot.filename||(j.result?.revision||null)!==snapshot.journal.revision||current.length!==prior.length||current.some((v,i)=>v!==prior[i])){conflict=true;tx.abort();return;}if(upgrade){os.put({bytes:snapshot.bytes,filename:snapshot.filename,journal:snapshot.journal,created:new Date().toISOString()},'schema-recovery:'+snapshot.filename+':S001');os.put(snapshot.filename+'-S002','source-version');}os.put(next,KEY);os.put(journal,JOURNAL);}b.onsuccess=j.onsuccess=n.onsuccess=check;tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>{db.close();reject(Error(conflict?"Budget changed in another tab; retry.":tx.error?.message||"Save aborted"));};});}
function context(){return window.MFPCaptureUndoContext?.()||null;}
function changed(ctx){window.dispatchEvent(new CustomEvent("mfp-database-installed",{detail:{undoContext:ctx}}));window.dispatchEvent(new Event("mfp-undo-changed"));}
function commitWorkingCopy(mutator,description="Modify budget",afterContext=null){return queued(async()=>{await ensureDailyBackup();const snapshot=await journalSnapshot();if(!snapshot.bytes)throw Error("No installed database");if(await schemaVersion(snapshot.bytes)!==SCHEMA)throw Error("Database schema upgrade required");const original=new Uint8Array(snapshot.bytes),beforeContext=context(),SQL=await sql(),db=new SQL.Database(original);let next;try{db.run("BEGIN");const result=mutator(db);if(result?.then)throw Error("Database mutator must be synchronous");db.run("COMMIT");next=db.export();}finally{db.close();}const patch=delta(original,next);if(!patch.pages.length)return;await inspect(next);const entry={...patch,description:String(description),time:new Date().toISOString(),beforeContext,afterContext:afterContext||context()};const journal={revision:crypto.randomUUID(),undo:[...snapshot.journal.undo,entry].slice(-LIMIT),redo:[]};await persistJournal(snapshot,next,journal);changed(null);});}
function moveHistory(forward,count=1){const currentContext=context();return queued(async()=>{await ensureDailyBackup();const snapshot=await journalSnapshot();if(!snapshot.bytes)throw Error("No installed budget");if(await schemaVersion(snapshot.bytes)!==SCHEMA)throw Error("Database schema upgrade required");const undo=[...snapshot.journal.undo],redo=[...snapshot.journal.redo],from=forward?redo:undo,to=forward?undo:redo;if(!Number.isInteger(count)||count<1||count>from.length)throw Error("No such history operation");let next=new Uint8Array(snapshot.bytes),ctx;for(let i=0;i<count;i++){const entry=from.pop();next=applyDelta(next,entry,forward);to.push(entry);ctx=forward?entry.afterContext:entry.beforeContext;}await inspect(next);await persistJournal(snapshot,next,{revision:crypto.randomUUID(),undo,redo});changed(currentContext||ctx);});}
function clearHistory(){return queued(async()=>{const snapshot=await journalSnapshot();if(!snapshot.bytes)throw Error("No installed budget");await persistJournal(snapshot,snapshot.bytes,{revision:crypto.randomUUID(),undo:[],redo:[]});});}
async function historyInfo(){const j=await readLocal(JOURNAL)||{undo:[],redo:[]};const brief=e=>({description:e.description,time:e.time});return {undo:j.undo.map(brief).reverse(),redo:j.redo.map(brief).reverse()};}
async function historyDetails(forward,count){const snapshot=await journalSnapshot(),entries=forward?snapshot.journal.redo:snapshot.journal.undo;if(!snapshot.bytes||count<1||count>entries.length)throw Error("History entry unavailable");let bytes=new Uint8Array(snapshot.bytes),prior;for(let i=0;i<count;i++){prior=bytes;bytes=applyDelta(bytes,entries[entries.length-1-i],forward);}const SQL=await sql();function rows(data){const db=new SQL.Database(data);try{const result=db.exec("SELECT t.entity_id,a.name AS account,p.name AS payee,t.txn_date,t.amount_milliunits,t.cleared,t.accepted,t.category_id,t.deleted FROM transactions t LEFT JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN payees p ON p.entity_id=t.payee_id");return new Map((result[0]?.values||[]).map(row=>[row[0],row.slice(1)]));}finally{db.close();}}const before=rows(prior),after=rows(bytes),changes=[];for(const id of new Set([...before.keys(),...after.keys()])){const a=before.get(id),b=after.get(id);if(JSON.stringify(a)===JSON.stringify(b))continue;const fmt=r=>r? [r[0],r[1],r[2],(Number(r[3])/1000).toFixed(2),r[4],r[5]?"Approved":"Not approved",r[6]?"Category ID: "+r[6]:"No category",r[7]?"Deleted":""].filter(Boolean).join(" · "):"Not present";changes.push("Before: "+fmt(a)+"\nAfter: "+fmt(b));}return {count:changes.length,changes:changes.slice(0,100)};}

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
function reportBudgetError(status,error,prefix){sessionStorage.removeItem("mfp-pending-file");const message=prefix+": "+(error?.message||String(error));window.dispatchEvent(new Event("mfp-keep-settings"));installPanel();const target=document.getElementById(status.id)||document.querySelector("[data-database-status]")||status;target.textContent=message;const dialog=document.createElement("dialog");dialog.style.cssText="max-width:85vw;border:1px solid #173852;border-radius:12px;padding:20px;color:#173852";const heading=document.createElement("h3");heading.textContent="Budget operation failed";const body=document.createElement("p");body.textContent=message;const ok=document.createElement("button");ok.textContent="OK";ok.style.cssText="padding:10px 24px;background:#173852;color:white;border:0;border-radius:8px";ok.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();dialog.append(heading,body,ok);document.body.append(dialog);dialog.showModal();}
function beginFileSelection(kind){sessionStorage.setItem("mfp-pending-file",kind);window.MFPBudgetPickerActive=true;}
function finishFileSelection(){sessionStorage.removeItem("mfp-pending-file");window.MFPBudgetPickerActive=false;}
function missingFile(kind){finishFileSelection();reportBudgetError(document.getElementById(kind==="restore"?"mfp-backup-status":"mfp-budget-status")||document.createElement("div"),Error("No file was received from Android. Select the file again."),kind==="restore"?"Could not restore backup":"Could not load budget");}
let restorePicker;
function backupPanel(panel){
 const heading=document.createElement("h3");heading.textContent="Encrypted backup and recovery";
 const info=document.createElement("p");info.textContent="Create a password-protected backup in Downloads, then move it to a safe location of your choice. Keep the password safe; it cannot be recovered.";
 const password=document.createElement("input");password.type="password";password.placeholder="Backup password";password.autocomplete="new-password";password.setAttribute("aria-label","Backup password");
 const save=document.createElement("button");save.type="button";save.textContent="Create encrypted backup";
 const restore=document.createElement("button");restore.type="button";restore.textContent="Restore encrypted backup";
 
 const status=document.createElement("p");status.id="mfp-backup-status";status.setAttribute("role","status");
 const passwordRow=document.createElement("div");passwordRow.style.cssText="display:flex;align-items:center;gap:8px;flex-wrap:wrap";password.style.cssText="flex:1;min-width:0";const visibility=document.createElement("button");visibility.type="button";visibility.textContent="Show";visibility.setAttribute("aria-label","Show backup password");visibility.setAttribute("aria-pressed","false");visibility.onclick=()=>{const visible=password.type==="password";password.type=visible?"text":"password";visibility.textContent=visible?"Hide":"Show";visibility.setAttribute("aria-label",visible?"Hide backup password":"Show backup password");visibility.setAttribute("aria-pressed",String(visible));};passwordRow.append(password,visibility);const actions=document.createElement("div");actions.style.cssText="display:flex;flex-direction:column;align-items:stretch;gap:12px;margin-top:12px";for(const b of [save,restore]){b.style.cssText="min-height:44px;padding:10px 12px;border:1px solid #173852;border-radius:8px;background:#173852;color:white;font-size:16px";actions.append(b);}const config=document.createElement("button");config.type="button";config.style.cssText="display:block;width:100%;min-height:44px;margin-top:12px;padding:10px;border:1px solid #173852;border-radius:8px;background:#173852;color:white;font-size:16px";config.textContent="Set backup password";const dailyInfo=document.createElement("p");dailyInfo.textContent="Automatic daily backups: checking…";panel.append(heading,info,dailyInfo,passwordRow,config,actions,status);
 function pass(){if(password.value.length<12)throw Error("Use a password of at least 12 characters");return password.value;}
 async function refreshConfig(){const key=await readLocal("backup-key");config.textContent=key?"Change backup password":"Set backup password";dailyInfo.textContent=key?"Automatic daily backups enabled — keep 7 per budget.":"Set a backup password to enable automatic daily backups.";password.placeholder="Backup password";passwordRow.hidden=!!key;passwordRow.style.display=key?"none":"flex";}
 config.onclick=()=>run(async()=>{if(passwordRow.style.display==="none"){passwordRow.hidden=false;passwordRow.style.display="flex";password.placeholder="New backup password";password.focus();return;}const p=pass();if(!confirm("Save this backup password on this device? Older backups retain their original password."))return;const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(p),"PBKDF2",false,["deriveKey"]);await writeLocal("backup-key",key);password.value="";await refreshConfig();await ensureDailyBackup();status.textContent="Backup password configured.";});
 refreshConfig().catch(e=>status.textContent=e.message);
 async function configuredKey(){const key=await readLocal("backup-key");if(!key)throw Error("Set a backup password first.");return key;}
 async function recoveryKey(){return password.value?pass():configuredKey();}
 async function run(fn){config.disabled=save.disabled=restore.disabled=true;try{await fn();}catch(e){reportBudgetError(status,e,"Backup operation failed");}finally{config.disabled=save.disabled=restore.disabled=false;}}
 save.onclick=()=>run(async()=>{const p=await configuredKey();const blob=await encryptedBackup(p,await budgetSnapshot());const verified=await decryptBackup(blob,p);const name=verified.filename.replace(/\.(sqlite3?|db)$/i,"").replace(/[^\p{L}\p{N} _.-]/gu,"_").slice(0,100)||"Budget";const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name+"-backup-"+new Date().toISOString().replace(/[:.]/g,"-")+".mfpbackup";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);status.textContent="Encrypted backup verified; download requested. Move the downloaded file to a safe location of your choice.";});
 if(!restorePicker){restorePicker=document.createElement("input");restorePicker.type="file";restorePicker.accept=".mfpbackup,application/octet-stream";restorePicker.style.cssText="position:fixed;left:-10000px;top:0;width:1px;height:1px";document.body.append(restorePicker);}
 let restorePassword;
 const options=document.createElement("div");options.hidden=true;options.style.cssText="margin-top:12px";const external=document.createElement("button");external.type="button";external.textContent="Choose external backup file";external.style.cssText="display:block;width:100%;min-height:44px;padding:10px;border:1px solid #173852;border-radius:8px;background:#173852;color:white;font-size:16px";const list=document.createElement("div");const externalLabel=document.createElement("h4");externalLabel.textContent="Restore from phone or cloud storage";options.append(externalLabel,external,list);panel.append(options);
 restore.onclick=()=>run(async()=>{options.hidden=!options.hidden;if(options.hidden)return;list.replaceChildren();const name=await getFilename();const entries=name?await readLocal("daily:"+name)||[]:[];const label=document.createElement("h4");label.textContent="Automatic daily backups";list.append(label);const hint=document.createElement("p");hint.textContent=entries.length?"Select a saved daily backup for this budget to restore it. Up to seven are kept.":"No automatic backups saved for this budget yet.";list.append(hint);for(const entry of entries){const b=document.createElement("button");b.type="button";b.style.cssText="display:block;width:100%;margin:12px 0;padding:12px;text-align:left;overflow-wrap:anywhere;border:1px solid #173852;border-radius:8px;background:#eef4f8;color:#173852;font-size:14px";b.textContent="Restore daily backup — "+entry.day+"\n"+entry.name;b.style.whiteSpace="pre-line";b.onclick=()=>run(async()=>restoreFile(entry.blob,entry.name,await recoveryKey()));list.append(b);}});
 external.onclick=()=>{try{restorePassword=password.value?pass():null;status.textContent="Choose an encrypted backup file…";beginFileSelection("restore");window.dispatchEvent(new Event("mfp-keep-settings"));restorePicker.value="";restorePicker.click();}catch(e){status.textContent=e.message;}};
 async function restoreFile(file,name,p){window.dispatchEvent(new Event("mfp-keep-settings"));status.textContent="Decrypting and verifying "+name+"…";await new Promise(resolve=>setTimeout(resolve,50));let result;try{result=await decryptBackup(file,p);}catch(e){if(e.message!=="Incorrect password or damaged backup")throw e;const old=prompt("This backup could not be opened with the saved password. Enter its original password, or cancel.");if(old===null){status.textContent="Restore cancelled.";return;}result=await decryptBackup(file,old);}const counts=await inspect(result.data);if(!confirm("Replace local working budget with backup containing "+counts.transactions+" transactions?")){status.textContent="Restore cancelled.";return;}await loadRecords(result.data);await ensureDailyBackup();await putFile(result.data,result.filename,name);window.dispatchEvent(new Event("mfp-database-installed"));showDatabaseStatus(panel.querySelector("[data-database-status]"),counts,result.filename,name);status.textContent="Backup restored from "+name+".";options.hidden=true;}
 const selectedBackup=()=>{const file=restorePicker.files?.[0];if(!file)return;restorePicker.value="";const p=restorePassword;restorePassword=null;run(async()=>restoreFile(file,file.name,p||await configuredKey())).finally(()=>{finishFileSelection();});};restorePicker.oncancel=()=>missingFile("restore");restorePicker.onchange=selectedBackup;restorePicker.oninput=selectedBackup;
}
let picker;let selectedFile=null;let installing=false;
function installPanel(){const page=document.getElementById("pageTitle");if(!page||page.textContent!=="Settings")return;const host=document.getElementById("accountContent");if(!host||host.querySelector("#local-database-setup"))return;const panel=document.createElement("section");panel.id="local-database-setup";panel.className="panel";const heading=document.createElement("h3");heading.textContent="Load budget";const info=document.createElement("p");info.textContent="One-time installation of your existing YNAB4 SQLite file. The file stays on this device; this does not import Empower transactions.";const status=document.createElement("div");status.setAttribute("role","status");status.dataset.databaseStatus="true";status.id="mfp-budget-status";status.textContent="Checking local database…";if(!picker){picker=document.createElement("input");picker.type="file";picker.accept=".sqlite,.sqlite3,.db,application/octet-stream";picker.style.cssText="position:fixed;left:-10000px;top:0;width:1px;height:1px";picker.setAttribute("aria-label","Choose existing YNAB4 SQLite database");document.body.append(picker);}const input=picker;const choose=document.createElement("button");choose.type="button";choose.textContent="Choose budget file";choose.style.cssText="display:block;width:100%;box-sizing:border-box;min-height:44px;padding:10px 12px;border:1px solid #173852;border-radius:8px;background:#173852;color:white;font-size:16px;margin-top:12px";choose.onclick=()=>{beginFileSelection("load");window.dispatchEvent(new Event("mfp-keep-settings"));input.value="";input.click();};panel.append(heading,status,choose);status.style.cssText="font-weight:600;overflow-wrap:anywhere";host.append(panel);backupPanel(panel);const recovery=document.createElement("button");recovery.type="button";recovery.textContent="Export pre-upgrade recovery database";panel.append(recovery);recovery.onclick=async()=>{try{const name=await getFilename(),copy=await readLocal("schema-recovery:"+name+":S001");if(!copy)throw Error("No pre-upgrade copy available");const key=await configuredKeyForRecovery();const blob=await encryptedBackup(key,{bytes:copy.bytes,filename:copy.filename});await decryptBackup(blob,key);const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="pre-upgrade-S001.mfpbackup";a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}catch(e){alert(e.message);}};let selectionStarted=!!selectedFile;getFile().then(async bytes=>{if(bytes){const counts=await inspect(new Uint8Array(bytes));const filename=await getFilename();const version=await getVersion();if(selectionStarted)return;showDatabaseStatus(status,counts,filename,version); }else if(!selectionStarted)status.textContent="No database installed on this browser yet.";}).catch(e=>status.textContent="Could not check database: "+e.message);const selected=async()=>{const file=input.files?.[0];if(!file||installing)return;installing=true;window.dispatchEvent(new Event("mfp-keep-settings"));selectedFile=file;selectionStarted=true;status.textContent="Validating "+file.name+" locally…";choose.disabled=true;try{const bytes=new Uint8Array(await file.arrayBuffer());const counts=await inspect(bytes);if(!confirm("Install "+file.name+" locally? "+counts.accounts+" accounts and "+counts.transactions+" transactions found. This replaces any previously installed local copy, but does not modify your original file.")){status.textContent="Installation cancelled; no data changed.";return;}await loadRecords(bytes);await ensureDailyBackup();await putFile(bytes,file.name);window.dispatchEvent(new Event("mfp-database-installed"));showDatabaseStatus(status,counts,file.name,file.name);}catch(e){reportBudgetError(status,e,"Could not load budget; existing database unchanged");}finally{choose.disabled=false;installing=false;finishFileSelection();selectedFile=null;input.value="";}};input.oncancel=()=>missingFile("load");input.onchange=selected;input.oninput=selected;}

const SCHEMA=2;
async function configuredKeyForRecovery(){const key=await readLocal("backup-key");if(!key)throw Error("Set a backup password first in Settings");return key;}
async function schemaVersion(bytes){const SQL=await sql(),db=new SQL.Database(new Uint8Array(bytes));try{return Number(db.exec("PRAGMA user_version")[0].values[0][0]);}finally{db.close();}}
function schemaLabel(v){const el=document.getElementById("dbBuild");if(el)el.textContent="DB "+v;}
async function upgradeSchema(){return queued(async()=>{const snapshot=await journalSnapshot();if(!snapshot.bytes){schemaLabel("—");return null;}const old=await schemaVersion(snapshot.bytes);schemaLabel(old||1);if(old===SCHEMA)return snapshot.bytes;if(old!==0&&old!==1)throw Error("Unsupported database schema "+old);
const before=await inspect(snapshot.bytes),SQL=await sql(),db=new SQL.Database(new Uint8Array(snapshot.bytes));let next;try{db.run("BEGIN");db.run("CREATE TABLE IF NOT EXISTS schema_upgrade_history (schema_version INTEGER PRIMARY KEY, previous_schema INTEGER, app_version INTEGER NOT NULL, js_version INTEGER NOT NULL, upgraded_at TEXT NOT NULL, database_id TEXT NOT NULL, previous_database_id TEXT, description TEXT NOT NULL, verification TEXT NOT NULL)");const prior=crypto.randomUUID();db.run("INSERT OR IGNORE INTO schema_upgrade_history VALUES (1,NULL,131,131,?, ?,NULL,?,?)",[new Date().toISOString(),prior,"Legacy baseline registered","Integrity checked"]);const id=db.exec("SELECT database_id FROM schema_upgrade_history WHERE schema_version=1")[0].values[0][0];db.run("INSERT INTO schema_upgrade_history VALUES (2,1,132,132,?,?,?,?,?)",[new Date().toISOString(),crypto.randomUUID(),id,"Schema upgrade infrastructure","Integrity and source table comparison"]);db.run("PRAGMA user_version=2");db.run("COMMIT");next=db.export();}finally{db.close();}
const after=await inspect(next);if(JSON.stringify(before)!==JSON.stringify(after))throw Error("Upgrade changed record counts");
const a=new SQL.Database(new Uint8Array(snapshot.bytes)),b=new SQL.Database(next);try{for(const [name] of a.exec("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")[0].values){const q='SELECT * FROM "'+name.replace(/"/g,'""')+'"';if(JSON.stringify(a.exec(q))!==JSON.stringify(b.exec(q)))throw Error("Upgrade changed "+name);}}finally{a.close();b.close();}
await persistJournal(snapshot,next,{revision:crypto.randomUUID(),undo:[],redo:[]},true);schemaLabel(SCHEMA);return next;});}

async function loadRecords(candidate){const saved=candidate||await upgradeSchema();if(!saved)return null;const SQL=await sql();const db=new SQL.Database(new Uint8Array(saved));try{
const rows=q=>{const st=db.prepare(q),out=[];try{while(st.step())out.push(st.getAsObject());}finally{st.free();}return out;};
const noteColumn=["note","notes","memo"].find(n=>rows("PRAGMA table_info(accounts)").some(c=>c.name===n));
const accounts=rows("SELECT entity_id AS id,name,account_type AS type,on_budget AS onBudget,hidden AS legacyHidden,"+(noteColumn?noteColumn:"NULL")+" AS note FROM accounts WHERE COALESCE(deleted,0)=0");
const closedIds=new Set(rows("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_closed_accounts'").length?rows("SELECT account_id FROM mfp_closed_accounts").map(r=>r.account_id):[]);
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
const splitTransferRows=rows("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_split_transfers'").length?rows("SELECT split_id,counterpart_id,target_account_id FROM mfp_split_transfers"):[];const splitTransferMap=new Map(splitTransferRows.map(r=>[r.split_id,r]));const splitCounterparts=new Set(splitTransferRows.map(r=>r.counterpart_id));const splitCounterpartParents=new Map();for(const link of splitTransferRows){const split=rows("SELECT entity_id,parent_transaction_id FROM transaction_splits").find(r=>r.entity_id===link.split_id);if(split)splitCounterpartParents.set(link.counterpart_id,split.parent_transaction_id);}
for(const r of rows("SELECT entity_id,parent_transaction_id,category_id,amount_milliunits FROM transaction_splits")){if(!splits.has(r.parent_transaction_id))splits.set(r.parent_transaction_id,[]);splits.get(r.parent_transaction_id).push({category:categories.get(r.category_id)||"",amount:r.amount_milliunits,...(splitTransferMap.has(r.entity_id)?{type:"transfer",transferTo:byAccount.get(splitTransferMap.get(r.entity_id).target_account_id),counterpartId:splitTransferMap.get(r.entity_id).counterpart_id}:{})});}
const invalidCategories=new Map(rows("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_invalid_categories'").length?rows("SELECT transaction_id,label FROM mfp_invalid_categories").map(r=>[r.transaction_id,r.label]):[]);
const transactions=rows("SELECT entity_id AS id,account_id,category_id,payee_id,amount_milliunits,txn_date,cleared,accepted,target_account_id,transfer_transaction_id FROM transactions WHERE COALESCE(deleted,0)=0").filter(r=>byAccount.has(r.account_id)).map(r=>({splitCounterpart:splitCounterparts.has(r.id),splitParentId:splitCounterpartParents.get(r.id)||null,id:r.id,account:byAccount.get(r.account_id),date:r.txn_date,payee:payees.get(r.payee_id)||"",category:window.TransactionLookups.incomeCategory(invalidCategories.get(r.id)||categories.get(r.category_id)||r.category_id)||invalidCategories.get(r.id)||categories.get(r.category_id)||"",amount:r.amount_milliunits,approved:r.accepted===1,cleared:/^(cleared|reconciled)$/i.test(r.cleared||""),reconciled:/reconciled/i.test(r.cleared||""),transferId:r.transfer_transaction_id,transferTo:byAccount.get(r.target_account_id)||null,type:r.target_account_id?"transfer":undefined,splits:splits.get(r.id)||undefined}));
return {payeeNames:[...new Set(payees.values())].filter(Boolean),categoryNames:[...new Set(categories.values())],visibleCategoryNames:[...categoryVisible],accounts:accounts.map(a=>({id:a.id,name:a.name,note:a.note||"",type:(a.type||"other").toLowerCase(),onBudget:!!a.onBudget,closed:closedIds.has(a.id)||!!a.legacyHidden,balance:Math.round((Number(byBalance.get(a.id))||0)*100)/100,rawBalance:Number(byBalance.get(a.id))||0})),transactions};
}finally{db.close();}}
function ordinaryTransaction(next,old,remove=false){return commitWorkingCopy(db=>{
const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
const cols=t=>q("PRAGMA table_info("+t+")");
const insert=(t,d)=>{const keys=Object.keys(d).filter(k=>cols(t).some(c=>c.name===k));db.run("INSERT INTO "+t+" ("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")",keys.map(k=>d[k]));};
const id=t=>/INT/i.test(cols(t).find(c=>c.name==="entity_id")?.type||"")?q("SELECT COALESCE(MAX(entity_id),0)+1 AS id FROM "+t)[0].id:crypto.randomUUID();
const isClosed=accountId=>q("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_closed_accounts'").length&&q("SELECT 1 FROM mfp_closed_accounts WHERE account_id=?",[accountId]).length;
if(next&&!remove){const source=q("SELECT entity_id FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[next.account])[0];if(source&&isClosed(source.entity_id))throw Error("Reopen this account before adding or editing transactions.");for(const destination of [next.transferTo,...(next.splits||[]).map(x=>x.transferTo)].filter(Boolean)){const target=q("SELECT entity_id FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[destination])[0];if(target&&isClosed(target.entity_id))throw Error("Reopen the destination account before transferring to it.");}}
const row=old?q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[old.id])[0]:null;
if(old&&!row)throw Error("Transaction not found");
if(row&&q("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_split_transfers'").length&&q("SELECT 1 FROM mfp_split_transfers WHERE counterpart_id=?",[old.id]).length)throw Error("Split transfer counterpart is protected; edit the parent split.");

const linked=row?.transfer_transaction_id?q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[row.transfer_transaction_id])[0]:null;
if(row?.target_account_id&&(!linked||linked.transfer_transaction_id!==row.entity_id||linked.account_id!==row.target_account_id||linked.target_account_id!==row.account_id||Math.round((linked.amount_milliunits+row.amount_milliunits)*100)!==0||q("SELECT 1 FROM transaction_splits WHERE parent_transaction_id=?",[linked.entity_id]).length))throw Error("Split or inconsistent transfer link; no changes saved.");

if(remove){db.run("UPDATE transactions SET deleted=1 WHERE entity_id=?",[old.id]);if(linked)db.run("UPDATE transactions SET deleted=1 WHERE entity_id=?",[linked.entity_id]);return;}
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
 const parent=row?.entity_id||id("transactions"),saved=[];
 const cats=q("SELECT * FROM categories WHERE COALESCE(deleted,0)=0");
 const groupNames=new Map(q("SELECT * FROM category_groups").map(g=>[g.entity_id,g.name]));
 const resolveCategory=name=>{const found=cats.filter(c=>{const g=groupNames.get(c.group_id)||"";return (g&&g!==c.name?g+" → "+c.name:c.name)===name||c.name===name;});if(found.length!==1)throw Error("Select an existing, unambiguous category for each split: "+name);return found[0].entity_id;};
 if(row)db.run("UPDATE transactions SET payee_id=?,category_id=NULL,amount_milliunits=?,txn_date=?,cleared=?,accepted=? WHERE entity_id=?",[payee,next.amount,next.date,row&&/reconciled/i.test(row.cleared||"")?row.cleared:next.cleared?"Cleared":"Uncleared",Number(next.approved),parent]);
 else insert("transactions",{entity_id:parent,account_id:account.entity_id,payee_id:payee,category_id:null,amount_milliunits:next.amount,txn_date:next.date,cleared:row&&/reconciled/i.test(row.cleared||"")?row.cleared:next.cleared?"Cleared":"Uncleared",accepted:Number(next.approved),deleted:0});
 db.run("CREATE TABLE IF NOT EXISTS mfp_split_transfers (split_id TEXT PRIMARY KEY, counterpart_id TEXT NOT NULL, target_account_id TEXT NOT NULL)");
 for(const line of next.splits){
  if(!Number.isFinite(line.amount)||!line.amount)throw Error("Split lines require a nonzero amount.");
  const splitId=id("transaction_splits");
  if(line.type==="transfer"||line.transferTo){
   const target=q("SELECT * FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[line.transferTo])[0];
   if(!target||target.entity_id===account.entity_id)throw Error("Invalid split transfer destination.");
   if(!!target.on_budget!==!!account.on_budget)throw Error("Cross-budget split transfers are not enabled yet.");
   const counterpart=id("transactions");
   insert("transactions",{entity_id:counterpart,account_id:target.entity_id,target_account_id:account.entity_id,payee_id:payee,category_id:null,amount_milliunits:-line.amount,txn_date:next.date,cleared:"Uncleared",accepted:Number(next.approved),deleted:0});
   insert("transaction_splits",{entity_id:splitId,parent_transaction_id:parent,category_id:null,amount_milliunits:line.amount,payload_json:JSON.stringify({mfpTransferTo:target.entity_id})});
   db.run("INSERT INTO mfp_split_transfers VALUES (?,?,?)",[splitId,counterpart,target.entity_id]);saved.push(counterpart);
  }else insert("transaction_splits",{entity_id:splitId,parent_transaction_id:parent,category_id:resolveCategory(line.category),amount_milliunits:line.amount});
 }
 if(q("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");return;
}
if(next?.type==="transfer"||next?.transferTo){
if(next.splits?.length)throw Error("Splits are not enabled yet.");
const a=q("SELECT * FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[next.account])[0],b=q("SELECT * FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[next.transferTo])[0];
if(!a||!b||a.entity_id===b.entity_id||!Number.isFinite(next.amount)||!next.date)throw Error("Invalid transfer.");
if(!!a.on_budget!==!!b.on_budget)throw Error("Transfers across budget boundaries require category support in the next version.");
if(row&&(!linked||row.account_id!==a.entity_id||linked.account_id!==b.entity_id))throw Error("Changing transfer accounts or converting transactions is not enabled yet.");
const name=String(next.payee||"").trim();let transferPayee=q("SELECT entity_id FROM payees WHERE name=? COLLATE NOCASE",[name])[0]?.entity_id??null;if(name&&!transferPayee){transferPayee=id("payees");insert("payees",{entity_id:transferPayee,name});}
const x=row?.entity_id||id("transactions"),y=linked?.entity_id||id("transactions");
const amount=Math.round(next.amount*100)/100;
const write=(key,d,existing)=>{if(existing){const keys=Object.keys(d);db.run("UPDATE transactions SET "+keys.map(k=>k+"=?").join(",")+" WHERE entity_id=?",[...keys.map(k=>d[k]),key]);}else insert("transactions",{...d,entity_id:key,deleted:0});};
write(x,{account_id:a.entity_id,target_account_id:b.entity_id,transfer_transaction_id:y,payee_id:transferPayee,category_id:row?.category_id??null,amount_milliunits:amount,txn_date:next.date,cleared:row&&/reconciled/i.test(row.cleared||"")?row.cleared:next.cleared?"Cleared":"Uncleared",accepted:Number(next.approved)},row);
write(y,{account_id:b.entity_id,target_account_id:a.entity_id,transfer_transaction_id:x,payee_id:transferPayee,category_id:linked?.category_id??null,amount_milliunits:-amount,txn_date:linked&&row.txn_date===next.date?linked.txn_date:next.date,cleared:linked?.cleared||"Uncleared",accepted:linked?.accepted??Number(next.approved)},linked);
const pair=q("SELECT * FROM transactions WHERE entity_id IN (?,?)",[x,y]);if(pair.length!==2||pair.some(t=>!pair.some(u=>u.entity_id===t.transfer_transaction_id&&u.transfer_transaction_id===t.entity_id&&u.account_id===t.target_account_id&&u.amount_milliunits===-t.amount_milliunits)))throw Error("Transfer validation failed.");
if(q("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");return;
}
if(linked)throw Error("Converting a transfer to an ordinary transaction is not enabled yet.");
if(next.type==="transfer"||next.transferTo||next.splits?.length)throw Error("Transfers and splits are not enabled yet.");
const acct=q("SELECT * FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[next.account])[0];if(!acct||row&&row.account_id!==acct.entity_id)throw Error("Account not found or account move not enabled.");
if(!Number.isFinite(next.amount)||!next.payee.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(next.date))throw Error("Invalid transaction.");
if(q("SELECT 1 FROM accounts WHERE lower(name)=lower(?)",[next.payee]).length)throw Error("Transfers are not enabled yet.");
let p=q("SELECT * FROM payees WHERE lower(name)=lower(?)",[next.payee]).find(p=>!p.deleted);if(!p){p={entity_id:id("payees"),name:next.payee,deleted:0,hidden:0};insert("payees",p);}
let category=null,invalidLabel=null;if(next.category){const cats=q("SELECT * FROM categories");const table=["category_groups","master_categories","category_group"].find(t=>q("SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]).length);const groups=table?q("SELECT * FROM "+table):[];const names=new Map([...cats,...groups].map(c=>[c.entity_id??c.id,c.name]));const matches=cats.filter(c=>{const parent=c.parent_category_id??c.parent_id??c.master_category_id??c.category_group_id??c.group_id;const g=c.group_name??c.master_category_name??c.category_group_name??names.get(parent)??"";const label=g&&g!==c.name?g+" → "+c.name:c.name;const income=window.TransactionLookups.incomeCategory(next.category);return (label===next.category||(income&&window.TransactionLookups.incomeCategory(label)===income))&&!c.deleted;});if(matches.length!==1)invalidLabel=next.category;else category=matches[0].entity_id??matches[0].id;}
const status=q("SELECT DISTINCT cleared FROM transactions").map(r=>r.cleared).find(v=>String(v).toLowerCase()===(next.cleared?"cleared":"uncleared"));if(status===undefined)throw Error("Unrecognized clearing status.");
const d={account_id:acct.entity_id,payee_id:p.entity_id,category_id:category,amount_milliunits:Math.round(next.amount*100)/100,txn_date:next.date,cleared:row&&/reconciled/i.test(row.cleared||"")?row.cleared:status,accepted:Number(next.approved)};
const txId=row?old.id:id("transactions");if(row){const keys=Object.keys(d);db.run("UPDATE transactions SET "+keys.map(k=>k+"=?").join(",")+" WHERE entity_id=?",[...keys.map(k=>d[k]),old.id]);}else insert("transactions",{...d,entity_id:txId,deleted:0,target_account_id:null});
if(invalidLabel){db.run("CREATE TABLE IF NOT EXISTS mfp_invalid_categories (transaction_id PRIMARY KEY,label TEXT NOT NULL)");db.run("INSERT OR REPLACE INTO mfp_invalid_categories VALUES (?,?)",[txId,invalidLabel]);}else if(q("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_invalid_categories'").length)db.run("DELETE FROM mfp_invalid_categories WHERE transaction_id=?",[txId]);
if(q("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");
},(remove?"Delete transaction: ":old?"Edit transaction: ":"Add transaction: ")+(next?.payee||old?.payee||""),context());}
function setSelectedTransactionStatus(ids,field,value){
 if(!Array.isArray(ids)||!ids.length)throw Error("Select at least one transaction.");
 const bank={uncleared:"Uncleared",cleared:"Cleared",reconciled:"Reconciled"};
 if(!((field==="bank"&&Object.hasOwn(bank,value))||(field==="approval"&&["approved","unapproved"].includes(value))))throw Error("Invalid status.");
 return commitWorkingCopy(db=>{const q=db.prepare("SELECT entity_id FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0");try{for(const id of new Set(ids)){q.bind([id]);if(!q.step())throw Error("Selected transaction no longer exists: "+id);q.reset();if(field==="bank")db.run("UPDATE transactions SET cleared=? WHERE entity_id=?",[bank[value],id]);else db.run("UPDATE transactions SET accepted=? WHERE entity_id=?",[Number(value==="approved"),id]);}}finally{q.free();}}, "Set "+ids.length+" transaction(s) "+value,context());
}
function deleteSelectedTransactions(ids){return commitWorkingCopy(db=>{
if(!Array.isArray(ids)||!ids.length)throw Error("Select at least one transaction.");
const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
const pending=new Set(ids.map(String)),checked=new Set(),adjustments=new Map(),removedSplits=new Set();
const hasSplitLinks=q("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_split_transfers'").length>0;
const rows=new Map();
for(const id of pending){const row=q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[id])[0];if(!row)throw Error("Selected transaction no longer exists: "+id);rows.set(id,row);}
for(const [id,row] of rows){
 if(/reconciled/i.test(row.cleared||""))throw Error("Reconciled transactions cannot be deleted.");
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
  if(removedSplits.has(splitCounterpart.split_id))throw Error("Duplicate split transfer.");
  removedSplits.add(splitCounterpart.split_id);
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
    if(/reconciled/i.test(other.cleared||""))throw Error("Linked split transfer is reconciled.");
    checked.add(String(other.entity_id));
   }
  }
 }
 if(row.target_account_id||row.transfer_transaction_id){
  const pair=q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[row.transfer_transaction_id])[0];
  if(!pair||pair.transfer_transaction_id!==row.entity_id||pair.account_id!==row.target_account_id||pair.target_account_id!==row.account_id||Math.round((Number(pair.amount_milliunits)+Number(row.amount_milliunits))*100)!==0)throw Error("Transfer linkage validation failed.");
  if(/reconciled/i.test(pair.cleared||"")||q("SELECT 1 FROM transaction_splits WHERE parent_transaction_id=?",[pair.entity_id]).length)throw Error("Linked transfer is reconciled or split.");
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
for(const id of checked)db.run("UPDATE transactions SET deleted=1 WHERE entity_id=?",[id]);
if(q("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");
},"Delete "+ids.length+" selected transaction(s)");}
function saveAccount(account,values){return commitWorkingCopy(db=>{const name=values.name.trim();if(!name)throw Error("Account name is required");const query=(sql,args)=>{const st=db.prepare(sql);try{st.bind(args);const rows=[];while(st.step())rows.push(st.getAsObject());return rows;}finally{st.free();}};if(query("SELECT entity_id FROM accounts WHERE lower(name)=lower(?) AND COALESCE(deleted,0)=0",[name]).some(r=>r.entity_id!==account?.id))throw Error("Another account already has that name.");let noteColumn=["note","notes","memo"].find(n=>query("PRAGMA table_info(accounts)",[]).some(c=>c.name===n));if(!noteColumn){db.run("ALTER TABLE accounts ADD COLUMN note TEXT");noteColumn="note";}if(account){const current=query("SELECT * FROM accounts WHERE entity_id=? AND COALESCE(deleted,0)=0",[account.id])[0];if(!current)throw Error("Account no longer exists");
db.run("CREATE TABLE IF NOT EXISTS mfp_closed_accounts (account_id TEXT PRIMARY KEY)");
const wasClosed=query("SELECT 1 FROM mfp_closed_accounts WHERE account_id=?",[account.id]).length>0||!!current.hidden;
if(values.closed&&!wasClosed){const balance=query("SELECT COALESCE(SUM(amount_milliunits),0) AS balance FROM transactions WHERE account_id=? AND COALESCE(deleted,0)=0",[account.id])[0].balance;if(Math.round(Number(balance)*100)!==0)throw Error("An account can only be closed when its balance is exactly $0.00.");db.run("INSERT INTO mfp_closed_accounts(account_id) VALUES (?)",[account.id]);}
if(!values.closed&&wasClosed){db.run("DELETE FROM mfp_closed_accounts WHERE account_id=?",[account.id]);db.run("UPDATE accounts SET hidden=0 WHERE entity_id=?",[account.id]);}if((!!current.on_budget!==values.onBudget||String(current.account_type||"other").toLowerCase()!==values.type)&&query("SELECT 1 FROM transactions WHERE COALESCE(deleted,0)=0 AND (account_id=? OR target_account_id=?) LIMIT 1",[account.id,account.id]).length)throw Error("Account type and budget status cannot be changed for an account with transactions.");db.run("UPDATE accounts SET name=?,account_type=?,on_budget=? WHERE entity_id=?",[name,String(current.account_type||"other").toLowerCase()===values.type?current.account_type:values.type,Number(values.onBudget),account.id]);db.run("UPDATE accounts SET "+noteColumn+"=? WHERE entity_id=?",[values.note||"",account.id]);}else{if(values.closed)throw Error("Create the account first, then close it.");if(values.balance!==0)throw Error("Use a zero beginning balance for now; opening balance transactions will be enabled with transaction maintenance.");const columns=query("PRAGMA table_info(accounts)",[]);const idColumn=columns.find(c=>c.name==="entity_id");const id=/INT/i.test(idColumn?.type||"")?query("SELECT COALESCE(MAX(entity_id),0)+1 AS id FROM accounts",[])[0].id:crypto.randomUUID();const data={entity_id:id,name,account_type:values.type,on_budget:Number(values.onBudget),deleted:0,hidden:0,[noteColumn]:values.note||""};const keys=Object.keys(data).filter(k=>columns.some(c=>c.name===k));db.run("INSERT INTO accounts ("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")",keys.map(k=>data[k]));}const check=query("PRAGMA foreign_key_check",[]);if(check.length)throw Error("Foreign key validation failed; no changes saved.");},account?"Edit account: "+account.name:"Add account: "+values.name,{...context(),screen:"Accounts"});}
window.MFPInstalledDatabase={setSelectedTransactionStatus,deleteSelectedTransactions,ordinaryTransaction,saveAccount,getFile,inspect,loadRecords,commitWorkingCopy,historyInfo,historyDetails,clearHistory,undo:count=>moveHistory(false,count),redo:count=>moveHistory(true,count)};
window.addEventListener("mfp-database-installed",dailyOnOpen);document.addEventListener("DOMContentLoaded",dailyOnOpen);document.addEventListener("visibilitychange",()=>{if(!document.hidden)dailyOnOpen();});
document.addEventListener("DOMContentLoaded",()=>{const pending=sessionStorage.getItem("mfp-pending-file");if(pending)setTimeout(()=>missingFile(pending),500);});
const observer=new MutationObserver(()=>installPanel());document.addEventListener("DOMContentLoaded",()=>{observer.observe(document.getElementById("detail"),{subtree:true,childList:true,characterData:true});installPanel();});
})();
