import {DatabaseClient} from "./client.js?v=20261204-296";
import {LocalCheckout} from "./checkout.js?v=20261204-301";
import {AutoSync} from "./auto-sync.js?v=20261204-301";
import {SnapshotSyncClient} from "./snapshot-sync-client.js?v=20261204-296";

const $=id=>document.getElementById(id);
const client=new DatabaseClient("./worker.js?v=20261204-300&slot=checkout");
let queue=Promise.resolve(),busy=0,storageBusy=false,guards=0,active=false,ready=null,error="",progress="",filePermission="unknown",permissionAttempted=false,permissionBusy=false;
const logs=[];
function log(message){logs.push(new Date().toLocaleTimeString()+" "+message);if(logs.length>500)logs.shift();console.info("MFP integration",message);}
async function rpc(method,...args){const {value,ms}=await client.request(method,...args);log(method+" · "+ms.toFixed(1)+" ms");return value;}
const background=new SnapshotSyncClient(log),provider=new LocalCheckout(rpc,log,background);
function paintGuard(){const e=$("mfp-storage-guard");if(e){e.hidden=!guards;e.style.display=guards?"flex":"none";e.querySelector("strong").textContent=progress||"Checking database…";}}
export function holdStorageGuard(){guards++;paintGuard();let done=false;return ()=>{if(!done){done=true;guards--;paintGuard();}};}
for(const type of ["pointerdown","click","keydown","beforeinput","submit"])window.addEventListener(type,e=>{if(guards){e.preventDefault();e.stopImmediatePropagation();}},true);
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
window.addEventListener("online",()=>sync.wake({verify:true,retry:true}));
document.addEventListener("visibilitychange",()=>{if(!document.hidden){refreshPermission();sync.wake({verify:true,retry:true});}});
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
function firstPermissionGesture(e){if(!e.isTrusted||permissionAttempted||permissionBusy||guards||storageBusy||sync.running||!active||!provider.status(client.revision).bound||provider.status(client.revision).recovery||filePermission!=="prompt")return;if(e.target?.closest?.("#mfp-database-storage,#integration-save-state"))return;if(e.type==="keydown"&&(e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.key==="Escape"||e.key==="Tab"))return;void authorizeFile();}
window.addEventListener("click",firstPermissionGesture,true);window.addEventListener("keydown",firstPermissionGesture,true);
function render(){
 const s=sync.state(),label=$("integration-save-state");
 if(label){const permissionBlocked=sync.error?.code==="MFP_EXTERNAL_PERMISSION",warning=!!error||s.kind==="warning"||s.kind==="conflict";label.hidden=!warning;label.style.display=warning?"block":"none";$("integration-save-message").textContent=warning?(error?error+" · ":"")+s.text:"";const button=$("integration-banner-authorize");button.hidden=!permissionBlocked||!warning;button.disabled=permissionBusy||storageBusy||sync.running;button.onclick=()=>authorizeFile();}
 if($("dbBuild"))$("dbBuild").textContent=active?"DB 6 · OPFS":"DB —";
 const info=$("integration-storage-status");if(info)info.textContent=(provider.status(client.revision).name||"No test file selected")+" · "+s.text+(error?" · "+error:"");
 const diagnostics=$("integration-diagnostics");if(diagnostics)diagnostics.textContent=logs.join("\n");
 const st=provider.status(client.revision);
 for(const [id,disabled] of Object.entries({"integration-open":busy||active||st.hasJournal||!st.available,"integration-authorize":busy||!st.bound,"integration-checkin":busy||!st.bound||st.recovery,"integration-export":busy||!active,"integration-recover":busy||!st.bound,"integration-attach":busy||!st.recovery||!st.available,"integration-clear":busy||active||!st.hasJournal,"integration-verify":busy||!active})){
  if($(id))$(id).disabled=!!disabled||storageBusy||sync.running||permissionBusy;
 }
 if($("integration-attach"))$("integration-attach").hidden=!st.recovery;
 if($("integration-authorize"))$("integration-authorize").hidden=!st.bound||filePermission==="granted";
 if($("integration-recovery-name"))$("integration-recovery-name").textContent=st.recovery?"Select "+st.recoveryName+" from Downloads before editing further.":"";
}
function report(e){if(e?.name==="AbortError"){log("File picker cancelled.");return;}error=e.message||String(e);log("ERROR "+error);render();}
function changed(){window.dispatchEvent(new Event("mfp-undo-changed"));window.dispatchEvent(new CustomEvent("mfp-database-installed",{detail:{}}));}
function notifyHistory(){window.dispatchEvent(new Event("mfp-undo-changed"));}
async function initializeStorage(){
 if(ready)return ready;
 ready=exclusive(async()=>{const r=await rpc("initializeStorage");await provider.load();active=!!r.connected;error="";await refreshPermission();sync.setEnabled(true);sync.contextChanged();return r;},{guard:true}).catch(e=>{report(e);throw e;});return ready;
}
async function read(method,...args){await initializeStorage();return exclusive(()=>rpc(method,...args));}
async function write(method,args,{refresh=true}={}){
 await initializeStorage();if(!active)throw Error("Open a test database in Settings.");
 const result=await exclusive(()=>rpc(method,...args));if(refresh)changed();else notifyHistory();return result;
}
function download(bytes,name){const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([bytes],{type:"application/vnd.sqlite3"}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);}
function action(fn){return ()=>{error="";Promise.resolve().then(fn).catch(report).finally(render);};}
function choose(recovery=false){return ()=>{
 if(busy||storageBusy||sync.running)return;error="";
 let selected;try{selected=provider.pick();}catch(e){report(e);return;}
 storageTask(()=>exclusive(async()=>{const [handle]=await selected;if(!handle)return;try{filePermission=await handle.requestPermission({mode:"readwrite"});}catch(e){log("File permission deferred until next user interaction: "+e.message);filePermission="unknown";}if(recovery){if(await provider.attachRecovery(handle)){await refreshPermission();permissionAttempted=false;sync.manualSuccess();sync.setEnabled(true);}}else{const result=await provider.begin(handle);if(result){active=true;await refreshPermission();permissionAttempted=false;sync.contextChanged();sync.setEnabled(true);changed();}}},{guard:true})).catch(report);
};}
export function installPanel(){
 const host=$("accountContent");if(!host||$("pageTitle")?.textContent!=="Settings")return;
 if($("mfp-database-storage")){render();return;}
 const section=document.createElement("section");section.id="mfp-database-storage";section.className="panel";section.innerHTML='<h3>Database Storage</h3><p><strong>Integration v301 — test copy only.</strong> Select a separate exported schema 6 SQLite file. Do not select a file in use by the old test workspace or another device. Your production v278 database is not opened or migrated here.</p><p id="integration-storage-status"></p><div style="display:flex;flex-wrap:wrap;gap:8px"><button id="integration-open">Open test database</button><button id="integration-authorize">Grant write permission</button><button id="integration-checkin">Check in now</button><button id="integration-export">Export working copy</button><button id="integration-recover">Recover to new file — download</button><button id="integration-attach" hidden>Connect recovered file</button><button id="integration-clear">Clear failed open journal</button><button id="integration-verify">Verify database</button></div><p id="integration-recovery-name"></p><p>Automatic saving is enabled for connected test files. Continue editing during saves; a separate worker verifies and writes the captured revision. Check save status here; keep the application open until external saving completes. File access is requested when needed. Conflicts stop external writes. OneDrive, encrypted backups and imports are not enabled in this build.</p><details><summary>Database diagnostics</summary><button id="integration-copy-log">Copy diagnostics</button><pre id="integration-diagnostics" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto"></pre></details>';
 host.prepend(section);
 $("integration-open").onclick=choose();
 $("integration-attach").onclick=choose(true);
 $("integration-authorize").onclick=()=>authorizeFile();
 $("integration-checkin").onclick=()=>authorizeFile({checkIn:true});
 $("integration-export").onclick=action(()=>exclusive(async()=>download(await rpc("exportCopy"),"MFP-integration-working-"+crypto.randomUUID().slice(0,8)+".sqlite"),{guard:true}));
 $("integration-recover").onclick=action(()=>storageTask(()=>exclusive(async()=>{const out=await provider.prepareRecovery();sync.setEnabled(false);download(out.bytes,out.name);},{guard:true})));
 $("integration-clear").onclick=action(()=>storageTask(()=>exclusive(()=>provider.clearFailedJournal(),{guard:true})));
 $("integration-verify").onclick=action(()=>exclusive(async()=>{const v=await rpc("verifyBudget"),links=await rpc("verifyTransactionLinks");log("Verification "+JSON.stringify({checks:v.checks,links}));alert(Object.values(v.checks).concat(Object.values(links)).every(x=>x===0)?"Database verification passed.":"Database verification failed. See diagnostics.");},{guard:true}));
 $("integration-copy-log").onclick=action(()=>navigator.clipboard.writeText("MFP integration v301\n"+logs.join("\n")));
 render();
}
const reads=["loadMetadata","queryGridBlock","queryTransactionBlock","locateTransaction","captureConcurrency","getTransactionForEdit","loadCategoryCatalog","loadBudgetWindow","loadBudgetSummary","loadBudgetMonth","loadBudgetActivityTransactions","historyDetails"];
export const api=Object.freeze({
 initializeStorage,
 ...Object.fromEntries(reads.map(n=>[n,(...args)=>read(n,...args)])),
 ordinaryTransaction:(next,old,remove,baseline)=>remove?write("deleteSelectedTransactions",[[old.id],baseline]):write("ordinaryTransaction",[next,old,false,baseline]),
 ...Object.fromEntries(["deleteSelectedTransactions","changeSelectedTransactionCategory","moveSelectedTransactions","setSelectedTransactionStatus"].map(n=>[n,(...args)=>write(n,args)])),
 saveAccount:(account,values,baseline)=>write("maintainAccount",[account?.id??null,values,baseline]),
 saveAccountOrder:async ids=>{await initializeStorage();if(!active)throw Error("Open a test database in Settings.");const result=await exclusive(async()=>rpc("saveAccountOrder",ids,await rpc("captureConcurrency")));notifyHistory();return result;},
 saveBudgetAssignment:(month,id,amount,months,baseline)=>write("saveBudgetAssignment",[month,id,amount,months,baseline],{refresh:false}),
 saveBudgetOrder:(groups,categories,baseline)=>write("saveBudgetOrder",[groups,categories,baseline],{refresh:false}),
 saveBudgetCategory:(...args)=>write("saveBudgetCategory",args,{refresh:false}),
 saveOverspendingHandling:(...args)=>write("saveOverspendingHandling",args,{refresh:false}),
 copyBudgetForward:(...args)=>write("copyBudgetForward",args,{refresh:false}),
 historyInfo:()=>read("historyList"),
 clearHistory:expected=>write("clearHistory",[expected],{refresh:false}),
 undo:(count,expected)=>write("undo",[count,expected]),
 redo:(count,expected)=>write("redo",[count,expected])
});
