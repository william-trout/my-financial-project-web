/* IndexedDB working database with optional explicitly selected local/OneDrive file synchronization. */
(function(){
"use strict";
const NAME="mfp-installed-ynab4",STORE="files",KEY="source";
function openStore(){return new Promise((resolve,reject)=>{const r=indexedDB.open(NAME,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}

const STORAGE_CONFIG="database-storage-v1",LAST_SAVED="database-last-saved";
const storageLabel=m=>({browser:"Browser storage",local:"Local file",onedrive:"OneDrive"})[m]||"Browser storage";
let liveLocalHandle=null,localPromptActive=false;
const storageConfig=async()=>{const c=await readLocal(STORAGE_CONFIG)||{mode:"browser"};if(c.mode==="local"&&liveLocalHandle&&liveLocalHandle.name===c.name){try{if(await liveLocalHandle.isSameEntry(c.handle))return {...c,handle:liveLocalHandle};}catch{}}return c;};
let storageMessage="",storageBusy=false,storageTimer=null;

let storageMode="unknown",storageBlocked="",storageChecks=0,externalGeneration=0;
function paintStorageGuard(){
 const el=document.getElementById("mfp-storage-guard");
 if(!el)return;
 el.hidden=!storageChecks;
 el.style.display=storageChecks?"flex":"none";
 document.body?.setAttribute("aria-busy",storageChecks?"true":"false");
}
function holdStorageGuard(){
 storageChecks++;paintStorageGuard();
 let done=false;return ()=>{if(!done){done=true;storageChecks=Math.max(0,storageChecks-1);paintStorageGuard();}};
}
function guardInput(e){
 if(!storageChecks)return;
 // Native dialogs and application controls must not accept a stale edit while checking.
 e.preventDefault();e.stopImmediatePropagation();
}
for(const type of ["pointerdown","click","keydown","beforeinput","submit"])window.addEventListener(type,guardInput,true);
async function checkedStorage(){
 const release=holdStorageGuard();
 try{return await syncStorageCore();}finally{release();}
}

// Each editor retains the database image from which its displayed values were read.
// The target image for comparison is the fresh external read, not an IndexedDB assumption.
let verifiedTargetBytes=null;
const readerImages=new WeakMap();
const occToken=bytes=>bytes?{bytes}:null;
const conflict=message=>Object.assign(Error(message||"Another session changed these records. Current values have been refreshed. Review them and enter your changes again."),{code:"MFP_OCC"});
function occRows(db,table,where="",args=[]){
 if(!db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='"+table+"'").length)return [];
 const st=db.prepare("SELECT * FROM "+table+(where?" WHERE "+where:""));
 try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}
}
function stableRows(rows){return rows.map(row=>JSON.stringify(Object.keys(row).sort().map(k=>[k,row[k]]))).sort();}
function occSelect(db,table,col,ids){
 const keys=[...new Set(ids.filter(x=>x!==null&&x!==undefined).map(String))];
 const out=[];for(let i=0;i<keys.length;i+=500){const part=keys.slice(i,i+500);out.push(...occRows(db,table,col+" IN ("+part.map(()=>"?").join(",")+")",part));}return out;
}
function occSignature(db,scope){
 const groups=[],add=(label,rows)=>{groups.push([label,stableRows(rows)]);return rows;};
 const lookup=(table,ids)=>add(table,occSelect(db,table,"entity_id",ids));
 const catalog=()=>{add("categories",occRows(db,"categories"));add("category_groups",occRows(db,"category_groups"));};
 if(scope.kind==="transaction"){
  const ids=new Set((scope.ids||[]).map(String));let tx=[],splits=[],links=[];
  // Traverse both sides of transfers and the complete parent split, not just the displayed row.
  for(let pass=0;pass<12;pass++){
   const size=ids.size;tx=occSelect(db,"transactions","entity_id",[...ids]);
   for(const t of tx)if(t.transfer_transaction_id!=null)ids.add(String(t.transfer_transaction_id));
   const incoming=occSelect(db,"mfp_split_transfers","counterpart_id",[...ids]);
   for(const line of occSelect(db,"transaction_splits","entity_id",incoming.map(x=>x.split_id)))ids.add(String(line.parent_transaction_id));
   splits=occSelect(db,"transaction_splits","parent_transaction_id",[...ids]);
   links=occSelect(db,"mfp_split_transfers","split_id",splits.map(x=>x.entity_id));
   for(const link of links)ids.add(String(link.counterpart_id));
   if(ids.size===size)break;
   if(pass===11)throw Error("Transfer relationship too complex to validate safely.");
  }
  add("transactions",tx);add("splits",splits);add("split_links",links);
  add("notes",occSelect(db,"mfp_transaction_notes","transaction_id",[...ids]));
  add("invalid_categories",occSelect(db,"mfp_invalid_categories","transaction_id",[...ids]));
  const accountIds=tx.flatMap(t=>[t.account_id,t.target_account_id]).concat(links.map(l=>l.target_account_id));
  const named=occSelect(db,"accounts","name",scope.accountNames||[]);
  accountIds.push(...named.map(a=>a.entity_id));
  lookup("accounts",accountIds);add("closed",occSelect(db,"mfp_closed_accounts","account_id",accountIds));
  const payeeIds=tx.map(t=>t.payee_id);lookup("payees",payeeIds);
  const cats=lookup("categories",tx.map(t=>t.category_id).concat(splits.map(s=>s.category_id)));
  lookup("category_groups",cats.map(c=>c.group_id));
  if(scope.categoryNames?.length){const names=new Set(scope.categoryNames.filter(Boolean));const gs=occRows(db,"category_groups"),gm=new Map(gs.map(g=>[String(g.entity_id),g.name]));const matches=occRows(db,"categories").filter(c=>names.has(c.name)||names.has((gm.get(String(c.group_id))||"")+" → "+c.name));add("selected_categories",matches);add("selected_category_groups",occSelect(db,"category_groups","entity_id",matches.map(c=>c.group_id)));}
 }else if(scope.kind==="account"){
  const ids=scope.ids||[];lookup("accounts",ids);add("closed",occSelect(db,"mfp_closed_accounts","account_id",ids));
  if(scope.name)add("name",occRows(db,"accounts","lower(name)=lower(?)",[scope.name]));
 }else if(scope.kind==="category"){
  const vals=scope.values,group=scope.action.endsWith("Group"),ids=[vals.id].filter(x=>x!=null);
  const rows=lookup(group?"category_groups":"categories",ids);
  const parents=[vals.groupId,...(group?[]:rows.map(r=>r.group_id))];add("parent_groups",occSelect(db,"category_groups","entity_id",parents));
  if(group&&scope.action==="deleteGroup")add("children",occSelect(db,"categories","group_id",ids));
 }else if(scope.kind==="catalog"){
  catalog();add("order",occRows(db,"mfp_category_order"));
 }else if(scope.kind==="budget"){
  const cat=lookup("categories",[scope.categoryId]);lookup("category_groups",cat.map(x=>x.group_id));
  const st=db.prepare("SELECT COALESCE(SUM(a.budgeted_cents),0) AS budgeted,COALESCE(MAX(a.handling),'AffectsBuffer') AS handling FROM mfp_category_allocations a WHERE a.month=? AND a.category_id=?");
  try{st.bind([scope.month+"-01",scope.categoryId]);st.step();const value=st.getAsObject();groups.push(["allocation",Number(value.budgeted)||0,String(value.handling||"AffectsBuffer")]);}finally{st.free();}
 }else if(scope.kind==="copy"){
  catalog();const months=scope.months||[];
  const budgets=add("monthly_budgets",occRows(db,"monthly_budgets","substr(month,1,7) IN ("+months.map(()=>"?").join(",")+")",months));
  add("allocations",occSelect(db,"monthly_allocations","monthly_budget_id",budgets.map(x=>x.entity_id)));
 }else if(scope.kind==="import"){
  add("config",occRows(db,"mfp_import_configuration"));add("accounts",occRows(db,"accounts"));add("closed",occRows(db,"mfp_closed_accounts"));
 }else if(scope.kind==="all"){
  throw Error("Whole-file scope must use a byte comparison.");
 }else throw Error("Unrecognized concurrency scope.");
 return JSON.stringify(groups);
}
const sameBytes=(a,b)=>{if(!a||!b)return false;const x=a instanceof Uint8Array?a:new Uint8Array(a),y=b instanceof Uint8Array?b:new Uint8Array(b);if(x.length!==y.length)return false;for(let i=0;i<x.length;i++)if(x[i]!==y[i])return false;return true;};
async function validateOptimistic(scope,target){
 if(!scope)return;
 if(!target)throw conflict("The target database is unavailable. Reopen the form and retry.");
 if(scope.kind==="validated"){
  if(typeof scope.validate!=="function")throw Error("Missing preview validation.");
  const SQL=await sql(),db=new SQL.Database(new Uint8Array(target));try{scope.validate(db);}finally{db.close();}return;
 }
 if(scope.kind==="history"){const journal=await readLocal(JOURNAL);if(journal?.revision!==scope.revision)throw conflict("Undo/redo history changed. Reopen the history menu.");return;}
 if(!scope.baseline?.bytes)throw conflict("Original record values are unavailable. Reopen the form and retry.");
 if(scope.kind!=="budget"&&sameBytes(scope.baseline.bytes,target))return;
 if(scope.kind==="all")throw conflict("The database changed. Refresh this operation and retry.");
 const SQL=await sql(),a=new SQL.Database(new Uint8Array(scope.baseline.bytes)),b=new SQL.Database(new Uint8Array(target));
 try{
  if(scope.kind==="budget"&&scope.expected!==undefined){
   const parsed=JSON.parse(occSignature(b,scope)),prior=JSON.parse(occSignature(a,scope));
   const actual=parsed.find(x=>x[0]==="allocation"),expected=prior.find(x=>x[0]==="allocation");
   if(actual[1]!==scope.expected||scope.handling!==undefined&&actual[2]!==scope.handling||JSON.stringify(parsed.slice(0,-1))!==JSON.stringify(prior.slice(0,-1)))throw conflict();
  }else if(occSignature(a,scope)!==occSignature(b,scope))throw conflict();
 }finally{a.close();b.close();}
}
async function captureConcurrency(){const db=await getBlockReader();return db?readerImages.get(db):null;}
async function assertTargetUnchanged(){
 const config=await storageConfig();if(config.mode==="browser")return;
 if(!verifiedTargetBytes)throw Error("Target database was not validated before saving.");
 let latest;try{latest=await readExternal(config);}catch(e){storageBlocked=e.message;await storageStatus();throw e;}
 if(!sameBytes(latest.bytes,verifiedTargetBytes)){const pulled=await checkedStorage();if(pulled)changedExternal();throw conflict("The target database changed while preparing this save. Nothing was committed; review the current values and retry.");}
}

async function ensureStorageWritable(generation=externalGeneration,scope=null){
 const config=await storageConfig();storageMode=config.mode;
 if(config.mode==="browser"){if(scope)await validateOptimistic(scope,(await journalSnapshot()).bytes);return;}
 if(!scope&&generation!==externalGeneration)throw conflict();
 const pulled=await checkedStorage();
 if(pulled)changedExternal();
 if(storageBlocked)throw Error("Cannot save to the selected database. "+storageBlocked);
 if(!scope&&(pulled||generation!==externalGeneration))throw conflict();
 if(scope){if(!verifiedTargetBytes)throw Error("The current target database could not be verified.");await validateOptimistic(scope,verifiedTargetBytes);}
}
function guardedWrite(fn,scope=null){
 const generation=externalGeneration;
 return queued(async()=>{const release=storageMode==="browser"?()=>{}:holdStorageGuard();try{await ensureStorageWritable(generation,scope);return await fn();}finally{release();}});
}

async function digest(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new Uint8Array(bytes))),b=>b.toString(16).padStart(2,"0")).join("");}
async function storageStatus(message){
 if(message!==undefined)storageMessage=message;
 const config=await storageConfig(),pending=config.mode!=="browser"&&(await readLocal(JOURNAL))?.revision!==config.syncedRevision;
 storageMode=config.mode;
 const label=storageLabel(config.mode)+(config.name?" · "+config.name:"");
 const saved=await readLocal(LAST_SAVED);
 const syncText=storageBusy?"Checking…":storageBlocked?(pending?"Save pending — connection required.":"Connection required."):pending?"Save pending.":verifiedTargetBytes?"Synchronized.":"Not yet verified.";
 const detail=document.getElementById("mfp-storage-status");
 if(detail)detail.textContent="Active: "+label+"\n"+(config.mode==="browser"?"Database is private to this browser.":syncText)+"\nLast internal save: "+(saved?new Date(saved).toLocaleString():"Not recorded")+(config.savedAt?"\nLast external sync: "+new Date(config.savedAt).toLocaleString():"");
 const status=document.getElementById("mfp-load-storage");if(status)status.textContent=label;const budget=document.getElementById("mfp-load-budget-name"),version=document.getElementById("mfp-load-budget-version");if(budget)budget.textContent=await getFilename()||"Unknown";if(version)version.textContent=await getVersion()||"Unknown";
 const ver=document.getElementById("mfp-load-last-saved");if(ver)ver.textContent=saved?new Date(saved).toLocaleString():"Not recorded";
 return {config,pending};
}
function scheduleStorageSync(){
 // Do not await here: the commit still owns the same-browser write queue.
 // Start the guard before queueing synchronization, with no debounce gap.
 if(storageMode==="browser") {storageStatus().catch(console.error);return;}
 // This is the completion of a user-initiated database save, not a background status check.
 syncStorage(true).then(()=>{if(storageBlocked)reportStorageSaveFailure(storageBlocked);}).catch(e=>reportStorageSaveFailure(e.message||String(e)));
}
function reportStorageSaveFailure(reason){
 console.error("External database save failed",reason);
 alert("Could not save to the selected database. Your changes are saved in this browser.\n\n"+reason+"\n\nReconnect or synchronize in Settings before making further changes.");
}
async function readExternal(config){
 if(config.mode==="local"){
  if(!config.handle?.getFile)throw Error("Local file access unavailable. Reconnect the selected file.");
  if(typeof config.handle.createWritable!=="function")throw Error("This browser cannot write directly to the selected file. Use Browser storage or OneDrive.");
  if(await config.handle.queryPermission({mode:"readwrite"})!=="granted")throw Error("Write permission is required for "+config.name+".");
  const file=await config.handle.getFile();return {bytes:new Uint8Array(await file.arrayBuffer()),name:file.name};
 }
 if(config.mode==="onedrive")return window.MFPOneDrive.readDatabase(config);
 throw Error("No external database selected.");
}
async function writeExternal(config,bytes,prior){
 if(config.mode==="local"){
  // Re-read immediately before opening the writable stream. The browser replaces
  // the original only when close succeeds; use only one writer across browsers.
  const actual=await readExternal(config);
  if(await digest(actual.bytes)!==await digest(prior.bytes))throw Error("The local file changed before saving. Nothing was overwritten.");
  const stream=await config.handle.createWritable({keepExistingData:false});
  try{await stream.write(bytes);const beforeClose=await config.handle.getFile();if(await digest(await beforeClose.arrayBuffer())!==await digest(prior.bytes))throw Error("Local file changed before final save. Nothing was overwritten.");await stream.close();}catch(e){try{await stream.abort();}catch{}throw e;}
 }else await window.MFPOneDrive.writeDatabase(config,bytes,prior.etag);
}
async function installStorageCopy(bytes,name,version,config){
 const revision=crypto.randomUUID(),stamp=new Date().toISOString(),idb=await openStore();
 return new Promise((ok,bad)=>{const tx=idb.transaction(STORE,"readwrite"),os=tx.objectStore(STORE);
 os.put(bytes,KEY);os.put(name,"source-filename");os.put(version,"source-version");os.put({revision,undo:[],redo:[]},JOURNAL);os.put(stamp,LAST_SAVED);
 os.put({...config,syncedRevision:revision,savedAt:config.mode==="browser"?null:stamp},STORAGE_CONFIG);
 tx.oncomplete=()=>{idb.close();ok();};tx.onabort=()=>{idb.close();bad(tx.error||Error("Could not install working copy"));};});
}
async function syncStorageCore(){
 verifiedTargetBytes=null;
 let config=await storageConfig();storageMode=config.mode;if(config.mode==="browser"){storageBlocked="";await storageStatus("");return false;}
 const snap=await journalSnapshot();if(!snap.bytes){storageBlocked="No internal working copy.";await storageStatus();return false;}
 storageBusy=true;storageBlocked="";
 try{await storageStatus("");
  const external=await readExternal(config),equal=sameBytes(external.bytes,snap.bytes),pending=snap.journal.revision!==config.syncedRevision;
  const localHash=await digest(snap.bytes),externalHash=equal?localHash:await digest(external.bytes);
  if(external.name&&external.name!==config.name&&(externalHash===localHash||externalHash===config.baseHash)){config={...config,name:external.name};await saveRenamedBudget(external.name,config);}
  if(externalHash===localHash){
   verifiedTargetBytes=external.bytes;
   if(pending||config.baseHash!==localHash)await writeLocal(STORAGE_CONFIG,{...config,baseHash:localHash,syncedRevision:snap.journal.revision,savedAt:new Date().toISOString()});
   return false;
  }
  if(externalHash!==config.baseHash){
   if(pending)throw Error("Conflict: external file changed and this browser has unsynchronized edits. Both copies preserved. Export the internal budget before resolving.");
   await inspect(external.bytes);const schema=await schemaVersion(external.bytes);if(schema!==SCHEMA)throw Error("External database schema differs. Open it explicitly in Load Budget.");
   await ensureDailyBackup();
   await installStorageCopy(external.bytes,external.name||config.name,external.name||config.name,{...config,name:external.name||config.name,baseHash:externalHash});
   closeBlockReader();verifiedTargetBytes=external.bytes;
   externalGeneration++;storageMessage="Newer external copy loaded; local undo history reset.";
   return true;
  }
  if(!pending)throw Error("Local and external copies differ unexpectedly. Both copies preserved.");
  await writeExternal(config,new Uint8Array(snap.bytes),external);
  const verified=await readExternal(config);
  if(await digest(verified.bytes)!==localHash)throw Error("External save could not be verified. Internal changes retained.");
  verifiedTargetBytes=verified.bytes;
  await writeLocal(STORAGE_CONFIG,{...config,baseHash:localHash,syncedRevision:snap.journal.revision,savedAt:new Date().toISOString()});
  return false;
 }catch(e){storageBlocked=storageMessage=e.message||String(e);return false;}
 finally{storageBusy=false;await storageStatus();}
}
function syncStorage(quiet=false){
 const release=quiet||storageMode==="browser"?()=>{}:holdStorageGuard();
 return queued(async()=>{const pulled=await syncStorageCore();if(pulled)changedExternal();return pulled;}).catch(e=>{storageBlocked=e.message||String(e);storageStatus().catch(console.error);throw e;}).finally(release);
}
let storageInitial;
function initializeStorage(){
 return storageInitial||(storageInitial=(async()=>{
  let result=false;
  try{result=await syncStorage();}catch(e){storageBlocked=e.message||String(e);}
  const config=await storageConfig();
  if(config.mode!=="browser"&&storageBlocked)await reconnectDialog(config,true);
  return result;
 })());
}
async function selectStorage(config){
 return queued(async()=>{
  const old=await storageConfig(),snap=await journalSnapshot();
  if(config.mode!=="browser"&&old.mode!=="browser"&&snap.journal.revision!==old.syncedRevision){await syncStorageCore();const latest=await storageConfig();if((await journalSnapshot()).journal.revision!==latest.syncedRevision)throw Error("Unsynchronized changes exist. Synchronize or export them before switching storage.");}
  if(config.mode==="browser"){
   if(!snap.bytes)throw Error("Load a budget file first.");
   await writeLocal(STORAGE_CONFIG,{mode:"browser"});liveLocalHandle=null;verifiedTargetBytes=null;sessionStorage.removeItem("mfp-storage-selection");storageBlocked=storageMessage="";externalGeneration++;await storageStatus();return;
  }
  const ext=await readExternal(config);await inspect(ext.bytes);
  const schema=await schemaVersion(ext.bytes);if(![3,4,5].includes(schema))throw Error("Unsupported database version "+schema);
  await ensureDailyBackup();
  await installStorageCopy(ext.bytes,ext.name||config.name,ext.name||config.name,{...config,name:ext.name||config.name,baseHash:await digest(ext.bytes)});
  liveLocalHandle=config.mode==="local"?config.handle:null;verifiedTargetBytes=ext.bytes;
  sessionStorage.removeItem("mfp-storage-selection");storageBlocked=storageMessage="";externalGeneration++;await storageStatus();changed(null);
 });
}
async function requestLocalWrite(handle){
 if(typeof handle?.createWritable!=="function"||typeof handle.requestPermission!=="function")throw Error("This browser cannot save directly to a local file. Choose Browser storage or OneDrive.");
 // Invoke requestPermission from the originating click, without waiting for IndexedDB.
 const granted=await handle.requestPermission({mode:"readwrite"});
 if(granted!=="granted")throw Error("Write access was not granted. Your internal budget has not been changed.");
}
async function chooseLocalStorage(){
 if(!window.showOpenFilePicker)throw Error("This browser does not expose writable local file selection. Use Browser storage or OneDrive.");
 localPromptActive=true;
 try{
  const [handle]=await window.showOpenFilePicker({multiple:false,id:"mfp-live-budget"});
  if(!handle)return;
  await requestLocalWrite(handle);
  if(!confirm("Open "+handle.name+" as the live database? Future saves will update this exact file."))return;
  await selectStorage({mode:"local",name:handle.name,handle});
 }finally{localPromptActive=false;}
}
async function chooseCloudStorage(){
 sessionStorage.setItem("mfp-storage-selection","onedrive");
 await window.MFPOneDrive.chooseDatabase(async config=>{
  if(!confirm("Open "+config.name+" as the live OneDrive database? Future saves will update this exact file."))return;
  await selectStorage(config);
 });
}
// A reselected local file must be the same file or a verifiable copy of this
// budget. Never replace a pending working copy with another database.
async function reconnectIdentity(bytes){
 const SQL=await sql(),db=new SQL.Database(new Uint8Array(bytes));
 try{return db.exec("SELECT database_id FROM schema_upgrade_history ORDER BY schema_version DESC LIMIT 1")[0]?.values?.[0]?.[0]||null;}catch{return null;}finally{db.close();}
}
async function reconnectCandidate(handle,original){
 await requestLocalWrite(handle);
 return queued(async()=>{
  const config=await storageConfig(),snap=await journalSnapshot();
  if(config.mode!=="local"||config.name!==original.name||config.baseHash!==original.baseHash)throw Error("The active budget changed. Reopen Reconnect.");
  const candidate=await readExternal({...config,handle,name:handle.name});
  if(!snap.bytes)throw Error("No working budget to verify against.");
  const hash=await digest(candidate.bytes),pending=snap.journal.revision!==config.syncedRevision;
  const identical=sameBytes(candidate.bytes,snap.bytes),base=hash===config.baseHash;
  let sameEntry=false;try{sameEntry=await handle.isSameEntry(config.handle);}catch{}
  if(!identical&&!base){
   if(pending)throw Error("The selected file differs from the last synchronized copy and this browser has pending changes. Both copies are preserved.");
   await inspect(candidate.bytes);
   const oldId=await reconnectIdentity(snap.bytes),newId=await reconnectIdentity(candidate.bytes);
   if(!sameEntry&&(!oldId||oldId!==newId))throw Error("This is not the same budget. Use Load Budget to open a different database.");
   if(await schemaVersion(candidate.bytes)!==SCHEMA)throw Error("The selected database has a different schema. Use Load Budget.");
   if(!sameEntry&&!confirm("This appears to be a changed copy of your budget. Reconnect to "+candidate.name+" and load its current values?"))return false;
  }
  await saveRenamedBudget(candidate.name,{...config,handle});
  liveLocalHandle=handle;
  const pulled=await syncStorageCore();if(pulled)changedExternal();
  if(storageBlocked)throw Error(storageBlocked);
  return true;
 });
}
async function reconnectExisting(config){
 if(config.mode==="local"){
  if(!config.handle?.requestPermission)throw Object.assign(Error("The saved file reference is unavailable."),{locate:true});
  try{
   await requestLocalWrite(config.handle);
   await config.handle.getFile();
  }catch(e){if(e.name==="NotFoundError"||e.name==="InvalidStateError"||e.name==="NotAllowedError"||e.name==="SecurityError"||!config.handle?.getFile)e.locate=true;else if(!/cannot save directly/i.test(e.message))e.locate=true;throw e;}
  liveLocalHandle=config.handle;
 }else if(config.mode==="onedrive"){
  if(!await window.MFPOneDrive.connectDatabase())return false;
 }
 await syncStorage();
 if(storageBlocked)throw Error(storageBlocked);
 return true;
}
function reconnectDialog(config,startup=false){
 if(!config||config.mode==="browser")return Promise.resolve(true);
 return new Promise(resolve=>{
  localPromptActive=true;
  const dialog=document.createElement("dialog");dialog.className="mfp-storage-reconnect";
  dialog.style.cssText="width:min(90vw,430px);box-sizing:border-box;border:1px solid #173852;border-radius:12px;padding:18px;color:#173852;background:#fff";
  const heading=document.createElement("h3");heading.textContent="Database Access";
  const intro=document.createElement("p");intro.textContent="Reconnect to your selected budget file.";
  const name=document.createElement("strong");name.textContent=config.name||storageLabel(config.mode);
  const status=document.createElement("p");status.setAttribute("role","status");status.style.cssText="white-space:pre-line;overflow-wrap:anywhere";
  const reconnect=document.createElement("button");reconnect.type="button";reconnect.className="mfp-settings-action";reconnect.textContent="Reconnect";
  const cancel=document.createElement("button");cancel.type="button";cancel.className="editor-secondary";cancel.style.cssText="display:block;width:100%;margin-top:8px;min-height:44px";cancel.textContent=startup?"Continue read-only":"Cancel";
  let locate=false,busy=false,finished=false;
  function finish(ok){if(finished)return;finished=true;localPromptActive=false;if(dialog.open)dialog.close();dialog.remove();resolve(ok);}
  cancel.onclick=()=>finish(false);
  dialog.addEventListener("cancel",e=>{e.preventDefault();if(!busy)finish(false);});
  async function locateFile(){
   if(!window.showOpenFilePicker)throw Error("This browser does not support writable local file selection.");
   const [handle]=await window.showOpenFilePicker({multiple:false,id:"mfp-live-budget"});
   return handle?reconnectCandidate(handle,config):false;
  }
  reconnect.onclick=async()=>{
   if(busy)return;busy=true;reconnect.disabled=cancel.disabled=true;status.textContent="Connecting…";
   try{
    let ok=false;
    if(locate)ok=await locateFile();
    else{
     try{ok=await reconnectExisting(config);}
     catch(e){
      if(config.mode!=="local"||!e.locate)throw e;
      locate=true;reconnect.textContent="Select file";
      // A picker needs a fresh gesture if the permission prompt consumed it.
      if(navigator.userActivation?.isActive&&window.showOpenFilePicker)ok=await locateFile();
      else {status.textContent="The saved file could not be reopened. Tap Select file to locate the same budget, even if it was renamed.";reconnect.textContent="Select file";return;}
     }
    }
    if(ok){finish(true);return;}
    status.textContent=locate?"Select the same budget file to reconnect.":"Connection not completed.";
   }catch(e){status.textContent=e.name==="AbortError"?"File selection cancelled.":e.message||String(e);if(locate)reconnect.textContent="Select file";const current=await storageConfig();if(current.mode===config.mode&&current.baseHash===config.baseHash&&current.name!==config.name){config=current;name.textContent=current.name;locate=false;reconnect.textContent="Reconnect";}}
   finally{busy=false;reconnect.disabled=cancel.disabled=false;}
  };
  if(startup)status.textContent="Allow read/write access to continue editing, or continue read-only.";
  dialog.append(heading,intro,name,status,reconnect,cancel);document.body.append(dialog);dialog.showModal();reconnect.focus();
 });
}
function installStoragePanel(host,loadControl,rename){
 const section=document.createElement("section");section.id="mfp-database-storage";section.className="panel";
 const h=document.createElement("h3");h.textContent="Database Storage";
 const status=document.createElement("p");status.id="mfp-storage-status";status.style.whiteSpace="pre-line";status.setAttribute("role","status");
 const select=window.MFPDropdown.create(["browser","local","onedrive"].map(m=>[m,storageLabel(m)]),"browser",{label:"Database storage"});
 const help=document.createElement("p");
 const button=label=>{const b=document.createElement("button");b.type="button";b.className="mfp-settings-action";b.textContent=label;return b;};
 const internal=button("Use current copy in browser storage"),sync=button("Synchronize now"),reconnect=button("Reconnect");
 const error=document.createElement("p");error.setAttribute("role","alert");error.style.color="#9a3412";error.hidden=true;
 const liveLoad=button("Load Budget");liveLoad.hidden=true;loadControl.after(liveLoad);
 let active=null;
 const run=fn=>async()=>{error.textContent="";error.hidden=true;try{await fn();await refresh();}catch(e){if(e.name==="AbortError")return;await storageStatus();alert(e.message||String(e));}};
 function update(){
  const m=select.value,waiting=active&&m!==active.mode;
  help.textContent=(m==="browser"?"Keep a private database inside this browser.":m==="local"?"Save changes to the selected local database file.":"Save changes to the selected OneDrive database file.")+(waiting?" To activate this choice, open Load Budget and select the file.":"");
  internal.hidden=!(m==="browser"&&active&&active.mode!=="browser");
  loadControl.hidden=m!=="browser";liveLoad.hidden=m==="browser";
  const loadLabel=document.getElementById("mfp-load-selection");
  if(loadLabel)loadLabel.textContent="Load from: "+storageLabel(m)+(waiting?" (selected; not active yet)":"");
 }
 async function refresh(){
  active=await storageConfig();select.value=sessionStorage.getItem("mfp-storage-selection")||active.mode;
  rename.disabled=false;sync.hidden=reconnect.hidden=active.mode==="browser";update();await storageStatus();
 }
 select.onchange=()=>{sessionStorage.setItem("mfp-storage-selection",select.value);update();};
 internal.onclick=run(async()=>{if(confirm("Use the current working copy only in this browser? All internal changes are preserved. The external file will not be changed."))await selectStorage({mode:"browser"});});
 sync.onclick=run(async()=>{await syncStorage();if(storageBlocked)throw Error(storageBlocked);});
 reconnect.onclick=run(()=>reconnectDialog(active));
 // The only Load Budget action appears in the Load Budget accordion.
 liveLoad.onclick=run(()=>select.value==="local"?chooseLocalStorage():chooseCloudStorage());
 section.append(h,select,help,internal,sync,reconnect,status,error);host.append(section);
 refresh().catch(e=>console.error("Database Storage settings",e));
 window.addEventListener("mfp-database-installed",()=>{if(section.isConnected)refresh().catch(console.error);},{once:true});
}
async function getFile(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get(KEY);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
async function getFilename(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get("source-filename");r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
// Rename metadata atomically without changing financial data or undo history.
async function saveRenamedBudget(filename,config){
 const idb=await openStore();
 return new Promise((resolve,reject)=>{const tx=idb.transaction(STORE,"readwrite"),os=tx.objectStore(STORE);
 os.put(filename,"source-filename");os.put(filename,"source-version");
 if(config)os.put({...config,name:filename},STORAGE_CONFIG);
 tx.oncomplete=()=>{idb.close();resolve();};tx.onabort=()=>{idb.close();reject(tx.error||Error("Could not save renamed budget metadata."));};});
}
async function renameInstalledDatabase(filename,originalName,directory=null){
 return queued(async()=>{
  const release=holdStorageGuard();
  try{
   const config=await storageConfig(),currentName=await getFilename();
   if(currentName!==originalName)throw conflict("The budget name changed. Reopen Rename Budget and retry.");
   if(filename===currentName)return;
   if(config.mode==="browser"){await saveRenamedBudget(filename);await storageStatus();return;}
   await ensureStorageWritable(externalGeneration,{kind:"validated",validate:()=>{}});
   let active=await storageConfig();
   if(active.name!==originalName)throw conflict("The target file was renamed by another session. Review the new name and retry.");
   const prior=await readExternal(active);
   if(prior.name!==originalName||!sameBytes(prior.bytes,verifiedTargetBytes))throw conflict("The target file changed. Synchronize and retry.");
   if(active.mode==="local"){
    if(typeof active.handle?.move!=="function"||!directory)throw Error("This browser cannot safely rename a user-visible local file. Rename it in your device's file manager, then use Reconnect in Database Storage.");
    const old=await directory.getFileHandle(originalName);
    if(!await old.isSameEntry(active.handle))throw Error("The chosen folder does not contain the active file.");
    // Native move can overwrite on some platforms: refuse existing destination.
    try{const destination=await directory.getFileHandle(filename);if(!await destination.isSameEntry(old))throw Error("A file with that name already exists. Choose a different name.");}catch(e){if(e.name!=="NotFoundError")throw e;}
    try{await active.handle.move(filename);}catch(e){throw Error("Local file rename failed: "+e.message+". If this browser does not support renaming, use your file manager and Reconnect.");}
    active={...active,handle:await directory.getFileHandle(filename)};
   }else if(active.mode==="onedrive"){
    await window.MFPOneDrive.renameDatabase(active,filename,prior.etag);
   }else throw Error("Unknown storage mode.");
   // Verify that the same file has the new name and unchanged content.
   const verified=await readExternal(active);
   if(verified.name!==filename||!sameBytes(verified.bytes,prior.bytes))throw Error("The target rename could not be verified. Synchronize or reconnect before further edits.");
   await saveRenamedBudget(filename,active);
   if(active.mode==="local")liveLocalHandle=active.handle;verifiedTargetBytes=verified.bytes;
   storageBlocked="";await storageStatus("");
  }finally{release();}
 });
}
function currentAppVersion(){const src=document.querySelector('script[src*="js/app.js"]')?.getAttribute("src")||"";return src.match(/(?:v=|version=)([0-9-]+)/)?.[1]||"169";}
async function exportInstalledDatabase(){
 const bytes=await getFile();if(!bytes)throw Error("No installed database");
 const filename=(await getFilename()||"Budget Full").replace(/\.(sqlite3?|db)$/i,"").replace(/[\\/:*?"<>|]/g,"-").trim()||"Budget Full";
 const now=new Date(),stamp=now.getFullYear()+String(now.getMonth()+1).padStart(2,"0")+String(now.getDate()).padStart(2,"0")+"-"+String(now.getHours()).padStart(2,"0")+String(now.getMinutes()).padStart(2,"0")+String(now.getSeconds()).padStart(2,"0");
 const name=filename+"-"+stamp+"-v"+currentAppVersion()+".sqlite";
 const blob=new Blob([bytes],{type:"application/x-sqlite3"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);return name;
}
async function putFile(bytes,filename,version=filename,browserLoad=false,baseline=null){return queued(async()=>{const config=await storageConfig();if(browserLoad){const snap=await journalSnapshot();if(config.mode!=="browser"&&snap.journal.revision!==config.syncedRevision)throw Error("Synchronize pending external changes before loading another budget.");await installStorageCopy(bytes,filename,version,{mode:"browser"});sessionStorage.removeItem("mfp-storage-selection");storageBlocked="";externalGeneration++;await storageStatus("");return;}if(config.mode!=="browser"){await ensureStorageWritable(externalGeneration,{kind:"all",baseline});await assertTargetUnchanged();filename=config.name;}else if(baseline?.bytes)await validateOptimistic({kind:"all",baseline},(await journalSnapshot()).bytes);const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite");tx.objectStore(STORE).put(bytes,KEY);tx.objectStore(STORE).put(filename,"source-filename");tx.objectStore(STORE).put(version,"source-version");tx.objectStore(STORE).put({revision:crypto.randomUUID(),undo:[],redo:[]},"undo-journal");tx.objectStore(STORE).put(new Date().toISOString(),LAST_SAVED);tx.oncomplete=()=>{db.close();scheduleStorageSync();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};});});}
async function getVersion(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),r=tx.objectStore(STORE).get("source-version");r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
let engine;
function sql(){if(!engine)engine=new Promise((resolve,reject)=>{if(window.initSqlJs)return window.initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f}).then(resolve,reject);const s=document.createElement("script");s.src="https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/sql-wasm.js";s.onload=()=>window.initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f}).then(resolve,reject);s.onerror=()=>reject(Error("Could not load SQLite engine"));document.head.append(s);});return engine;}
async function inspect(bytes){if(bytes.byteLength<100||new TextDecoder().decode(bytes.slice(0,16))!=="SQLite format 3\u0000")throw Error("Not a SQLite database");const SQL=await sql(),db=new SQL.Database(bytes);try{const tables=db.exec("SELECT name FROM sqlite_master WHERE type='table'");const names=new Set((tables[0]?.values||[]).map(r=>r[0]));for(const required of ["accounts","transactions","categories","monthly_allocations"])if(!names.has(required))throw Error("Missing required table: "+required);const integrity=db.exec("PRAGMA integrity_check")[0]?.values?.[0]?.[0];if(integrity!=="ok")throw Error("SQLite integrity check failed: "+integrity);const counts={};for(const name of ["accounts","transactions","categories","monthly_allocations"])counts[name]=db.exec('SELECT COUNT(*) FROM "'+name+'"')[0].values[0][0];return counts;}finally{db.close();}}
// Serialize working-copy updates and reject stale writes across tabs.
let writeQueue=Promise.resolve();
const JOURNAL="undo-journal",LIMIT=50,PAGE=4096;
function queued(fn){const task=writeQueue.then(()=>navigator.locks?navigator.locks.request("mfp-database-write-v1",fn):fn());writeQueue=task.catch(()=>{});return task;}
async function journalSnapshot(){const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE),os=tx.objectStore(STORE),b=os.get(KEY),j=os.get(JOURNAL),n=os.get("source-filename");tx.oncomplete=()=>{db.close();resolve({bytes:b.result,filename:n.result,journal:j.result||{revision:null,undo:[],redo:[]}});};tx.onabort=()=>{db.close();reject(tx.error);};});}
function delta(a,b){const pages=[];for(let i=0;i<Math.max(a.length,b.length);i+=PAGE){const x=a.subarray(i,i+PAGE),y=b.subarray(i,i+PAGE);if(!sameBytes(x,y))pages.push({offset:i,before:x.slice(),after:y.slice()});}return {beforeLength:a.length,afterLength:b.length,pages};}
function applyDelta(bytes,entry,forward){const out=new Uint8Array(forward?entry.afterLength:entry.beforeLength);out.set(bytes.subarray(0,out.length));for(const p of entry.pages){const part=forward?p.after:p.before;if(part.length)out.set(part,p.offset);}return out;}
async function persistJournal(snapshot,next,journal,upgrade=false){if(storageMode!=="browser"&&!sameBytes(snapshot.bytes,verifiedTargetBytes))throw conflict("The internal copy no longer matches the verified target. Refresh and retry.");await assertTargetUnchanged();const db=await openStore();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite"),os=tx.objectStore(STORE),b=os.get(KEY),j=os.get(JOURNAL),n=os.get("source-filename");let conflict=false;function check(){if([b,j,n].some(r=>r.readyState!=="done"))return;const current=new Uint8Array(b.result||[]),prior=new Uint8Array(snapshot.bytes||[]);if(n.result!==snapshot.filename||(j.result?.revision||null)!==snapshot.journal.revision||current.length!==prior.length||current.some((v,i)=>v!==prior[i])){conflict=true;tx.abort();return;}if(upgrade){os.put({bytes:snapshot.bytes,filename:snapshot.filename,journal:snapshot.journal,created:new Date().toISOString()},'schema-recovery:'+snapshot.filename+':S'+String(upgrade).padStart(3,'0'));os.put(snapshot.filename+'-S'+String(SCHEMA).padStart(3,'0'),'source-version');}os.put(next,KEY);os.put(journal,JOURNAL);os.put(new Date().toISOString(),LAST_SAVED);}b.onsuccess=j.onsuccess=n.onsuccess=check;tx.oncomplete=()=>{db.close();closeBlockReader();scheduleStorageSync();resolve();};tx.onabort=()=>{db.close();reject(Error(conflict?"Budget changed in another tab; retry.":tx.error?.message||"Save aborted"));};});}
function context(){return window.MFPCaptureUndoContext?.()||null;}
function changedExternal(){window.dispatchEvent(new CustomEvent("mfp-database-installed",{detail:{externalStorage:true}}));window.dispatchEvent(new Event("mfp-undo-changed"));}
function changed(ctx){window.dispatchEvent(new CustomEvent("mfp-database-installed",{detail:{undoContext:ctx}}));window.dispatchEvent(new Event("mfp-undo-changed"));}
function commitWorkingCopy(mutator,description="Modify budget",afterContext=null,budgetEdit=null,skipBudgetRefresh=false,scope=null){return guardedWrite(async()=>{await ensureDailyBackup();const snapshot=await journalSnapshot();if(!snapshot.bytes)throw Error("No installed database");if(await schemaVersion(snapshot.bytes)!==SCHEMA)throw Error("Database schema upgrade required");const original=new Uint8Array(snapshot.bytes),beforeContext=context(),SQL=await sql(),db=new SQL.Database(original);let next,budgetResult;try{db.run("BEGIN");const result=mutator(db);if(result?.then)throw Error("Database mutator must be synchronous");if(budgetEdit)refreshBudgetAssignment(db,budgetEdit);else if(!skipBudgetRefresh){if(scope?.kind==="transaction")refreshTransactionBudgetCache(db);else refreshBudgetCache(db);}budgetResult=budgetEdit?readBudgetWindow(db,budgetEdit.months):null;db.run("COMMIT");next=db.export();}finally{db.close();}const patch=delta(original,next);if(!patch.pages.length)return budgetResult;await inspect(next);const entry={...patch,description:String(description),time:new Date().toISOString(),beforeContext,afterContext:afterContext||context()};const journal={revision:crypto.randomUUID(),undo:[...snapshot.journal.undo,entry].slice(-LIMIT),redo:[]};await persistJournal(snapshot,next,journal);if(budgetEdit){window.dispatchEvent(new Event("mfp-undo-changed"));return budgetResult;}if(skipBudgetRefresh){window.dispatchEvent(new Event("mfp-undo-changed"));return budgetResult;}changed(null);},scope);}
function moveHistory(forward,count=1,revision=null){const currentContext=context();return guardedWrite(async()=>{await ensureDailyBackup();const snapshot=await journalSnapshot();if(!snapshot.bytes)throw Error("No installed budget");if(await schemaVersion(snapshot.bytes)!==SCHEMA)throw Error("Database schema upgrade required");const undo=[...snapshot.journal.undo],redo=[...snapshot.journal.redo],from=forward?redo:undo,to=forward?undo:redo;if(!Number.isInteger(count)||count<1||count>from.length)throw Error("No such history operation");let next=new Uint8Array(snapshot.bytes),ctx;for(let i=0;i<count;i++){const entry=from.pop();next=applyDelta(next,entry,forward);to.push(entry);ctx=forward?entry.afterContext:entry.beforeContext;}await inspect(next);await persistJournal(snapshot,next,{revision:crypto.randomUUID(),undo,redo});changed(currentContext||ctx);},revision?{kind:"history",revision,baseline:{bytes:true}}:null);}
function clearHistory(revision=null){return guardedWrite(async()=>{const snapshot=await journalSnapshot();if(!snapshot.bytes)throw Error("No installed budget");await persistJournal(snapshot,snapshot.bytes,{revision:crypto.randomUUID(),undo:[],redo:[]});},revision?{kind:"history",revision,baseline:{bytes:true}}:null);}
async function historyInfo(){const j=await readLocal(JOURNAL)||{undo:[],redo:[]};const brief=e=>({description:e.description,time:e.time});return {revision:j.revision,undo:j.undo.map(brief).reverse(),redo:j.redo.map(brief).reverse()};}
async function historyDetails(forward,count){const snapshot=await journalSnapshot(),entries=forward?snapshot.journal.redo:snapshot.journal.undo;if(!snapshot.bytes||count<1||count>entries.length)throw Error("History entry unavailable");let bytes=new Uint8Array(snapshot.bytes),prior;for(let i=0;i<count;i++){prior=bytes;bytes=applyDelta(bytes,entries[entries.length-1-i],forward);}const SQL=await sql();function rows(data){const db=new SQL.Database(data);try{const result=db.exec("SELECT t.entity_id,a.name AS account,p.name AS payee,t.txn_date,t.amount_milliunits,t.cleared,t.accepted,t.category_id,t.deleted FROM transactions t LEFT JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN payees p ON p.entity_id=t.payee_id");return new Map((result[0]?.values||[]).map(row=>[row[0],row.slice(1)]));}finally{db.close();}}const before=rows(prior),after=rows(bytes),changes=[];for(const id of new Set([...before.keys(),...after.keys()])){const a=before.get(id),b=after.get(id);if(JSON.stringify(a)===JSON.stringify(b))continue;const fmt=r=>r? [r[0],r[1],r[2],(Number(r[3])/1000).toFixed(2),r[4],r[5]?"Approved":"Not approved",r[6]?"Category ID: "+r[6]:"No category",r[7]?"Deleted":""].filter(Boolean).join(" · "):"Not present";changes.push("Before: "+fmt(a)+"\nAfter: "+fmt(b));}return {count:changes.length,changes:changes.slice(0,100)};}

function showDatabaseStatus(status,counts,filename,version){if(!status)return;status.style.whiteSpace="pre-line";status.replaceChildren();for(const [label,value] of [["Current budget:",filename||"Unknown"],["Current version:",version||filename||"Unknown"],["Storage location:","Checking…"],["Last saved:","Checking…"],["Verified:",counts.accounts+" accounts, "+counts.transactions+" transactions"]]){const group=document.createElement("div");group.style.marginBottom="12px";const title=document.createElement("strong");title.textContent=label;const body=document.createElement("div");body.style.fontWeight="400";body.textContent=value;if(label==="Current budget:")body.id="mfp-load-budget-name";if(label==="Current version:")body.id="mfp-load-budget-version";if(label==="Storage location:")body.id="mfp-load-storage";if(label==="Last saved:")body.id="mfp-load-last-saved";group.append(title,body);status.append(group); }storageStatus().catch(console.error); }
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
function ensureDailyBackup(){const task=dailyQueue.then(async()=>{const key=await readLocal("backup-key"),filename=await getFilename();if(!key||!filename)return;const day=localDay(),id="daily:"+filename;const existing=await readLocal(id)||[];if(existing.some(x=>x.day===day))return;const snapshot=await budgetSnapshot();if(!snapshot.bytes||snapshot.filename!==filename)return;const blob=await encryptedBackup(key,snapshot);await decryptBackup(blob,key);const db=await openStore();await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite"),os=tx.objectStore(STORE),req=os.get(id);req.onsuccess=()=>{const list=req.result||[];if(!list.some(x=>x.day===day))os.put([{day,name:backupName(snapshot.filename,true),blob},...list].slice(0,7),id);};tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>{db.close();reject(tx.error||Error("Daily backup failed"));};});});dailyQueue=task.catch(()=>{});return task;}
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
 async function restoreFile(file,name,p){const baseline=occToken(await getFile());window.dispatchEvent(new Event("mfp-keep-settings"));status.textContent="Decrypting and verifying "+name+"…";await new Promise(resolve=>setTimeout(resolve,50));let result;try{result=await decryptBackup(file,p);}catch(e){if(e.message!=="Incorrect password or damaged backup")throw e;const old=prompt("This backup could not be opened with the saved password. Enter its original password, or cancel.");if(old===null){status.textContent="Restore cancelled.";return;}result=await decryptBackup(file,old);}const counts=await inspect(result.data);if(!confirm("Replace local working budget with backup containing "+counts.transactions+" transactions?")){status.textContent="Restore cancelled.";return;}await loadRecords(result.data);await ensureDailyBackup();await putFile(result.data,result.filename,name,false,baseline);window.dispatchEvent(new Event("mfp-database-installed"));showDatabaseStatus(document.getElementById("mfp-budget-status"),counts,await getFilename(),name);status.textContent="Backup restored from "+name+".";options.hidden=true;alert("Encrypted backup restored successfully.\n\nBackup file: "+name+"\nBudget: "+result.filename+"\nVerified: "+counts.accounts+" accounts, "+counts.transactions+" transactions.\n\nThe Load Budget panel now shows the restored backup filename as Current version.");}
 const selectedBackup=()=>{const file=restorePicker.files?.[0];if(!file)return;restorePicker.value="";const p=restorePassword;restorePassword=null;run(async()=>restoreFile(file,file.name,p||await configuredKey())).finally(()=>{finishFileSelection();});};restorePicker.oncancel=()=>{finishFileSelection();status.textContent="Backup selection canceled.";};restorePicker.oninput=null;restorePicker.onchange=selectedBackup;
}
let picker;let selectedFile=null;let installing=false;
function installPanel(){const page=document.getElementById("pageTitle");if(!page||page.textContent!=="Settings")return;const host=document.getElementById("accountContent");if(!host||host.querySelector("#local-database-setup"))return;const panel=document.createElement("section");panel.id="local-database-setup";panel.className="panel";const heading=document.createElement("h3");heading.textContent="Load budget";const info=document.createElement("p");info.textContent="Load a budget using the selected Database Storage mode. This does not import Empower transactions.";const status=document.createElement("div");status.setAttribute("role","status");status.dataset.databaseStatus="true";status.id="mfp-budget-status";status.textContent="Checking local database…";if(!picker){picker=document.createElement("input");picker.type="file";picker.accept=".sqlite,.sqlite3,.db,application/octet-stream";picker.style.cssText="position:fixed;left:-10000px;top:0;width:1px;height:1px";picker.setAttribute("aria-label","Choose existing YNAB4 SQLite database");document.body.append(picker);}const input=picker;
 // Keep the native file control visible and in the settings panel on Android.
 // A user-initiated native file selection is more reliable than a scripted
 // click on a hidden, detached input across Android document providers.
 input.setAttribute("aria-label","Load Budget");
 const loadControl=document.createElement("label");loadControl.className="mfp-settings-action";
 loadControl.style.cssText="position:relative;overflow:hidden;box-sizing:border-box;text-align:center";
 loadControl.textContent="Load Budget";
 input.style.cssText="position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:100px";
 loadControl.append(input);
 const tools=document.createElement("div");tools.style.cssText="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:12px";
 const rename=document.createElement("button");rename.type="button";rename.textContent="Rename Budget";
 const exportButton=document.createElement("button");exportButton.type="button";exportButton.textContent="Export Budget";
 tools.append(rename,exportButton);for(const button of [rename,exportButton]){button.className="mfp-settings-action";button.style.cssText="box-sizing:border-box;min-width:0;margin:0;padding:8px 5px";}
 rename.onclick=async()=>{try{const bytes=await getFile();if(!bytes)throw Error("No database installed");const originalName=await getFilename()||"Budget Full.sqlite";const original=originalName.replace(/\.(sqlite3?|db)$/i,"");const proposed=prompt("New budget name:",original);if(proposed===null)return;const base=proposed.trim();if(!base||base.length>173||/[\\/:*?"<>|]/.test(base)||/\.(sqlite3?|db)$/i.test(base))throw Error("Enter a budget name without a file extension or path characters.");const name=base+(originalName.match(/\.(sqlite3?|db)$/i)?.[0]||".sqlite");const config=await storageConfig();let directory=null;if(name!==originalName&&config.mode==="local"&&typeof config.handle?.move==="function"&&window.showDirectoryPicker){alert("Select the folder containing the active budget so the app can check that the new filename is unused.");directory=await window.showDirectoryPicker({mode:"readwrite"});}await renameInstalledDatabase(name,originalName,directory);const counts=await inspect(new Uint8Array(await getFile()));showDatabaseStatus(document.getElementById("mfp-budget-status")||status,counts,await getFilename(),await getVersion());}catch(e){alert("Rename failed: "+e.message);}};
 exportButton.onclick=async()=>{try{const name=await exportInstalledDatabase();alert("Budget export requested: "+name+"\\nThis file is not encrypted. Keep it private.");}catch(e){alert("Export failed: "+e.message);}};
 const loadSelection=document.createElement("p");loadSelection.id="mfp-load-selection";loadSelection.textContent="Load from: Browser storage";loadSelection.style.cssText="margin:8px 0 0;font-size:13px";panel.append(heading,status,loadSelection,loadControl,tools);status.style.cssText="font-weight:600;overflow-wrap:anywhere";host.append(panel);installStoragePanel(host,loadControl,rename);const backupContainer=document.createElement("section");backupContainer.id="backup-recovery-settings";backupContainer.className="panel";host.append(backupContainer);backupPanel(backupContainer);let selectionStarted=!!selectedFile;getFile().then(async bytes=>{if(bytes){const counts=await inspect(new Uint8Array(bytes));const filename=await getFilename();const version=await getVersion();if(selectionStarted)return;showDatabaseStatus(status,counts,filename,version); }else if(!selectionStarted)status.textContent="No database installed on this browser yet.";}).catch(e=>status.textContent="Could not check database: "+e.message);const selected=async()=>{
 const file=input.files?.[0];if(!file||installing)return;
 beginFileSelection("load");installing=true;selectedFile=file;selectionStarted=true;
 input.disabled=true;loadControl.style.opacity=".65";
 const liveStatus=()=>document.getElementById("mfp-budget-status")||status;
 try{
  liveStatus().textContent="Validating "+file.name+" locally…";
  const bytes=new Uint8Array(await file.arrayBuffer());
  const counts=await inspect(bytes);
  liveStatus().textContent="Loading "+file.name+" ("+counts.accounts+" accounts, "+counts.transactions+" transactions)…";
  await ensureDailyBackup();
  await putFile(bytes,file.name,file.name,true);
  const installed=await getFile(),installedName=await getFilename(),installedVersion=await getVersion();
  if(installedName!==file.name||!installed||installed.byteLength!==bytes.byteLength)throw Error("The selected budget could not be verified in local storage.");
  const installedCounts=await inspect(new Uint8Array(installed));
  window.dispatchEvent(new Event("mfp-database-installed"));
  showDatabaseStatus(liveStatus(),installedCounts,installedName,installedVersion);
  const success=document.createElement("div");success.style.cssText="font-weight:700;color:#18743a;margin:8px 0";success.textContent="Budget loaded successfully: "+installedName;
  liveStatus().prepend(success);
 }catch(e){reportBudgetError(liveStatus(),e,"Could not load budget");}
 finally{input.disabled=false;loadControl.style.opacity="1";installing=false;finishFileSelection();selectedFile=null;input.value="";}
 };// Android may emit input and cancel independently of the actual selection.
 // Use change as the sole file-delivery event; cancellation is not an error.
 input.oncancel=()=>{if(!installing){finishFileSelection();status.textContent="File selection canceled; working budget unchanged.";}};input.oninput=null;input.onchange=selected;}

const SCHEMA=5;
const SCHEMA5_SQL="ALTER TABLE transactions ADD COLUMN import_id TEXT; CREATE INDEX mfp_tx_import_id ON transactions(import_id); CREATE TABLE mfp_import_configuration (source TEXT PRIMARY KEY, config_json TEXT NOT NULL);";
const SCHEMA3_SQL="CREATE INDEX IF NOT EXISTS mfp_tx_account_date ON transactions(account_id,txn_date,entity_id);\nCREATE INDEX IF NOT EXISTS mfp_split_parent ON transaction_splits(parent_transaction_id);\nCREATE INDEX IF NOT EXISTS mfp_alloc_month_category ON monthly_allocations(monthly_budget_id,category_id);\nCREATE VIEW mfp_account_balances AS SELECT a.entity_id account_id,COALESCE(SUM(CASE WHEN COALESCE(t.deleted,0)=0 THEN CAST(ROUND(t.amount_milliunits*100) AS INTEGER) ELSE 0 END),0)/100.0 balance FROM accounts a LEFT JOIN transactions t ON t.account_id=a.entity_id GROUP BY a.entity_id;\nCREATE VIEW mfp_running_balances AS SELECT entity_id transaction_id,account_id,txn_date,SUM(CAST(ROUND(amount_milliunits*100) AS INTEGER)) OVER(PARTITION BY account_id ORDER BY txn_date,entity_id ROWS UNBOUNDED PRECEDING)/100.0 running_balance FROM transactions WHERE COALESCE(deleted,0)=0;\nCREATE VIEW mfp_budget_lines AS SELECT t.entity_id transaction_id,date(t.txn_date,'start of month') month,t.category_id,CAST(ROUND(t.amount_milliunits*100) AS INTEGER) cents FROM transactions t JOIN accounts a ON a.entity_id=t.account_id WHERE a.on_budget=1 AND COALESCE(a.deleted,0)=0 AND COALESCE(t.deleted,0)=0 AND NOT EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id) UNION ALL SELECT t.entity_id,date(t.txn_date,'start of month'),s.category_id,CAST(ROUND(s.amount_milliunits*100) AS INTEGER) FROM transactions t JOIN accounts a ON a.entity_id=t.account_id JOIN transaction_splits s ON s.parent_transaction_id=t.entity_id WHERE a.on_budget=1 AND COALESCE(a.deleted,0)=0 AND COALESCE(t.deleted,0)=0;\nCREATE VIEW mfp_budget_months AS WITH RECURSIVE bounds AS (SELECT MIN(m) lo,MAX(m) hi FROM (SELECT date(month,'start of month') m FROM monthly_budgets UNION ALL SELECT date(txn_date,'start of month') FROM transactions WHERE COALESCE(deleted,0)=0 UNION ALL SELECT date('now','localtime','start of month'))), months(month) AS (SELECT lo FROM bounds UNION ALL SELECT date(month,'+1 month') FROM months,bounds WHERE month<hi) SELECT month FROM months;\nCREATE VIEW mfp_category_activity AS SELECT month,category_id,SUM(cents) activity_cents FROM mfp_budget_lines WHERE category_id NOT IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__','Category/__Split__') GROUP BY month,category_id;\nCREATE VIEW mfp_category_allocations AS SELECT date(b.month,'start of month') month,a.category_id,SUM(CAST(ROUND(a.budgeted_milliunits*100) AS INTEGER)) budgeted_cents,COALESCE(MAX(a.overspending_handling),'AffectsBuffer') handling FROM monthly_allocations a JOIN monthly_budgets b ON b.entity_id=a.monthly_budget_id GROUP BY 1,2;\nCREATE VIEW mfp_bucket_month AS WITH RECURSIVE inputs AS MATERIALIZED (SELECT m.month,c.entity_id category_id,c.group_id,COALESCE(a.budgeted_cents,0) budgeted,COALESCE(t.activity_cents,0) activity,COALESCE(a.handling,'AffectsBuffer') handling FROM mfp_budget_months m CROSS JOIN categories c LEFT JOIN mfp_category_allocations a ON a.month=m.month AND a.category_id=c.entity_id LEFT JOIN mfp_category_activity t ON t.month=m.month AND t.category_id=c.entity_id WHERE c.entity_id NOT IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__','Category/__Split__')), walk(month,category_id,group_id,beginning,budgeted,activity,handling,ending) AS (SELECT month,category_id,group_id,0,budgeted,activity,handling,budgeted+activity FROM inputs WHERE month=(SELECT MIN(month) FROM inputs) UNION ALL SELECT i.month,i.category_id,i.group_id,CASE WHEN w.ending<0 AND w.handling='AffectsBuffer' THEN 0 ELSE w.ending END,i.budgeted,i.activity,i.handling,CASE WHEN w.ending<0 AND w.handling='AffectsBuffer' THEN 0 ELSE w.ending END+i.budgeted+i.activity FROM walk w JOIN inputs i ON i.category_id=w.category_id AND i.month=date(w.month,'+1 month')) SELECT *,CASE WHEN ending<0 AND handling='AffectsBuffer' THEN -ending ELSE 0 END next_buffer_reduction FROM walk;\nCREATE VIEW mfp_group_month AS SELECT month,group_id,SUM(beginning) beginning,SUM(budgeted) budgeted,SUM(activity) activity,SUM(ending) ending FROM mfp_bucket_month GROUP BY month,group_id;\nCREATE VIEW mfp_income_month AS SELECT m.month,COALESCE(SUM(CASE WHEN l.month=m.month AND l.category_id='Category/__ImmediateIncome__' THEN l.cents ELSE 0 END),0) immediate,COALESCE(SUM(CASE WHEN l.month=m.month AND l.category_id='Category/__DeferredIncome__' THEN l.cents ELSE 0 END),0) deferred_received,COALESCE(SUM(CASE WHEN l.month=date(m.month,'-1 month') AND l.category_id='Category/__DeferredIncome__' THEN l.cents ELSE 0 END),0) deferred_released FROM mfp_budget_months m LEFT JOIN mfp_budget_lines l ON l.month IN (m.month,date(m.month,'-1 month')) AND l.category_id IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__') GROUP BY m.month;\nCREATE VIEW mfp_budget_summary AS WITH totals AS (SELECT month,SUM(budgeted) budgeted,SUM(ending) bucket_total,SUM(next_buffer_reduction) next_buffer FROM mfp_bucket_month GROUP BY month), changes AS (SELECT i.*,COALESCE(t.budgeted,0) budgeted,COALESCE(t.bucket_total,0) bucket_total,COALESCE(LAG(t.next_buffer) OVER(ORDER BY i.month),0) previous_overspending FROM mfp_income_month i LEFT JOIN totals t USING(month)), running AS (SELECT *,SUM(immediate+deferred_released-budgeted-previous_overspending) OVER(ORDER BY month) available FROM changes) SELECT *,available-immediate-deferred_released+budgeted carryover FROM running;\nCREATE VIEW mfp_budget_reconciliation AS SELECT s.*,COALESCE((SELECT SUM(CAST(ROUND(t.amount_milliunits*100) AS INTEGER)) FROM transactions t JOIN accounts a ON a.entity_id=t.account_id WHERE a.on_budget=1 AND COALESCE(a.deleted,0)=0 AND COALESCE(t.deleted,0)=0 AND t.txn_date<date(s.month,'+1 month')),0) account_total FROM mfp_budget_summary s;";
const SCHEMA4_SQL="CREATE TABLE IF NOT EXISTS mfp_split_transfers (split_id TEXT PRIMARY KEY, counterpart_id TEXT NOT NULL, target_account_id TEXT NOT NULL);\nDROP VIEW mfp_budget_lines;\nCREATE VIEW mfp_budget_lines AS SELECT t.entity_id transaction_id,date(t.txn_date,'start of month') month,t.category_id,CAST(ROUND(t.amount_milliunits*100) AS INTEGER) cents FROM transactions t JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN accounts dest ON dest.entity_id=t.target_account_id WHERE a.on_budget=1 AND COALESCE(a.deleted,0)=0 AND COALESCE(t.deleted,0)=0 AND COALESCE(dest.on_budget,0)=0 AND NOT EXISTS(SELECT 1 FROM transaction_splits s WHERE s.parent_transaction_id=t.entity_id) UNION ALL SELECT t.entity_id,date(t.txn_date,'start of month'),s.category_id,CAST(ROUND(s.amount_milliunits*100) AS INTEGER) FROM transactions t JOIN accounts a ON a.entity_id=t.account_id JOIN transaction_splits s ON s.parent_transaction_id=t.entity_id LEFT JOIN mfp_split_transfers x ON x.split_id=s.entity_id LEFT JOIN accounts dest ON dest.entity_id=x.target_account_id WHERE a.on_budget=1 AND COALESCE(a.deleted,0)=0 AND COALESCE(t.deleted,0)=0 AND COALESCE(dest.on_budget,0)=0;\nCREATE TABLE mfp_monthly_activity AS SELECT * FROM mfp_category_activity WHERE 0;\nCREATE UNIQUE INDEX mfp_monthly_activity_key ON mfp_monthly_activity(month,category_id);\nCREATE TABLE mfp_monthly_balances AS SELECT * FROM mfp_bucket_month WHERE 0;\nCREATE UNIQUE INDEX mfp_monthly_balances_key ON mfp_monthly_balances(month,category_id);\nCREATE TABLE mfp_monthly_summary AS SELECT * FROM mfp_budget_summary WHERE 0;\nCREATE UNIQUE INDEX mfp_monthly_summary_key ON mfp_monthly_summary(month);";
window.MFPImportSchema=()=>({version:SCHEMA,sql3:SCHEMA3_SQL,sql4:SCHEMA4_SQL,sql5:SCHEMA5_SQL});

// Transaction changes do not alter the allocation or category catalog.
// Recalculate only changed category/month activity and its carry-forward,
// instead of recreating every category/month row and recursively walking all history.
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
async function configuredKeyForRecovery(){const key=await readLocal("backup-key");if(!key)throw Error("Set a backup password first in Settings");return key;}
async function schemaVersion(bytes){const SQL=await sql(),db=new SQL.Database(new Uint8Array(bytes));try{return Number(db.exec("PRAGMA user_version")[0].values[0][0]);}finally{db.close();}}
function schemaLabel(v){const el=document.getElementById("dbBuild");if(el)el.textContent="DB "+v;}
function upgradeDialog(old){
const d=document.createElement("dialog");d.className="mfp-upgrade-dialog";
const h=document.createElement("h3");h.textContent="Database Upgrade Required";
const p=document.createElement("p");p.textContent="Current database schema: "+(old||1)+" → New database schema: "+SCHEMA;
const reason=document.createElement("p");reason.textContent="Reason: store immutable transaction import IDs and Empower import configuration.";
const labels=["Prepare existing database for recovery","Upgrade database schema","Verify database integrity","Verify existing financial data","Preserve recovery copy and activate upgraded database"];
const list=document.createElement("div"),rows=labels.map(label=>{const row=document.createElement("p");row.className="mfp-upgrade-step";row.textContent="○ "+label;list.append(row);return row;});
const note=document.createElement("p");note.textContent="Your original database will be preserved. Active undo/redo history will be cleared; the recovery copy retains it.";
const status=document.createElement("p");status.className="mfp-upgrade-status";status.setAttribute("role","status");status.setAttribute("aria-live","polite");
const actions=document.createElement("div");actions.className="mfp-upgrade-actions";
const cancel=document.createElement("button"),go=document.createElement("button");cancel.textContent="Cancel";go.textContent="Upgrade Database";go.className="editor-primary";cancel.className="editor-secondary";actions.append(cancel,go);d.append(h,p,reason,list,note,status,actions);document.body.append(d);
let resolve;const consent=new Promise(r=>resolve=r);let started=false;function decline(){if(started)return;d.close();d.remove();resolve(false);}cancel.onclick=decline;d.addEventListener("cancel",e=>{e.preventDefault();decline();});go.onclick=()=>{started=true;cancel.disabled=go.disabled=true;status.textContent="Upgrading…";resolve(true);};d.showModal();go.focus();
return {consent,step:async i=>{rows[i].textContent="✓ "+labels[i];rows[i].style.color="#18743a";await new Promise(r=>setTimeout(r,40));},finish:async error=>{h.textContent=error?"Database upgrade unsuccessful":"Database upgrade completed";status.textContent=error?"Upgrade stopped: "+error.message+". The upgrade did not replace your working database.":"Database schema "+SCHEMA+" is active. Your recovery copy has been preserved.";cancel.hidden=true;go.disabled=false;go.textContent="OK";await new Promise(r=>{go.onclick=()=>{d.close();d.remove();r();};go.focus();});}};
}
// Discover only deployed, schema-compatible snapshots. Never guess a rollback URL.
async function findCompatibleRelease(schema){
 const root="/my-financial-project-web/";
 const [registryResponse,foldersResponse]=await Promise.all([
   fetch(root+"release-registry.json",{cache:"no-store"}),
   fetch("https://api.github.com/repos/william-trout/my-financial-project-web/contents/releases",{cache:"no-store"})
 ]);
 if(!registryResponse.ok||!foldersResponse.ok)throw Error("Could not verify available releases");
 const registry=await registryResponse.json(),folders=await foldersResponse.json();
 if(!Array.isArray(folders))throw Error("Release folder listing unavailable");
 const present=new Set(folders.filter(f=>f.type==="dir"&&/^v[0-9]+$/.test(f.name)).map(f=>f.name));
 const current=Number(currentAppVersion().split("-").pop());
 const candidates=Object.entries(registry).filter(([v,meta])=>
   /^[0-9]+$/.test(v)&&Number(v)<current&&Number(meta.schema)===schema&&
   meta.path==="releases/v"+v+"/"&&present.has("v"+v)
 ).sort((a,b)=>Number(b[0])-Number(a[0]));
 for(const [v] of candidates){
   const url=root+"releases/v"+v+"/";
   try{const response=await fetch(url+"index.html",{method:"GET",cache:"no-store"});
     if(response.ok)return {version:v,url};
   }catch(_){}
 }
 throw Error("No verified release folder supports database schema "+schema);
}
async function fallbackToCompatibleRelease(schema){
 try{
   const release=await findCompatibleRelease(schema);
   if(confirm("Open release v"+release.version+" for database schema "+schema+"? Your database will not be changed.")){
     location.replace(release.url);return true;
   }
 }catch(error){alert("Your original database remains unchanged. Automatic fallback unavailable: "+error.message);}
 return false;
}
async function upgradeSchema(){return queued(async()=>{const snapshot=await journalSnapshot();if(!snapshot.bytes){schemaLabel("—");return null;}const old=await schemaVersion(snapshot.bytes);schemaLabel(old||1);if(old===SCHEMA)return snapshot.bytes;if(old!==3&&old!==4)throw Error("Unsupported database schema "+old);await ensureStorageWritable();
const popup=upgradeDialog(old);if(!await popup.consent){await fallbackToCompatibleRelease(old);return null;}try{const before=await inspect(snapshot.bytes);await popup.step(0);const SQL=await sql(),db=new SQL.Database(new Uint8Array(snapshot.bytes));let next;try{db.run("BEGIN");db.run("CREATE TABLE IF NOT EXISTS schema_upgrade_history (schema_version INTEGER PRIMARY KEY, previous_schema INTEGER, app_version INTEGER NOT NULL, js_version INTEGER NOT NULL, upgraded_at TEXT NOT NULL, database_id TEXT NOT NULL, previous_database_id TEXT, description TEXT NOT NULL, verification TEXT NOT NULL)");if(old===3){const id=db.exec("SELECT database_id FROM schema_upgrade_history WHERE schema_version=3")[0].values[0][0];db.run(SCHEMA4_SQL);refreshBudgetCache(db);db.run("INSERT INTO schema_upgrade_history VALUES (4,3,195,195,?,?,?,?,?)",[new Date().toISOString(),crypto.randomUUID(),id,"Persistent monthly budget calculations; provisional reconciliation","Integrity and source table comparison"]);}const id=db.exec("SELECT database_id FROM schema_upgrade_history WHERE schema_version=4")[0].values[0][0];db.run(SCHEMA5_SQL);db.run("INSERT INTO schema_upgrade_history VALUES (5,4,259,259,?,?,?,?,?)",[new Date().toISOString(),crypto.randomUUID(),id,"Transaction import IDs and configuration","Integrity and original-column comparison"]);db.run("PRAGMA user_version=5");db.run("COMMIT");next=db.export();}finally{db.close();}
await popup.step(1);const after=await inspect(next);await popup.step(2);if(JSON.stringify(before)!==JSON.stringify(after))throw Error("Upgrade changed record counts");
const a=new SQL.Database(new Uint8Array(snapshot.bytes)),b=new SQL.Database(next);try{for(const [name] of a.exec("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")[0].values){const quote=x=>'"'+x.replace(/"/g,'""')+'"';const cols=a.exec("PRAGMA table_info("+quote(name)+")")[0].values.map(r=>quote(r[1]));const q='SELECT '+cols.join(",")+' FROM '+quote(name);if(name==="schema_upgrade_history"){if(JSON.stringify(a.exec(q))!==JSON.stringify(b.exec(q+" WHERE schema_version<="+old)))throw Error("Upgrade changed prior history");continue;}if(JSON.stringify(a.exec(q))!==JSON.stringify(b.exec(q)))throw Error("Upgrade changed "+name);}}finally{a.close();b.close();}
await popup.step(3);await ensureStorageWritable(externalGeneration,{kind:"all",baseline:occToken(snapshot.bytes)});await persistJournal(snapshot,next,{revision:crypto.randomUUID(),undo:[],redo:[]},old);schemaLabel(SCHEMA);await popup.step(4);await popup.finish();return next;}catch(error){await popup.finish(error);await fallbackToCompatibleRelease(old);throw error;}});}

async function loadRecords(candidate,options={}){const local=candidate||await getFile();const ready=!candidate&&local&&await schemaVersion(local)===SCHEMA;const saved=candidate||(ready?local:await upgradeSchema());if(!saved)return null;if(ready)schemaLabel(SCHEMA);const SQL=await sql();const db=new SQL.Database(new Uint8Array(saved));try{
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
 accounts:accounts.map(a=>({_occ:occToken(saved),id:a.id,name:a.name,note:a.note||"",type:(a.type||"other").toLowerCase(),onBudget:!!a.onBudget,closed:closedIds.has(a.id)||!!a.legacyHidden,balance:Math.round((Number(byBalance.get(a.id))||0)*100)/100,rawBalance:Number(byBalance.get(a.id))||0})),
 transactions:[]};
}

const splits=new Map();
const splitTransferRows=rows("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_split_transfers'").length?rows("SELECT split_id,counterpart_id,target_account_id FROM mfp_split_transfers"):[];const splitTransferMap=new Map(splitTransferRows.map(r=>[r.split_id,r]));const splitCounterparts=new Set(splitTransferRows.map(r=>r.counterpart_id));const splitCounterpartParents=new Map();if(splitTransferRows.length){const parents=new Map(rows("SELECT entity_id,parent_transaction_id FROM transaction_splits").map(r=>[r.entity_id,r.parent_transaction_id]));for(const link of splitTransferRows){const parent=parents.get(link.split_id);if(parent)splitCounterpartParents.set(link.counterpart_id,parent);}}
for(const r of rows("SELECT entity_id,parent_transaction_id,category_id,amount_milliunits FROM transaction_splits")){if(!splits.has(r.parent_transaction_id))splits.set(r.parent_transaction_id,[]);splits.get(r.parent_transaction_id).push({category:categories.get(r.category_id)||"",amount:r.amount_milliunits,...(splitTransferMap.has(r.entity_id)?{type:"transfer",transferTo:byAccount.get(splitTransferMap.get(r.entity_id).target_account_id),counterpartId:splitTransferMap.get(r.entity_id).counterpart_id}:{})});}
const invalidCategories=new Map(rows("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_invalid_categories'").length?rows("SELECT transaction_id,label FROM mfp_invalid_categories").map(r=>[r.transaction_id,r.label]):[]);
const transactions=rows("SELECT entity_id AS id,account_id,category_id,payee_id,amount_milliunits,txn_date,cleared,accepted,target_account_id,transfer_transaction_id FROM transactions WHERE COALESCE(deleted,0)=0").filter(r=>byAccount.has(r.account_id)).map(r=>({splitCounterpart:splitCounterparts.has(r.id),splitParentId:splitCounterpartParents.get(r.id)||null,id:r.id,account:byAccount.get(r.account_id),date:r.txn_date,payee:payees.get(r.payee_id)||"",category:window.TransactionLookups.incomeCategory(invalidCategories.get(r.id)||categories.get(r.category_id)||r.category_id)||invalidCategories.get(r.id)||categories.get(r.category_id)||"",amount:r.amount_milliunits,approved:r.accepted===1,cleared:/^(cleared|reconciled)$/i.test(r.cleared||""),reconciled:/reconciled/i.test(r.cleared||""),transferId:r.transfer_transaction_id,transferTo:byAccount.get(r.target_account_id)||null,type:r.target_account_id?"transfer":undefined,splits:splits.get(r.id)||undefined}));
return {payeeNames:[...new Set(payees.values())].filter(Boolean),categoryNames:[...new Set(categories.values())],visibleCategoryNames:[...categoryVisible],accounts:accounts.map(a=>({id:a.id,name:a.name,note:a.note||"",type:(a.type||"other").toLowerCase(),onBudget:!!a.onBudget,closed:closedIds.has(a.id)||!!a.legacyHidden,balance:Math.round((Number(byBalance.get(a.id))||0)*100)/100,rawBalance:Number(byBalance.get(a.id))||0})),transactions};
}finally{db.close();}}
// Read-only bounded query foundation; existing screens remain on legacy loader until migrated.
// Reuse one read-only SQL.js connection across blocks. Close it before any database
// replacement or mutation notification; never write through this connection.
let blockReader=null,blockReaderPending=null;
function closeBlockReader(){if(blockReader){blockReader.close();blockReader=null;}blockReaderPending=null;}
async function getBlockReader(){
 if(blockReader)return blockReader;
 if(!blockReaderPending)blockReaderPending=(async()=>{const saved=await getFile();if(!saved)return null;const SQL=await sql();const db=new SQL.Database(new Uint8Array(saved));readerImages.set(db,occToken(saved));blockReader=db;return db;})().finally(()=>{blockReaderPending=null;});
 return blockReaderPending;
}
window.addEventListener("mfp-database-installed",closeBlockReader);
document.addEventListener("visibilitychange",()=>{if(document.hidden)closeBlockReader();});
async function queryTransactionBlock(options={}){
 const started=performance.now(),db=await getBlockReader();if(!db)return {rows:[],total:0};
 {
 const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const where=["COALESCE(t.deleted,0)=0","COALESCE(a.deleted,0)=0"],args=[];
 if(options.accountId!=null){where.push("t.account_id=?");args.push(options.accountId);}
 if(options.month&&options.month!=="all"){if(!/^\d{4}-\d{2}$/.test(options.month))throw Error("Invalid month");where.push("substr(t.txn_date,1,7)=?");args.push(options.month);}
 if(options.id!=null){where.push("t.entity_id=?");args.push(options.id);}
 const orders={"date-asc":"t.txn_date ASC","date-desc":"t.txn_date DESC","amount-asc":"t.amount_milliunits ASC","amount-desc":"t.amount_milliunits DESC","payee-asc":"p.name COLLATE NOCASE ASC","payee-desc":"p.name COLLATE NOCASE DESC"};
 const order=orders[options.sort]||orders["date-desc"];
 const from=" FROM transactions t JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN payees p ON p.entity_id=t.payee_id WHERE "+where.join(" AND ");
 const total=q("SELECT COUNT(*) AS n"+from,args)[0].n;
 const limit=Math.max(1,Math.min(100,Math.trunc(Number(options.limit)||100))),offset=Math.max(0,Math.trunc(Number(options.offset)||0));
 const rows=q("SELECT t.entity_id AS id,t.account_id,t.category_id,t.txn_date,t.amount_milliunits,t.cleared,t.accepted,t.target_account_id,t.transfer_transaction_id,a.name AS account,p.name AS payee"+from+" ORDER BY "+order+",t.entity_id LIMIT ? OFFSET ?",[...args,limit,offset]);
 window.MFPMemoryDiagnostics?.record("SQLite block",{rows:rows.length,total,offset,ms:Math.round(performance.now()-started)});
 return {rows,total};
 }
}

// The same definition is used by the budget warning and transaction filter.
function invalidBudgetLineCondition(alias="l"){
 return `(${alias}.category_id IS NULL OR ${alias}.category_id='Category/__Split__' OR (${alias}.category_id NOT IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__') AND NOT EXISTS(SELECT 1 FROM categories ic WHERE ic.entity_id=${alias}.category_id AND COALESCE(ic.deleted,0)=0)))`;
}
function readInvalidBudgetActivity(db,months){
 if(!months.length)return new Map();
 const end=months.slice().sort().at(-1)+"-01";
 const st=db.prepare("SELECT l.month,SUM(l.cents) activity,COUNT(DISTINCT l.transaction_id) count FROM mfp_budget_lines l WHERE l.month IS NOT NULL AND l.month<=? AND "+invalidBudgetLineCondition()+" GROUP BY l.month ORDER BY l.month");
 const data=[];try{st.bind([end]);while(st.step())data.push(st.getAsObject());}finally{st.free();}
 return new Map(months.map(m=>{const key=m+"-01",r=data.find(x=>x.month===key),beginning=data.reduce((sum,x)=>sum+(x.month<key?Number(x.activity)||0:0),0),activity=Number(r?.activity)||0;return [m,{beginning,budgeted:0,activity,ending:beginning+activity,count:Number(r?.count)||0}];}));
}

async function queryGridBlock(options={}){
 const db=await getBlockReader();if(!db)return {rows:[],total:0};
 const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const tables=new Set(q("SELECT name FROM sqlite_master WHERE type='table'").map(x=>x.name));
 const where=["COALESCE(t.deleted,0)=0","COALESCE(a.deleted,0)=0"],args=[];
 if(options.accountId!=null){where.push("t.account_id=?");args.push(options.accountId);}
 if(options.accountIds?.length){where.push("t.account_id IN ("+options.accountIds.map(()=>"?").join(",")+")");args.push(...options.accountIds);}
 if(options.month&&options.month!=="all"){where.push("substr(t.txn_date,1,7)=?");args.push(options.month);}
 if(options.id!=null){where.push("t.entity_id=?");args.push(options.id);}
 if(options.search){where.push("(LOWER(COALESCE(p.name,'')) LIKE ? OR LOWER(COALESCE(a.name,'')) LIKE ? OR LOWER(COALESCE(c.name,'')) LIKE ? OR LOWER(CASE t.category_id WHEN 'Category/__ImmediateIncome__' THEN 'Income Available This Month' WHEN 'Category/__DeferredIncome__' THEN 'Income Available Next Month' ELSE '' END) LIKE ?)");const v="%"+String(options.search).toLowerCase()+"%";args.push(v,v,v,v);}
 if(options.category&&options.category!=="all"&&options.category!=="__invalid_categories__"){const incomeCode=window.TransactionLookups.incomeCode(options.category);if(incomeCode){where.push("t.category_id=?");args.push(incomeCode);}else{where.push("(CASE WHEN cg.name IS NOT NULL AND cg.name<>c.name THEN cg.name || ' → ' || c.name ELSE c.name END)=?");args.push(options.category);}}
 if(options.category==="__invalid_categories__")where.push("EXISTS(SELECT 1 FROM mfp_budget_lines l WHERE l.transaction_id=t.entity_id AND "+invalidBudgetLineCondition()+")");
 if(options.approval==="approved")where.push("COALESCE(t.accepted,0)=1");
 if(options.approval==="unapproved")where.push("COALESCE(t.accepted,0)<>1");
 if(options.status&&options.status!=="all"){
 const cleared="LOWER(CAST(COALESCE(t.cleared,'') AS TEXT))";
 if(options.status==="uncleared")where.push(cleared+" NOT IN ('cleared','reconciled')");
 if(options.status==="cleared")where.push(cleared+"='cleared'");
 if(options.status==="reconciled")where.push(cleared+"='reconciled'");
 if(options.status==="cleared-or-reconciled")where.push(cleared+" IN ('cleared','reconciled')");
 }
 const order=({"date-asc":"t.txn_date ASC","date-desc":"t.txn_date DESC","amount-asc":"t.amount_milliunits ASC","amount-desc":"t.amount_milliunits DESC","payee-asc":"p.name COLLATE NOCASE ASC","payee-desc":"p.name COLLATE NOCASE DESC"})[options.sort]||"t.txn_date DESC";
 const from=" FROM transactions t JOIN accounts a ON a.entity_id=t.account_id LEFT JOIN payees p ON p.entity_id=t.payee_id LEFT JOIN categories c ON c.entity_id=t.category_id LEFT JOIN category_groups cg ON cg.entity_id=c.group_id WHERE "+where.join(" AND ");
 const total=q("SELECT COUNT(*) AS n"+from,args)[0]?.n||0;
 if(options.idsOnly)return {_occ:readerImages.get(db),ids:q("SELECT t.entity_id AS id"+from+" ORDER BY "+order+",t.entity_id",args).map(x=>String(x.id)),total};
 const limit=Math.max(1,Math.min(100,Number(options.limit)||100)),offset=Math.max(0,Number(options.offset)||0);
 const notesTable=tables.has("mfp_transaction_notes");
 const raw=q("SELECT t.entity_id AS id,t.account_id,t.category_id,t.txn_date AS date,t.amount_milliunits AS amount,t.cleared,t.accepted,t.target_account_id,t.transfer_transaction_id AS transferId,a.name AS account,a.on_budget AS onBudget,p.name AS payee,"+(notesTable?"(SELECT n.notes FROM mfp_transaction_notes n WHERE n.transaction_id=t.entity_id)":"NULL")+" AS notes,c.name AS category,CASE WHEN cg.name IS NOT NULL AND cg.name<>c.name THEN cg.name || ' → ' || c.name ELSE c.name END AS fullCategory"+from+" ORDER BY "+order+",t.entity_id LIMIT ? OFFSET ?",[...args,limit,offset]);
 const accountNames=new Map(q("SELECT entity_id,name FROM accounts").map(x=>[x.entity_id,x.name]));
 const ids=raw.map(x=>x.id),splitMap=new Map();
 if(ids.length&&tables.has("transaction_splits")){
 const splits=q("SELECT entity_id,parent_transaction_id,category_id,amount_milliunits FROM transaction_splits WHERE parent_transaction_id IN ("+ids.map(()=>"?").join(",")+")",ids);
 const categoryNames=new Map(q("SELECT c.entity_id,CASE WHEN g.name IS NOT NULL AND g.name<>c.name THEN g.name || ' → ' || c.name ELSE c.name END AS name FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id").map(x=>[x.entity_id,x.name]));
 const links=tables.has("mfp_split_transfers")?new Map(q("SELECT split_id,counterpart_id,target_account_id FROM mfp_split_transfers").map(x=>[x.split_id,x])):new Map();
 for(const x of splits){if(!splitMap.has(x.parent_transaction_id))splitMap.set(x.parent_transaction_id,[]);const link=links.get(x.entity_id);splitMap.get(x.parent_transaction_id).push({category:window.TransactionLookups.incomeCategory(x.category_id)||categoryNames.get(x.category_id)||"",amount:Number(x.amount_milliunits)||0,...(link?{type:"transfer",transferTo:accountNames.get(link.target_account_id),counterpartId:link.counterpart_id}:{})});}
 }
 const invalid=tables.has("mfp_invalid_categories")&&ids.length?new Map(q("SELECT transaction_id,label FROM mfp_invalid_categories WHERE transaction_id IN ("+ids.map(()=>"?").join(",")+")",ids).map(x=>[x.transaction_id,x.label])):new Map();
 const counterpartParents=tables.has("mfp_split_transfers")&&ids.length?new Map(q("SELECT m.counterpart_id AS id,s.parent_transaction_id AS parentId FROM mfp_split_transfers m JOIN transaction_splits s ON s.entity_id=m.split_id WHERE m.counterpart_id IN ("+ids.map(()=>"?").join(",")+")",ids).map(x=>[String(x.id),x.parentId])):new Map();
 const rows=raw.map(x=>({_occ:readerImages.get(db),splitCounterpart:counterpartParents.has(String(x.id)),splitParentId:counterpartParents.get(String(x.id))||null,id:x.id,account_id:x.account_id,account:x.account,date:x.date,notes:x.notes||"",payee:x.payee||"",category:invalid.get(x.id)||window.TransactionLookups.incomeCategory(x.category_id)||x.fullCategory||"",amount:Number(x.amount)||0,approved:Number(x.accepted)===1,cleared:/^(cleared|reconciled)$/i.test(String(x.cleared||"")),reconciled:/reconciled/i.test(String(x.cleared||"")),transferId:x.transferId,transferTo:accountNames.get(x.target_account_id)||null,type:x.target_account_id?"transfer":undefined,splits:splitMap.get(x.id)||undefined}));
 return {rows,total,_occ:readerImages.get(db)};
}
// Resolve linked transfers without relying on the full transaction array.
async function locateTransaction(id,options={}){
 if(id==null)throw Error("A transaction ID is required.");
 const saved=await getFile();if(!saved)return null;
 const SQL=await sql(),db=new SQL.Database(new Uint8Array(saved));
 try{
 const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const result=[];while(st.step())result.push(st.getAsObject());return result;}finally{st.free();}};
 const rows=q("SELECT t.entity_id AS id,t.account_id,a.name AS account,t.txn_date AS date,t.amount_milliunits AS amount,t.transfer_transaction_id AS transferId,t.target_account_id AS targetAccountId FROM transactions t JOIN accounts a ON a.entity_id=t.account_id WHERE t.entity_id=? AND COALESCE(t.deleted,0)=0 AND COALESCE(a.deleted,0)=0",[id]);
 if(!rows.length)return null;
 const row=rows[0];
 const sort=options.sort||"date-asc",asc=!sort.endsWith("-desc");
 const parts=sort.split("-"),field=parts[0];
 const col={date:"t.txn_date",amount:"t.amount_milliunits",payee:"COALESCE(p.name,'')"}[field]||"t.txn_date";
 const joined=field==="payee"?" LEFT JOIN payees p ON p.entity_id=t.payee_id":"";
 const current=q("SELECT "+col+" AS v FROM transactions t"+joined+" WHERE t.entity_id=?",[id])[0].v;
 const month=options.month&&options.month!=="all"?options.month:null;
 const args=[row.account_id,...(month?[month]:[]),current,current,id];
 const before="SELECT COUNT(*) AS n FROM transactions t"+joined+" WHERE t.account_id=? AND COALESCE(t.deleted,0)=0"+(month?" AND substr(t.txn_date,1,7)=?":"")+" AND ("+col+(asc?" < ? OR (":" > ? OR (")+col+" = ? AND t.entity_id < ?))";
 row.index=q(before,args)[0].n;
 return row;
 }finally{db.close();}
}
function ordinaryTransaction(next,old,remove=false,baseline=null){if(remove)return deleteSelectedTransactions([old.id],old._occ||baseline);return commitWorkingCopy(db=>{
const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
const cols=t=>q("PRAGMA table_info("+t+")");
const insert=(t,d)=>{const keys=Object.keys(d).filter(k=>cols(t).some(c=>c.name===k));db.run("INSERT INTO "+t+" ("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")",keys.map(k=>d[k]));};
const id=t=>/INT/i.test(cols(t).find(c=>c.name==="entity_id")?.type||"")?q("SELECT COALESCE(MAX(entity_id),0)+1 AS id FROM "+t)[0].id:crypto.randomUUID();
const isClosed=accountId=>q("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_closed_accounts'").length&&q("SELECT 1 FROM mfp_closed_accounts WHERE account_id=?",[accountId]).length;
if(next&&!remove){const source=q("SELECT entity_id FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[next.account])[0];if(source&&isClosed(source.entity_id))throw Error("Reopen this account before adding or editing transactions.");for(const destination of [next.transferTo,...(next.splits||[]).map(x=>x.transferTo)].filter(Boolean)){const target=q("SELECT entity_id FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[destination])[0];if(target&&isClosed(target.entity_id))throw Error("Reopen the destination account before transferring to it.");}}
const row=old?q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[old.id])[0]:null;
const saveNotes=transactionId=>{db.run("CREATE TABLE IF NOT EXISTS mfp_transaction_notes (transaction_id TEXT PRIMARY KEY,notes TEXT NOT NULL DEFAULT '')");db.run("INSERT OR REPLACE INTO mfp_transaction_notes(transaction_id,notes) VALUES (?,?)",[String(transactionId),String(next?.notes??"")]);};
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
 saveNotes(parent);if(q("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");return;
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
const x=row?.entity_id||id("transactions"),y=linked?.entity_id||id("transactions");
const amount=Math.round(next.amount*100)/100;
const write=(key,d,existing)=>{if(existing){const keys=Object.keys(d);db.run("UPDATE transactions SET "+keys.map(k=>k+"=?").join(",")+" WHERE entity_id=?",[...keys.map(k=>d[k]),key]);}else insert("transactions",{...d,entity_id:key,deleted:0});};
write(x,{account_id:a.entity_id,target_account_id:b.entity_id,transfer_transaction_id:y,payee_id:transferPayee,category_id:crossesBudget&&budgetAccount.entity_id===a.entity_id?categoryId:null,amount_milliunits:amount,txn_date:next.date,cleared:row&&/reconciled/i.test(row.cleared||"")?row.cleared:next.cleared?"Cleared":"Uncleared",accepted:Number(next.approved)},row);
write(y,{account_id:b.entity_id,target_account_id:a.entity_id,transfer_transaction_id:x,payee_id:transferPayee,category_id:crossesBudget&&budgetAccount.entity_id===b.entity_id?categoryId:null,amount_milliunits:-amount,txn_date:linked&&row.txn_date===next.date?linked.txn_date:next.date,cleared:linked?.cleared||"Uncleared",accepted:linked?.accepted??Number(next.approved)},linked);
const pair=q("SELECT * FROM transactions WHERE entity_id IN (?,?)",[x,y]);if(pair.length!==2||pair.some(t=>!pair.some(u=>u.entity_id===t.transfer_transaction_id&&u.transfer_transaction_id===t.entity_id&&u.account_id===t.target_account_id&&u.amount_milliunits===-t.amount_milliunits)))throw Error("Transfer validation failed.");
saveNotes(x);if(q("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");return;
}
if(linked)throw Error("Converting a transfer to an ordinary transaction is not enabled yet.");
if(next.type==="transfer"||next.transferTo||next.splits?.length)throw Error("Transfers and splits are not enabled yet.");
const acct=q("SELECT * FROM accounts WHERE name=? AND COALESCE(deleted,0)=0",[next.account])[0];if(!acct)throw Error("Account not found.");
if(!Number.isFinite(next.amount)||!next.payee.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(next.date))throw Error("Invalid transaction.");
if(q("SELECT 1 FROM accounts WHERE lower(name)=lower(?)",[next.payee]).length)throw Error("Transfers are not enabled yet.");
let p=q("SELECT * FROM payees WHERE lower(name)=lower(?)",[next.payee]).find(p=>!p.deleted);if(!p){p={entity_id:id("payees"),name:next.payee,deleted:0,hidden:0};insert("payees",p);}
let category=null,invalidLabel=null;const incomeCode=window.TransactionLookups.incomeCode(next.category);if(incomeCode){category=incomeCode;}else if(next.category){const cats=q("SELECT * FROM categories");const table=["category_groups","master_categories","category_group"].find(t=>q("SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]).length);const groups=table?q("SELECT * FROM "+table):[];const names=new Map([...cats,...groups].map(c=>[c.entity_id??c.id,c.name]));const matches=cats.filter(c=>{const parent=c.parent_category_id??c.parent_id??c.master_category_id??c.category_group_id??c.group_id;const g=c.group_name??c.master_category_name??c.category_group_name??names.get(parent)??"";const label=g&&g!==c.name?g+" → "+c.name:c.name;const income=window.TransactionLookups.incomeCategory(next.category);return (label===next.category||(income&&window.TransactionLookups.incomeCategory(label)===income))&&!c.deleted;});if(matches.length!==1)invalidLabel=next.category;else category=matches[0].entity_id??matches[0].id;}
const status=q("SELECT DISTINCT cleared FROM transactions").map(r=>r.cleared).find(v=>String(v).toLowerCase()===(next.cleared?"cleared":"uncleared"));if(status===undefined)throw Error("Unrecognized clearing status.");
const d={account_id:acct.entity_id,payee_id:p.entity_id,category_id:category,amount_milliunits:Math.round(next.amount*100)/100,txn_date:next.date,cleared:row&&/reconciled/i.test(row.cleared||"")?row.cleared:status,accepted:Number(next.approved)};
const txId=row?old.id:id("transactions");if(row){const keys=Object.keys(d);db.run("UPDATE transactions SET "+keys.map(k=>k+"=?").join(",")+" WHERE entity_id=?",[...keys.map(k=>d[k]),old.id]);}else insert("transactions",{...d,entity_id:txId,deleted:0,target_account_id:null});
if(invalidLabel){db.run("CREATE TABLE IF NOT EXISTS mfp_invalid_categories (transaction_id PRIMARY KEY,label TEXT NOT NULL)");db.run("INSERT OR REPLACE INTO mfp_invalid_categories VALUES (?,?)",[txId,invalidLabel]);}else if(q("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_invalid_categories'").length)db.run("DELETE FROM mfp_invalid_categories WHERE transaction_id=?",[txId]);
saveNotes(txId);if(q("PRAGMA foreign_key_check").length)throw Error("Foreign key validation failed.");
},(remove?"Delete transaction: ":old?"Edit transaction: ":"Add transaction: ")+(next?.payee||old?.payee||""),context(),null,false,{kind:"transaction",baseline:old?old._occ:baseline,ids:old?[old.id]:[],accountNames:[next?.account,next?.transferTo,...(next?.splits||[]).map(s=>s.transferTo)].filter(Boolean),categoryNames:[next?.category,next?.transferCategory,...(next?.splits||[]).map(s=>s.category)].filter(Boolean)});}
function changeSelectedTransactionCategory(ids,category,baseline){
 if(!Array.isArray(ids)||!ids.length)throw Error("Select transactions first.");
 return commitWorkingCopy(db=>{
 const q=(sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const cats=q("SELECT c.entity_id,c.name,g.name AS groupName FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE COALESCE(c.deleted,0)=0");
 const matches=cats.filter(c=>(c.groupName&&c.groupName!==c.name?c.groupName+" → "+c.name:c.name)===category);
 if(matches.length!==1)throw Error("Select an existing full category and subcategory.");
 for(const id of new Set(ids)){
  const t=q("SELECT * FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0",[id])[0];
  if(!t)throw Error("Transaction not found: "+id);
  if(t.target_account_id||t.transfer_transaction_id)throw Error("Transfer categories cannot be changed.");
  if(q("SELECT 1 FROM transaction_splits WHERE parent_transaction_id=?",[id]).length)throw Error("Split categories must be edited in the transaction editor.");
  db.run("UPDATE transactions SET category_id=? WHERE entity_id=?",[matches[0].entity_id,id]);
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
function setSelectedTransactionStatus(ids,field,value,baseline){
 if(!Array.isArray(ids)||!ids.length)throw Error("Select at least one transaction.");
 const bank={uncleared:"Uncleared",cleared:"Cleared",reconciled:"Reconciled"};
 if(!((field==="bank"&&Object.hasOwn(bank,value))||(field==="approval"&&["approved","unapproved"].includes(value))))throw Error("Invalid status.");
 return commitWorkingCopy(db=>{const q=db.prepare("SELECT entity_id FROM transactions WHERE entity_id=? AND COALESCE(deleted,0)=0");try{for(const id of new Set(ids)){q.bind([id]);if(!q.step())throw Error("Selected transaction no longer exists: "+id);q.reset();if(field==="bank")db.run("UPDATE transactions SET cleared=? WHERE entity_id=?",[bank[value],id]);else db.run("UPDATE transactions SET accepted=? WHERE entity_id=?",[Number(value==="approved"),id]);}}finally{q.free();}}, "Set "+ids.length+" transaction(s) "+value,context(),null,false,{kind:"transaction",baseline,ids});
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
async function repairOrphanSplitTransfers(){const bytes=await getFile();if(!bytes)return;const SQL=await sql(),db=new SQL.Database(new Uint8Array(bytes));const query="SELECT m.counterpart_id FROM mfp_split_transfers m JOIN transaction_splits s ON s.entity_id=m.split_id JOIN transactions p ON p.entity_id=s.parent_transaction_id JOIN transactions t ON t.entity_id=m.counterpart_id WHERE COALESCE(p.deleted,0)=1 AND COALESCE(t.deleted,0)=0 AND t.account_id=m.target_account_id AND t.target_account_id=p.account_id AND ROUND((t.amount_milliunits+s.amount_milliunits)*100)=0 AND lower(COALESCE(t.cleared,'')) NOT LIKE '%reconciled%'";let ids=[];try{if(db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='mfp_split_transfers'").length)ids=db.exec(query)[0]?.values.flat()||[];}finally{db.close();}if(!ids.length){alert("No matching orphaned split transfers found.");return;}if(!confirm("Repair "+ids.length+" orphaned receiving split transfer(s) whose original transaction was deleted? This can be undone."))return;await commitWorkingCopy(db=>{const current=db.exec(query)[0]?.values.flat()||[];if(JSON.stringify(current.sort())!==JSON.stringify(ids.sort()))throw Error("Repair candidates changed; retry.");for(const id of ids)db.run("UPDATE transactions SET deleted=1 WHERE entity_id=?",[id]);},"Repair orphaned split transfers",null,null,false,{kind:"transaction",baseline:occToken(bytes),ids});alert("Repaired "+ids.length+" orphaned split transfer(s).");}
async function getTransactionForEdit(id){
 const found=await queryGridBlock({id,limit:1});const row=found.rows[0];if(!row)throw Error("Transaction no longer exists.");
 if(row.splitCounterpart&&row.splitParentId){const parent=await queryGridBlock({id:row.splitParentId,limit:1});if(!parent.rows.length)throw Error("Original split transaction no longer exists.");return parent.rows[0];}
 return row;
}
function saveAccount(account,values,baseline){return commitWorkingCopy(db=>{const name=values.name.trim();if(!name)throw Error("Account name is required");const query=(sql,args)=>{const st=db.prepare(sql);try{st.bind(args);const rows=[];while(st.step())rows.push(st.getAsObject());return rows;}finally{st.free();}};if(query("SELECT entity_id FROM accounts WHERE lower(name)=lower(?) AND COALESCE(deleted,0)=0",[name]).some(r=>r.entity_id!==account?.id))throw Error("Another account already has that name.");let noteColumn=["note","notes","memo"].find(n=>query("PRAGMA table_info(accounts)",[]).some(c=>c.name===n));if(!noteColumn){db.run("ALTER TABLE accounts ADD COLUMN note TEXT");noteColumn="note";}if(account){const current=query("SELECT * FROM accounts WHERE entity_id=? AND COALESCE(deleted,0)=0",[account.id])[0];if(!current)throw Error("Account no longer exists");
db.run("CREATE TABLE IF NOT EXISTS mfp_closed_accounts (account_id TEXT PRIMARY KEY)");
const wasClosed=query("SELECT 1 FROM mfp_closed_accounts WHERE account_id=?",[account.id]).length>0||!!current.hidden;
if(values.closed&&!wasClosed){const balance=query("SELECT COALESCE(SUM(amount_milliunits),0) AS balance FROM transactions WHERE account_id=? AND COALESCE(deleted,0)=0",[account.id])[0].balance;if(Math.round(Number(balance)*100)!==0)throw Error("An account can only be closed when its balance is exactly $0.00.");db.run("INSERT INTO mfp_closed_accounts(account_id) VALUES (?)",[account.id]);}
if(!values.closed&&wasClosed){db.run("DELETE FROM mfp_closed_accounts WHERE account_id=?",[account.id]);db.run("UPDATE accounts SET hidden=0 WHERE entity_id=?",[account.id]);}if((!!current.on_budget!==values.onBudget||String(current.account_type||"other").toLowerCase()!==values.type)&&query("SELECT 1 FROM transactions WHERE COALESCE(deleted,0)=0 AND (account_id=? OR target_account_id=?) LIMIT 1",[account.id,account.id]).length)throw Error("Account type and budget status cannot be changed for an account with transactions.");db.run("UPDATE accounts SET name=?,account_type=?,on_budget=? WHERE entity_id=?",[name,String(current.account_type||"other").toLowerCase()===values.type?current.account_type:values.type,Number(values.onBudget),account.id]);db.run("UPDATE accounts SET "+noteColumn+"=? WHERE entity_id=?",[values.note||"",account.id]);}else{if(values.closed)throw Error("Create the account first, then close it.");if(values.balance!==0)throw Error("Use a zero beginning balance for now; opening balance transactions will be enabled with transaction maintenance.");const columns=query("PRAGMA table_info(accounts)",[]);const idColumn=columns.find(c=>c.name==="entity_id");const id=/INT/i.test(idColumn?.type||"")?query("SELECT COALESCE(MAX(entity_id),0)+1 AS id FROM accounts",[])[0].id:crypto.randomUUID();const data={entity_id:id,name,account_type:values.type,on_budget:Number(values.onBudget),deleted:0,hidden:0,[noteColumn]:values.note||""};const keys=Object.keys(data).filter(k=>columns.some(c=>c.name===k));db.run("INSERT INTO accounts ("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")",keys.map(k=>data[k]));}const check=query("PRAGMA foreign_key_check",[]);if(check.length)throw Error("Foreign key validation failed; no changes saved.");},account?"Edit account: "+account.name:"Add account: "+values.name,{...context(),screen:"Accounts"},null,false,{kind:"account",baseline:account?account._occ:baseline,ids:account?[account.id]:[],name:values.name});}
async function loadCategoryCatalog(){
 const bytes=await getFile();if(!bytes)return null;
 const SQL=await sql(),db=new SQL.Database(new Uint8Array(bytes));
 try{
  const read=(statement,args=[])=>{const st=db.prepare(statement),out=[];try{st.bind(args);while(st.step())out.push(st.getAsObject());}finally{st.free();}return out;};
  const tables=new Set(read("SELECT name FROM sqlite_master WHERE type='table'").map(r=>r.name));
  const groupsTable=["category_groups","master_categories","category_group"].find(t=>tables.has(t));
  const groups=groupsTable?read('SELECT * FROM "'+groupsTable+'"').filter(g=>!Number(g.deleted||0)).map((g,i)=>({id:String(g.entity_id??g.id),name:String(g.name||""),hidden:!!Number(g.hidden||0)||String(g.entity_id??g.id)==="MasterCategory/__Hidden__",position:i})):[];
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
    return {id,name:String(r.name||""),group,groupId,hidden,ownHidden:!!Number(r.hidden||0),transactionCount:counts.get(id)||0,position:index};
  });
  const order=tables.has("mfp_category_order")?new Map(read("SELECT entity_id,position FROM mfp_category_order").map(r=>[String(r.entity_id),Number(r.position)])):new Map();
  const income=x=>/^(income|inflow)/i.test(x.name||"");
  groups.sort((a,b)=>Number(!income(a))-Number(!income(b))||(order.get(a.id)??a.position)-(order.get(b.id)??b.position));
  categories.sort((a,b)=>(order.get(a.id)??a.position)-(order.get(b.id)??b.position));
  return {groups,categories,_occ:occToken(bytes)};
 }finally{db.close();}
}
async function loadBudgetWindow(months){
 const bytes=await getFile();if(!bytes)return {monthMaps:months.map(()=>new Map()),summaries:new Map()};
 const SQL=await sql(),db=new SQL.Database(new Uint8Array(bytes));
 try{
 
 const read=(q,args)=>{const st=db.prepare(q),out=[];try{st.bind(args);while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const args=months.map(m=>m+"-01"),marks=args.map(()=>"?").join(",");
 const maps=new Map(months.map(m=>[m,new Map()]));
 for(const row of read("SELECT month,category_id,beginning,budgeted,activity,ending,handling FROM mfp_monthly_balances WHERE month IN ("+marks+")",args))maps.get(row.month.slice(0,7)).set(String(row.category_id),row);
 const summaries=new Map(read("SELECT * FROM mfp_monthly_summary WHERE month IN ("+marks+")",args).map(row=>[row.month.slice(0,7),row]));
 return {monthMaps:months.map(m=>maps.get(m)),summaries,invalidActivity:readInvalidBudgetActivity(db,months),_occ:occToken(bytes)};
 }finally{db.close();}
}
async function loadBudgetMonth(month){
 if(!/^\d{4}-\d{2}$/.test(month))throw Error("Invalid budget month");
 const bytes=await getFile();if(!bytes)return null;
 const SQL=await sql(),db=new SQL.Database(new Uint8Array(bytes));
 try{
  const query=(q,a=[])=>{const st=db.prepare(q),out=[];try{st.bind(a);while(st.step())out.push(st.getAsObject());}finally{st.free();}return out;};
  const rows=query("SELECT category_id,beginning,budgeted,activity,ending FROM mfp_monthly_balances WHERE month=?",[month+"-01"]);
  return new Map(rows.map(r=>[String(r.category_id),r]));
 }finally{db.close();}
}
async function loadBudgetSummary(months){
 const bytes=await getFile();if(!bytes)return new Map();
 const SQL=await sql(),db=new SQL.Database(new Uint8Array(bytes));
 try{const st=db.prepare("SELECT month,carryover,immediate,deferred_released,budgeted,previous_overspending,available FROM mfp_monthly_summary WHERE month IN ("+months.map(()=>"?").join(",")+")");try{st.bind(months.map(m=>m+"-01"));const out=new Map();while(st.step()){const x=st.getAsObject();out.set(String(x.month).slice(0,7),x);}return out;}finally{st.free();}}finally{db.close();}
}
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
let budgetWorker=null,budgetWorkerId=0;const budgetWorkerPending=new Map();
function budgetWorkerRequest(request,scope){return guardedWrite(async()=>{if(storageMode==="browser"){const result=await budgetWorkerRequestInternal(request);closeBlockReader();scheduleStorageSync();return result;}const snapshot=await journalSnapshot();const prepared=await budgetWorkerRequestInternal({...request,prepareOnly:true});if(!prepared?.prepared)throw Error("Budget worker did not return a validated working copy.");if(prepared.next){if(prepared.revision!==snapshot.journal.revision)throw conflict("The budget changed while preparing the edit.");await inspect(prepared.next);await persistJournal(snapshot,prepared.next,{revision:crypto.randomUUID(),undo:[...snapshot.journal.undo,prepared.entry].slice(-LIMIT),redo:[]});}closeBlockReader();return prepared.result;},scope);}
function budgetWorkerRequestInternal(request){
 if(!budgetWorker){budgetWorker=new Worker("js/budget-worker.js?v=20261204-273");budgetWorker.onmessage=e=>{const {id,result,error}=e.data,p=budgetWorkerPending.get(id);if(!p)return;budgetWorkerPending.delete(id);error?p.reject(Error(error)):p.resolve(result);};budgetWorker.onerror=e=>{for(const p of budgetWorkerPending.values())p.reject(Error("Budget worker failed: "+e.message));budgetWorkerPending.clear();budgetWorker.terminate();budgetWorker=null;};}
 return new Promise((resolve,reject)=>{const id=++budgetWorkerId;budgetWorkerPending.set(id,{resolve,reject});budgetWorker.postMessage({id,request:{...request,context:context()}});});
}
function budgetWorkerSave(month,categoryId,amount,months,scope){return budgetWorkerRequest({month,categoryId,amount,months},scope);}
async function copyBudgetForward(month,baseline){
 const [y,m]=month.split("-").map(Number),next=new Date(Date.UTC(y,m,1)).toISOString().slice(0,7);
 const result=await budgetWorkerRequest({operation:"copyForward",month},{kind:"copy",baseline,months:[month,next]});
 if(result.copied)window.dispatchEvent(new Event("mfp-undo-changed"));
 return result;
}
async function saveBudgetAssignment(month,categoryId,amount,months=[month],baseline,expected,handling){
 if(!/^\d{4}-\d{2}$/.test(month)||!Number.isFinite(amount))throw Error("Invalid budget assignment");
 // Daily backups are scheduled on app open, not on each budget keystroke.
 const result=await budgetWorkerSave(month,categoryId,amount,months,{kind:"budget",baseline,month,categoryId,expected,handling});
 window.dispatchEvent(new Event("mfp-undo-changed"));
 return result;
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
async function saveOverspendingHandling(month,categoryId,handling,baseline,expected,originalHandling){
 if(!/^\d{4}-\d{2}$/.test(month)||!["AffectsBuffer","Carryover"].includes(handling))throw Error("Invalid overspending choice");
 return commitWorkingCopy(db=>{
  const q=(sql,args=[])=>{const st=db.prepare(sql),out=[];try{st.bind(args);while(st.step())out.push(st.getAsObject());}finally{st.free();}return out;};
  if(!q("SELECT entity_id FROM categories WHERE entity_id=? AND COALESCE(deleted,0)=0",[categoryId]).length)throw Error("Category not found");
  let budget=q("SELECT entity_id FROM monthly_budgets WHERE substr(month,1,7)=? LIMIT 1",[month])[0]?.entity_id;
  if(!budget){budget=crypto.randomUUID();db.run("INSERT INTO monthly_budgets(entity_id,month) VALUES (?,?)",[budget,month+"-01"]);}
  const existing=q("SELECT entity_id FROM monthly_allocations WHERE monthly_budget_id=? AND category_id=?",[budget,categoryId])[0];
  if(existing)db.run("UPDATE monthly_allocations SET overspending_handling=? WHERE entity_id=?",[handling,existing.entity_id]);
  else db.run("INSERT INTO monthly_allocations(entity_id,monthly_budget_id,category_id,budgeted_milliunits,overspending_handling) VALUES (?,?,?,?,?)",[crypto.randomUUID(),budget,categoryId,0,handling]);
 },"Overspending "+month+" "+categoryId+" "+handling,null,null,false,{kind:"budget",baseline,month,categoryId,expected,handling:originalHandling});
}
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
    const id=crypto.randomUUID();
    const data={[idCol]:id,name};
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
async function readImportData(reader){const saved=await upgradeSchema();if(!saved)throw Error("No active database");const SQL=await sql(),db=new SQL.Database(new Uint8Array(saved));try{const result=reader(db);if(result&&typeof result==="object")Object.defineProperty(result,"_occ",{value:occToken(saved)});return result;}finally{db.close();}}
window.MFPInstalledDatabase={captureConcurrency,initializeStorage,syncStorage,holdStorageGuard,readImportData,copyBudgetForward,saveBudgetOrder,loadBudgetWindow,loadBudgetSummary,saveBudgetAssignment,saveOverspendingHandling,loadBudgetActivityTransactions,loadCategoryCatalog,loadBudgetMonth,saveBudgetCategory,getTransactionForEdit,changeSelectedTransactionCategory,moveSelectedTransactions,queryGridBlock,loadMetadata:()=>loadRecords(null,{metadataOnly:true}),queryTransactionBlock,locateTransaction,repairOrphanSplitTransfers,setSelectedTransactionStatus,deleteSelectedTransactions,ordinaryTransaction,saveAccount,getFile,inspect,loadRecords,commitWorkingCopy,historyInfo,historyDetails,clearHistory,undo:(count,revision)=>moveHistory(false,count,revision),redo:(count,revision)=>moveHistory(true,count,revision)};
window.addEventListener("mfp-database-installed",dailyOnOpen);document.addEventListener("DOMContentLoaded",dailyOnOpen);document.addEventListener("visibilitychange",()=>{if(!document.hidden){if(storageInitial&&storageMode!=="browser"&&!localPromptActive)syncStorage().catch(console.error);dailyOnOpen();}});window.addEventListener("pageshow",e=>{if(e.persisted&&!localPromptActive)syncStorage().catch(console.error);});window.addEventListener("focus",()=>{if(!document.hidden&&storageInitial&&storageMode!=="browser"&&!storageChecks&&!localPromptActive)syncStorage().catch(console.error);});window.addEventListener("online",()=>{if(!localPromptActive)syncStorage().catch(console.error);});
document.addEventListener("DOMContentLoaded",()=>{sessionStorage.removeItem("mfp-pending-file");window.MFPBudgetPickerActive=false;});
window.MFPEnsureSettingsPanel=installPanel;
const observer=new MutationObserver(()=>installPanel());document.addEventListener("DOMContentLoaded",()=>{observer.observe(document.getElementById("detail"),{subtree:true,childList:true,characterData:true});installPanel();});
})();
