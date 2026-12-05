import {fingerprint,matches,store} from "./checkout.js?v=20261204-294";
const cloudConflict=()=>Object.assign(Error("OneDrive file changed since checkout. No overwrite performed. Export the working copy to preserve both versions."),{code:"MFP_EXTERNAL_CONFLICT"});
const GRAPH="https://graph.microsoft.com/v1.0",AUTH="https://login.microsoftonline.com/consumers/oauth2/v2.0",SCOPE="https://graph.microsoft.com/Files.ReadWrite",KEY="onedrive-session",PENDING="mfp-opfs-onedrive-pkce",CLIENT="mfp-onedrive-client-id";
export const redirect=location.origin+location.pathname;
const b64=a=>btoa(String.fromCharCode(...a)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
let token="",expires=0,authError="";
const params=new URLSearchParams(location.search);
let pending=null;try{pending=JSON.parse(sessionStorage.getItem(PENDING)||"null");}catch{}
export const oauthReturn=!!(pending&&(params.has("code")||params.has("error")));
if(oauthReturn){sessionStorage.removeItem(PENDING);history.replaceState(null,"",redirect+"?v=294&checkout=onedrive");}
export const connected=()=>!!token&&Date.now()<expires-30000;
export async function signIn(){
 let id=localStorage.getItem(CLIENT)||"";
 if(!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))id=prompt("Enter Microsoft application (client) ID",id)||"";
 if(!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))throw Error("A valid Microsoft application ID is required.");
 const verifier=random(),state=random(),challenge=b64(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))));
 localStorage.setItem(CLIENT,id);sessionStorage.setItem(PENDING,JSON.stringify({id,verifier,state,created:Date.now(),redirect}));
 location.assign(AUTH+"/authorize?"+new URLSearchParams({client_id:id,response_type:"code",redirect_uri:redirect,response_mode:"query",scope:SCOPE,state,code_challenge:challenge,code_challenge_method:"S256",prompt:"select_account"}));
}
export const ready=(async()=>{
 if(!oauthReturn)return;
 try{
  if(params.get("state")!==pending.state||pending.redirect!==redirect||Date.now()-pending.created>900000)throw Error("Microsoft authorization expired or state did not match.");
  if(params.has("error"))throw Error("Microsoft authorization failed: "+params.get("error"));
  const r=await fetch(AUTH+"/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:pending.id,grant_type:"authorization_code",code:params.get("code"),redirect_uri:redirect,code_verifier:pending.verifier,scope:SCOPE}),credentials:"omit",cache:"no-store"});
  const d=await r.json();if(!r.ok||!d.access_token)throw Error("Microsoft token exchange failed ("+r.status+"). Check SPA redirect registration.");
  if(d.scope&&!/(?:^|\s)(?:https:\/\/graph.microsoft.com\/)?Files.ReadWrite(?:\s|$)/i.test(d.scope))throw Error("Files.ReadWrite permission not granted.");
  token=d.access_token;expires=Date.now()+Number(d.expires_in||3600)*1000;
 }catch(e){authError=e.message;}
})();
export function connectionMessage(){return connected()?"OneDrive connected.":authError||"Sign in to OneDrive. The OPFS working copy is retained even when signed out.";}
async function graph(path,options={}){
 await ready;if(!connected())throw Error("Sign in to OneDrive again. Your OPFS copy is safe.");
 const url=new URL(path.startsWith("https://")?path:GRAPH+path);if(url.origin!=="https://graph.microsoft.com"||!url.pathname.startsWith("/v1.0/"))throw Error("Unexpected Graph endpoint.");
 const r=await fetch(url,{...options,headers:{Authorization:"Bearer "+token,...options.headers},cache:"no-store",credentials:"omit"});
 if(r.status===401){token="";throw Error("OneDrive sign-in expired; reconnect.");}
 if(r.status===412)throw cloudConflict();
 if(r.status===404)throw Error("OneDrive file cannot be located. Your OPFS copy is safe.");
 if(!r.ok)throw Error("OneDrive request failed ("+r.status+").");
 return r.json();
}
const itemPath=c=>"/drives/"+encodeURIComponent(c.driveId)+"/items/"+encodeURIComponent(c.id);
function assertMeta(c,m){if(m.id!==c.id||!m.file||!m.eTag||m.parentReference?.driveId!==c.driveId)throw Error("OneDrive file identity or version cannot be verified.");}
function secureUrl(value){const u=new URL(value);if(u.protocol!=="https:"||u.username||u.password)throw Error("Invalid OneDrive transfer URL.");return u.href;}
async function snapshot(c){
 const path=itemPath(c),m=await graph(path);assertMeta(c,m);const url=m["@microsoft.graph.downloadUrl"];if(!url)throw Error("OneDrive download URL unavailable.");
 const r=await fetch(secureUrl(url),{credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer"});if(!r.ok)throw Error("OneDrive download failed ("+r.status+").");
 const bytes=new Uint8Array(await r.arrayBuffer()),after=await graph(path);assertMeta(c,after);
 if(m.eTag!==after.eTag||bytes.length!==m.size)throw Error("OneDrive file changed while reading; retry.");
 return {bytes,fingerprint:await fingerprint(bytes),etag:m.eTag,name:m.name};
}
async function upload(c,bytes,etag,log){
 const path=itemPath(c),m=await graph(path);assertMeta(c,m);if(m.eTag!==etag)throw cloudConflict();
 const session=await graph(path+"/createUploadSession",{method:"POST",headers:{"If-Match":etag,"Content-Type":"application/json"},body:JSON.stringify({item:{"@microsoft.graph.conflictBehavior":"replace"}})});
 const url=secureUrl(session.uploadUrl),chunk=320*1024*16;
 try{
  for(let start=0;start<bytes.length;start+=chunk){
   const end=Math.min(bytes.length,start+chunk);if(end===bytes.length){const latest=await graph(path);assertMeta(c,latest);if(latest.eTag!==etag)throw cloudConflict();}
   const r=await fetch(url,{method:"PUT",headers:{"Content-Range":"bytes "+start+"-"+(end-1)+"/"+bytes.length,"Content-Type":"application/octet-stream"},body:bytes.slice(start,end),credentials:"omit",referrerPolicy:"no-referrer"});
   if(end<bytes.length?r.status!==202:![200,201].includes(r.status))throw Error("OneDrive upload failed ("+r.status+"); retry to reconcile file state.");
   log("OneDrive upload "+end+" / "+bytes.length+" bytes");
  }
 }catch(e){try{await fetch(url,{method:"DELETE",credentials:"omit",referrerPolicy:"no-referrer"});}catch{}throw e;}
}
export function disposition(r,external){
 if(r.pending&&matches(r.pending.fingerprint,external.fingerprint))return "completed";
 if(r.etag===external.etag&&matches(r.baseline,external.fingerprint))return "baseline";
 return "conflict";
}
export class OneDriveCheckout{
 constructor(rpc,log){this.rpc=rpc;this.log=log;this.record=null;this.identity={connected:false};}
 async save(r){await store(r,false,KEY);this.record=r;}
 async load(){await ready;this.record=await store(null,true,KEY);this.identity=await this.rpc("checkoutIdentity");if(this.record&&!this.identity.connected&&this.record.phase==="releasing")await this.save(null);return this.status();}
 status(rev){const r=this.record,i=this.identity,bound=!!(i.connected&&r&&i.id===r.id);return {available:true,connected:i.connected,bound,hasJournal:!!r,name:r?.name??"",pending:!!r?.pending,conflict:!!r?.conflict,clean:bound&&!r.pending&&!r.conflict&&r.lastCheckedRevision!=null&&r.lastCheckedRevision===(rev??i.revision)};}
 async begin(c){
  if(this.identity.connected||this.record)throw Error("Checkout or recovery journal already exists.");
  const source=await snapshot(c);await this.rpc("validateCheckoutFile",source.bytes);
  if(!confirm("Check out this OneDrive test file?\n\n"+source.name+"\n\nCheck in will replace only this selected test file."))return null;
  const id=crypto.randomUUID(),r={id,file:c,name:source.name,baseline:source.fingerprint,etag:source.etag,pending:null,lastCheckedRevision:null,phase:"checking-out"};
  await this.save(r);try{const result=await this.rpc("checkoutImport",source.bytes,id);this.identity=await this.rpc("checkoutIdentity");if(this.identity.id!==id)throw Error("Checkout identity mismatch.");await this.save({...r,phase:"active"});this.log("OneDrive checkout verified · "+source.fingerprint.size+" bytes");return result;}catch(e){try{this.identity=await this.rpc("checkoutIdentity");}catch{}throw e;}
 }
 async reconcile(){const r=this.record;if(!r||!this.identity.connected||r.id!==this.identity.id)throw Error("Checkout journal mismatch. Export working copy for recovery.");const external=await snapshot(r.file),d=disposition(r,external);if(d==="conflict"){if(!r.conflict)await this.save({...r,conflict:true});throw cloudConflict();}if(d==="completed"){await this.save({...r,etag:external.etag,baseline:external.fingerprint,lastCheckedRevision:r.pending.revision,pending:null,phase:"active",conflict:false});this.log("Recovered completed OneDrive check-in by hash.");}else if(r.conflict)await this.save({...r,conflict:false});return external;}
 async checkIn(){this.identity=await this.rpc("checkoutIdentity");await this.reconcile();let r=this.record;if(r.lastCheckedRevision===this.identity.revision&&!r.pending){this.log("Already checked in; OneDrive hash and version verified.");return;}
  const result=await this.rpc("checkoutExport",r.id,this.identity.revision),finger=await fingerprint(result.bytes);r={...r,pending:{fingerprint:finger,revision:result.revision},phase:"writing"};await this.save(r);
  await upload(r.file,result.bytes,r.etag,this.log);
  const external=await snapshot(r.file);if(!matches(external.fingerprint,finger))throw Error("OneDrive read-back hash mismatch; working copy retained.");
  await this.save({...r,etag:external.etag,baseline:finger,lastCheckedRevision:result.revision,pending:null,phase:"active",conflict:false});this.log("OneDrive check-in verified by SHA-256 · "+finger.size+" bytes");
 }
 async release(){this.identity=await this.rpc("checkoutIdentity");await this.reconcile();const r=this.record;if(r.pending||r.lastCheckedRevision!==this.identity.revision)throw Error("Check in all changes before release.");await this.save({...r,phase:"releasing"});await this.rpc("checkoutRelease",r.id,this.identity.revision);this.identity={connected:false};await this.save(null);this.log("Verified OneDrive checkout released.");}
 async clearFailedJournal(){this.identity=await this.rpc("checkoutIdentity");if(this.identity.connected)throw Error("Working copy exists; export for recovery.");await this.save(null);}
}
export async function chooseFile(dialog,body,status,onSelect){
 await ready;if(!connected())throw Error(connectionMessage());
 const stack=[{id:null,name:"OneDrive"}];let busy=false;
 function button(label,action){const b=document.createElement("button");b.type="button";b.textContent=label;b.style.cssText="display:block;width:100%;text-align:left;margin:4px 0";b.onclick=async()=>{if(busy)return;busy=true;try{await action();}catch(e){status.textContent=e.message;}finally{busy=false;}};return b;}
 async function list(){
  const current=stack.at(-1);body.replaceChildren();status.textContent="Reading "+current.name+"…";
  let next=current.id?"/me/drive/items/"+encodeURIComponent(current.id)+"/children?$top=200":"/me/drive/root/children?$top=200",items=[],seen=new Set();
  while(next){if(seen.has(next))throw Error("Repeated OneDrive page.");seen.add(next);const d=await graph(next);items.push(...(d.value||[]));next=d["@odata.nextLink"]||"";}
  if(!dialog.open)return;status.textContent=stack.map(f=>f.name).join(" / ");
  if(stack.length>1)body.append(button("↑ Parent folder",async()=>{stack.pop();await list();}));
  for(const item of items.filter(x=>!x.remoteItem&&(x.folder||x.file&&/\.(sqlite3?|db)$/i.test(x.name))).sort((a,b)=>Number(!!b.folder)-Number(!!a.folder)||a.name.localeCompare(b.name))){
   body.append(button((item.folder?"📁 ":"")+item.name,async()=>{if(item.folder){stack.push(item);await list();return;}const m=await graph("/me/drive/items/"+encodeURIComponent(item.id));if(!m.parentReference?.driveId)throw Error("Drive identity unavailable.");dialog.close();await onSelect({id:m.id,driveId:m.parentReference.driveId,name:m.name});}));
  }
 }
 dialog.showModal();await list();
}
