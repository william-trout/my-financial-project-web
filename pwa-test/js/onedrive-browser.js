/* v268: Read-only OneDrive browser. OAuth authorization code + PKCE; no server or secret. */
(function(){
"use strict";
const GRAPH="https://graph.microsoft.com/v1.0",AUTH="https://login.microsoftonline.com/consumers/oauth2/v2.0",SCOPE="https://graph.microsoft.com/Files.Read";
const CLIENT="mfp-onedrive-client-id",LAST="mfp-onedrive-last-folder",PENDING="mfp-onedrive-pkce";
const redirect=location.origin+location.pathname;
let token="",expires=0,authError="",returned=false,writeAuthorized=false,returnPurpose="import",resumePurpose="";
const SESSION=PENDING+"-session";
function forgetToken(){token="";expires=0;writeAuthorized=false;try{sessionStorage.removeItem(SESSION);}catch{}}
function rememberToken(){try{sessionStorage.setItem(SESSION,JSON.stringify({token,expires,writeAuthorized,id:localStorage.getItem(CLIENT)}));}catch{}}
try{const cached=JSON.parse(sessionStorage.getItem(SESSION)||"null");if(cached&&cached.id===localStorage.getItem(CLIENT)&&cached.expires>Date.now()+30000){({token,expires,writeAuthorized}=cached);}else forgetToken();}catch{forgetToken();}
const b64=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const validClient=id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const connected=()=>!!token&&Date.now()<expires-30000;
async function signIn(id,purpose="import"){
 if(!validClient(id))throw Error("Enter the Microsoft application (client) ID.");
 const scope=purpose==="import"?SCOPE:"https://graph.microsoft.com/Files.ReadWrite";
 const verifier=random(),state=random(),challenge=b64(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))));
 localStorage.setItem(CLIENT,id);
 sessionStorage.setItem(PENDING,JSON.stringify({id,verifier,state,redirect,scope,purpose,created:Date.now()}));
 const url=new URL(AUTH+"/authorize");
 url.search=new URLSearchParams({client_id:id,response_type:"code",redirect_uri:redirect,response_mode:"query",scope,state,code_challenge:challenge,code_challenge_method:"S256"}).toString();
 location.assign(url.href);
}
async function finishSignIn(){
 const p=new URLSearchParams(location.search);
 if(!p.has("code")&&!p.has("error"))return;
 let pending;try{pending=JSON.parse(sessionStorage.getItem(PENDING)||"null");}catch{}
 if(!pending)return;
 sessionStorage.removeItem(PENDING);
 // Remove the code before loading other app components or external requests.
 history.replaceState({screen:"Settings"},"",redirect+"?v=20261209-411#Settings");
 returned=true;returnPurpose=pending.purpose||"import";
 try{
  if(p.get("state")!==pending.state||pending.redirect!==redirect||Date.now()-pending.created>900000)throw Error("Microsoft sign-in response expired or did not match the request. Try again.");
  if(p.has("error"))throw Error("Microsoft sign-in was not completed: "+p.get("error"));
  const result=await fetch(AUTH+"/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:pending.id,grant_type:"authorization_code",code:p.get("code"),redirect_uri:redirect,code_verifier:pending.verifier,scope:pending.scope||SCOPE}),cache:"no-store",credentials:"omit"});
  const data=await result.json();
  if(!result.ok||!data.access_token)throw Error("Microsoft sign-in failed: "+(data.error_description||data.error||result.status));
  token=data.access_token;expires=Date.now()+Number(data.expires_in||3600)*1000;writeAuthorized=/(?:^|\s)(?:https:\/\/graph.microsoft.com\/)?Files.ReadWrite(?:\s|$)/i.test(data.scope||pending.scope||"");rememberToken();resumePurpose=pending.purpose||"import";
 }catch(e){forgetToken();authError=e.message;}
}
const ready=Promise.resolve();
async function takeResume(){await ready;const result={purpose:resumePurpose==="import"?"":resumePurpose,error:returned?authError:""};resumePurpose="";returned=false;return result;}
async function graph(path,signal){
 if(!connected())throw Error("OneDrive sign-in expired. Close this window and sign in again.");
 const url=new URL(path.startsWith("https://")?path:GRAPH+path);
 if(url.origin!=="https://graph.microsoft.com"||!url.pathname.startsWith("/v1.0/"))throw Error("Unexpected Microsoft Graph URL.");
 for(let attempt=0;attempt<3;attempt++){
  const r=await fetch(url.href,{headers:{Authorization:"Bearer "+token},cache:"no-store",credentials:"omit",signal});
  if(r.status===401){forgetToken();throw Error("OneDrive session expired. Close this window and sign in again.");}
  if((r.status===429||r.status===503)&&attempt<2){await new Promise(resolve=>setTimeout(resolve,Math.min(30,Math.max(1,Number(r.headers.get("Retry-After"))||2))*1000));continue;}
  if(!r.ok){const e=Error("OneDrive request failed ("+r.status+").");e.status=r.status;throw e;}
  return r.json();
 }
}
const endpoint=id=>id==="root"?"/me/drive/root":"/me/drive/items/"+encodeURIComponent(id);
async function children(id,full=false,signal){
 let next=endpoint(id)+"/children?$top=200"+(full?"":"&$select=id,name,folder,file,size,lastModifiedDateTime,eTag,remoteItem");
 const all=[],seen=new Set();
 while(next){if(seen.has(next))throw Error("Repeated OneDrive pagination link.");seen.add(next);const data=await graph(next,signal);if(!Array.isArray(data.value))throw Error("Invalid OneDrive listing.");all.push(...data.value);next=data["@odata.nextLink"]||"";}
 return all;
}
const relevant=n=>/^(Budget\.ymeta|Budget\.yfull)$|\.ydiff$|\.ydevice$/i.test(n);
function check(signal){if(signal?.aborted)throw Error("Import cancelled.");}
async function parallel(items,limit,fn,signal){
 let next=0,failed=false,firstError;
 async function worker(){while(!failed&&next<items.length){try{check(signal);const n=next++;await fn(items[n],n);}catch(e){if(!failed){failed=true;firstError=e;}return;}}}
 await Promise.all(Array.from({length:Math.min(limit,items.length)},worker));if(failed)throw firstError;check(signal);
}
async function discover(root,list,progress,signal){
 let queue=[root],folders=0,shortcuts=0;const seen=new Set(),budgets=[];
 while(queue.length){
  check(signal);const batch=queue.splice(0,4),next=[];
  await parallel(batch,4,async current=>{
   if(seen.has(current.id))throw Error("Repeated OneDrive folder; scan stopped.");seen.add(current.id);
   const items=await list(current.id);check(signal);folders++;
   const metas=items.filter(f=>f.file&&!f.remoteItem&&/^Budget\.ymeta$/i.test(f.name));
   if(metas.length>1)throw Error("Duplicate Budget.ymeta in "+current.path);
   if(metas.length===1){
    const meta={...metas[0],path:current.path+"/"+metas[0].name,parentId:current.id};
    budgets.push({path:current.path,folderId:current.id,meta,latest:current.lastModifiedDateTime||meta.lastModifiedDateTime||"",deferred:true});
    // A confirmed budget is a terminal node in the fast discovery pass.
   }else for(const item of items){
    if(item.remoteItem){shortcuts++;continue;}
    if(item.folder)next.push({id:item.id,path:current.path+"/"+item.name,lastModifiedDateTime:item.lastModifiedDateTime});
   }
   progress("Finding budgets: "+folders+" folders checked · "+budgets.length+" budgets found…");
  },signal);
  queue.push(...next);
 }
 budgets.sort((a,b)=>b.latest.localeCompare(a.latest)||a.path.localeCompare(b.path));
 return {budgets,folders,shortcuts,orphanFiles:0,fast:true};
}
async function activeFiles(budget,metaText,list,progress,signal){
 const meta=JSON.parse(metaText),rel=meta.relativeDataFolderName;
 if(typeof rel!=="string"||!rel||/[\/\\]/.test(rel)||rel==="."||rel==="..")throw Error("Invalid active budget folder in Budget.ymeta.");
 const roots=await list(budget.folderId);
 const match=roots.filter(x=>x.folder&&!x.remoteItem&&x.name===rel);
 if(match.length!==1)throw Error("Active YNAB data folder not found: "+rel);
 let queue=[{id:match[0].id,path:budget.path+"/"+rel}],folders=0;const seen=new Set(),files=[];
 while(queue.length){
  check(signal);const batch=queue.splice(0,4),next=[];
  await parallel(batch,4,async current=>{
   if(seen.has(current.id))throw Error("Repeated active data folder.");seen.add(current.id);
   const items=await list(current.id);check(signal);folders++;
   if(items.some(x=>x.file&&/^Budget\.ymeta$/i.test(x.name)))throw Error("Nested budget inside active data directory; choose it separately.");
   for(const item of items){
    if(item.remoteItem)continue;
    const path=current.path+"/"+item.name;
    if(item.folder)next.push({id:item.id,path});
    else if(item.file&&/^(Budget\.yfull)$|\.ydiff$|\.ydevice$/i.test(item.name))files.push({...item,path,parentId:current.id});
   }
   progress("Listing active data: "+folders+" folders · "+files.length+" relevant files…");
  },signal);queue.push(...next);
 }
 return files;
}
function groupBudgets(files,folders,shortcuts=0){
 const budgets=files.filter(f=>/^Budget\.ymeta$/i.test(f.name)).map(meta=>({path:meta.path.slice(0,-meta.name.length-1),files:[],meta,latest:"",snapshots:0,diffs:0,bytes:0}));
 const byPath=new Map(budgets.map(b=>[b.path,b]));
 for(const f of files){
  let p=f.path.slice(0,f.path.lastIndexOf("/")),b;
  while(p){b=byPath.get(p);if(b)break;p=p.slice(0,p.lastIndexOf("/"));}
  if(!b)continue;
  b.files.push(f);b.latest=[b.latest,f.lastModifiedDateTime||""].sort().pop();b.bytes+=Number(f.size||0);
  if(/\.yfull$/i.test(f.name))b.snapshots++;
  if(/\.ydiff$/i.test(f.name))b.diffs++;
 }
 budgets.sort((a,b)=>b.latest.localeCompare(a.latest)||a.path.localeCompare(b.path));
 return {budgets,folders,shortcuts,orphanFiles:files.length-budgets.reduce((n,b)=>n+b.files.length,0)};
}

function discoverLocal(input){
 const folders=new Set(),paths=new Set(),files=[];
 for(const file of input){
  const relative=file.webkitRelativePath;
  if(!relative||relative.split("/").length<2||relative.split("/").some(p=>!p||p==="."||p===".."))throw Error("The local file picker did not supply folder paths. Select a folder rather than individual files.");
  const path="/"+relative;
  if(paths.has(path))throw Error("Duplicate local file path: "+relative);
  paths.add(path);
  let dir=path.slice(0,path.lastIndexOf("/"));
  while(dir){folders.add(dir);dir=dir.slice(0,dir.lastIndexOf("/"));}
  if(!relevant(file.name))continue;
  const time=Number(file.lastModified);
  files.push({name:file.name,path,size:file.size,lastModifiedDateTime:Number.isFinite(time)&&time>0?new Date(time).toISOString():"",localFile:file});
 }
 return groupBudgets(files,folders.size);
}
function localWrappers(budget){
 return budget.files.map(f=>f.localFile);
}

function secureDownloadUrl(item){
 for(const value of [item?.["@microsoft.graph.downloadUrl"],item?.["@content.downloadUrl"]]){
  if(typeof value!=="string")continue;
  try{const u=new URL(value);if(u.protocol==="https:"&&!u.username&&!u.password)return value;}catch{}
 }
 return "";
}
function verifyMetadata(f,meta){
 if(meta.id&&meta.id!==f.id)throw Error("OneDrive returned the wrong file. Rescan the budget.");
 if(f.eTag&&meta.eTag&&f.eTag!==meta.eTag)throw Error("OneDrive file changed during the scan. Rescan the budget: "+f.name);
 if(Number.isFinite(f.size)&&Number.isFinite(meta.size)&&f.size!==meta.size)throw Error("OneDrive file size changed during the scan: "+f.name);
}
async function getDownloadUrl(f,request=graph){
 const path=endpoint(f.id);
 const full=await request(path);
 verifyMetadata(f,full);
 let url=secureDownloadUrl(full);
 if(url)return url;
 let selected={};
 try{selected=await request(path+"?$select=@microsoft.graph.downloadUrl");}catch(e){if(![400,501].includes(e.status))throw e;}
 verifyMetadata(f,selected);
 url=secureDownloadUrl(selected);
 if(url)return url;
 if(f.parentId){
  let next=endpoint(f.parentId)+"/children?$top=200",seen=new Set();
  while(next){
   if(seen.has(next))throw Error("Repeated OneDrive pagination link.");seen.add(next);
   const page=await request(next);
   const item=page.value?.find(x=>x.id===f.id);
   if(item){verifyMetadata(f,item);url=secureDownloadUrl(item);if(url)return url;break;}
   next=page["@odata.nextLink"]||"";
  }
 }
 // Diagnostic property names only: never expose signed URLs or tokens.
 throw Error("OneDrive returned no secure download URL for "+f.name+". Metadata fields: "+Object.keys(full).join(", ")+"; annotation request fields: "+Object.keys(selected).join(", ")+".");
}
async function readFile(f,signal){
 let r;
 for(let attempt=0;attempt<2;attempt++){
  check(signal);
  const url=(attempt===0&&secureDownloadUrl(f))||await getDownloadUrl(f,path=>graph(path,signal));
  try{r=await fetch(url,{credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer",signal});}
  catch{check(signal);throw Error("Browser could not retrieve "+f.name+" from OneDrive (network or cross-origin restriction).");}
  if(r.ok)break;
  if(attempt===0&&[401,403,404,410].includes(r.status))continue;
  throw Error("Could not read "+f.name+" ("+r.status+").");
 }
 const bytes=await r.arrayBuffer();
 if(Number.isFinite(f.size)&&bytes.byteLength!==f.size)throw Error("OneDrive file size changed during import: "+f.name);
 return new TextDecoder().decode(bytes);
}

// Opt-in, device-local restart cache. No tokens or signed links are stored.
const CACHE="mfp-onedrive-download-checkpoint-v1",MAX_CACHE=128*1024*1024;
function openCache(){
 return new Promise((resolve,reject)=>{const q=indexedDB.open(CACHE,1);q.onupgradeneeded=()=>q.result.createObjectStore("files");q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);q.onblocked=()=>reject(Error("Checkpoint database is busy."));});
}
async function cacheOp(mode,operation){
 const db=await openCache();
 try{return await new Promise((resolve,reject)=>{const tx=db.transaction("files",mode),q=operation(tx.objectStore("files"));tx.oncomplete=()=>resolve(q.result);tx.onabort=tx.onerror=()=>reject(tx.error||Error("Checkpoint storage failed."));});}finally{db.close();}
}
const clearCheckpoint=()=>cacheOp("readwrite",s=>s.clear());
async function prepareBudget(budget,progress,signal,useCache){
 check(signal);
 // Metadata always read fresh to identify the current active directory.
 progress("Reading selected budget metadata…");
 const fresh=await graph(endpoint(budget.meta.id),signal);
 verifyMetadata(budget.meta,fresh);
 const metaFile={...budget.meta,...fresh};
 const metaText=await readFile(metaFile,signal);
 const files=await activeFiles(budget,metaText,id=>children(id,true,signal),progress,signal);
 let scope="",cacheHits=0,downloaded=0,cacheFailed=false;
 if(useCache){
  const total=files.reduce((n,f)=>n+Number(f.size||0),0);
  if(total>MAX_CACHE||files.some(f=>!Number.isFinite(f.size))){progress("Budget exceeds 128 MB checkpoint limit; continuing without a restart cache.");}
  else{
   try{const drive=await graph("/me/drive?$select=id",signal);if(drive.id)scope=drive.id+"/"+budget.folderId;}
   catch(e){check(signal);progress("Checkpoint unavailable; continuing without it.");}
  }
 }
 const read=async f=>{
  check(signal);
  const key=scope&&!cacheFailed&&f.eTag?JSON.stringify([scope,f.id,f.eTag,f.size]):"";
  if(key){
   try{
    const old=await cacheOp("readonly",s=>s.get(key));
    if(typeof old?.text==="string"){cacheHits++;return old.text;}
   }catch{cacheFailed=true;}
  }
  const value=await readFile(f,signal);downloaded++;
  if(key&&!cacheFailed){try{await cacheOp("readwrite",s=>s.put({text:value},key));}catch{cacheFailed=true;}}
  return value;
 };
 const out=[{name:budget.meta.name,webkitRelativePath:budget.meta.path.replace(/^\//,""),text:async()=>metaText},...files.map(f=>({name:f.name,webkitRelativePath:f.path.replace(/^\//,""),text:()=>read(f)}))];
 out.stats=()=>({cacheHits,downloaded,cacheFailed});
 return out;
}

function wrappers(budget,read=readFile){
 return budget.files.map(f=>({name:f.name,webkitRelativePath:f.path.replace(/^\//,""),text:()=>read(f)}));
}
function lastFolder(){try{return JSON.parse(localStorage.getItem(LAST)||"null");}catch{return null;}}
function node(tag,text){const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;}
function btn(text,action){const b=node("button",text);b.type="button";b.style.cssText="padding:9px;margin:3px;min-height:40px";b.onclick=action;return b;}

function discoveryStatus(result){
 return result.budgets.length+" budgets in "+result.folders+" folders. "+(result.shortcuts?result.shortcuts+" shared shortcuts skipped. ":"")+(result.orphanFiles?result.orphanFiles+" files without budget metadata ignored. ":"")+(result.fast?"Active data will be scanned after selection. Dates are folder or metadata dates.":"Counts include inactive data folders; dates are file modification dates.");
}
function renderBudgetTable(body,result,chooseBudget){
  if(!result.budgets.length){body.append(node("p","No complete budget metadata found. Choose a higher-level folder."));return;}
  const wrap=node("div");wrap.style.overflowX="auto";const table=node("table");table.style.cssText="width:100%;border-collapse:collapse;font-size:13px";
  const header=node("tr");for(const v of (result.fast?["Budget","Last modified",""]:["Budget / path","Last modified","Snapshots","Diffs","Listed size",""]))header.append(node("th",v));table.append(header);
  for(const b of result.budgets){
   const tr=node("tr");const name=node("td");name.append(node("strong",b.path.split("/").pop().replace(/\.ynab4$/i,"")));if(result.fast){name.title=b.path;}else name.append(node("div",b.path));name.style.cssText="overflow-wrap:anywhere;min-width:130px";tr.append(name);
   for(const v of [b.latest?new Date(b.latest).toLocaleString():"Unknown",...(result.fast?[]:[b.snapshots,b.diffs,(b.bytes/1048576).toFixed(1)+" MB"])]){const td=node("td",String(v));td.style.padding="5px";tr.append(td);}
   const choose=node("td");const select=btn("Select",()=>{chooseBudget(b);});select.disabled=!b.deferred&&!b.snapshots;choose.append(select);tr.append(choose);table.append(tr);
  }
  wrap.append(table);body.append(wrap);
}
function bindDialogClose(dialog,close,onClosed=()=>{}){
 const previous=document.activeElement;
 const escape=e=>{if(!dialog.open||e.key!=="Escape"||e.isComposing)return;e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)close();};
 window.addEventListener("keydown",escape,true);
 dialog.addEventListener("cancel",e=>{e.preventDefault();close();});
 dialog.addEventListener("close",()=>{window.removeEventListener("keydown",escape,true);dialog.remove();const handled=onClosed();if(!handled&&previous?.isConnected)previous.focus({preventScroll:true});},{once:true});
}
function browseLocal(files,onSelected){
 const result=discoverLocal(files);
 const dialog=node("dialog");dialog.style.cssText="box-sizing:border-box;width:min(96vw,740px);max-height:88dvh;overflow:auto;border:1px solid #173852;border-radius:10px;padding:12px;color:#173852";
 const status=node("p",discoveryStatus(result));status.setAttribute("role","status");
 const body=node("div"),close=()=>dialog.close();let chosen=null;
 renderBudgetTable(body,result,b=>{chosen=b;close();});
 dialog.append(node("h3","Select Local YNAB4 Budget"),status,body,btn("Close",close));
 bindDialogClose(dialog,close,()=>{if(!chosen)return false;onSelected(localWrappers(chosen),chosen.path);return true;});document.body.append(dialog);dialog.showModal();
}

async function browse(onSelected){
 await ready;
 // A configured app starts Microsoft authorization from Browse OneDrive itself.
 // On a returned error, show setup rather than entering an authorization loop.
 const saved=localStorage.getItem(CLIENT)||"";
 if(!connected()&&!returned&&!authError&&validClient(saved)){
  try{await signIn(saved);return;}catch(e){authError=e.message;}
 }
 returned=false;
 const dialog=node("dialog");dialog.style.cssText="box-sizing:border-box;width:min(96vw,740px);max-height:88dvh;overflow:auto;border:1px solid #173852;border-radius:10px;padding:12px;color:#173852";
 const h=node("h3","Browse OneDrive"),status=node("p",authError),body=node("div"),actions=node("div");
 status.setAttribute("role","status");status.style.overflowWrap="anywhere";
 const abort=new AbortController();let chosen=null,busy=false,stack=[{id:"root",path:"/OneDrive"}];
 function close(){abort.abort();dialog.close();}
 const cancel=btn("Close",close);actions.append(cancel);dialog.append(h,status,body,actions);document.body.append(dialog);
 bindDialogClose(dialog,close,()=>{abort.abort();if(!chosen)return false;const b=chosen;onSelected([{prepare:(progress,signal,useCache)=>prepareBudget(b,progress,signal,useCache)}],b.path);return true;});
 dialog.showModal();
 function message(e){if(!abort.signal.aborted)status.textContent=e.message||String(e);}
 function guard(fn){return async()=>{if(busy||abort.signal.aborted)return;busy=true;try{await fn();}catch(e){message(e);}finally{busy=false;}};}
 function config(){
  body.replaceChildren();
  const info=node("p","One-time setup: the registration link opens Microsoft, where you may first be asked to sign in. Register a single-page application supporting personal Microsoft accounts with delegated Microsoft Graph Files.Read permission. Copy its Application (client) ID here. No client secret is needed.");
  const a=node("a","Register application with Microsoft");a.href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade";a.target="_blank";a.rel="noopener noreferrer";
  const uri=node("p","SPA redirect URI: "+redirect);uri.style.overflowWrap="anywhere";
  const label=node("label","Application (client) ID");const input=node("input");input.type="text";input.autocomplete="off";input.value=localStorage.getItem(CLIENT)||"";input.style.cssText="width:100%;box-sizing:border-box;margin:6px 0;padding:8px";label.append(input);
  const help=node("p","After saving the application ID, close this popup or return to Settings. Click Browse OneDrive again to start Microsoft sign-in automatically.");
  const save=btn("Save application ID",guard(async()=>{
   const id=input.value.trim();
   if(!validClient(id)){status.textContent="Enter the Application (client) ID from your Microsoft app registration (a 36-character GUID).";input.focus();return;}
   localStorage.setItem(CLIENT,id);authError="";returned=false;status.textContent="Application ID saved. Close this popup, then click Browse OneDrive again.";
   save.disabled=true;
  }));
  input.addEventListener("input",()=>{save.disabled=false;});
  input.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.isComposing){e.preventDefault();e.stopPropagation();save.click();}});
  body.append(info,a,uri,label,help,save);
 }
 async function showFolder(){
  const current=stack[stack.length-1];status.textContent="Reading "+current.path+"…";body.replaceChildren();
  const items=await children(current.id);if(abort.signal.aborted)return;
  status.textContent=current.path;
  const controls=node("div");if(stack.length>1)controls.append(btn("↑ Parent folder",guard(async()=>{stack.pop();await showFolder();})));
  controls.append(btn("Scan this folder for YNAB4 budgets",guard(()=>scan(current))));
  const last=lastFolder();if(stack.length===1&&last?.id&&last.id!=="root")controls.append(btn("Last scanned folder",guard(async()=>{try{stack=[stack[0],last];await showFolder();}catch(e){stack=[stack[0]];await showFolder();throw e;}})));
  controls.append(btn("Disconnect",()=>{forgetToken();close();}));controls.append(btn("Change application ID",()=>{forgetToken();localStorage.removeItem(CLIENT);authError="";status.textContent="";config();}));
  body.append(controls);
  const list=node("div");for(const f of items.filter(x=>x.folder&&!x.remoteItem).sort((a,b)=>a.name.localeCompare(b.name))){
   const b=btn("📁 "+f.name,guard(async()=>{stack.push({id:f.id,path:current.path+"/"+f.name});await showFolder();}));b.style.display="block";b.style.width="100%";b.style.textAlign="left";list.append(b);
  }
  if(!list.children.length)list.append(node("p","No subfolders. You can still scan this folder."));
  body.append(list);
 }
 async function scan(current){
  body.replaceChildren();
  const result=await discover(current,id=>children(id,false,abort.signal),m=>{status.textContent=m;},abort.signal);
  if(abort.signal.aborted)return;
  localStorage.setItem(LAST,JSON.stringify(current));
  status.textContent=discoveryStatus(result);
  body.append(btn("Back to folders",guard(showFolder)));
  renderBudgetTable(body,result,b=>{if(busy||abort.signal.aborted)return;chosen=b;close();});
 }
 if(connected())await guard(showFolder)();else config();
}

async function connectDatabase(purpose="storage"){
 await ready;
 if(connected()&&writeAuthorized)return true;
 let id=localStorage.getItem(CLIENT)||"";
 if(!validClient(id))id=prompt("Enter the Microsoft application (client) ID with delegated Files.ReadWrite permission:",id)||"";
 if(!id)return false;
 await signIn(id,purpose);return false;
}
function databasePath(c){if(!c.driveId||!c.id)throw Error("Missing OneDrive file identity.");return "/drives/"+encodeURIComponent(c.driveId)+"/items/"+encodeURIComponent(c.id);}
async function requireDatabaseToken(){await ready;if(!connected()||!writeAuthorized)throw Object.assign(Error("OneDrive sign-in required. Use Check In Now or select OneDrive again."),{code:"MFP_EXTERNAL_PERMISSION"});}
function transfer(message,loaded=0,total=0){window.dispatchEvent(new CustomEvent("mfp-storage-progress",{detail:{message,loaded,total}}));}
async function readDatabase(c){
 await requireDatabaseToken();
 const path=databasePath(c),meta=await graph(path),url=secureDownloadUrl(meta);
 if(meta.id!==c.id||!meta.file||!meta.eTag)throw Error("OneDrive file identity or version could not be verified.");
 if(!url)throw Error("OneDrive did not provide a secure file download URL.");
 const r=await fetch(url,{credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer"});
 if(!r.ok)throw Error("OneDrive download failed ("+r.status+").");
 const total=Number(meta.size)||0;transfer("Downloading "+meta.name,0,total);let bytes;if(r.body?.getReader){const reader=r.body.getReader(),parts=[];let n=0;for(;;){const {done,value}=await reader.read();if(done)break;parts.push(value);n+=value.length;transfer("Downloading "+meta.name,n,total);}bytes=new Uint8Array(n);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}}else{bytes=new Uint8Array(await r.arrayBuffer());transfer("Downloading "+meta.name,bytes.length,total);}transfer("Verifying OneDrive file version");const again=await graph(path);
 if(meta.eTag!==again.eTag||bytes.byteLength!==meta.size)throw Error("OneDrive file changed while reading. Retry.");
 return {bytes,name:meta.name,etag:meta.eTag};
}
async function renameDatabase(c,filename,etag){
 await requireDatabaseToken();
 if(!etag)throw Error("OneDrive file version is missing.");
 const response=await fetch(GRAPH+databasePath(c),{method:"PATCH",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","If-Match":etag},body:JSON.stringify({name:filename}),credentials:"omit"});
 if(response.status===412)throw Error("OneDrive file changed before renaming. Synchronize and retry.");
 if(!response.ok)throw Error("OneDrive rename failed ("+response.status+"). Check for an existing file with that name.");
 const result=await response.json();
 if(result.id!==c.id||result.name!==filename)throw Error("OneDrive did not confirm the requested rename.");
 return result;
}
async function writeDatabase(c,bytes,etag){
 await requireDatabaseToken();if(!etag)throw Error("OneDrive version is missing.");
 const path=databasePath(c),meta=await graph(path);
 if(meta.eTag!==etag)throw cloudConflict();
 // An upload session has a documented If-Match precondition. It is not a cross-device lock.
 const response=await fetch(GRAPH+path+"/createUploadSession",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","If-Match":etag},body:JSON.stringify({item:{"@microsoft.graph.conflictBehavior":"replace"}}),credentials:"omit"});
 if(response.status===412||response.status===409)throw cloudConflict();if(!response.ok)throw Error("OneDrive could not start conditional upload ("+response.status+").");
 const session=await response.json(),u=new URL(session.uploadUrl);
 if(u.protocol!=="https:"||u.username||u.password)throw Error("Invalid OneDrive upload URL.");
 const chunk=320*1024*16;transfer("Uploading database",0,bytes.length);
 try{
  for(let start=0;start<bytes.length;start+=chunk){
   const end=Math.min(bytes.length,start+chunk);
   if(end===bytes.length&&(await graph(path)).eTag!==etag)throw cloudConflict();
   const r=await fetch(u.href,{method:"PUT",headers:{"Content-Range":"bytes "+start+"-"+(end-1)+"/"+bytes.length,"Content-Type":"application/octet-stream"},body:bytes.slice(start,end),credentials:"omit",referrerPolicy:"no-referrer"});
   if(r.status===412||r.status===409)throw cloudConflict();if(end<bytes.length?r.status!==202:![200,201].includes(r.status))throw Error("OneDrive upload failed ("+r.status+").");transfer("Uploading database",end,bytes.length);
  }
 }catch(e){try{await fetch(u.href,{method:"DELETE",credentials:"omit"});}catch{}throw e;}
}
async function chooseDatabase(onSelected){
 if(!await connectDatabase("storage-picker"))return;
 const dialog=node("dialog"),status=node("p","Choose a database file"),body=node("div"),stack=[{id:"root",name:"OneDrive"}];
 dialog.style.cssText="width:min(94vw,640px);max-height:85dvh;overflow:auto;border:1px solid #173852;border-radius:10px;padding:12px";
 dialog.append(node("h3","Choose OneDrive database"),status,body,btn("Cancel",()=>dialog.close()));document.body.append(dialog);dialog.addEventListener("close",()=>dialog.remove(),{once:true});dialog.showModal();
 async function list(){
  body.replaceChildren();const f=stack.at(-1);status.textContent="Reading "+f.name+"…";
  try{const items=await children(f.id,true);if(!dialog.open)return;status.textContent=stack.map(x=>x.name).join(" / ");
   if(stack.length>1)body.append(btn("↑ Parent folder",()=>{stack.pop();list();}));
   for(const item of items.filter(x=>!x.remoteItem&&(x.folder||x.file&&/\.(sqlite3?|db)$/i.test(x.name))).sort((a,b)=>Number(!!b.folder)-Number(!!a.folder)||a.name.localeCompare(b.name))){
    const b=btn((item.folder?"📁 ":"")+item.name,async()=>{if(item.folder){stack.push({id:item.id,name:item.name});await list();return;}b.disabled=true;try{const full=await graph(endpoint(item.id));if(!full.parentReference?.driveId)throw Error("OneDrive drive identity unavailable.");await onSelected({mode:"onedrive",name:full.name,id:full.id,driveId:full.parentReference.driveId});dialog.close();}catch(e){status.textContent=e.message;b.disabled=false;}});b.style.display="block";b.style.width="100%";b.style.textAlign="left";body.append(b);
   }
  }catch(e){status.textContent=e.message;}
 }
 await list();
}


const cloudConflict=()=>Object.assign(Error("OneDrive version changed; check-in blocked. Local working copy retained."),{code:"MFP_EXTERNAL_CONFLICT"});
const abortError=()=>new DOMException("Selection cancelled","AbortError");
function chooseLocation(title,local,cloud,browser){
 return new Promise((resolve,reject)=>{const d=node("dialog"),localButton=btn("Local File",()=>select(local)),cloudButton=btn("OneDrive",()=>select(cloud));let chosen=false;
 function select(fn){if(chosen)return;chosen=true;d.close();try{resolve(fn());}catch(e){reject(e);}}
 d.style.cssText="width:min(90vw,380px);padding:16px;border:1px solid #173852;border-radius:10px";d.append(node("h3",title),localButton,cloudButton);if(browser)d.append(btn("Browser Storage",()=>select(browser)));d.append(btn("Cancel",()=>d.close()));d.onclose=()=>{d.remove();if(!chosen)reject(abortError());};document.body.append(d);d.showModal();localButton.focus();});
}
async function writable(){await ready;return connected()&&writeAuthorized;}
async function selectCloud({folder=false,extension=/\.(sqlite3?|db)$/i,title="Choose OneDrive file",purpose="storage-picker"}={}){
 if(!await connectDatabase(purpose))throw abortError();
 const drive=await graph("/me/drive?$select=id"),root=await graph("/me/drive/root?$select=id,name");if(!drive.id||!root.id)throw Error("Drive identity unavailable.");
 return new Promise((resolve,reject)=>{const d=node("dialog"),status=node("p","Loading…"),body=node("div"),stack=[{id:root.id,name:"OneDrive"}];let chosen=false,serial=0;
 d.style.cssText="width:min(94vw,640px);max-height:85dvh;overflow:auto;border:1px solid #173852;border-radius:10px;padding:12px";d.append(node("h3",title),status,body,btn("Cancel",()=>d.close()));d.onclose=()=>{d.remove();if(!chosen)reject(abortError());};document.body.append(d);d.showModal();
 function pick(item){chosen=true;const parts=stack.map(x=>x.name);if(item.id!==stack.at(-1).id)parts.push(item.name);resolve({mode:"onedrive",driveId:drive.id,id:item.id,name:item.name,path:parts.join("/")});d.close();}
 async function list(){const ticket=++serial,f=stack.at(-1);body.replaceChildren();status.textContent="Reading "+f.name+"…";try{const items=await children(f.id,true);if(!d.open||ticket!==serial)return;status.textContent=stack.map(x=>x.name).join(" / ");if(stack.length>1)body.append(btn("↑ Parent folder",()=>{stack.pop();void list();}));if(folder)body.append(btn("Use this folder",()=>pick(f)));for(const item of items.filter(x=>!x.remoteItem&&(x.folder||!folder&&x.file&&extension.test(x.name))).sort((a,b)=>Number(!!b.folder)-Number(!!a.folder)||a.name.localeCompare(b.name))){const b=btn((item.folder?"📁 ":"")+item.name,()=>{if(item.folder){stack.push(item);void list();}else pick(item);});b.style.cssText+=";display:block;width:100%;text-align:left";body.append(b);}}catch(e){if(d.open)status.textContent=e.message;}}
 void list();});
}
async function folderInfo(folder){
 await requireDatabaseToken();const own=await graph("/me/drive?$select=id"),m=await graph(databasePath(folder)+"?$select=id,name,folder,parentReference,webUrl");if(own.id!==folder.driveId)throw Error("The saved backup folder belongs to a different OneDrive account. Sign in to that account or choose the folder again.");if(m.id!==folder.id||!m.folder)throw Error("Saved OneDrive folder is not available.");
 const raw=m.parentReference?.path||"",marker=raw.indexOf("root:"),parent=marker>=0?raw.slice(marker+5):"",decode=x=>{try{return decodeURIComponent(x);}catch{return x;}};
 const path=marker>=0?["OneDrive",...parent.split("/").filter(Boolean).map(decode),m.name].join("/"):folder.path||("OneDrive/"+m.name);
 return {...folder,name:m.name,path,webUrl:m.webUrl||null};
}
async function folderItems(folder){await requireDatabaseToken();let next=databasePath(folder)+"/children?$top=200",all=[],seen=new Set();while(next){if(seen.has(next))throw Error("Repeated OneDrive listing.");seen.add(next);const page=await graph(next);all.push(...page.value);next=page["@odata.nextLink"]||"";}return all;}
async function createFile(folder,name,data){
 await requireDatabaseToken();if(!name||/[\\/:*?"<>|]/.test(name))throw Error("Invalid OneDrive filename.");
 const bytes=data instanceof Uint8Array?data:new Uint8Array(await (data instanceof Blob?data.arrayBuffer():Promise.resolve(data)));
 if(!bytes.length)throw Error("Refusing to create empty file.");
 const path=databasePath(folder)+":/"+encodeURIComponent(name)+":/createUploadSession";
 const r=await fetch(GRAPH+path,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({item:{"@microsoft.graph.conflictBehavior":"fail"}}),credentials:"omit",cache:"no-store"});
 if(!r.ok){const detail=await r.json().catch(()=>({}));throw Object.assign(Error("Cannot create "+name+" in "+(folder.path||folder.name)+" (HTTP "+r.status+(detail.error?.code?", "+detail.error.code:"")+"). Existing files are not replaced."),{status:r.status,graphCode:detail.error?.code});}
 const session=await r.json(),url=new URL(session.uploadUrl);if(url.protocol!=="https:"||url.username||url.password)throw Error("Invalid upload URL.");
 let item;transfer("Uploading "+name,0,bytes.length);try{const chunk=320*1024*16;for(let start=0;start<bytes.length;start+=chunk){const end=Math.min(start+chunk,bytes.length),part=await fetch(url.href,{method:"PUT",headers:{"Content-Range":"bytes "+start+"-"+(end-1)+"/"+bytes.length,"Content-Type":"application/octet-stream"},body:bytes.slice(start,end),credentials:"omit",referrerPolicy:"no-referrer"});if(end===bytes.length){if(![200,201].includes(part.status))throw Error("OneDrive file creation failed ("+part.status+").");item=await part.json();}else if(part.status!==202)throw Error("OneDrive upload failed ("+part.status+").");transfer("Uploading "+name,end,bytes.length);}}catch(e){try{await fetch(url.href,{method:"DELETE",credentials:"omit"});}catch{}throw e;}
 if(!item?.id||item.name!==name)throw Error("OneDrive returned unexpected file identity.");
 const descriptor={mode:"onedrive",driveId:folder.driveId,id:item.id,name:item.name};const read=await readDatabase(descriptor),hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b))).join(",");
 if(read.bytes.length!==bytes.length||await hash(read.bytes)!==await hash(bytes))throw Error("New OneDrive file failed read-back verification.");
 return descriptor;
}
async function deleteFile(file,etag){await requireDatabaseToken();if(!etag)throw Error("Missing version for backup retention.");const r=await fetch(GRAPH+databasePath(file),{method:"DELETE",headers:{Authorization:"Bearer "+token,"If-Match":etag},credentials:"omit"});if(!r.ok&&r.status!==404)throw Error("Backup retention delete failed ("+r.status+").");}

const disabled=async()=>{throw Error("OneDrive is disabled on the isolated PWA test site. Use a disposable local TEST copy.");};
window.MFPOneDrive={browse:disabled,connected:()=>false,browseLocal,clearCheckpoint,connectDatabase:disabled,chooseDatabase:disabled,readDatabase:disabled,writeDatabase:disabled,renameDatabase:disabled,chooseLocation:(title,local)=>local(),selectCloud:disabled,writable:async()=>false,createFile:disabled,folderItems:disabled,folderInfo:disabled,deleteFile:disabled,takeResume};
if(returned&&returnPurpose==="import")document.addEventListener("DOMContentLoaded",()=>{ready.then(()=>{const b=document.getElementById("ynab4-browse-onedrive");if(b){const details=b.closest("details.mfp-settings-accordion");if(details)details.open=true;b.click();}});},{once:true});
})();