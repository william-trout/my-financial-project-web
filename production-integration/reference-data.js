/* Public reference data only. Never send budget or household inputs. */
const BASE="https://william-trout.github.io/troutfin-reference-data/";
const REQUIRED=["Government/SocialSecurityTable.json","Inputs/InflationTable.json","Inputs/ReturnCurve.json"];
const MAX=2*1024*1024;
function validManifest(m){
 if(!m||m.formatVersion!==1||typeof m.version!=="string"||!/^[A-Za-z0-9._-]{1,80}$/.test(m.version)||!Array.isArray(m.files)||!m.files.length||m.files.length>100)throw Error("Invalid reference manifest.");
 const ids=new Set();
 for(const f of m.files){if(!f||! /^(Government|Inputs|Strategy)\/[A-Za-z0-9_-]+\.json$/.test(f.path)||!/^[a-f0-9]{40}$/.test(f.gitBlobSha)||ids.has(f.path))throw Error("Invalid or duplicate reference file.");ids.add(f.path);}
 if(REQUIRED.some(p=>!ids.has(p)))throw Error("Required planning reference file is missing.");
 return m;
}
async function download(path,signal,hash){
 const url=new URL(path,BASE);if(hash)url.searchParams.set("blob",hash);
 const r=await fetch(url,{cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",signal,redirect:"error"});
 if(!r.ok)throw Error("Reference data HTTP "+r.status+" ("+path+").");
 const raw=new Uint8Array(await r.arrayBuffer());if(raw.length>MAX)throw Error("Reference file exceeds size limit.");
 if(hash){const header=new TextEncoder().encode("blob "+raw.length+"\0"),data=new Uint8Array(header.length+raw.length);data.set(header);data.set(raw,header.length);const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1",data)),b=>b.toString(16).padStart(2,"0")).join("");if(sha!==hash)throw Error("Reference checksum mismatch: "+path);}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
}
function validatePayload(path,p){
 if(!p||typeof p!=="object"||Array.isArray(p)&&!p.length)throw Error("Empty reference file: "+path);
 if(path===REQUIRED[0]&&(!Array.isArray(p)||!p.length||p.some((r,i)=>!r||!Number.isInteger(r.Year)||r.Year<1979||r.Year>2200||i>0&&r.Year!==p[i-1].Year+1||!Number.isInteger(r.BendPoint1)||!Number.isInteger(r.BendPoint2)||!Number.isInteger(r.WageBase)||r.BendPoint1<=0||r.BendPoint2<=r.BendPoint1||r.WageBase<=0)))throw Error("Invalid or nonconsecutive Social Security table.");
 if(path===REQUIRED[1]&&(!Array.isArray(p)||p.some(x=>!Number.isInteger(x.Year)||!Number.isFinite(x.Cola))))throw Error("Invalid inflation reference values.");
 if(path===REQUIRED[2]&&(!Array.isArray(p)||p.some(x=>!Number.isInteger(x.Year)||!Number.isFinite(x.ExpectedReturn))))throw Error("Invalid return reference values.");
}
// Separate network budgets: checking for an update never uses the download allowance.
async function withDeadline(ms,label,fn){
 const controller=new AbortController();let timer;
 const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{reject(Error(label+" timed out after "+ms/1000+" seconds."));controller.abort();},ms);});
 try{return await Promise.race([fn(controller.signal),timeout]);}
 finally{clearTimeout(timer);controller.abort();}
}
export async function checkReferenceManifest(previous){
 return withDeadline(5000,"Reference manifest check",async signal=>{
  const manifest=validManifest(await download("manifest.json",signal));
  if(previous?.version===manifest.version&&JSON.stringify(previous.files)===JSON.stringify(manifest.files))return null;
  return manifest;
 });
}
export async function fetchReferenceSnapshot(manifest){
 validManifest(manifest);
 return withDeadline(30000,"Reference data download",async signal=>{
  const files=await Promise.all(manifest.files.map(async f=>{const payload=await download(f.path,signal,f.gitBlobSha);validatePayload(f.path,payload);return {id:f.path,payload};}));
  return {manifest,files,fetchedAt:new Date().toISOString()};
 });
}
