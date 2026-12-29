import {checkReferenceManifest,fetchReferenceSnapshot} from "./reference-data.js?v=20261210-497";
import {DatabaseClient} from "./client.js?v=20261221-621";
import {LocalCheckout,isCloud,sameSource,snapshot,fingerprint} from "./checkout.js?v=20261229-626";
import {AutoSync} from "./auto-sync.js?v=20261229-626";
import {SnapshotSyncClient} from "./snapshot-sync-client.js?v=20261221-621";
import {backupSettings} from "./backup-settings.js?v=20261221-621";

const $=id=>document.getElementById(id);
const client=new DatabaseClient(new URL("./worker.js?v=20261222-622&slot=checkout",import.meta.url).href);
let exiting=false,exitRequested=false,exitJob=null,queue=Promise.resolve(),busy=0,storageBusy=false,guards=0,visibleGuards=0,active=false,ready=null,error="",progress="",filePermission="unknown",permissionBusy=false,loadMessage="";
const logs=[];
function log(message){logs.push(new Date().toLocaleTimeString()+" "+message);if(logs.length>500)logs.shift();console.info("MFP integration",message);}
async function rpc(method,...args){const {value,ms}=await client.request(method,...args);log(method+" · "+ms.toFixed(1)+" ms");return value;}
const background=new SnapshotSyncClient(log),provider=new LocalCheckout(rpc,log,background);
// Safety and presentation are independent: quiet startup retains its input
// guard but does not display the modal overlay.
let transferProgress=null;
function stageExplanation(message){
 const m=String(message||"").toLowerCase();
 if(m.includes("downloading planning reference data"))return "Downloading updated public tax, Social Security and other planning reference files.";
 if(m.includes("validating and saving planning reference data"))return "Saving the verified reference snapshot to your local budget. Existing data is preserved if an update fails.";
 if(m.startsWith("downloading "))return "Reading the selected file from OneDrive.";
 if(m.startsWith("uploading "))return "Sending the file to OneDrive in upload-session chunks.";
 if(m.includes("verifying onedrive file version"))return "Checking that the file version did not change during the download.";
 if(m.includes("compare mfp_monthly_activity"))return "Comparing recorded monthly category activity with the underlying transactions.";
 if(m.includes("compare mfp_monthly_balances"))return "Checking calculated category balances against the source data.";
 if(m.includes("compare mfp_monthly_summary"))return "Checking monthly budget totals against the source data.";
 if(m.includes("encrypting and verifying"))return "Encrypting with your backup password and decrypting the result to verify it.";
 if(m.includes("decrypting"))return "Authenticating and decrypting the password-protected backup.";
 if(m.includes("protect current working"))return "Saving and validating a temporary rollback copy of the current OPFS database.";
 if(m.includes("recover previous working"))return "Reinstalling the saved rollback copy after an interrupted restore.";
 if(m.includes("replace local working")||m.includes("restoring current budget"))return "Installing the restored data in OPFS without changing the associated external file.";
 if(m.includes("verify restored working")||m.includes("verify working database"))return "Checking SQLite integrity, calculated budget totals and transaction relationships.";
 if(m.includes("validating restored")||m.includes("converting and verifying")||m.includes("verify selected database")||m.includes("reopen and verify"))return "Checking database structure, schema and consistency before accepting the file.";
 if(m.includes("capture consistent")||m.includes("export explicit")||m.includes("export converted"))return "Capturing a consistent SQLite image of the committed working data.";
 if(m.includes("verified schema-10 export"))return "The exported database passed its structural checks.";
 if(m.includes("import budget copy"))return "Staging the selected SQLite file for validation in private browser storage.";
 if(m.includes("install validated")||m.includes("load selected budget"))return "Opening the validated database as the local working copy.";
 if(m.includes("check in")||m.includes("checking in"))return "Checking the external file for changes before writing the working database.";
 if(m.includes("verify and release"))return "Confirming the old database is safely checked in before switching.";
 if(m.includes("check access"))return "Checking whether the current external file can be updated.";
 if(m.includes("creating encrypted"))return "Preparing an encrypted backup from the current OPFS working database.";
 if(m.includes("reading encrypted"))return "Reading the backup before decryption and validation.";
 if(m.includes("exporting"))return "Preparing an unencrypted copy of the current OPFS database.";
 if(m.includes("acquire exclusive"))return "Checking that no other browser tab has this working database open.";
 if(m.includes("load official sqlite"))return "Initializing the SQLite database engine.";
 if(m.includes("initialize private migration"))return "Opening the private browser storage used by the working database.";
 if(m.includes("open existing budget copy"))return "Checking the structure of the saved working database.";
 if(m.includes("upgrade budget to schema"))return "Adding new schema structures to the OPFS working copy. The external file is unchanged."; 
 if(m.includes("upgrade isolated"))return "Converting a separate database image to the current schema.";
 return "";
}
function paintGuard(){
 const e=$("mfp-storage-guard");if(e){e.hidden=!visibleGuards;e.style.display=visibleGuards?"flex":"none";e.querySelector("strong").textContent=progress||"Checking database…";const note=e.querySelector("[data-stage-description]");if(note){note.textContent=stageExplanation(progress);note.hidden=!note.textContent;}let bar=e.querySelector("progress");if(!bar){bar=document.createElement("progress");bar.style.cssText="display:block;width:100%;margin-top:12px";e.querySelector("strong").after(bar);}bar.hidden=!transferProgress;if(transferProgress){bar.max=transferProgress.total||1;if(transferProgress.total)bar.value=transferProgress.loaded;else bar.removeAttribute("value");}}
 paintDatabaseStatus();
}
function paintDatabaseStatus(){const e=$("dbBuild");if(e)e.textContent=guards>visibleGuards?"DB opening…":active?"DB "+(provider.identity?.schema??"?")+" · OPFS":"DB —";}
export function holdStorageGuard({quiet=false}={}){guards++;if(!quiet)visibleGuards++;paintGuard();let done=false;return ()=>{if(!done){done=true;guards--;if(!quiet)visibleGuards--;paintGuard();}};}
for(const type of ["pointerdown","click","keydown","beforeinput","submit"])window.addEventListener(type,e=>{if(guards&&!e.target?.closest?.("#mfp-switch-confirm")&&!(type==="click"&&!e.isTrusted&&e.target instanceof HTMLAnchorElement&&e.target.dataset.mfpVerifiedDownload==="true"&&e.target.href.startsWith("blob:")&&e.target.download)){e.preventDefault();e.stopImmediatePropagation();}},true);
function stage(message){transferProgress=null;progress=message;paintGuard();}
window.addEventListener("mfp-storage-progress",e=>{const d=e.detail;transferProgress=d.total?d:null;progress=d.message+(d.total?" — "+(d.loaded/1048576).toFixed(1)+" / "+(d.total/1048576).toFixed(1)+" MB ("+Math.round(d.loaded/d.total*100)+"%)":"");paintGuard();});
async function processing(message,fn){stage(message);const release=holdStorageGuard();try{return await fn();}finally{transferProgress=null;release();}}
function exclusive(fn,{guard=false,quiet=false}={}){
 if(exiting)return Promise.reject(Error("MFP is closed. Reopen to continue."));
 busy++;const release=guard?holdStorageGuard({quiet}):()=>{};const work=queue.then(fn);
 queue=work.catch(()=>{});return work.finally(()=>{busy--;release();render();sync.wake();});
}
// The storage gate protects provider/journal transitions only. It never holds
// the database request queue during a background check-in.
async function storageTask(fn){
 if(exiting)throw Error("MFP is closed. Reopen to continue.");
 if(storageBusy)throw Error("A storage operation is already running.");
 storageBusy=true;render();
 try{return await fn();}finally{storageBusy=false;render();sync.wake();}
}
const autoAllowed=()=>!!provider.record?.handle&&!isCloud(provider.record?.handle)&&!provider.record?.restoreHold&&!provider.record?.upgradePending;
const sync=new AutoSync({provider,revision:()=>client.revision,canRun:()=>!exitRequested&&active&&provider.record?.phase!=="switching"&&!storageBusy&&!guards&&!permissionBusy,execute:fn=>storageTask(async()=>{log("External check-in started");try{await fn();}catch(e){log("ERROR "+e.message);throw e;}})});
client.addEventListener("progress",e=>{stage(e.detail.stage);log(progress);});
client.addEventListener("log",e=>log(e.detail.message));
client.addEventListener("revision",()=>sync.revisionChanged());
client.addEventListener("closed",e=>{active=false;window.MFPRealData=false;error=e.detail;sync.close();background.close(e.detail);render();});
sync.addEventListener("state",render);
const backups=backupSettings({status:()=>({...provider.status(client.revision),connected:active,id:provider.record?.id,revision:client.revision,sourceKey:isCloud(provider.record?.handle)?provider.record.handle.driveId+"/"+provider.record.handle.id:null}),snapshot:async()=>{await initializeStorage();return exclusive(async()=>{const r=provider.record;if(!active||!r||!provider.status(client.revision).bound)throw Error("Load a budget first.");const data=await rpc("checkoutExport",r.id,client.revision);return {...data,filename:r.name,id:r.id};});},prepare:async bytes=>{await initializeStorage();stage("Converting and verifying database…");return exclusive(()=>rpc("prepareBudgetFile",bytes),{guard:true});},restoreCurrent:restoreCurrent,processing,stage,pick:()=>provider.pick(),log,onError:report});
window.addEventListener("online",()=>{if(exitRequested||exiting)return;sync.wake({verify:true,retry:true});void backups.daily();});
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&!exitRequested&&!exiting){refreshPermission();sync.wake({verify:true,retry:true});void backups.daily();}});
window.addEventListener("pageshow",e=>{if(e.persisted&&!exitRequested&&!exiting){refreshPermission();sync.wake({verify:true,retry:true});}});
async function restoreCurrent(bytes,expected){
 await initializeStorage();
 return storageTask(()=>exclusive(async()=>{
  const r=provider.record;if(!active||!r||!provider.status(client.revision).bound||r.recovery||r.simulation)throw Error("Load a connected budget before restoring.");
  if(r.id!==expected.id||client.revision!==expected.revision)throw Error("Working budget changed during restore preparation. Retry.");
  sync.setEnabled(false);
  // Persist the manual check-in hold before any worker mutation. Baseline, ETag and external identity stay unchanged.
  await provider.save({...r,restoreHold:true});
  try{const out=await rpc("restoreCheckout",bytes,r.id,expected.revision);provider.identity=await rpc("checkoutIdentity");if(out.id!==r.id||provider.identity.id!==r.id)throw Error("Restore identity verification failed.");sync.contextChanged();changed();loadStage("Restored "+r.name+" — review and Check In Now.");return r.name;}
  catch(e){provider.identity=await rpc("checkoutIdentity").catch(()=>({connected:false}));if(!provider.identity.connected){active=false;window.MFPRealData=false;}throw e;}
 },{guard:true}));
}
async function refreshPermission(){try{filePermission=await provider.permissionState();}catch(e){filePermission="unknown";log("File permission query: "+e.message);}render();return filePermission;}
async function checkInNow(){
 if(permissionBusy||storageBusy||sync.running||provider.status(client.revision).conflict)return;
 if(provider.status(client.revision).awaitingAttachment)return choose(false,false,true)();

 permissionBusy=true;error="";render();
 try{
  // Invoke in the trusted click/keydown, before awaiting unrelated work.
  await provider.authorize();filePermission="granted";log("External write permission granted for explicit check-in.");permissionBusy=false;const pending=sync.runNow();await processing("Checking in database…",()=>pending);if(provider.record?.restoreHold){await provider.save({...provider.record,restoreHold:false});}sync.setEnabled(autoAllowed());sync.manualSuccess();
 }catch(e){if(e.code==="MFP_EXTERNAL_PERMISSION"||e.name==="SecurityError"||e.name==="NotAllowedError"){filePermission="unknown";sync.manualFailure(Object.assign(Error("External file access required."),{code:"MFP_EXTERNAL_PERMISSION"}));await refreshPermission();}else report(e);}
 finally{permissionBusy=false;render();}
}
function render(){
 const s=sync.state(),label=$("integration-save-state");
 if(label){const warning=!!error||s.kind==="warning"||s.kind==="conflict";label.hidden=!warning;label.style.display=warning?"block":"none";$("integration-save-message").textContent=warning?(error?error+" · ":"")+s.text:"";}
 paintDatabaseStatus();
 const info=$("integration-storage-status");if(info)info.textContent=(provider.status(client.revision).name||"No budget selected")+" · "+provider.status(client.revision).source+" · "+s.text+(error?" · "+error:"");
 const diagnostics=$("integration-diagnostics");if(diagnostics)diagnostics.textContent=logs.join("\n");
 const st=provider.status(client.revision);
 const warning=st.conflict?"Conflict detected. The external database has changed since checkout. Your working copy is preserved; check-in is blocked. Export it if you want to retain your changes.":active&&!st.bound?"The working database is open, but its external file association is invalid. Check-in is blocked. Export your working copy or load a budget to establish a new association.":active&&st.awaitingAttachment?"Your budget is saved on this device. Use Connect Downloaded Budget to link the original download for future check-ins.":active&&st.upgradePending?"Schema upgrade saved in OPFS. Check In Now to update the selected external file.":active&&(!st.clean||st.restoreHold)?"The current working database has changes not checked in. Export it before loading another budget if you wish to retain these changes.":"";
 for(const id of ["integration-status-warning","integration-load-warning"]){const el=$(id);if(el){el.textContent=warning;el.hidden=!warning;}}
 for(const [id,disabled] of Object.entries({"integration-create":busy||(!active&&st.hasJournal)||(active&&st.phase==="switching"),"integration-open":busy||(!active&&st.hasJournal)||!st.available||(active&&st.phase==="switching"),"integration-checkin":busy||!st.bound||st.recovery||st.conflict||st.phase==="switching","integration-status-export":busy||!active,"integration-export":busy||!active,"integration-recover":busy||!st.bound,"integration-attach":busy||!st.recovery||!st.available,"integration-clear":busy||active||!st.hasJournal,"integration-verify":busy||!active})){
  if($(id))$(id).disabled=!!disabled||storageBusy||sync.running||permissionBusy;
 }
 if($("integration-attach"))$("integration-attach").hidden=!st.recovery;
 if($("integration-checkin"))$("integration-checkin").textContent=st.awaitingAttachment?"Connect Downloaded Budget":"Check In Now";
 if($("integration-export"))$("integration-export").hidden=!active;
 if($("integration-load-details"))$("integration-load-details").hidden=!active;
 if($("integration-load-status"))$("integration-load-status").textContent=(active?(st.name||"Working budget")+" — "+(st.restoreHold?"Restored — manual check-in required":st.clean?"Checked in":"Working copy open"):"No budget open.")+(loadMessage?" · "+loadMessage:"");
 if($("integration-open"))$("integration-open").textContent=active?"Load a different budget":"Load Budget";
 if($("integration-recovery-name"))$("integration-recovery-name").textContent=st.recovery?"Select "+st.recoveryName+" from Downloads before editing further.":"";
}
function report(e){if(e?.name==="AbortError"){log("File picker cancelled.");return;}error=e.message||String(e);log("ERROR "+error);render();}
function changed(detail={}){window.dispatchEvent(new Event("mfp-undo-changed"));window.dispatchEvent(new CustomEvent("mfp-database-installed",{detail}));}
function notifyHistory(){window.dispatchEvent(new Event("mfp-undo-changed"));}
async function initializeStorage(){
 if(exiting)throw Error("MFP is closed. Reopen to continue.");
 if(ready)return ready;
 ready=exclusive(async()=>{const r=await rpc("initializeStorage");await provider.load();if(r.upgradedFrom&&provider.record&&provider.record.id===provider.identity.id)await provider.save({...provider.record,schema:10,upgradePending:true,lastCheckedRevision:null});active=!!r.connected;error="";await refreshPermission();sync.setEnabled(autoAllowed());sync.contextChanged();return r;},{guard:true,quiet:true}).catch(e=>{report(e);throw e;});ready.then(()=>backups.daily()).catch(()=>{});return ready;
}
let referenceJob=null,lastReferenceCheck=null;
async function refreshPlanningReference(force=false){
 await initializeStorage();if(!active)throw Error("Open a budget in Settings.");
 const context=await exclusive(async()=>({id:(await rpc("checkoutIdentity")).id,cached:await rpc("loadPlanningReference")}));
 if(!context.id)throw Error("No checkout identity.");
 if(!force&&lastReferenceCheck?.id===context.id)return {...lastReferenceCheck.result,snapshot:context.cached};
 if(referenceJob?.id===context.id)return referenceJob.promise;
 const job={id:context.id,promise:null};
 job.promise=(async()=>{
  let result;
  try{
   const manifestStarted=performance.now();
   let manifest;
   try{manifest=await checkReferenceManifest(context.cached?.manifest);}
   finally{log("Planning reference manifest check · "+(performance.now()-manifestStarted).toFixed(1)+" ms");}
   let cached=context.cached;
   if(manifest){
    cached=await processing("Downloading planning reference data…",async()=>{
     const started=performance.now();let next;
     try{next=await fetchReferenceSnapshot(manifest);}
     finally{log("Planning reference download and validation · "+(performance.now()-started).toFixed(1)+" ms");}
     stage("Validating and saving planning reference data…");
     return exclusive(async()=>{
      if((await rpc("checkoutIdentity")).id!==context.id)throw Error("Budget changed during reference download.");
      return rpc("savePlanningReference",next,context.id);
     });
    });
   }else{
    cached=await exclusive(async()=>{
     if((await rpc("checkoutIdentity")).id!==context.id)throw Error("Budget changed during reference check.");
     return rpc("loadPlanningReference");
    });
   }
   result={snapshot:cached,status:manifest?"updated":"current",message:"Reference data "+cached.manifest.version+" · "+(manifest?"downloaded":"current")};
   log(result.message);
  }catch(e){
   const cached=await exclusive(async()=>{if((await rpc("checkoutIdentity")).id!==context.id)throw Error("Budget changed during reference download.");return rpc("loadPlanningReference");});
   result={snapshot:cached,status:cached?"cached":"unavailable",message:cached?"Offline or update unavailable; using cached "+cached.manifest.version:"Reference download unavailable; calculator can use bundled 2026–2027 values.",error:e.message};
   log("Planning reference: "+e.message);
  }
  lastReferenceCheck={id:context.id,at:Date.now(),result};return result;
 })().finally(()=>{if(referenceJob===job)referenceJob=null;});
 referenceJob=job;return job.promise;
}
async function read(method,...args){await initializeStorage();return exclusive(()=>rpc(method,...args));}
async function write(method,args,{refresh=true,refreshCategories=false,onCommitted=null}={}){
 await initializeStorage();if(!active)throw Error("Open a budget in Settings.");
 let categoryRefreshFailed=false;
 const result=await exclusive(async()=>{const saved=await rpc(method,...args);if(refreshCategories){try{const metadata=await rpc("loadMetadata");if(!metadata)throw Error("Category metadata unavailable");window.TransactionLookups.setImportedCategories(metadata.categoryNames,metadata.visibleCategoryNames);}catch(e){categoryRefreshFailed=true;log("Post-commit category lookup refresh: "+e.message);}}return saved;});if(onCommitted){try{onCommitted(result);}catch(e){log("Post-commit cleanup: "+e.message);}}if(refresh||categoryRefreshFailed)changed();else notifyHistory();void backups.daily();return result;
}
function exportFilename(now=new Date()){
 const pad=n=>String(n).padStart(2,"0"),date=now.getFullYear()+pad(now.getMonth()+1)+pad(now.getDate()),time=pad(now.getHours())+pad(now.getMinutes())+pad(now.getSeconds())+"-"+String(now.getMilliseconds()).padStart(3,"0");
 const base=String(provider.record?.name||"MFP").split(/[\\/]/).pop().replace(/\.(sqlite3?|db)$/i,"");
 return base+"-copy-"+date+"-"+time+".sqlite";
}
function download(bytes,name){
 const blob=new Blob([bytes],{type:"application/vnd.sqlite3"});
 if(blob.size<100||blob.size!==bytes?.byteLength)throw Error("Database export returned empty or invalid data; no download started.");
 const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.dataset.mfpVerifiedDownload="true";a.style.display="none";document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},300000);
}
function action(fn){return ()=>{error="";Promise.resolve().then(fn).catch(report).finally(render);};}
function loadStage(message){loadMessage=message;stage(message);log(message);render();}
function confirmSwitch(oldName,newName){
 return new Promise(resolve=>{
  const d=document.createElement("dialog");d.id="mfp-switch-confirm";d.style.cssText="max-width:min(92vw,420px);padding:16px;border:1px solid #aab8c5;border-radius:10px;color:#222;background:#fff";
  d.innerHTML='<h3 style="margin-top:0">Unchecked-in changes</h3><p data-warning></p><p>Loading the selected database replaces your current OPFS working copy. Neither external file will be overwritten.</p><p data-export-note role="status" hidden></p><div style="display:grid;gap:8px"><button type="button" data-continue style="color:#fff;background:#a82020">Continue Loading</button><button type="button" data-export>Export and Continue</button><button type="button" data-cancel>Cancel</button></div>';
  d.querySelector("[data-warning]").textContent="The working copy of "+oldName+" may contain changes not checked in. Load "+newName+" instead?";
  const finish=value=>{d.close();d.remove();resolve(value);};
  d.querySelector("[data-continue]").onclick=()=>finish(true);
  d.querySelector("[data-cancel]").onclick=()=>finish(false);
  d.addEventListener("cancel",e=>{e.preventDefault();if(!d.querySelector("[data-cancel]").disabled)finish(false);});
  d.querySelector("[data-export]").onclick=async()=>{
   const buttons=[...d.querySelectorAll("button")],note=d.querySelector("[data-export-note]");buttons.forEach(b=>b.disabled=true);note.hidden=false;note.textContent="Preparing verified export…";
   try{const identity=await rpc("checkoutIdentity");const out=await rpc("checkoutExport",identity.id,identity.revision);const name=exportFilename();download(out.bytes,name);note.textContent="Download started: "+name+". Confirm the file has been saved, then select Continue Loading.";d.querySelector("[data-export]").textContent="Export Again";}
   catch(e){note.textContent="Export failed: "+e.message+". The current budget is still open.";}
   finally{buttons.forEach(b=>b.disabled=false);d.querySelector("[data-cancel]").focus();}
  };
  document.body.append(d);d.showModal();d.querySelector("[data-cancel]").focus();
 });
}
function schemaNotice(title,message,question=false,actionLabel="Upgrade and Load"){
 return new Promise(resolve=>{
  const d=document.createElement("dialog");d.id="mfp-switch-confirm";d.style.cssText="max-width:min(92vw,420px);padding:16px;border:1px solid #aab8c5;border-radius:10px;color:#222;background:white";
  d.innerHTML='<h3 style="margin-top:0"></h3><p></p><div style="display:grid;gap:8px"><button type="button" data-ok></button><button type="button" data-cancel>Cancel</button></div>';
  d.querySelector("h3").textContent=title;d.querySelector("p").textContent=message;
  const ok=d.querySelector("[data-ok]"),cancel=d.querySelector("[data-cancel]");ok.textContent=question?actionLabel:"OK";cancel.hidden=!question;
  const finish=value=>{d.close();d.remove();resolve(value);};
  ok.onclick=()=>finish(true);cancel.onclick=()=>finish(false);d.addEventListener("cancel",e=>{e.preventDefault();finish(!question);});
  document.body.append(d);d.showModal();(question?cancel:ok).focus();
 });
}
async function switchTo(handle){

 const oldName=provider.record?.name||"current budget";
 const step=message=>loadStage(message);
 try{
  const st=provider.status(client.revision);
  
  step("Verify selected database: "+handle.name);
  const candidate=await snapshot(handle);await rpc("validateCheckoutFile",candidate.bytes);
  // Explicit Load Budget always installs the selected snapshot, even for the current file or identical bytes.
  // Preserve the normal schema-upgrade and unchecked-in-changes safeguards below.
  const sourceSchema=new DataView(candidate.bytes.buffer,candidate.bytes.byteOffset,candidate.bytes.byteLength).getUint32(60),targetSchema=10,upgrading=sourceSchema<targetSchema;
  if(upgrading&&!await schemaNotice("Database schema upgrade","This database is DS"+sourceSchema+". It must be upgraded to DS"+targetSchema+" to support financial planning. Existing undo/redo history will be cleared. The conversion affects the OPFS working copy; the external file is unchanged until you explicitly Check In Now. Continue?",true)){loadStage("Upgrade cancelled; current budget unchanged.");return false;}
  if(active){
   if(st.phase==="switching")throw Error("An interrupted budget switch is pending. Reopen the application first.");
   if((!st.clean||st.restoreHold||st.recovery||st.simulation)&&!await confirmSwitch(oldName,handle.name)){loadStage("Load cancelled; current budget unchanged.");return false;}
   sync.setEnabled(false);
   step("Load selected budget: "+handle.name);
   await provider.switchBudget(handle,candidate);
  }else{
   step("Load selected budget: "+handle.name);
   const result=await provider.begin(handle,{confirmed:true,source:candidate});if(!result)throw Error("The selected database was not installed.");
  }
  const identity=await rpc("checkoutIdentity");
  if(!identity.connected||identity.id!==provider.record?.id||!provider.status(client.revision).bound||!(provider.record.handle===handle||await sameSource(provider.record.handle,handle)))throw Error("The selected file did not become the active budget.");
  if(identity.schema!==targetSchema)throw Error("Loaded database schema could not be verified as DS"+targetSchema+".");
  active=true;await refreshPermission();sync.contextChanged();sync.setEnabled(autoAllowed());changed();
  if(upgrading){const notice="Database successfully upgraded from DS"+sourceSchema+" to DS"+identity.schema+".";loadStage(notice+" Loaded "+handle.name+".");await schemaNotice("Database upgrade complete",notice+" The upgraded working copy is saved in OPFS. Use Check In Now to update your selected external file.");}else loadStage("Loaded "+handle.name+".");void backups.daily();return true;
 }catch(e){
  active=!!provider.identity.connected;
  if(active&&provider.status(client.revision).bound){sync.contextChanged();sync.setEnabled(autoAllowed());changed();}
  loadMessage="Load failed: "+(e.message||String(e))+". Inspect Database Status; neither external file was overwritten by the load.";
  log("ERROR "+loadMessage);throw Object.assign(Error(loadMessage),{code:e.code,cause:e});
 }
}
function choose(recovery=false,cloudOnly=false,attachCreated=false){return ()=>{
 if(busy||storageBusy||sync.running||permissionBusy){loadStage("Database storage is busy. Try again when the current operation finishes.");return;}
 error="";loadMessage="";window.MFPBudgetPickerActive=true;
 let selected;try{const title=attachCreated?"Connect Downloaded Budget":"Load Budget",purpose=attachCreated?"budget-connect-new":"budget-load",cloud=async()=>[await window.MFPOneDrive.selectCloud({title,purpose})];selected=recovery?provider.pick():cloudOnly?cloud():window.MFPOneDrive.chooseLocation(title,()=>provider.pick(),cloud);}catch(e){window.MFPBudgetPickerActive=false;report(e);alert("Could not open file picker: "+e.message);return;}
 storageTask(async()=>{
  let handle;
  try{[handle]=await selected;}catch(e){if(e.name==="AbortError"){loadStage("File selection cancelled; current budget unchanged.");return;}throw e;}
  if(!handle){loadStage("No file selected; current budget unchanged.");return;}
  await initializeStorage();
  await exclusive(async()=>{
   if(recovery){if(await provider.attachRecovery(handle)){await refreshPermission();sync.manualSuccess();sync.setEnabled(autoAllowed());loadStage("Connected "+handle.name+".");}}
   else if(attachCreated){await provider.attachCreated(handle);await refreshPermission();sync.contextChanged();sync.setEnabled(autoAllowed());loadStage("Connected "+handle.name+". Your working budget and edits are unchanged. Use Check In Now to update the file if needed.");}
   else await switchTo(handle);
  },{guard:true});
 }).catch(e=>{report(e);alert((recovery?"Recovery failed: ":attachCreated?"Could not connect downloaded budget: ":"Could not switch budgets: ")+e.message);}).finally(()=>{window.MFPBudgetPickerActive=false;render();});
};}
// A browser download doesn't return its file handle. Open the newly verified
// image directly, preserving the original download fingerprint for a later
// one-time connection without discarding any edits made in OPFS.
async function createAndOpenBudget(filename,options){
 const st=provider.status(client.revision);
 if(active){
  if(st.phase==="switching")throw Error("An interrupted budget switch is pending. Reopen the application first.");
  if((!st.clean||st.restoreHold||st.recovery||st.simulation)&&!await confirmSwitch(st.name||"current budget",filename)){loadStage("Creation cancelled; current budget unchanged.");return false;}
 }else if(st.hasJournal)throw Error("Clear or recover the interrupted checkout first.");
 stage("Creating new budget…");
 const initial=await window.MFPCreateStarterImage(options,stage);
 stage("Converting and verifying database…");
 const bytes=await rpc("prepareBudgetFile",initial),source={bytes,fingerprint:await fingerprint(bytes)};
 download(bytes,filename);
 sync.setEnabled(false);
 try{
  stage("Opening new budget…");
  if(active)await provider.switchBudget(null,source,{createdName:filename});
  else await provider.begin(null,{confirmed:true,source,createdName:filename});
  const identity=await rpc("checkoutIdentity");
  if(!identity.connected||identity.id!==provider.record?.id||identity.schema!==10||!provider.status(client.revision).bound||!provider.record.awaitingAttachment)throw Error("New budget identity could not be verified.");
  active=true;await refreshPermission();sync.contextChanged();sync.setEnabled(autoAllowed());
  loadStage("Created and opened "+filename+". Download requested. Connect the original file in Database Status when you want to check in.");
  changed({newBudget:true});void backups.daily();return true;
 }catch(e){
  active=!!provider.identity.connected;
  if(active&&provider.status(client.revision).bound){sync.contextChanged();sync.setEnabled(autoAllowed());changed();}
  throw Error("The new download was requested, but opening it failed: "+e.message);
 }
}
function createBudgetDialog(){
 if(busy||storageBusy||sync.running||permissionBusy)return;
 const d=document.createElement("dialog");d.style.cssText="width:min(92vw,440px);max-height:85dvh;overflow:auto;padding:16px;border:1px solid #aab8c5;border-radius:10px;color:#173852;background:#fff";
 d.innerHTML='<h3 style="margin-top:0">Create New Budget</h3><form class="transaction-form"><label>Budget name<input type="text" name="budgetName" maxlength="120" required value="My Budget"></label><label class="editor-check"><input type="checkbox" name="categories" checked> Include common budget categories</label><label class="editor-check"><input type="checkbox" name="account" checked> Include a zero-balance Checking account</label><p>No transactions, payees, budget amounts, or planning data will be added. You can change the starter categories and account later.</p><p>The new budget will open immediately and a copy will be downloaded. When you want to check in, connect the downloaded file from Database Status. Creating a budget switches to it.</p><p data-error role="alert" hidden style="color:#b52222"></p><div class="editor-actions"><button type="button" class="editor-secondary" data-cancel>Cancel</button><button type="submit" class="editor-primary">Create and Open</button></div></form>';
 const form=d.querySelector("form"),note=d.querySelector("[data-error]"),name=form.elements.budgetName;
 const close=()=>{d.close();d.remove();};
 d.querySelector("[data-cancel]").onclick=close;
 d.addEventListener("cancel",e=>{e.preventDefault();close();});
 form.onsubmit=e=>{
  e.preventDefault();
  const base=name.value.trim().replace(/\.(sqlite3?|db)$/i,"").trim();
  if(!base||base==="."||base===".."||/[\\/:*?"<>|\x00-\x1f]/.test(base)){note.hidden=false;note.textContent="Enter a valid budget name without path characters.";name.focus();return;}
  const filename=base+".sqlite",options={categories:form.elements.categories.checked,account:form.elements.account.checked};
  close();
  void storageTask(async()=>{
   await initializeStorage();
   await exclusive(()=>createAndOpenBudget(filename,options),{guard:true});
  }).catch(e=>{report(e);loadStage("Could not create budget: "+e.message);alert("Could not create budget: "+e.message);});
 };
 document.body.append(d);d.showModal();name.select();
}
export function installPanel(){
 const host=$("accountContent");if(!host||$("pageTitle")?.textContent!=="Settings")return;
 if($("mfp-database-storage")){render();return;}
 const section=document.createElement("section");section.id="mfp-database-storage";section.className="panel";section.innerHTML='<h3>Database Status</h3><p id="integration-storage-status" role="status"></p><p id="integration-status-warning" role="alert" style="color:#b52222;font-weight:600" hidden></p><div class="mfp-settings-actions"><button class="mfp-settings-action" id="integration-checkin">Check In Now</button><button class="mfp-settings-action" id="integration-status-export">Export Budget</button><button class="mfp-settings-action" id="integration-verify">Verify Database</button></div><p>All changes are committed to the local OPFS working database. Local automatic check-in runs silently when write permission is already available. OneDrive check-in is explicit. Otherwise, Check In Now requests permission and writes a verified snapshot to the external file. Check in before using another device. Conflicts stop external writes.</p><details><summary>Database diagnostics</summary><button class="mfp-settings-action" id="integration-copy-log">Copy Diagnostics</button><pre id="integration-diagnostics" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto"></pre></details><details><summary>Advanced storage recovery tools</summary><p>For a missing or conflicting external file, preserve the working copy in a new file. These are not encrypted backup operations.</p><div class="mfp-settings-actions"><button class="mfp-settings-action" id="integration-recover">Recover to new file — download</button><button class="mfp-settings-action" id="integration-attach" hidden>Connect recovered file</button><button class="mfp-settings-action" id="integration-clear">Clear failed open journal</button></div><p id="integration-recovery-name"></p></details>';
 const load=document.createElement("section");load.id="local-database-setup";load.className="panel";load.innerHTML='<h3>Load / Create Budget</h3><p id="integration-load-status" role="status"></p><p id="integration-load-warning" role="alert" style="color:#b52222;font-weight:600" hidden></p><p>Create a new budget from scratch, or open an existing budget from your device or OneDrive.</p><p id="integration-load-details">For an older schema-5 budget, use Upgrade Legacy Database in Backup &amp; Recovery. You can load a different budget even during a conflict. The selected file is validated first; unchecked-in changes require confirmation before replacement. Export creates a separate, unencrypted SQLite file.</p><div class="mfp-settings-actions"><button type="button" class="mfp-settings-action" id="integration-create">Create New Budget</button><button type="button" class="mfp-settings-action" id="integration-open">Load Budget</button><button type="button" class="mfp-settings-action" id="integration-export">Export Budget (Unencrypted)</button></div>';host.prepend(section);section.after(load);backups.install(host);
 
 $("integration-create").onclick=createBudgetDialog;
 $("integration-open").onclick=choose();
 $("integration-attach").onclick=choose(true);
 $("integration-checkin").onclick=()=>checkInNow();
 const exportCloud=async()=>{const folder=await window.MFPOneDrive.selectCloud({folder:true,title:"Export to OneDrive folder",purpose:"budget-export"});return processing("Exporting database to OneDrive…",async()=>{const bytes=await exclusive(()=>rpc("exportCopy"));const name=exportFilename();await window.MFPOneDrive.createFile(folder,name,bytes);alert("Verified export created: "+name);});};
 $("integration-status-export").onclick=$("integration-export").onclick=action(()=>window.MFPOneDrive.chooseLocation("Export Budget (Unencrypted)",()=>processing("Exporting local database…",()=>exclusive(async()=>download(await rpc("exportCopy"),exportFilename()))),exportCloud));
 section._resumeOneDrive=purpose=>{if(purpose==="budget-load")return choose(false,true)();if(purpose==="budget-connect-new")return choose(false,true,true)();if(purpose==="budget-export")return action(exportCloud)();if(purpose==="storage")return checkInNow();return backups.resume(purpose);};
 $("integration-recover").onclick=action(()=>storageTask(()=>exclusive(async()=>{const out=await provider.prepareRecovery();sync.setEnabled(false);download(out.bytes,out.name);},{guard:true})));
 $("integration-clear").onclick=action(()=>storageTask(()=>exclusive(()=>provider.clearFailedJournal(),{guard:true})));
 $("integration-verify").onclick=action(()=>exclusive(async()=>{const v=await rpc("verifyBudget"),links=await rpc("verifyTransactionLinks");log("Verification "+JSON.stringify({checks:v.checks,links}));alert(Object.values(v.checks).concat(Object.values(links)).every(x=>x===0)?"Database verification passed.":"Database verification failed. See diagnostics.");},{guard:true}));
 $("integration-copy-log").onclick=action(()=>navigator.clipboard.writeText("MFP integration v399\n"+logs.join("\n")));
 render();
 if(!active&&!provider.record){
  // The app wraps settings sections into accordions asynchronously.
  requestAnimationFrame(()=>{const details=load.closest("details");if(details&&load.isConnected&&!active&&!provider.record){host.prepend(details);details.open=true;}});
 }
}
window.addEventListener("mfp-resume-onedrive",async e=>{await initializeStorage();installPanel();await $("mfp-database-storage")?._resumeOneDrive?.(e.detail.purpose);});
const reads=["loadPlanning","loadPlanningPreparation","loadScheduledTransactions","matchScheduledTransaction","loadNetWorth","loadNetWorthActivity","loadReportCatalog","loadReportPostings","loadPayeeCatalog","loadBudgetReconciliation","loadReconciliation","prepareBudgetFile","readImportConfiguration","readImportPreviewData","loadMetadata","queryGridBlock","queryTransactionBlock","locateTransaction","captureConcurrency","getTransactionForEdit","loadCategoryCatalog","loadBudgetWindow","loadBudgetSummary","loadBudgetMonth","loadBudgetActivityTransactions","historyDetails"];
// Stop starting background work, but let existing jobs finish (including any
// database requests they need). Only terminate the worker at a safe idle point.
function exitApplication(){
 if(exiting)return Promise.resolve();
 if(exitJob)return exitJob;
 exitRequested=true;
 sync.cancel();
 backups.pauseDaily(true);
 const idle=()=>!(busy||storageBusy||guards||permissionBusy||sync.running||backups.running||referenceJob);
 exitJob=(async()=>{
  const deadline=Date.now()+120000;
  try{
   while(!idle()){
    if(Date.now()>=deadline)throw Error("Database work is still running. MFP remains open; try Exit again later.");
    await new Promise(resolve=>setTimeout(resolve,100));
   }
   exiting=true;
   sync.close();
   // Committed SQLite transactions use synchronous=FULL. Terminating this
   // idle worker releases its OPFS handles and exclusive Web Lock.
   client.close("MFP session closed.");
  }finally{
   if(!exiting){exitRequested=false;backups.pauseDaily(false);sync.wake();}
  }
 })().finally(()=>{exitJob=null;});
 return exitJob;
}
export const api=Object.freeze({
 exitApplication,
 refreshPlanningReference,
 savePlanningGeneral:(...args)=>write("savePlanningGeneral",args,{refresh:false}),
 saveActualIncomeTypes:(...args)=>write("saveActualIncomeTypes",args,{refresh:false}),
  saveIncomeScenario:(...args)=>write("saveIncomeScenario",args,{refresh:false}),
  deleteIncomeScenario:(...args)=>write("deleteIncomeScenario",args,{refresh:false}),
  saveExpenseScenario:(...args)=>write("saveExpenseScenario",args,{refresh:false}),
  deleteExpenseScenario:(...args)=>write("deleteExpenseScenario",args,{refresh:false}),
  saveAssumptionScenario:(...args)=>write("saveAssumptionScenario",args,{refresh:false}),
  deleteAssumptionScenario:(...args)=>write("deleteAssumptionScenario",args,{refresh:false}),
  saveStrategyScenario:(...args)=>write("saveStrategyScenario",args,{refresh:false}),
  deleteStrategyScenario:(...args)=>write("deleteStrategyScenario",args,{refresh:false}),
  saveHouseholdScenario:(...args)=>write("saveHouseholdScenario",args,{refresh:false}),
  deleteHouseholdScenario:(...args)=>write("deleteHouseholdScenario",args,{refresh:false}),
  saveAssetsScenario:(...args)=>write("saveAssetsScenario",args,{refresh:false}),
  deleteAssetsScenario:(...args)=>write("deleteAssetsScenario",args,{refresh:false}),
  savePlanningPlan:(...args)=>write("savePlanningPlan",args,{refresh:false}),
  deletePlanningPlan:(...args)=>write("deletePlanningPlan",args,{refresh:false}),
 maintainScheduled:(...args)=>write("maintainScheduled",args,{refresh:false}),
 dashboardBackupStatus:()=>backups.dashboardStatus(),
 initializeStorage,
 assignPayeeGroup:(...args)=>write("assignPayeeGroup",args,{refresh:false}),
 finishReconciliation:(...args)=>write("finishReconciliation",args,{refresh:false}),
 setReconciliationCleared:(...args)=>write("setReconciliationCleared",args,{refresh:false}),
 ...Object.fromEntries(reads.map(n=>[n,(...args)=>read(n,...args)])),
 ordinaryTransaction:(next,old,remove,baseline)=>remove?write("deleteSelectedTransactions",[[old.id],baseline]):write("ordinaryTransaction",[next,old,false,baseline]),
 ...Object.fromEntries(["deleteSelectedTransactions","changeSelectedTransactionCategory","moveSelectedTransactions","setSelectedTransactionStatus"].map(n=>[n,(...args)=>write(n,args)])),
 commitEmpowerImport:(raw,selection,baseline,draftId,onCommitted)=>write("commitEmpowerImport",[raw,selection,baseline,draftId],{onCommitted}),
 saveImportConfiguration:(config,baseline)=>write("saveImportConfiguration",[config,baseline],{refresh:false}),
 saveAccount:(account,values,baseline,options={})=>write("maintainAccount",[account?.id??null,values,baseline],{refresh:options.refresh!==false}),
 saveAccountOrder:async ids=>{await initializeStorage();if(!active)throw Error("Open a budget in Settings.");const result=await exclusive(async()=>rpc("saveAccountOrder",ids,await rpc("captureConcurrency")));notifyHistory();return result;},
 saveBudgetAssignment:(month,id,amount,months,baseline,previous,previousHandling,includeProjected=false)=>write("saveBudgetAssignment",[month,id,amount,months,baseline,previous,previousHandling,includeProjected],{refresh:false}),
 saveBudgetOrder:(groups,categories,baseline)=>write("saveBudgetOrder",[groups,categories,baseline],{refresh:false}),
 saveBudgetCategory:(...args)=>write("saveBudgetCategory",args,{refresh:false,refreshCategories:true}),
 saveOverspendingHandling:(...args)=>write("saveOverspendingHandling",args,{refresh:false}),
 copyBudgetForward:(...args)=>write("copyBudgetForward",args,{refresh:false}),
 historyInfo:()=>read("historyList"),
 clearHistory:expected=>write("clearHistory",[expected],{refresh:false}),
 undo:(count,expected)=>write("undo",[count,expected]),
 redo:(count,expected)=>write("redo",[count,expected])
});
