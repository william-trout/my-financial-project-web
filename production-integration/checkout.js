/* Only handle + recovery journal are stored in IndexedDB. Financial data stays in OPFS. */
const DB="mfp-production-integration-checkout-v1",STORE="journal",KEY="session";
let dbPromise;
function database(){return dbPromise??=new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
export async function store(value,read=false,key=KEY){const db=await database();return new Promise((resolve,reject)=>{const t=db.transaction(STORE,read?"readonly":"readwrite"),s=t.objectStore(STORE),r=read?s.get(key):value==null?s.delete(key):s.put(value,key);let result;r.onsuccess=()=>result=r.result;t.oncomplete=()=>resolve(result??null);t.onabort=t.onerror=()=>reject(t.error||r.error||Error("Checkout recovery journal failed."));});}
export async function fingerprint(bytes){const a=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);return {size:a.byteLength,hash:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",a)),b=>b.toString(16).padStart(2,"0")).join("")};}
export function matches(a,b){return !!a&&!!b&&a.size===b.size&&a.hash===b.hash;}
export function pendingDisposition(record,external){
 if(record.pending&&matches(record.pending.fingerprint,external))return "completed";
 if(matches(record.baseline,external))return "baseline";
 return "conflict";
}
export const isCloud=handle=>handle?.mode==="onedrive";
export async function sameSource(a,b){if(isCloud(a)||isCloud(b))return isCloud(a)&&isCloud(b)&&a.driveId===b.driveId&&a.id===b.id;return a.isSameEntry(b);}
export async function snapshot(handle){try{if(isCloud(handle)){const r=await window.MFPOneDrive.readDatabase(handle);return {...r,fingerprint:await fingerprint(r.bytes)};}const f=await handle.getFile(),bytes=new Uint8Array(await f.arrayBuffer());return {bytes,fingerprint:await fingerprint(bytes)};}catch(e){if(e.name==="NotFoundError")throw Object.assign(Error("External database file cannot be located. Your OPFS working copy is safe. Reconnect the original or use Recover to new file."),{code:"MFP_EXTERNAL_MISSING"});throw e;}}
const conflictMessage="Check-in blocked: the external database has changed since checkout. Neither database was overwritten. Your changes are safe in OPFS; the external file retains its changes. Export your working copy separately to preserve both versions.";
const externalConflict=()=>Object.assign(Error(conflictMessage),{code:"MFP_EXTERNAL_CONFLICT"});
async function testBackup(id,create=false){
 if(!/^[0-9a-f-]{36}$/i.test(id))throw Error("Invalid checkout identity.");
 const root=await navigator.storage.getDirectory();
 return root.getFileHandle("mfp-production-integration-conflict-backup-"+id+".sqlite",{create});
}
async function deleteTestBackup(id){
 const root=await navigator.storage.getDirectory();
 try{await root.removeEntry("mfp-production-integration-conflict-backup-"+id+".sqlite");}catch(e){if(e.name!=="NotFoundError")throw e;}
}
async function replaceExternal(handle,bytes,expected){
 if(!matches((await snapshot(handle)).fingerprint,expected))throw externalConflict();
 let stream=await handle.createWritable({keepExistingData:false,mode:"exclusive"});
 try{await stream.write(bytes);if(!matches((await snapshot(handle)).fingerprint,expected))throw externalConflict();await stream.close();stream=null;}finally{if(stream)try{await stream.abort();}catch{}}
}
async function permission(handle){return await handle.queryPermission({mode:"readwrite"})==="granted";}
const permissionRequired=()=>Object.assign(Error("External file access required — use Check In Now. Your OPFS changes are retained."),{code:"MFP_EXTERNAL_PERMISSION"});
function activatedRecord(record,identity){
 return {...record,phase:"active",
  lastCheckedRevision:record.awaitingAttachment||record.upgradePending?null:identity.revision,
  ...(record.awaitingAttachment?{createdRevision:identity.revision}:{})};
}
export class LocalCheckout{
 constructor(rpc,log,background){this.rpc=rpc;this.log=log;this.background=background;this.record=null;this.identity={connected:false};this.available=typeof window.showOpenFilePicker==="function";}
 async load(){this.record=await store(null,true);this.identity=await this.rpc("checkoutIdentity");if(this.record?.phase==="switching"){const r=this.record;if(this.identity.connected&&this.identity.id===r.next?.id)await this.save(activatedRecord(r.next,this.identity));else if(this.identity.connected&&this.identity.id===r.id)await this.save(r.previous??null);else throw Error("Interrupted budget switch requires recovery; working database retained.");}if(this.record&&!this.identity.connected&&this.record.phase==="releasing"){await store(null);this.record=null;}if(this.record&&this.identity.connected&&this.record.id===this.identity.id&&this.identity.schema===10&&this.record.schema!==10){await this.save({...this.record,schema:10,upgradePending:true,lastCheckedRevision:null});}return this.status();}
 status(currentRevision){
  const r=this.record,i=this.identity,valid=!!(i.connected&&r&&r.id===i.id);
  return {available:this.available||!!window.MFPOneDrive,restoreHold:!!r?.restoreHold,upgradePending:!!r?.upgradePending,awaitingAttachment:!!r?.awaitingAttachment,source:r?.awaitingAttachment?"Device storage":isCloud(r?.handle)?"OneDrive":"Local File",connected:i.connected,bound:valid,name:r?.name??"",pending:!!r?.pending,recovery:!!r?.recovery,recoveryName:r?.recovery?.name??"",simulation:!!r?.simulation,conflict:!!r?.conflict,phase:r?.phase??"",hasJournal:!!r,clean:valid&&!r.awaitingAttachment&&!r.upgradePending&&!r.pending&&!r.simulation&&!r.conflict&&r.lastCheckedRevision!=null&&r.lastCheckedRevision===(currentRevision??i.revision)};
 }
 async save(record){await store(record);this.record=record;}
 // Start picker directly in a user click; no prior asynchronous storage work.
 pick(){if(!this.available)throw Error("This browser cannot select a writable local file. Exporting a copy remains available.");return window.showOpenFilePicker({multiple:false,types:[{description:"SQLite budget file",accept:{"application/vnd.sqlite3":[".sqlite",".db",".sqlite3"]}}]});}
 async begin(handle,{confirmed=false,source=null,createdName=null}={}){
  if(this.identity.connected||this.record)throw Error("A checkout or recovery journal already exists.");
  const awaitingAttachment=!handle&&!!createdName,name=handle?.name??createdName;
  if(!handle&&(!awaitingAttachment||!source))throw Error("No budget source selected.");
  source??=await snapshot(handle);const id=crypto.randomUUID();
  this.log((awaitingAttachment?"Created budget: ":"Selected external budget file: ")+name);
  await this.rpc("validateCheckoutFile",source.bytes);
  this.log("Validated budget schema and database marker.");
  if(!confirmed&&!window.confirm("Open this budget?\n\n"+name+"\n\nEdits are saved to the local working database. Check In Now updates this selected file; automatic check-in runs only when permission is already available. Keep a backup of your original database."))return null;
  const record={id,name,handle,awaitingAttachment,etag:source.etag??null,baseline:source.fingerprint,lastCheckedRevision:null,schema:10,upgradePending:new DataView(source.bytes.buffer,source.bytes.byteOffset,source.bytes.byteLength).getUint32(60)!==10,pending:null,phase:"checking-out"};
  // Persist before importing. If interrupted, never silently attach a different file.
  await this.save(record);this.log("Checkout source SHA-256 "+source.fingerprint.hash.slice(0,16)+"… · "+source.fingerprint.size+" bytes");
  try{
   const result=await this.rpc("checkoutImport",source.bytes,id);
   this.identity=await this.rpc("checkoutIdentity");if(this.identity.id!==id)throw Error("Checkout identity verification failed.");
   await this.save(activatedRecord(record,this.identity));return result;
  }catch(e){
   // Keep the journal and any installed copy, even if recovery is necessary.
   try{this.identity=await this.rpc("checkoutIdentity");}catch{}
   throw e;
  }
 }
 async permissionState(){return isCloud(this.record?.handle)?(await window.MFPOneDrive.writable()?"granted":"prompt"):this.record?.handle?await this.record.handle.queryPermission({mode:"readwrite"}):"unbound";}
 async authorize(){const r=this.record;if(!r?.handle)throw Error("No external file handle is stored.");if(isCloud(r.handle)){if(!await window.MFPOneDrive.connectDatabase("storage"))throw permissionRequired();return true;}if(await r.handle.requestPermission({mode:"readwrite"})!=="granted")throw permissionRequired();return true;}
 async reconnect(handle){
  const r=this.record;if(!r?.handle)throw Error("No checkout journal.");
  if(!await sameSource(r.handle,handle))throw Error("Select the exact same external database file. The selected file is different.");
  await this.save({...r,handle});this.log("Reconnected to original checkout file.");
 }
 async reconcile(){
  const r=this.record;if(!r||!this.identity.connected||this.identity.id!==r.id)throw Error("Checkout journal and working copy do not match. Export the working copy for recovery.");
  if(!r.handle)throw permissionRequired();
  const cloud=isCloud(r.handle),external=cloud?await snapshot(r.handle):{fingerprint:this.background?await this.background.externalFingerprint(r.handle):(await snapshot(r.handle)).fingerprint};let disposition=pendingDisposition(r,external.fingerprint);if(cloud&&disposition==="baseline"&&r.etag!==external.etag)disposition="conflict";
  if(disposition==="conflict"){if(!r.conflict)await this.save({...r,conflict:true});throw externalConflict();}
  if(r.simulation)throw Error("An interrupted legacy recovery requires attention. Export the working copy before proceeding.");
  if(disposition==="completed"){
   await this.save({...r,baseline:r.pending.fingerprint,etag:external.etag??r.etag,lastCheckedRevision:r.pending.revision,pending:null,phase:"active",conflict:false,upgradePending:false});
   this.log("Recovered previously completed check-in by matching its SHA-256.");
  }else if(r.conflict)await this.save({...r,conflict:false});
  return external.fingerprint;
 }
 async checkIn(){
  if(isCloud(this.record?.handle))return this.checkInCloud();if(!this.record?.handle||!await permission(this.record.handle))throw permissionRequired();
  this.identity=await this.rpc("checkoutIdentity");
  await this.reconcile();
  let r=this.record;
  if(r.recovery)throw Error("Complete recovery before saving.");
  if(r.lastCheckedRevision===this.identity.revision&&!r.pending){this.log("Already checked in; external hash verified.");return;}
  if(!this.background)throw Error("Synchronization worker unavailable.");
  let prepared;
  try{
   // Capture whichever committed revision is current when the database worker
   // reaches this request. Newer edits are permitted as soon as it responds.
   const result=await this.rpc("checkoutSnapshot",r.id);
   this.log("Snapshot captured · revision "+result.revision+"; editing may continue.");
   prepared=await this.background.prepare(result.bytes,result.revision,r.id);
   const finger=prepared.fingerprint;
   // Durable intent precedes every external write. Do not label later edits saved.
   r={...r,pending:{fingerprint:finger,revision:result.revision},phase:"writing"};await this.save(r);
   const written=await this.background.write(r.handle,prepared.token,r.baseline,finger);
   if(!matches(written,finger))throw Error("External read-back verification failed. Working copy retained.");
   await this.save({...r,baseline:finger,lastCheckedRevision:result.revision,pending:null,phase:"active",conflict:false,upgradePending:false});
   this.log("Check-in verified by SHA-256 · "+finger.size+" bytes · "+finger.hash.slice(0,16)+"… · revision "+result.revision);
  }catch(e){
   if(e.code==="MFP_EXTERNAL_CONFLICT"&&this.record&&!this.record.conflict)await this.save({...this.record,conflict:true});
   if(e.name==="NotAllowedError"||e.name==="SecurityError")throw permissionRequired();
   throw e;
  }finally{if(prepared)try{await this.background.discard(prepared.token);}catch{}}
 }
 async checkInCloud(){
  if(!await window.MFPOneDrive.writable())throw permissionRequired();
  this.identity=await this.rpc("checkoutIdentity");await this.reconcile();let r=this.record;
  if(r.recovery)throw Error("Complete recovery before saving.");
  if(r.lastCheckedRevision===this.identity.revision&&!r.pending)return;
  const result=await this.rpc("checkoutSnapshot",r.id),finger=await fingerprint(result.bytes);
  r={...r,pending:{fingerprint:finger,revision:result.revision},phase:"writing"};await this.save(r);
  try{await window.MFPOneDrive.writeDatabase(r.handle,result.bytes,r.etag);const external=await snapshot(r.handle);if(!matches(external.fingerprint,finger))throw Error("OneDrive read-back verification failed. Local changes retained.");await this.save({...r,etag:external.etag,baseline:finger,lastCheckedRevision:result.revision,pending:null,phase:"active",conflict:false,upgradePending:false});this.log("OneDrive check-in verified by SHA-256.");}catch(e){if(e.code==="MFP_EXTERNAL_CONFLICT")await this.save({...this.record,conflict:true});throw e;}
 }
 async switchBudget(handle,source,{createdName=null}={}){
  const previous=this.record;this.identity=await this.rpc("checkoutIdentity");
  if(!this.identity.connected)throw Error("The working database is not open. Reopen the application before switching.");
  const oldId=this.identity.id,oldRevision=this.identity.revision;
  // A stale or absent external-file journal cannot authorize a write. It also must not prevent a confirmed, rollback-protected load.
  const awaitingAttachment=!handle&&!!createdName,name=handle?.name??createdName;
  if(!handle&&(!awaitingAttachment||!source))throw Error("No budget source selected.");
  const id=crypto.randomUUID(),next={id,name,handle,awaitingAttachment,etag:source.etag??null,baseline:source.fingerprint,lastCheckedRevision:null,schema:10,upgradePending:new DataView(source.bytes.buffer,source.bytes.byteOffset,source.bytes.byteLength).getUint32(60)!==10,pending:null,phase:"active"};
  await this.save({...previous,id:oldId,phase:"switching",previous,next});
  try{
   const out=await this.rpc("restoreCheckout",source.bytes,oldId,oldRevision,id);
   this.identity=await this.rpc("checkoutIdentity");
   if(out.id!==id||this.identity.id!==id)throw Error("New checkout identity could not be verified.");
   await this.save(activatedRecord(next,this.identity));
   this.log("Switched budget to "+name+"; previous external file untouched.");
   return out;
  }catch(e){
   try{this.identity=await this.rpc("checkoutIdentity");if(this.identity.connected&&this.identity.id===oldId)await this.save(previous);else if(this.identity.connected&&this.identity.id===id)await this.save(activatedRecord(next,this.identity));}catch(recoveryError){this.log("Switch journal retained: "+recoveryError.message);}
   throw e;
  }
 }
 async attachCreated(handle){
  const r=this.record;this.identity=await this.rpc("checkoutIdentity");
  if(!r?.awaitingAttachment||r.handle||r.recovery||!this.identity.connected||r.id!==this.identity.id)throw Error("No newly created budget is waiting to be connected.");
  const selected=await snapshot(handle);
  if(!matches(selected.fingerprint,r.baseline))throw Error("This is not the original downloaded budget. Choose the exact new download, or export and connect a recovery copy. Your working data is unchanged.");
  await this.save({...r,name:handle.name,handle,awaitingAttachment:false,createdRevision:null,etag:selected.etag??null,baseline:selected.fingerprint,lastCheckedRevision:r.createdRevision??null,phase:"active"});
  this.log("Connected original downloaded budget by SHA-256. Working edits and history retained.");
  return true;
 }
 async prepareRecovery(){
  const r=this.record;this.identity=await this.rpc("checkoutIdentity");
  if(!r||!this.identity.connected||r.id!==this.identity.id)throw Error("Checkout identity mismatch. Export working copy for separate recovery.");
  const result=await this.rpc("checkoutExport",r.id,this.identity.revision);
  const fingerprintValue=await fingerprint(result.bytes),name="MFP-OPFS-schema10-recovered-"+crypto.randomUUID().slice(0,8)+".sqlite";
  await this.save({...r,recovery:{fingerprint:fingerprintValue,revision:result.revision,name}});
  this.log("Verified recovery export prepared · "+name+" · "+fingerprintValue.size+" bytes");
  return {bytes:result.bytes,name};
 }
 async attachRecovery(handle){
  const r=this.record,q=r?.recovery;
  this.identity=await this.rpc("checkoutIdentity");
  if(!q||!this.identity.connected||r.id!==this.identity.id)throw Error("No matching recovery export. Create a new recovery file first.");
  if(q.revision!==this.identity.revision)throw Error("Working database changed after export. Create a fresh recovery file; no file was overwritten.");
  if(handle.name===r.name)throw Error("Choose the newly downloaded recovery file, not the old filename.");
  const selected=await snapshot(handle);
  if(!matches(selected.fingerprint,q.fingerprint))throw Error("Selected file does not match the verified recovery export. Select the new download, or export again.");
  if(!window.confirm("Use this verified file as the new external database?\n\n"+handle.name+"\n\nThe former external file, if it still exists, will not be modified. Any simulated external changes belong to the old file. Your working database and undo history are retained. No merge is performed."))return false;
  // Retain the previous association and any simulation backup reference; no old file is written or removed.
  await store({...r,archivedAt:new Date().toISOString()},false,"archived-"+r.id+"-"+crypto.randomUUID());
  await this.save({...r,name:handle.name,handle,awaitingAttachment:false,createdRevision:null,etag:selected.etag??null,baseline:selected.fingerprint,lastCheckedRevision:q.revision,pending:null,simulation:null,conflict:false,recovery:null,phase:"active"});
  this.log("Recovery file verified by SHA-256 and attached · "+handle.name+" · "+selected.fingerprint.size+" bytes. Old file untouched; working database retained.");
  return true;
 }
 async restoreSimulation(){
  const r=this.record;if(!r?.simulation||!r.handle)throw Error("No simulated conflict to restore.");
  if(!await permission(r.handle))throw Error("Grant write permission before restoration.");
  this.identity=await this.rpc("checkoutIdentity");if(!this.identity.connected||this.identity.id!==r.id)throw Error("Checkout identity mismatch; recovery backup retained.");
  const s=r.simulation,original=await snapshot(await testBackup(s.backupId??r.id));
  if(!matches(original.fingerprint,s.original)||!matches(s.original,r.baseline))throw Error("Original backup failed verification; no overwrite performed.");
  const actual=await snapshot(r.handle);
  if(matches(actual.fingerprint,s.changed))await replaceExternal(r.handle,original.bytes,s.changed);
  else if(!matches(actual.fingerprint,s.original))throw Error("External file has additional changes. Restoration refused; both versions and the recovery backup are retained.");
  if(!matches((await snapshot(r.handle)).fingerprint,s.original))throw Error("Restoration verification failed; backup retained.");
  await this.save({...r,simulation:null,conflict:false});
  try{await deleteTestBackup(s.backupId??r.id);}catch(e){this.log("Restored successfully; redundant recovery backup could not be removed.");}
  this.log("Original external database file restored and hash verified. OPFS working changes remain intact.");
 }
 async release(){
  this.identity=await this.rpc("checkoutIdentity");await this.reconcile();
  const r=this.record;if(r.pending||r.lastCheckedRevision!==this.identity.revision)throw Error("Check in all working changes before releasing this checkout.");
  await this.save({...r,phase:"releasing"});await this.rpc("checkoutRelease",r.id,this.identity.revision);this.identity={connected:false};await this.save(null);this.log("Verified checkout released; external database file retained.");
 }
 async clearFailedJournal(){
  this.identity=await this.rpc("checkoutIdentity");if(this.identity.connected)throw Error("A working copy exists; export it for recovery rather than clearing its journal.");
  await this.save(null);
 }
}
