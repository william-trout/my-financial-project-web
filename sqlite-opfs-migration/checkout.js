/* Only handle + recovery journal are stored in IndexedDB. Financial data stays in OPFS. */
const DB="mfp-local-checkout-lab-v289",STORE="journal",KEY="session";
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
async function snapshot(handle){try{const f=await handle.getFile(),bytes=new Uint8Array(await f.arrayBuffer());return {bytes,fingerprint:await fingerprint(bytes)};}catch(e){if(e.name==="NotFoundError")throw Error("External database file cannot be located. Your OPFS working copy is safe. Restore the original filename/location and reconnect.");throw e;}}
async function permission(handle,request=false){const opts={mode:"readwrite"};if(await handle.queryPermission(opts)==="granted")return true;return request&&await handle.requestPermission(opts)==="granted";}
export class LocalCheckout{
 constructor(rpc,log){this.rpc=rpc;this.log=log;this.record=null;this.identity={connected:false};this.available=typeof window.showOpenFilePicker==="function";}
 async load(){this.record=await store(null,true);this.identity=await this.rpc("checkoutIdentity");if(this.record&&!this.identity.connected&&this.record.phase==="releasing"){await store(null);this.record=null;}return this.status();}
 status(currentRevision){
  const r=this.record,i=this.identity,valid=!!(i.connected&&r&&r.id===i.id);
  return {available:this.available,connected:i.connected,bound:valid,name:r?.name??"",pending:!!r?.pending,phase:r?.phase??"",hasJournal:!!r,clean:valid&&!r.pending&&r.lastCheckedRevision!=null&&r.lastCheckedRevision===(currentRevision??i.revision)};
 }
 async save(record){await store(record);this.record=record;}
 // Start picker directly in a user click; no prior asynchronous storage work.
 pick(){if(!this.available)throw Error("This browser cannot select a writable local file. Exporting a copy remains available.");return window.showOpenFilePicker({multiple:false,types:[{description:"SQLite test file",accept:{"application/vnd.sqlite3":[".sqlite",".db",".sqlite3"]}}]});}
 async begin(handle){
  if(this.identity.connected||this.record)throw Error("A checkout or recovery journal already exists.");
  const source=await snapshot(handle),id=crypto.randomUUID();
  this.log("Selected external test file: "+handle.name);
  await this.rpc("validateCheckoutFile",source.bytes);
  this.log("Validated schema 6 and migration test marker.");
  if(!window.confirm("Check out this exported test database?\n\n"+handle.name+"\n\nOnly explicit Check in will write to this selected file."))return null;
  const record={id,name:handle.name,handle,baseline:source.fingerprint,lastCheckedRevision:null,pending:null,phase:"checking-out"};
  // Persist before importing. If interrupted, never silently attach a different file.
  await this.save(record);this.log("Checkout source SHA-256 "+source.fingerprint.hash.slice(0,16)+"… · "+source.fingerprint.size+" bytes");
  try{
   const result=await this.rpc("checkoutImport",source.bytes,id);
   this.identity=await this.rpc("checkoutIdentity");if(this.identity.id!==id)throw Error("Checkout identity verification failed.");
   await this.save({...record,phase:"active"});return result;
  }catch(e){
   // Keep the journal and any installed copy, even if recovery is necessary.
   try{this.identity=await this.rpc("checkoutIdentity");}catch{}
   throw e;
  }
 }
 async authorize(){const r=this.record;if(!r?.handle)throw Error("No external file handle is stored.");if(await r.handle.requestPermission({mode:"readwrite"})!=="granted")throw Error("Write permission was not granted. Working copy is safe.");return true;}
 async reconnect(handle){
  const r=this.record;if(!r?.handle)throw Error("No checkout journal.");
  if(!await r.handle.isSameEntry(handle))throw Error("Select the exact same external test file. The selected file is different.");
  await this.save({...r,handle});this.log("Reconnected to original checkout file.");
 }
 async reconcile(){
  const r=this.record;if(!r||!this.identity.connected||this.identity.id!==r.id)throw Error("Checkout journal and working copy do not match. Export the working copy for recovery.");
  const external=await snapshot(r.handle),disposition=pendingDisposition(r,external.fingerprint);
  if(disposition==="conflict")throw Error("External file changed since checkout. No overwrite performed. Export your OPFS copy separately to preserve both versions.");
  if(disposition==="completed"){
   await this.save({...r,baseline:r.pending.fingerprint,lastCheckedRevision:r.pending.revision,pending:null,phase:"active"});
   this.log("Recovered previously completed check-in by matching its SHA-256.");
  }
  return external.fingerprint;
 }
 async checkIn(){
  if(!this.record?.handle||!await permission(this.record.handle))throw Error("Grant write permission before checking in.");
  this.identity=await this.rpc("checkoutIdentity");
  await this.reconcile();
  let r=this.record;
  if(r.lastCheckedRevision===this.identity.revision&&!r.pending){this.log("Already checked in; external hash verified.");return;}
  const result=await this.rpc("checkoutExport",r.id,this.identity.revision),finger=await fingerprint(result.bytes);
  // Save intended hash durably before touching the external file.
  r={...r,pending:{fingerprint:finger,revision:result.revision},phase:"writing"};await this.save(r);
  let writer;
  try{
   if(!matches((await snapshot(r.handle)).fingerprint,r.baseline))throw Error("External file changed before check-in; no overwrite performed.");
   // Exclusive writable stream when supported; browsers may ignore this option.
   writer=await r.handle.createWritable({keepExistingData:false,mode:"exclusive"});
   await writer.write(result.bytes);
   // The API stages writes until close. Recheck original file immediately
   // before committing the staged bytes. No cross-process atomic CAS exists.
   if(!matches((await snapshot(r.handle)).fingerprint,r.baseline))throw Error("External file changed during check-in; staged write aborted.");
   await writer.close();writer=null;
   const written=(await snapshot(r.handle)).fingerprint;
   if(!matches(written,finger))throw Error("External read-back verification failed. OPFS working copy retained.");
   await this.save({...r,baseline:finger,lastCheckedRevision:result.revision,pending:null,phase:"active"});
   this.log("Check-in verified by SHA-256 · "+finger.size+" bytes · "+finger.hash.slice(0,16)+"…");
  }catch(e){if(writer)try{await writer.abort();}catch{}throw e;}
 }
 async simulateConflict(){
  const r=this.record;if(!r?.handle||!await permission(r.handle))throw Error("Grant write permission before the conflict test.");
  this.identity=await this.rpc("checkoutIdentity");await this.reconcile();
  if(this.record.pending)throw Error("Complete pending check-in first.");
  const original=await snapshot(r.handle),altered=await this.rpc("simulatedExternalBytes",original.bytes),changed=await fingerprint(altered);
  if(matches(original.fingerprint,changed))throw Error("Test did not produce different bytes.");
  const replace=async(bytes,expected)=>{if(!matches((await snapshot(r.handle)).fingerprint,expected))throw Error("External file changed unexpectedly; no overwrite performed.");let stream=await r.handle.createWritable({keepExistingData:false,mode:"exclusive"});try{await stream.write(bytes);if(!matches((await snapshot(r.handle)).fingerprint,expected))throw Error("External file changed during test.");await stream.close();stream=null;}finally{if(stream)try{await stream.abort();}catch{}}};
  await replace(altered,original.fingerprint);
  let refused=false;
  try{await this.checkIn();}catch(e){if(e.message.startsWith("External file changed since checkout.")){refused=true;this.log("PASS conflict test: "+e.message);}else throw e;}
  finally{await replace(original.bytes,changed);if(!matches((await snapshot(r.handle)).fingerprint,original.fingerprint))throw Error("Conflict test restoration failed; retain OPFS copy.");this.log("Original external test file restored and hash verified.");}
  if(!refused)throw Error("FAIL: expected conflict rejection.");
 }
 async release(){
  this.identity=await this.rpc("checkoutIdentity");await this.reconcile();
  const r=this.record;if(r.pending||r.lastCheckedRevision!==this.identity.revision)throw Error("Check in all working changes before releasing this checkout.");
  await this.save({...r,phase:"releasing"});await this.rpc("checkoutRelease",r.id,this.identity.revision);this.identity={connected:false};await this.save(null);this.log("Verified checkout released; external test file retained.");
 }
 async clearFailedJournal(){
  this.identity=await this.rpc("checkoutIdentity");if(this.identity.connected)throw Error("A working copy exists; export it for recovery rather than clearing its journal.");
  await this.save(null);
 }
}
