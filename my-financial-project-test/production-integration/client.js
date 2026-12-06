import {SERVICE_VERSION,assertMethod} from "./service-contract.js?v=20261205-341";
import {WorkerTransport} from "./worker-transport.js?v=20261204-296";
/* Domain RPC client: transport-independent, one session ID, revision notifications. */
export class DatabaseClient extends EventTarget{
 #transport;#pending=new Map();#id=0;#closed=false;#session=crypto.randomUUID();
 revision=null;
 constructor(target=new URL("./worker.js?v=20261206-345",import.meta.url).href){super();this.#transport=typeof target==="string"?new WorkerTransport(target):target;
  this.#transport.addEventListener("message",e=>{const m=e.detail;if(m.type){this.dispatchEvent(new CustomEvent(m.type,{detail:m}));return;}const p=this.#pending.get(m.id);if(!p)return;
   if(m.session!==this.#session||m.version!==SERVICE_VERSION){this.close("Database service protocol mismatch. Refresh to reconnect.");return;}
   this.#pending.delete(m.id);clearTimeout(p.timer);const previous=this.revision;this.revision=m.revision??null;
   if(previous!==this.revision)this.dispatchEvent(new CustomEvent("revision",{detail:{previous,revision:this.revision,method:p.method}}));
   if(m.ok)p.resolve({value:m.value,ms:m.ms});else p.reject(Object.assign(Error(m.error),{code:m.code}));
  });
  this.#transport.addEventListener("failure",e=>this.close(e.detail));
 }
 request(method,...args){if(this.#closed)return Promise.reject(Error("Connection closed; refresh to reopen."));try{assertMethod(method);}catch(e){return Promise.reject(e);}
  return new Promise((resolve,reject)=>{const id=++this.#id,timer=setTimeout(()=>this.close("Timed out: "+method+". Reopen and verify committed values."),120000);this.#pending.set(id,{resolve,reject,timer,method});try{this.#transport.send({id,method,args,session:this.#session,version:SERVICE_VERSION});}catch(e){clearTimeout(timer);this.#pending.delete(id);reject(e);}});
 }
 close(reason="Connection closed."){if(this.#closed)return;this.#closed=true;this.#transport.close();for(const p of this.#pending.values()){clearTimeout(p.timer);p.reject(Error(reason));}this.#pending.clear();this.dispatchEvent(new CustomEvent("closed",{detail:reason}));}
}
