/* Separate worker lifetime; no database RPC is queued behind external I/O. */
export class SnapshotSyncClient{
 constructor(log){this.log=log;this.worker=null;this.pending=new Map();this.id=0;}
 open(){
  if(this.worker)return;
  const worker=new Worker(new URL("./snapshot-sync-worker.js?v=20261208-402",import.meta.url),{type:"module"});this.worker=worker;
  worker.onmessage=e=>{if(this.worker!==worker)return;const m=e.data;if(m.type==="progress"){this.log(m.message);return;}const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);clearTimeout(p.timer);if(m.ok)p.resolve(m.value);else p.reject(Object.assign(Error(m.error),{code:m.code,name:m.name||"Error"}));};
  worker.onerror=e=>{e.preventDefault();if(this.worker===worker)this.close(e.message||"Synchronization worker failed.");};
  worker.onmessageerror=()=>{if(this.worker===worker)this.close("Invalid synchronization worker response.");};
 }
 request(method,args=[],transfer=[]){
  this.open();const id=++this.id;
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>this.close("Synchronization timed out. Working database and recovery journal retained."),180000);this.pending.set(id,{resolve,reject,timer});
   try{this.worker.postMessage({id,method,args},transfer);}catch(e){clearTimeout(timer);this.pending.delete(id);reject(e);}
  });
 }
 externalFingerprint(handle){return this.request("externalFingerprint",[handle]);}
 prepare(bytes,rev,id){const owned=bytes.byteOffset===0&&bytes.byteLength===bytes.buffer.byteLength?bytes:new Uint8Array(bytes);return this.request("prepare",[owned,rev,id],[owned.buffer]);}
 write(handle,token,baseline,fingerprint){return this.request("write",[handle,token,baseline,fingerprint]);}
 discard(token){return this.worker?this.request("discard",[token]):Promise.resolve();}
 close(message){const w=this.worker;this.worker=null;w?.terminate();for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(Error(message));}this.pending.clear();}
}
