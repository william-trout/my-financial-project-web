import {verifyBudgetImage,verifyLinks} from "./snapshot-integrity.js?v=20261212-560";
/* No connection to the live database, and no OPFS access. This worker owns
   an immutable exported image only until its external write completes. */
const CDN="https://cdn.jsdelivr.net/npm/@sqlite.org/sqlite-wasm@3.53.4-build1/dist/";
let sqlitePromise,prepared=null,queue=Promise.resolve();
const progress=message=>postMessage({type:"progress",message});
const matches=(a,b)=>!!a&&!!b&&a.size===b.size&&a.hash===b.hash;
const conflict=()=>Object.assign(Error("External database changed. Automatic save refused; both versions retained."),{code:"MFP_EXTERNAL_CONFLICT"});
async function fingerprint(bytes){return {size:bytes.byteLength,hash:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("")};}
async function externalFingerprint(handle){try{return await fingerprint(new Uint8Array(await (await handle.getFile()).arrayBuffer()));}catch(e){if(e.name==="NotFoundError")throw Object.assign(Error("External database file missing. Working database retained."),{code:"MFP_EXTERNAL_MISSING"});throw e;}}
async function prepare(bytes,revision,id){
 prepared=null;
 if(!(bytes instanceof Uint8Array)||!bytes.byteLength||!revision||!id)throw Error("Invalid snapshot.");
 const sqlite=await (sqlitePromise??=(async()=>{const mod=await import(CDN+"index.mjs");return mod.default({locateFile:f=>CDN+f,print:()=>{},printErr:()=>{}});})().catch(e=>{sqlitePromise=null;throw e;}));
 const db=new sqlite.oo1.DB(":memory:","c");
 let ptr=0;
 try{
  // Fixed-size read-only deserialization. We own the allocation and free it
  // only after SQLite has closed the in-memory connection.
  ptr=sqlite.wasm.allocFromTypedArray(bytes);
  db.checkRc(sqlite.capi.sqlite3_deserialize(db.pointer,"main",ptr,bytes.byteLength,bytes.byteLength,sqlite.capi.SQLITE_DESERIALIZE_READONLY));
  db.exec("PRAGMA query_only=ON; PRAGMA temp_store=MEMORY;");
  const value=(sql,bind=[])=>db.exec({sql,...(bind.length?{bind}:{}),rowMode:"array",returnValue:"resultRows"})[0]?.[0];
  const schema=Number(value("PRAGMA user_version"));if(schema!==10)throw Error("Snapshot schema mismatch (DS"+schema+"; expected DS10); external file untouched.");
  if(value("SELECT revision FROM mfp_opfs_stage1_meta WHERE id=1")!==revision)throw Error("Snapshot revision mismatch; external file untouched.");
  if(value("SELECT value FROM mfp_s6_settings WHERE key=?",["local-checkout-session"])!==id)throw Error("Snapshot checkout identity mismatch; external file untouched.");
  progress("Verify immutable snapshot (database remains available)");
  const v=verifyBudgetImage(db,revision,progress),links=verifyLinks(db);
  if([...Object.values(v.checks),...Object.values(links)].some(n=>n!==0))throw Error("Snapshot integrity check failed; external file untouched.");
 }finally{try{db.close();}finally{if(ptr)sqlite.wasm.dealloc(ptr);}}
 const finger=await fingerprint(bytes),token=crypto.randomUUID();
 prepared={bytes,token,finger,revision};
 return {token,fingerprint:finger};
}
async function write(handle,token,baseline,expected){
 const p=prepared;if(!p||p.token!==token||!matches(p.finger,expected))throw Error("Verified snapshot no longer available; retry saving.");
 let writer=null;
 try{
  progress("Write verified snapshot to external file");
  if(!matches(await externalFingerprint(handle),baseline))throw conflict();
  writer=await handle.createWritable({keepExistingData:false,mode:"exclusive"});
  await writer.write(p.bytes);
  if(!matches(await externalFingerprint(handle),baseline))throw conflict();
  await writer.close();writer=null;
  const actual=await externalFingerprint(handle);
  if(!matches(actual,p.finger))throw Error("External read-back verification failed; pending recovery journal retained.");
  return actual;
 }finally{if(writer)try{await writer.abort();}catch{}prepared=null;}
}
const operations={externalFingerprint,prepare,write,discard:token=>{if(prepared?.token===token)prepared=null;}};
self.onmessage=e=>{const {id,method,args=[]}=e.data;queue=queue.catch(()=>{}).then(async()=>{try{if(!Object.hasOwn(operations,method))throw Error("Unsupported synchronization operation.");postMessage({id,ok:true,value:await operations[method](...args)});}catch(e){postMessage({id,ok:false,error:e.message||String(e),code:e.code,name:e.name});}});};
