import {store,fingerprint,matches} from "./checkout.js?v=20261209-448";
const MAGIC="MFPBACKUP1",enc=new TextEncoder(),dec=new TextDecoder();
async function keyFor(password,salt){const material=typeof password==="string"?await crypto.subtle.importKey("raw",enc.encode(password),"PBKDF2",false,["deriveKey"]):password;return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:600000,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);}
export async function encryptBackup(password,{bytes,filename}){const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),key=await keyFor(password,salt),name=enc.encode(filename||"Budget.sqlite"),header=new Uint8Array(4);new DataView(header.buffer).setUint32(0,name.length);const payload=await new Blob([header,name,bytes]).arrayBuffer();return new Blob([MAGIC,salt,iv,await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode(MAGIC)},key,payload)],{type:"application/octet-stream"});}
export async function decryptBackup(file,password){const b=new Uint8Array(await file.arrayBuffer());if(b.length<54||dec.decode(b.slice(0,10))!==MAGIC)throw Error("Not a supported encrypted backup.");let plain;try{plain=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv:b.slice(26,38),additionalData:enc.encode(MAGIC)},await keyFor(password,b.slice(10,26)),b.slice(38)));}catch{throw Error("Incorrect password or damaged backup.");}if(plain.length<4)throw Error("Invalid backup header.");const n=new DataView(plain.buffer).getUint32(0);if(n>plain.length-4)throw Error("Invalid backup header.");const bytes=plain.slice(4+n);if(dec.decode(bytes.slice(0,16))!=="SQLite format 3\u0000")throw Error("Backup does not contain a SQLite database.");return {filename:dec.decode(plain.slice(4,4+n)),bytes};}
function legacyKey(){return new Promise(resolve=>{const r=indexedDB.open("mfp-installed-ynab4",1);r.onupgradeneeded=()=>r.transaction.abort();r.onerror=()=>resolve(null);r.onsuccess=()=>{const db=r.result;try{const q=db.transaction("files").objectStore("files").get("backup-key");q.onsuccess=()=>{db.close();resolve(q.result||null);};q.onerror=()=>{db.close();resolve(null);};}catch{db.close();resolve(null);}};});}
async function savedKey(){return await store(null,true,"backup-key")||await legacyKey();}
function legacyBudget(){return new Promise((resolve,reject)=>{
 const r=indexedDB.open("mfp-installed-ynab4",1);
 r.onupgradeneeded=()=>r.transaction.abort();r.onerror=()=>reject(Error("No readable previous installed budget. Choose a schema-5 file instead."));
 r.onsuccess=()=>{const db=r.result;try{const tx=db.transaction("files"),s=tx.objectStore("files"),b=s.get("source"),n=s.get("source-filename"),c=s.get("database-storage-v1");tx.oncomplete=()=>{db.close();if(!b.result){reject(Error("No previous installed budget. Choose a schema-5 file instead."));return;}resolve({bytes:b.result,filename:n.result||"Budget.sqlite",storage:c.result?.mode||"browser"});};tx.onerror=tx.onabort=()=>{db.close();reject(Error("Previous budget could not be read."));};}catch(e){db.close();reject(e);}};
});}
function verifiedSchema9Bytes(value){
 if(!(value instanceof Uint8Array)&&!(value instanceof ArrayBuffer))throw Error("Migration did not return a SQLite database.");
 const bytes=value instanceof Uint8Array?value:new Uint8Array(value);
 if(bytes.byteLength<100||String.fromCharCode(...bytes.subarray(0,16))!=="SQLite format 3\u0000"||new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(60)!==10)throw Error("Migration did not produce a valid, nonempty schema-10 database. No destination file was written.");
 return bytes;
}
function schema5Bytes(bytes){const a=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);if(a.length<100||String.fromCharCode(...a.slice(0,16))!=="SQLite format 3\u0000"||new DataView(a.buffer,a.byteOffset,a.byteLength).getUint32(60)!==5)throw Error("Choose a schema-5 SQLite budget file.");return a;}
function nameFor(name,suffix,ext){return (String(name||"Budget").replace(/\.(sqlite3?|db)$/i,"").replace(/[^\p{L}\p{N} _.-]/gu,"_").slice(0,100)||"Budget")+"-"+suffix+"-"+new Date().toISOString().replace(/[:.]/g,"-")+ext;}
function download(data,name){
 const blob=data instanceof Blob?data:new Blob([data],{type:"application/octet-stream"});
 if(!blob.size)throw Error("Refusing to download an empty file.");
 const url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download=name;a.dataset.mfpVerifiedDownload="true";a.style.display="none";document.body.append(a);a.click();
 setTimeout(()=>{a.remove();URL.revokeObjectURL(url);},300000);
 return blob.size;
}
async function saveUpgradedBudget(value,filename){
 const bytes=verifiedSchema9Bytes(value),blob=new Blob([bytes],{type:"application/vnd.sqlite3"});
 if(blob.size!==bytes.byteLength||!blob.size)throw Error("Could not construct the converted database file.");
 if(typeof window.showSaveFilePicker==="function"&&navigator.userActivation?.isActive){
  let handle;
  try{handle=await window.showSaveFilePicker({suggestedName:filename,types:[{description:"SQLite budget",accept:{"application/vnd.sqlite3":[".sqlite",".db",".sqlite3"]}}]});}
  catch(e){if(e.name!=="SecurityError"&&e.name!=="NotAllowedError")throw e;}
  if(handle){
   if((await handle.getFile()).size!==0)throw Error("Choose a new filename; existing data was not overwritten.");
   let writer=await handle.createWritable({keepExistingData:false,mode:"exclusive"});
   try{await writer.write(blob);await writer.close();writer=null;}finally{if(writer)await writer.abort().catch(()=>{});}
   const actual=verifiedSchema9Bytes(new Uint8Array(await (await handle.getFile()).arrayBuffer()));
   const hash=async a=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",a))).join(",");
   if(actual.length!==bytes.length||await hash(actual)!==await hash(bytes))throw Error("Saved file failed read-back verification; original budget unchanged.");
   return {name:handle.name,size:actual.length,saved:true};
  }
 }
 return {name:filename,size:download(blob,filename),saved:false};
}
function day(){const d=new Date();return [d.getFullYear(),d.getMonth()+1,d.getDate()].join("-");}
export function backupSettings({status,snapshot,prepare,restoreCurrent,processing,stage,pick,log,onError}){
 let dailyQueue=Promise.resolve(),running=false,dailyPaused=false,dailyStatus="",dailyLink=null,dailyStatusId=null;
 function announce(message,link=null){dailyStatus=message;dailyLink=link;dailyStatusId=status().id;window.dispatchEvent(new Event("mfp-backup-status"));const label=document.getElementById("mfp-auto-status");if(label){label.textContent=message;if(link&&/^https:\/\//i.test(link)){const a=document.createElement("a");a.href=link;a.target="_blank";a.rel="noopener noreferrer";a.textContent="Open OneDrive folder";label.append(" ",a);}}log(message);}
 const draftKey="mfp-auto-backup-draft:"+location.pathname;
 const defaults={enabled:true,destination:"browser",retain:7,folder:null,scope:null};
 const config=async()=>({...defaults,...await store(null,true,"daily-backup-config")});
 const slotFor=st=>"daily:"+(st.sourceKey||st.name);
 function daily(){const st=status();if(dailyPaused||!st.connected||!st.bound||!st.name||running)return dailyQueue;running=true;dailyQueue=(async()=>{const cfg=await config();if(!cfg.enabled){announce("Automatic backups disabled.");return;}const key=await savedKey();if(!key){announce("Configure a backup password to enable automatic backups.");return;}const slot=slotFor(st),today=day(),list=await store(null,true,slot)||[];let entry=list.find(e=>e.day===today);
  if(!entry){const data=await snapshot();if(data.id!==st.id)return;const blob=await encryptBackup(key,data);await decryptBackup(blob,key);entry={day:today,name:nameFor(data.filename,"auto",".mfpbackup"),blob,uploaded:{}};list.unshift(entry);}
  const retained=list.slice(0,Math.max(1,cfg.retain));await store(retained,false,slot);
  if(cfg.destination==="browser"){announce("Browser backup available: "+today);return;}if(!cfg.folder){announce("Choose an automatic backup folder.");return;}
  const target=cfg.scope;if(!target)throw Error("Choose an automatic backup folder.");
  if(cfg.destination==="onedrive"){if(!await window.MFPOneDrive.writable()){announce("OneDrive backup pending — sign in through Show Automatic Daily Backups.");return;}cfg.folder=await window.MFPOneDrive.folderInfo(cfg.folder);}
  let latest=null;
  for(const entry of [...retained].reverse()){
   let done=entry.uploaded?.[target];
   if(cfg.destination==="onedrive"){
    const cloud=window.MFPOneDrive,items=await cloud.folderItems(cfg.folder);
    if(done&&!items.some(i=>i.id===done.id&&i.name===done.name&&i.file)){delete entry.uploaded[target];done=null;await store(retained,false,slot);}
    if(!done){
     const wanted=await fingerprint(await entry.blob.arrayBuffer());let name=entry.name,file,read;
     for(let attempt=0;attempt<3;attempt++){
      announce("Saving "+name+" to "+cfg.folder.path+"…",cfg.folder.webUrl);
      const listing=attempt===0?items:await cloud.folderItems(cfg.folder),existing=listing.find(i=>i.name.toLowerCase()===name.toLowerCase()&&i.file);
      if(existing){file={mode:"onedrive",driveId:cfg.folder.driveId,id:existing.id,name:existing.name};read=await cloud.readDatabase(file);if(matches(await fingerprint(read.bytes),wanted))break;file=null;read=null;}
      else{try{file=await cloud.createFile(cfg.folder,name,entry.blob);read=await cloud.readDatabase(file);if(!matches(await fingerprint(read.bytes),wanted))throw Error("New backup failed verification: "+name);break;}catch(e){if(e.status!==409&&e.graphCode!=="nameAlreadyExists")throw e;const retry=(await cloud.folderItems(cfg.folder)).find(i=>i.name.toLowerCase()===name.toLowerCase()&&i.file);if(retry){file={mode:"onedrive",driveId:cfg.folder.driveId,id:retry.id,name:retry.name};read=await cloud.readDatabase(file);if(matches(await fingerprint(read.bytes),wanted))break;}file=null;read=null;}}
      name=entry.name.replace(/\.mfpbackup$/i,"")+"-"+crypto.randomUUID().slice(0,8)+".mfpbackup";
     }
     if(!file||!read)throw Error("Could not save a unique backup in "+cfg.folder.path+"; existing files untouched.");
     entry.uploaded={...entry.uploaded,[target]:{...file,etag:read.etag,fingerprint:wanted}};
     await store(retained,false,slot);
    }
   }else if(!done){
  if(await cfg.folder.queryPermission({mode:"readwrite"})!=="granted"){announce("Local backup pending — authorize the folder. Encrypted copy is safe in browser storage.");return;}let file;try{file=await cfg.folder.getFileHandle(entry.name,{create:false});const actual=new Uint8Array(await (await file.getFile()).arrayBuffer());if(!matches(await fingerprint(actual),await fingerprint(await entry.blob.arrayBuffer())))throw Error("Existing backup filename has different content.");}catch(e){if(e.name!=="NotFoundError")throw e;file=await cfg.folder.getFileHandle(entry.name,{create:true});if((await file.getFile()).size!==0)throw Error("Existing backup is not overwritten.");const w=await file.createWritable();try{await w.write(entry.blob);await w.close();}catch(e){await w.abort().catch(()=>{});throw e;}const actual=await (await file.getFile()).arrayBuffer();if(!matches(await fingerprint(actual),await fingerprint(await entry.blob.arrayBuffer())))throw Error("Local backup verification failed.");}entry.uploaded={...entry.uploaded,[target]:{name:entry.name,fingerprint:await fingerprint(await entry.blob.arrayBuffer())}};
  await store(retained,false,slot);log("External encrypted daily backup verified.");}
  // Track only files created by this application for this budget and folder. Never delete manual backups.
  const ledgerKey="daily-ledger:"+slot+":"+target,ledger=await store(null,true,ledgerKey)||[];const current=entry.uploaded?.[target];if(current){if(entry.day===today)latest=current.name;if(!ledger.some(x=>x.name===current.name))ledger.unshift({...current,day:entry.day});}ledger.sort((a,b)=>b.name.localeCompare(a.name));await store(ledger,false,ledgerKey);
  const excess=ledger.slice(cfg.retain);for(const old of excess){if(cfg.destination==="onedrive"){const items=await window.MFPOneDrive.folderItems(cfg.folder),m=items.find(i=>i.id===old.id&&i.name===old.name&&i.file);if(m&&old.etag&&m.eTag===old.etag)await window.MFPOneDrive.deleteFile(old,old.etag);else if(m)log("Changed backup file retained: "+old.name);}else{try{const h=await cfg.folder.getFileHandle(old.name,{create:false}),f=await h.getFile();if(old.fingerprint&&matches(await fingerprint(await f.arrayBuffer()),old.fingerprint))await cfg.folder.removeEntry(old.name);else log("Changed backup file retained: "+old.name);}catch(e){if(e.name!=="NotFoundError")throw e;}}const i=ledger.indexOf(old);if(i>=0)ledger.splice(i,1);await store(ledger,false,ledgerKey);}}
 announce("Automatic backup verified: "+(latest||today)+" — "+(cfg.folder.path||cfg.folder.name),cfg.destination==="onedrive"?cfg.folder.webUrl:null);
 })().catch(e=>announce("Automatic backup pending: "+e.message)).finally(()=>{running=false;});return dailyQueue;}
 function install(host){
  if(host.querySelector("#backup-recovery-settings"))return;
  const panel=document.createElement("section");panel.id="backup-recovery-settings";panel.className="panel";panel.innerHTML='<h3>Backup &amp; Recovery</h3><p>Encrypted backups use the existing password-protected MFPBACKUP1 format. Automatic daily backups retain the configured number of copies for the selected budget.</p><label for="mfp-backup-password">Backup password</label><div class="mfp-password-row"><input type="password" id="mfp-backup-password" autocomplete="new-password"><button type="button" class="mfp-password-eye" id="mfp-backup-show" aria-label="Show backup password" title="Show backup password" aria-pressed="false"></button></div><div class="mfp-settings-actions"><button type="button" class="mfp-settings-action" id="mfp-backup-config">Set / Change Backup Password</button><button type="button" class="mfp-settings-action" id="mfp-backup-save">Create Encrypted Backup</button><button type="button" class="mfp-settings-action" id="mfp-backup-restore">Load Encrypted Backup</button><button type="button" class="mfp-settings-action" id="mfp-backup-daily">Show Automatic Daily Backups</button></div><h4>Upgrade Legacy Database</h4><p>Choose a schema-5 budget to convert and automatically save or download a verified schema-10 copy. The source and current working budget are unchanged; legacy undo/redo history is not transferred.</p><div class="mfp-settings-actions"><button type="button" class="mfp-settings-action" id="mfp-upgrade-file">Upgrade Legacy Database</button><button type="button" class="mfp-settings-action" id="mfp-upgrade-legacy">Upgrade Previous Installed Budget</button></div><p id="mfp-backup-status" role="status"></p><div id="mfp-backup-target" hidden></div><div id="mfp-backup-list"></div><p id="mfp-auto-status" role="status"></p><input type="file" accept=".mfpbackup,application/octet-stream" hidden>';
  host.append(panel);const $=id=>panel.querySelector("#"+id),pw=$("mfp-backup-password"),message=$("mfp-backup-status"),picker=panel.querySelector("input[type=file]");let busy=false;
  async function run(fn){if(busy)return;busy=true;try{await fn();}catch(e){message.textContent=e.name==="AbortError"?"File selection cancelled.":e.message;log("Backup/recovery: "+message.textContent);if(e.name!=="AbortError")alert(message.textContent);}finally{busy=false;}}
  async function key(){const k=pw.value||await savedKey();if(!k)throw Error("Enter or configure a backup password first.");return k;}
  const eye=$("mfp-backup-show");function updateEye(){const visible=pw.type==="text",label=visible?"Hide backup password":"Show backup password";eye.setAttribute("aria-label",label);eye.title=label;eye.setAttribute("aria-pressed",String(visible));eye.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'+(visible?'<path d="M3 3l18 18"/>':'')+'</svg>';}eye.onclick=()=>{pw.type=pw.type==="password"?"text":"password";updateEye();};updateEye();
  $("mfp-backup-config").onclick=()=>run(async()=>{if(!pw.value)throw Error("Enter a backup password.");if(!confirm("Save this backup password on this device? Older backups retain their original password."))return;await store(await crypto.subtle.importKey("raw",enc.encode(pw.value),"PBKDF2",false,["deriveKey"]),false,"backup-key");pw.value="";await daily();message.textContent="Backup password configured.";});
  async function saveCloud(){const folder=await window.MFPOneDrive.selectCloud({folder:true,title:"Choose backup folder",purpose:"backup-create"});return processing("Creating encrypted OneDrive backup…",async()=>{const k=await key(),data=await snapshot();stage("Encrypting and verifying backup…");const blob=await encryptBackup(k,data);await decryptBackup(blob,k);await window.MFPOneDrive.createFile(folder,nameFor(data.filename,"backup",".mfpbackup"),blob);message.textContent="Verified encrypted OneDrive backup created.";alert(message.textContent);});}
  $("mfp-backup-save").onclick=()=>run(()=>window.MFPOneDrive.chooseLocation("Create Encrypted Backup",()=>processing("Creating encrypted local backup…",async()=>{const k=await key(),data=await snapshot();stage("Encrypting and verifying backup…");const blob=await encryptBackup(k,data);await decryptBackup(blob,k);download(blob,nameFor(data.filename,"backup",".mfpbackup"));message.textContent="Encrypted backup verified; download requested.";alert(message.textContent);}),saveCloud));
  function filenameForRestore(data){const name=String(data.filename||"Budget.sqlite").split(/[\\/]/).pop().replace(/[\\/:*?"<>|]/g,"_");return /\.(sqlite3?|db)$/i.test(name)?name:(name||"Budget")+".sqlite";}
  function clearDestination(){const box=$("mfp-backup-target");box.hidden=true;box.replaceChildren();}
  async function restore(fileOrLoader){
   clearDestination();const expected=status();if(!expected.bound||!expected.connected)throw Error("Load the budget you want to restore first.");
   const bytes=await processing("Reading encrypted backup…",async()=>{
    const file=typeof fileOrLoader==="function"?await fileOrLoader():fileOrLoader;
    stage("Decrypting encrypted backup…");let data;try{data=await decryptBackup(file,await key());}catch(e){if(e.message!=="Incorrect password or damaged backup."&&e.message!=="Enter or configure a backup password first.")throw e;const original=prompt("Enter the original backup password.");if(original===null)throw new DOMException("Cancelled","AbortError");data=await decryptBackup(file,original);}
    stage("Validating restored database…");return verifiedSchema9Bytes(await prepare(data.bytes));
   });
   if(!confirm("Restore backup into "+expected.name+" ("+expected.source+")?\n\nThis replaces all data in the current working budget. Its filename and storage location remain unchanged. The external file is not overwritten until you use Check In Now. Cancel if you want to make a backup of the current data first.")){message.textContent="Restore cancelled; current budget unchanged.";return;}
   const name=await processing("Restoring current budget…",()=>restoreCurrent(bytes,expected));
   message.textContent="Restored "+name+". Review the data and use Check In Now.";alert(message.textContent);
  }
  const upgradePicker=document.createElement("input");upgradePicker.type="file";upgradePicker.accept=".sqlite,.sqlite3,.db,application/vnd.sqlite3";upgradePicker.hidden=true;panel.append(upgradePicker);
   async function upgrade(data){
    clearDestination();
    const source=schema5Bytes(data.bytes);
    if(!confirm("Upgrade "+data.filename+" from schema 5 to schema 10?\n\nThe original database will remain unchanged. Save the verified upgraded copy under a new filename. Legacy undo/redo history will not be transferred."+(data.storage&&data.storage!=="browser"?"\n\nThe old app used external storage; verify that its last changes were synchronized before proceeding.":""))){message.textContent="Upgrade cancelled; source unchanged.";return;}
    message.textContent="Upgrading and verifying a separate schema-10 copy…";
    const bytes=verifiedSchema9Bytes(await prepare(source));
    const original=filenameForRestore(data),filename=original.replace(/\.(sqlite3?|db)$/i,"")+"-schema9.sqlite";
    message.textContent="Conversion verified — "+bytes.byteLength.toLocaleString()+" bytes. Saving…";
    const result=await saveUpgradedBudget(bytes,filename);
    const notice=(result.saved?"Saved and verified: ":"Download started: ")+result.name+" ("+result.size.toLocaleString()+" bytes). Current budget unchanged. Use Load Budget to open this new file after saving.";
    message.textContent=notice;log(notice);
    if(!panel.isConnected||document.getElementById("detail")?.hidden)alert(notice);
   }
   async function runUpgrade(load){
    window.MFPBudgetPickerActive=true;
    try{await run(async()=>{try{await upgrade(await load());}catch(e){if(e.name!=="AbortError")alert("Schema upgrade failed: "+e.message);throw e;}});}
    finally{window.MFPBudgetPickerActive=false;}
   }
   $("mfp-upgrade-file").onclick=()=>{if(busy)return;window.MFPBudgetPickerActive=true;upgradePicker.value="";try{upgradePicker.click();}catch(e){window.MFPBudgetPickerActive=false;message.textContent=e.message;}};
   upgradePicker.addEventListener("cancel",()=>{window.MFPBudgetPickerActive=false;});
   upgradePicker.onchange=()=>{const file=upgradePicker.files?.[0];if(file)void runUpgrade(async()=>({filename:file.name,bytes:new Uint8Array(await file.arrayBuffer())}));else window.MFPBudgetPickerActive=false;};
   $("mfp-upgrade-legacy").onclick=()=>{if(!busy)void runUpgrade(legacyBudget);};
  async function restoreCloud(){const file=await window.MFPOneDrive.selectCloud({extension:/\.mfpbackup$/i,title:"Choose encrypted OneDrive backup",purpose:"backup-restore"});return restore(async()=>{const data=await window.MFPOneDrive.readDatabase(file);return new Blob([data.bytes]);});}
  function restoreLocal(){picker.value="";return new Promise(resolve=>{picker.onchange=()=>resolve(picker.files[0]||null);picker.oncancel=()=>resolve(null);picker.click();}).then(file=>file?restore(file):undefined);}
  function listBrowser(){return listBackups(true);}
  function listBackups(browserOnly=false){
   const st=status(),automaticName=name=>/-auto-.*\.mfpbackup$/i.test(name);
   return new Promise((resolve,reject)=>{
    const dialog=document.createElement("dialog"),title=document.createElement("h3"),note=document.createElement("p"),body=document.createElement("div"),close=document.createElement("button");
    dialog.style.cssText="width:min(94vw,640px);max-height:80dvh;overflow:auto;border:1px solid #173852;border-radius:10px;padding:16px";
    title.textContent="Automatic Backup Files";note.textContent="Loading backup file list…";note.setAttribute("role","status");close.textContent="Close";close.className="mfp-settings-action";close.onclick=()=>dialog.close();let selected=false;
    function finish(fn){if(selected||!dialog.open)return;selected=true;dialog.close();resolve(Promise.resolve().then(fn));}
    function button(label,fn){const b=document.createElement("button");b.type="button";b.className="mfp-settings-action";b.textContent=label;b.onclick=fn;return b;}
    function showFiles(files){
     if(!dialog.open)return;body.replaceChildren();if(!files.length){const p=document.createElement("p");p.textContent="No automatic backup files found.";body.append(p);return;}
     for(const entry of files){const row=document.createElement("div"),label=document.createElement("p");row.style.cssText="border-top:1px solid #cbd5df;padding:8px 0";label.style.overflowWrap="anywhere";label.textContent=entry.name+(entry.size!=null?" · "+(entry.size/1048576).toFixed(1)+" MB":"")+(entry.date?" · "+entry.date:"");
      row.append(label,button("Restore",()=>finish(()=>restore(entry.read))),button("Download encrypted copy",()=>finish(()=>processing("Reading encrypted backup…",async()=>download(await entry.read(),entry.name)))));body.append(row);}
    }
    async function load(authorized=false){
     if(!dialog.open)return;body.replaceChildren();note.textContent="Loading backup file list…";
     try{
      const c=browserOnly?{destination:"browser"}:await config();if(!dialog.open)return;
      if(c.destination==="browser"){
       note.textContent="Browser storage — "+(st.name||"current budget");
       const entries=await store(null,true,slotFor(st))||[];showFiles(entries.map(e=>({name:e.name||("Backup "+e.day),date:e.day,size:e.blob.size,read:async()=>e.blob})));return;
      }
      if(!c.folder)throw Error("Choose and save an automatic backup folder first.");
      if(c.destination==="onedrive"){
       note.textContent=(c.folder.path||c.folder.name)+" — loading OneDrive files…";
       if(!await window.MFPOneDrive.writable()){
        if(!dialog.open)return;note.textContent="Sign in to OneDrive to view automatic backups.";body.append(button("Sign in to OneDrive",()=>finish(async()=>{if(await window.MFPOneDrive.connectDatabase("auto-list")){scheduleDaily();return listBackups();}})));return;
       }
       const folder=await window.MFPOneDrive.folderInfo(c.folder),items=await window.MFPOneDrive.folderItems(folder);if(!dialog.open)return;note.textContent=folder.path+" — automatic backup files";
       showFiles(items.filter(i=>i.file&&automaticName(i.name)).sort((a,b)=>String(b.lastModifiedDateTime||"").localeCompare(String(a.lastModifiedDateTime||""))||b.name.localeCompare(a.name)).map(i=>({name:i.name,size:i.size,date:i.lastModifiedDateTime?new Date(i.lastModifiedDateTime).toLocaleString():null,read:async()=>new Blob([(await window.MFPOneDrive.readDatabase({mode:"onedrive",driveId:folder.driveId,id:i.id,name:i.name})).bytes])})));return;
      }
      note.textContent="Local folder: "+c.folder.name+" — loading files…";
      if(await c.folder.queryPermission({mode:"read"})!=="granted"){
       if(!dialog.open)return;note.textContent="Grant read access to the saved local backup folder.";
       body.append(button("Authorize folder",async()=>{try{const granted=await c.folder.requestPermission({mode:"read"});if(granted!=="granted")throw Error("Folder permission not granted.");await load(true);}catch(e){note.textContent=e.message||String(e);}}));return;
      }
      const files=[];for await(const [name,handle] of c.folder.entries()){if(!dialog.open)return;if(handle.kind==="file"&&automaticName(name)){const file=await handle.getFile();files.push({name,size:file.size,date:new Date(file.lastModified).toLocaleString(),sort:file.lastModified,read:()=>handle.getFile()});}}
      note.textContent="Local folder: "+c.folder.name+" — automatic backup files";showFiles(files.sort((a,b)=>b.sort-a.sort||b.name.localeCompare(a.name)));
     }catch(e){if(dialog.open){note.textContent="Could not list backups: "+(e.message||String(e));body.replaceChildren(button("Retry",()=>load()));}}
    }
    dialog.append(title,note,body,close);dialog.onclose=()=>{dialog.remove();if(!selected)resolve();};document.body.append(dialog);dialog.showModal();void load();
   });
  }
  $("mfp-backup-restore").onclick=()=>run(()=>window.MFPOneDrive.chooseLocation("Load Encrypted Backup",restoreLocal,restoreCloud,listBrowser));
  $("mfp-backup-daily").onclick=()=>run(()=>listBackups());

  const settings=document.createElement("details");
  settings.innerHTML='<summary>Automatic Daily Backup Settings</summary><div style="display:grid;gap:10px;padding-top:10px"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="auto-enabled"> Enable automatic backups</label><div><strong>Destination:</strong> <span id="auto-folder"></span></div><label style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">Copies to retain <input type="number" min="1" max="365" id="auto-retain" style="width:80px"></label><button type="button" class="mfp-settings-action" id="auto-setup">Set Up Automatic Backup</button></div>';
  panel.append(settings);settings.append($("mfp-auto-status"));
  let cfg={...defaults},loaded=false;const q=id=>settings.querySelector("#"+id);
  function show(){
   q("auto-enabled").checked=cfg.enabled;q("auto-retain").value=cfg.retain;
   q("auto-folder").textContent=cfg.destination==="browser"?"Browser storage":cfg.destination==="local"?"Local folder: "+(cfg.folder?.name||"Not selected"):(cfg.folder?.path||("OneDrive: "+(cfg.folder?.name||"Not selected")));
   for(const id of ["auto-enabled","auto-retain","auto-setup"])q(id).disabled=!loaded;
   if(cfg.destination==="onedrive"&&cfg.folder&&window.MFPOneDrive.connected()){const saved=cfg.folder;window.MFPOneDrive.folderInfo(saved).then(info=>{if(cfg.folder!==saved||!panel.isConnected)return;q("auto-folder").textContent=info.path;}).catch(()=>{});}
  }
  show();const configReady=config().then(c=>{cfg=c;loaded=true;show();}).catch(e=>{message.textContent="Could not read automatic backup settings: "+e.message;});
  function scheduleDaily(){void (async()=>{if(running)await dailyQueue;await daily();})().catch(e=>announce("Automatic backup pending: "+e.message));}
  async function persist(next){
   await store(next,false,"daily-backup-config");cfg=next;show();
   announce(cfg.enabled?"Automatic backup settings saved.":"Automatic backups disabled.");
   if(cfg.enabled)scheduleDaily();
  }
  async function setup(destination,resuming=false){
   if(!loaded)throw Error("Automatic backup settings are still loading.");
   const before=cfg;let folder=null,scope=null;
   if(destination==="local"){
    if(typeof window.showDirectoryPicker!=="function")throw Error("This browser does not support local folder access. Choose Browser Storage or OneDrive.");
    folder=await window.showDirectoryPicker({mode:"readwrite"});
    if(await folder.queryPermission({mode:"readwrite"})!=="granted")throw Error("Folder permission was not granted.");
    scope=before.destination==="local"&&before.folder&&await before.folder.isSameEntry(folder)?before.scope:crypto.randomUUID();
   }else if(destination==="onedrive"){
    folder=await window.MFPOneDrive.selectCloud({folder:true,title:"Choose automatic backup folder",purpose:"auto-folder"});
    scope=folder.driveId+"/"+folder.id;
   }
   await persist({...before,destination,folder,scope});
   message.textContent="Automatic backup destination saved.";
   try{sessionStorage.removeItem(draftKey);}catch{}
  }
  q("auto-setup").onclick=()=>run(()=>window.MFPOneDrive.chooseLocation("Set Up Automatic Backup",()=>setup("local"),()=>setup("onedrive"),()=>setup("browser")));
  q("auto-enabled").onchange=()=>{const enabled=q("auto-enabled").checked;void run(async()=>{try{await persist({...cfg,enabled});}catch(e){show();throw e;}});};
  q("auto-retain").onchange=()=>{const retain=Number(q("auto-retain").value);void run(async()=>{if(!Number.isInteger(retain)||retain<1||retain>365){show();throw Error("Enter 1–365 copies.");}try{await persist({...cfg,retain});}catch(e){show();throw e;}});};
  panel._resumeOneDrive=async purpose=>{if(purpose==="auto-list"){scheduleDaily();return run(()=>listBackups());}if(purpose==="backup-create")return run(saveCloud);if(purpose==="backup-restore")return run(restoreCloud);if(purpose==="auto-retry"){settings.open=true;scheduleDaily();return;}if(purpose==="auto-folder"){settings.open=true;await configReady;return run(()=>setup("onedrive",true));}};
  if(dailyStatus)announce(dailyStatus,dailyLink);
  savedKey().then(k=>{if(panel.isConnected&&!busy&&!message.textContent)message.textContent=k?"Backup password configured.":"Set a backup password to enable daily backups.";}).catch(e=>message.textContent=e.message);
 }
 return {install,daily,pauseDaily(value){dailyPaused=!!value;},get running(){return running;},dashboardStatus:()=>dailyStatusId===status().id?dailyStatus:"",resume:purpose=>document.getElementById("backup-recovery-settings")?._resumeOneDrive?.(purpose)};
}
