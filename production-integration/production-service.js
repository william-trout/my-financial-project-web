import {DatabaseClient} from "./client.js?v=20261205-344";
import {LocalCheckout} from "./checkout.js?v=20261205-329";
import {AutoSync} from "./auto-sync.js?v=20261204-301";
import {SnapshotSyncClient} from "./snapshot-sync-client.js?v=20261205-329";
import {backupSettings} from "./backup-settings.js?v=20261205-329";

const $=id=>document.getElementById(id);
const client=new DatabaseClient(new URL("./worker.js?v=20261205-344&slot=checkout",import.meta.url).href);
let queue=Promise.resolve(),busy=0,storageBusy=false,guards=0,active=false,ready=null,error="",progress="",filePermission="unknown",permissionAttempted=false,permissionBusy=false,loadMessage="";
const logs=[];
function log(message){logs.push(new Date().toLocaleTimeString()+" "+message);if(logs.length>500)logs.shift();console.info("MFP integration",message);}
async function rpc(method,...args){const {value,ms}=await client.request(method,...args);log(method+" · "+ms.toFixed(1)+" ms");return value;}
const background=new SnapshotSyncClient(log),provider=new LocalCheckout(rpc,log,background);
function paintGuard(){const e=$("mfp-storage-guard");if(e){e.hidden=!guards;e.style.display=guards?"flex":"none";e.querySelector("strong").textContent=progress||"Checking database…";}}
export function holdStorageGuard(){guards++;paintGuard();let done=false;return ()=>{if(!done){done=true;guards--;paintGuard();}};}
for(const type of ["pointerdown","click","keydown","beforeinput","submit"])window.addEventListener(type,e=>{if(guards&&!(type==="click"&&!e.isTrusted&&e.target instanceof HTMLAnchorElement&&e.target.dataset.mfpVerifiedDownload==="true"&&e.target.href.startsWith("blob:")&&e.target.download)){e.preventDefault();e.stopImmediatePropagation();}},true);
function exclusive(fn,{guard=false}={}){
 busy++;const release=guard?holdStorageGuard():()=>{};const work=queue.then(fn);
 queue=work.catch(()=>{});return work.finally(()=>{busy--;release();render();sync.wake();});
}
// The storage gate protects provider/journal transitions only. It never holds
// the database request queue during a background check-in.
async function storageTask(fn){
 if(storageBusy)throw Error("A storage operation is already running.");
 storageBusy=true;render();
 try{return await fn();}finally{storageBusy=false;render();sync.wake();}
}
const sync=new AutoSync({provider,revision:()=>client.revision,canRun:()=>active&&!storageBusy&&!guards&&!permissionBusy,execute:fn=>storageTask(async()=>{log("Automatic check-in started (background worker)");try{await fn();}catch(e){log("ERROR "+e.message);throw e;}})});
client.addEventListener("progress",e=>{progress=e.detail.stage;log(progress);paintGuard();});
client.addEventListener("log",e=>log(e.detail.message));
client.addEventListener("revision",()=>sync.revisionChanged());
client.addEventListener("closed",e=>{active=false;window.MFPRealData=false;error=e.detail;sync.close();background.close(e.detail);render();});
sync.addEventListener("state",render);
const backups=backupSettings({status:()=>({...provider.status(client.revision),id:provider.record?.id}),snapshot:async()=>{await initializeStorage();return exclusive(async()=>{const r=provider.record;if(!active||!r||!provider.status(client.revision).bound)throw Error("Load a budget first.");const data=await rpc("checkoutExport",r.id,client.revision);return {...data,filename:r.name,id:r.id};});},prepare:async bytes=>{await initializeStorage();progress="Converting and verifying database…";return exclusive(()=>rpc("prepareBudgetFile",bytes),{guard:true});},activate:handle=>storageTask(()=>exclusive(()=>switchTo(handle),{guard:true})),pick:()=>provider.pick(),log,onError:report});
window.addEventListener("online",()=>sync.wake({verify:true,retry:true}));
document.addEventListener("visibilitychange",()=>{if(!document.hidden){refreshPermission();sync.wake({verify:true,retry:true});void backups.daily();}});
window.addEventListener("pageshow",e=>{if(e.persisted){refreshPermission();sync.wake({verify:true,retry:true});}});
async function refreshPermission(){try{filePermission=await provider.permissionState();}catch(e){filePermission="unknown";log("File permission query: "+e.message);}render();return filePermission;}
async function authorizeFile({checkIn=false}={}){
 if(permissionBusy||storageBusy||sync.running)return;
 permissionBusy=true;permissionAttempted=true;error="";render();
 try{
  // Invoke in the trusted click/keydown, before awaiting unrelated work.
  await provider.authorize();filePermission="granted";log("External write permission granted.");permissionBusy=false;sync.wake({verify:true,retry:true});
  if(checkIn)await sync.runNow();
 }catch(e){if(e.code==="MFP_EXTERNAL_PERMISSION"||e.name==="SecurityError"||e.name==="NotAllowedError"){filePermission="unknown";sync.manualFailure(Object.assign(Error("External file access required."),{code:"MFP_EXTERNAL_PERMISSION"}));await refreshPermission();}else report(e);}
 finally{permissionBusy=false;render();}
}
function firstPermissionGesture(e){if(!e.isTrusted||permissionAttempted||permissionBusy||guards||storageBusy||sync.running||!active||!provider.status(client.revision).bound||provider.status(client.revision).recovery||filePermission!=="prompt")return;if(e.target?.closest?.("#mfp-database-storage,#integration-save-state,#local-database-setup,#backup-recovery-settings"))return;if(e.type==="keydown"&&(e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.key==="Escape"||e.key==="Tab"))return;void authorizeFile();}
window.addEventListener("click",firstPermissionGesture,true);window.addEventListener("keydown",firstPermissionGesture,true);
function render(){
 const s=sync.state(),label=$("integration-save-state");
 if(label){const permissionBlocked=sync.error?.code==="MFP_EXTERNAL_PERMISSION",warning=!!error||s.kind==="warning"||s.kind==="conflict";label.hidden=!warning;label.style.display=warning?"block":"none";$("integration-save-message").textContent=warning?(error?error+" · ":"")+s.text:"";const button=$("integration-banner-authorize");button.hidden=!permissionBlocked||!warning;button.disabled=permissionBusy||storageBusy||sync.running;button.onclick=()=>authorizeFile();}
 if($("dbBuild"))$("dbBuild").textContent=active?"DB 6 · OPFS":"DB —";
 const info=$("integration-storage-status");if(info)info.textContent=(provider.status(client.revision).name||"No budget selected")+" · "+s.text+(error?" · "+error:"");
 const diagnostics=$("integration-diagnostics");if(diagnostics)diagnostics.textContent=logs.join("\n");
 const st=provider.status(client.revision);
 for(const [id,disabled] of Object.entries({"integration-open":busy||(!active&&st.hasJournal)||!st.available||(active&&(!st.bound||st.recovery||st.conflict)),"integration-authorize":busy||!st.bound,"integration-checkin":busy||!st.bound||st.recovery,"integration-export":busy||!active,"integration-recover":busy||!st.bound,"integration-attach":busy||!st.recovery||!st.available,"integration-clear":busy||active||!st.hasJournal,"integration-verify":busy||!active})){
  if($(id))$(id).disabled=!!disabled||storageBusy||sync.running||permissionBusy;
 }
 if($("integration-attach"))$("integration-attach").hidden=!st.recovery;
 if($("integration-load-status"))$("integration-load-status").textContent=(active?(st.name||"Working budget")+" — "+(st.clean?"Checked in":"Working copy open"):"No budget open.")+(loadMessage?" · "+loadMessage:"");
 if($("integration-open"))$("integration-open").textContent=active?"Load a different budget":"Load Budget";
 if($("integration-authorize"))$("integration-authorize").hidden=!st.bound||filePermission==="granted";
 if($("integration-recovery-name"))$("integration-recovery-name").textContent=st.recovery?"Select "+st.recoveryName+" from Downloads before editing further.":"";
}
function report(e){if(e?.name==="AbortError"){log("File picker cancelled.");return;}error=e.message||String(e);log("ERROR "+error);render();}
function changed(){window.dispatchEvent(new Event("mfp-undo-changed"));window.dispatchEvent(new CustomEvent("mfp-database-installed",{detail:{}}));}
function notifyHistory(){window.dispatchEvent(new Event("mfp-undo-changed"));}
async function initializeStorage(){
 if(ready)return ready;
 ready=exclusive(async()=>{const r=await rpc("initializeStorage");await provider.load();active=!!r.connected;error="";await refreshPermission();sync.setEnabled(true);sync.contextChanged();return r;},{guard:true}).catch(e=>{report(e);throw e;});ready.then(()=>backups.daily()).catch(()=>{});return ready;
}
async function read(method,...args){await initializeStorage();return exclusive(()=>rpc(method,...args));}
async function write(method,args,{refresh=true,onCommitted=null}={}){
 await initializeStorage();if(!active)throw Error("Open a budget in Settings.");
 const result=await exclusive(()=>rpc(method,...args));if(onCommitted){try{onCommitted(result);}catch(e){log("Post-commit cleanup: "+e.message);}}if(refresh)changed();else notifyHistory();void backups.daily();return result;
}
function download(bytes,name){
 const blob=new Blob([bytes],{type:"application/vnd.sqlite3"});
 if(blob.size<100||blob.size!==bytes?.byteLength)throw Error("Database export returned empty or invalid data; no download started.");
 const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.dataset.mfpVerifiedDownload="true";a.style.display="none";document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},300000);
}
function action(fn){return ()=>{error="";Promise.resolve().then(fn).catch(report).finally(render);};}
function loadStage(message){loadMessage=message;progress=message;log(message);paintGuard();render();}
async function switchTo(handle){
 let released=false,stage="Select budget";
 const oldName=provider.record?.name||"";
 const step=message=>{stage=message;loadStage(message);};
 try{
  if(active&&await provider.record.handle.isSameEntry(handle)){loadStage("Already using "+handle.name+". No switch needed.");return false;}
  if(active){
   step("Check access to current budget: "+oldName);
   if(await provider.permissionState()!=="granted")await provider.authorize();
   filePermission="granted";permissionAttempted=true;
  }
  // Request permissions before expensive verification consumes the gesture.
  try{const granted=await handle.requestPermission({mode:"readwrite"});if(granted!=="granted")log("New budget write permission not yet granted.");}
  catch(e){log("New budget write permission deferred: "+e.message);}
  step("Verify selected database: "+handle.name);
  const candidate=await handle.getFile();await rpc("validateCheckoutFile",new Uint8Array(await candidate.arrayBuffer()));
  if(active){
   step("Check in current budget: "+oldName);
   await provider.checkIn();
   step("Verify and release current budget: "+oldName);
   await provider.release();released=true;active=false;window.MFPRealData=false;sync.setEnabled(false);sync.contextChanged();
  }
  step("Load selected budget: "+handle.name);
  // The explicit choice of a file is the user's authorization to switch.
  const result=await provider.begin(handle,{confirmed:true});if(!result)throw Error("The selected database was not installed.");
  const identity=await rpc("checkoutIdentity");
  if(!identity.connected||identity.id!==provider.record?.id||!provider.status(client.revision).bound||!await provider.record.handle.isSameEntry(handle))throw Error("The selected file did not become the active budget.");
  active=true;await refreshPermission();permissionAttempted=false;sync.contextChanged();sync.setEnabled(true);changed();
  loadStage("Loaded "+handle.name+".");void backups.daily();return true;
 }catch(e){
  // AbortError here is a failed storage operation, not a cancelled file picker.
  if(released)changed();
  const retained=active?"Current budget remains "+oldName+".":released?"Previous budget was checked in; its external file is safe. Inspect the storage status before retrying.":"No budget was switched.";
  loadMessage=stage+" failed: "+(e.message||e.name||String(e))+". "+retained;
  const failure=Object.assign(Error(loadMessage),{code:e.code,cause:e});log("ERROR "+loadMessage);throw failure;
 }
}
function choose(recovery=false){return ()=>{
 if(busy||storageBusy||sync.running||permissionBusy){loadStage("Database storage is busy. Try again when the current operation finishes.");return;}
 error="";loadMessage="";window.MFPBudgetPickerActive=true;
 let selected;try{selected=provider.pick();}catch(e){window.MFPBudgetPickerActive=false;report(e);alert("Could not open file picker: "+e.message);return;}
 storageTask(async()=>{
  let handle;
  try{[handle]=await selected;}catch(e){if(e.name==="AbortError"){loadStage("File selection cancelled; current budget unchanged.");return;}throw e;}
  if(!handle){loadStage("No file selected; current budget unchanged.");return;}
  await exclusive(async()=>{
   if(recovery){await handle.requestPermission({mode:"readwrite"});if(await provider.attachRecovery(handle)){await refreshPermission();permissionAttempted=false;sync.manualSuccess();sync.setEnabled(true);loadStage("Connected "+handle.name+".");}}
   else await switchTo(handle);
  },{guard:true});
 }).catch(e=>{report(e);alert((recovery?"Recovery failed: ":"Could not switch budgets: ")+e.message);}).finally(()=>{window.MFPBudgetPickerActive=false;render();});
};}
export function installPanel(){
 const host=$("accountContent");if(!host||$("pageTitle")?.textContent!=="Settings")return;
 if($("mfp-database-storage")){render();return;}
 const section=document.createElement("section");section.id="mfp-database-storage";section.className="panel";section.innerHTML='<h3>Database Storage</h3><p id="integration-storage-status" role="status"></p><div class="mfp-settings-actions"><button class="mfp-settings-action" id="integration-authorize">Grant write permission</button><button class="mfp-settings-action" id="integration-checkin">Check In Now</button><button class="mfp-settings-action" id="integration-verify">Verify Database</button></div><p>Automatic saving writes a verified snapshot of the working database to the primary file. Check In Now writes and verifies the captured revision immediately. For another device or user to open the current file, finish editing and confirm that all changes are saved here. Conflicts stop external writes.</p><details><summary>Database diagnostics</summary><button class="mfp-settings-action" id="integration-copy-log">Copy Diagnostics</button><pre id="integration-diagnostics" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto"></pre></details><details><summary>Storage recovery tools</summary><p>For a missing or conflicting external file, preserve the working copy in a new file. These are not encrypted backup operations.</p><div class="mfp-settings-actions"><button class="mfp-settings-action" id="integration-recover">Recover to new file — download</button><button class="mfp-settings-action" id="integration-attach" hidden>Connect recovered file</button><button class="mfp-settings-action" id="integration-clear">Clear failed open journal</button></div><p id="integration-recovery-name"></p></details>';
 const load=document.createElement("section");load.id="local-database-setup";load.className="panel";load.innerHTML='<h3>Load Budget</h3><p id="integration-load-status"></p><p>Choose a local schema-6 budget file. For an older schema-5 budget, use Upgrade Schema 5 in Backup &amp; Recovery. Switching budgets checks in and verifies the current file first. Export creates a separate, unencrypted SQLite file.</p><div class="mfp-settings-actions"><button type="button" class="mfp-settings-action" id="integration-open">Load Budget</button><button type="button" class="mfp-settings-action" id="integration-export">Export Budget (Unencrypted)</button></div>';host.prepend(load);load.after(section);backups.install(host);
 
 $("integration-open").onclick=choose();
 $("integration-attach").onclick=choose(true);
 $("integration-authorize").onclick=()=>authorizeFile();
 $("integration-checkin").onclick=()=>authorizeFile({checkIn:true});
 $("integration-export").onclick=action(()=>exclusive(async()=>download(await rpc("exportCopy"),"MFP-integration-working-"+crypto.randomUUID().slice(0,8)+".sqlite"),{guard:true}));
 $("integration-recover").onclick=action(()=>storageTask(()=>exclusive(async()=>{const out=await provider.prepareRecovery();sync.setEnabled(false);download(out.bytes,out.name);},{guard:true})));
 $("integration-clear").onclick=action(()=>storageTask(()=>exclusive(()=>provider.clearFailedJournal(),{guard:true})));
 $("integration-verify").onclick=action(()=>exclusive(async()=>{const v=await rpc("verifyBudget"),links=await rpc("verifyTransactionLinks");log("Verification "+JSON.stringify({checks:v.checks,links}));alert(Object.values(v.checks).concat(Object.values(links)).every(x=>x===0)?"Database verification passed.":"Database verification failed. See diagnostics.");},{guard:true}));
 $("integration-copy-log").onclick=action(()=>navigator.clipboard.writeText("MFP integration v329\n"+logs.join("\n")));
 render();
}
const reads=["loadReconciliation","prepareBudgetFile","readImportConfiguration","readImportPreviewData","loadMetadata","queryGridBlock","queryTransactionBlock","locateTransaction","captureConcurrency","getTransactionForEdit","loadCategoryCatalog","loadBudgetWindow","loadBudgetSummary","loadBudgetMonth","loadBudgetActivityTransactions","historyDetails"];
export const api=Object.freeze({
 initializeStorage,
 finishReconciliation:(...args)=>write("finishReconciliation",args,{refresh:false}),
 ...Object.fromEntries(reads.map(n=>[n,(...args)=>read(n,...args)])),
 ordinaryTransaction:(next,old,remove,baseline)=>remove?write("deleteSelectedTransactions",[[old.id],baseline]):write("ordinaryTransaction",[next,old,false,baseline]),
 ...Object.fromEntries(["deleteSelectedTransactions","changeSelectedTransactionCategory","moveSelectedTransactions","setSelectedTransactionStatus"].map(n=>[n,(...args)=>write(n,args)])),
 commitEmpowerImport:(raw,selection,baseline,draftId,onCommitted)=>write("commitEmpowerImport",[raw,selection,baseline,draftId],{onCommitted}),
 saveImportConfiguration:(config,baseline)=>write("saveImportConfiguration",[config,baseline],{refresh:false}),
 saveAccount:(account,values,baseline)=>write("maintainAccount",[account?.id??null,values,baseline]),
 saveAccountOrder:async ids=>{await initializeStorage();if(!active)throw Error("Open a budget in Settings.");const result=await exclusive(async()=>rpc("saveAccountOrder",ids,await rpc("captureConcurrency")));notifyHistory();return result;},
 saveBudgetAssignment:(month,id,amount,months,baseline,previous,previousHandling)=>write("saveBudgetAssignment",[month,id,amount,months,baseline,previous,previousHandling],{refresh:false}),
 saveBudgetOrder:(groups,categories,baseline)=>write("saveBudgetOrder",[groups,categories,baseline],{refresh:false}),
 saveBudgetCategory:(...args)=>write("saveBudgetCategory",args,{refresh:false}),
 saveOverspendingHandling:(...args)=>write("saveOverspendingHandling",args,{refresh:false}),
 copyBudgetForward:(...args)=>write("copyBudgetForward",args,{refresh:false}),
 historyInfo:()=>read("historyList"),
 clearHistory:expected=>write("clearHistory",[expected],{refresh:false}),
 undo:(count,expected)=>write("undo",[count,expected]),
 redo:(count,expected)=>write("redo",[count,expected])
});
