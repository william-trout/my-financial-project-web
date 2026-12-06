import {store} from "./checkout.js?v=20261205-328";
const MAGIC="MFPBACKUP1",enc=new TextEncoder(),dec=new TextDecoder();
async function keyFor(password,salt){const material=typeof password==="string"?await crypto.subtle.importKey("raw",enc.encode(password),"PBKDF2",false,["deriveKey"]):password;return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:600000,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);}
export async function encryptBackup(password,{bytes,filename}){const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),key=await keyFor(password,salt),name=enc.encode(filename||"Budget.sqlite"),header=new Uint8Array(4);new DataView(header.buffer).setUint32(0,name.length);const payload=await new Blob([header,name,bytes]).arrayBuffer();return new Blob([MAGIC,salt,iv,await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode(MAGIC)},key,payload)],{type:"application/octet-stream"});}
export async function decryptBackup(file,password){const b=new Uint8Array(await file.arrayBuffer());if(b.length<54||dec.decode(b.slice(0,10))!==MAGIC)throw Error("Not a supported encrypted backup.");let plain;try{plain=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv:b.slice(26,38),additionalData:enc.encode(MAGIC)},await keyFor(password,b.slice(10,26)),b.slice(38)));}catch{throw Error("Incorrect password or damaged backup.");}if(plain.length<4)throw Error("Invalid backup header.");const n=new DataView(plain.buffer).getUint32(0);if(n>plain.length-4)throw Error("Invalid backup header.");const bytes=plain.slice(4+n);if(dec.decode(bytes.slice(0,16))!=="SQLite format 3\u0000")throw Error("Backup does not contain a SQLite database.");return {filename:dec.decode(plain.slice(4,4+n)),bytes};}
function legacyKey(){return new Promise(resolve=>{const r=indexedDB.open("mfp-test-installed-ynab4",1);r.onupgradeneeded=()=>r.transaction.abort();r.onerror=()=>resolve(null);r.onsuccess=()=>{const db=r.result;try{const q=db.transaction("files").objectStore("files").get("backup-key");q.onsuccess=()=>{db.close();resolve(q.result||null);};q.onerror=()=>{db.close();resolve(null);};}catch{db.close();resolve(null);}};});}
async function savedKey(){return await store(null,true,"backup-key")||await legacyKey();}
function legacyBudget(){return new Promise((resolve,reject)=>{
 const r=indexedDB.open("mfp-test-installed-ynab4",1);
 r.onupgradeneeded=()=>r.transaction.abort();r.onerror=()=>reject(Error("No readable previous installed budget. Choose a schema-5 file instead."));
 r.onsuccess=()=>{const db=r.result;try{const tx=db.transaction("files"),s=tx.objectStore("files"),b=s.get("source"),n=s.get("source-filename"),c=s.get("database-storage-v1");tx.oncomplete=()=>{db.close();if(!b.result){reject(Error("No previous installed budget. Choose a schema-5 file instead."));return;}resolve({bytes:b.result,filename:n.result||"Budget.sqlite",storage:c.result?.mode||"browser"});};tx.onerror=tx.onabort=()=>{db.close();reject(Error("Previous budget could not be read."));};}catch(e){db.close();reject(e);}};
});}
function verifiedSchema6Bytes(value){
 if(!(value instanceof Uint8Array)&&!(value instanceof ArrayBuffer))throw Error("Migration did not return a SQLite database.");
 const bytes=value instanceof Uint8Array?value:new Uint8Array(value);
 if(bytes.byteLength<100||String.fromCharCode(...bytes.subarray(0,16))!=="SQLite format 3\u0000"||new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(60)!==6)throw Error("Migration did not produce a valid, nonempty schema-6 database. No destination file was written.");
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
 const bytes=verifiedSchema6Bytes(value),blob=new Blob([bytes],{type:"application/vnd.sqlite3"});
 if(blob.size!==bytes.byteLength||!blob.size)throw Error("Could not construct the converted database file.");
 if(typeof window.showSaveFilePicker==="function"&&navigator.userActivation?.isActive){
  let handle;
  try{handle=await window.showSaveFilePicker({suggestedName:filename,types:[{description:"SQLite budget",accept:{"application/vnd.sqlite3":[".sqlite",".db",".sqlite3"]}}]});}
  catch(e){if(e.name!=="SecurityError"&&e.name!=="NotAllowedError")throw e;}
  if(handle){
   if((await handle.getFile()).size!==0)throw Error("Choose a new filename; existing data was not overwritten.");
   let writer=await handle.createWritable({keepExistingData:false,mode:"exclusive"});
   try{await writer.write(blob);await writer.close();writer=null;}finally{if(writer)await writer.abort().catch(()=>{});}
   const actual=verifiedSchema6Bytes(new Uint8Array(await (await handle.getFile()).arrayBuffer()));
   const hash=async a=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",a))).join(",");
   if(actual.length!==bytes.length||await hash(actual)!==await hash(bytes))throw Error("Saved file failed read-back verification; original budget unchanged.");
   return {name:handle.name,size:actual.length,saved:true};
  }
 }
 return {name:filename,size:download(blob,filename),saved:false};
}
function day(){const d=new Date();return [d.getFullYear(),d.getMonth()+1,d.getDate()].join("-");}
export function backupSettings({status,snapshot,prepare,activate,pick,log,onError}){
 let dailyQueue=Promise.resolve(),runningDay=null;
 function daily(){const st=status();if(!st.connected||!st.bound||!st.name)return Promise.resolve();const slot="daily:"+st.name,today=day(),tag=slot+today;if(runningDay===tag)return dailyQueue;runningDay=tag;const task=dailyQueue.then(async()=>{const key=await savedKey();if(!key){runningDay=null;return;}const list=await store(null,true,slot)||[];if(list.some(e=>e.day===today))return;const data=await snapshot();if(data.id!==st.id){runningDay=null;return;}const blob=await encryptBackup(key,data);await decryptBackup(blob,key);await store([{day:today,name:nameFor(data.filename,"auto",".mfpbackup"),blob},...list].slice(0,7),false,slot);log("Daily encrypted backup saved.");}).catch(e=>{runningDay=null;onError(Error("Automatic backup failed: "+e.message));});dailyQueue=task;return task;}
 function install(host){
  if(host.querySelector("#backup-recovery-settings"))return;
  const panel=document.createElement("section");panel.id="backup-recovery-settings";panel.className="panel";panel.innerHTML='<h3>Backup &amp; Recovery</h3><p>Encrypted backups use the existing password-protected MFPBACKUP1 format. Automatic daily backups retain seven copies for the selected budget.</p><label for="mfp-backup-password">Backup password</label><div class="mfp-password-row"><input type="password" id="mfp-backup-password" autocomplete="new-password"><button type="button" class="mfp-password-eye" id="mfp-backup-show" aria-label="Show backup password" title="Show backup password" aria-pressed="false"></button></div><div class="mfp-settings-actions"><button type="button" class="mfp-settings-action" id="mfp-backup-config">Set / Change Backup Password</button><button type="button" class="mfp-settings-action" id="mfp-backup-save">Create Encrypted Backup</button><button type="button" class="mfp-settings-action" id="mfp-backup-restore">Load Encrypted Backup</button><button type="button" class="mfp-settings-action" id="mfp-backup-daily">Show Automatic Daily Backups</button></div><h4>Upgrade Schema 5 → 6</h4><p>Choose a schema-5 budget to convert and automatically save or download a verified schema-6 copy. The source and current working budget are unchanged; legacy undo/redo history is not transferred.</p><div class="mfp-settings-actions"><button type="button" class="mfp-settings-action" id="mfp-upgrade-file">Upgrade Schema 5 File</button><button type="button" class="mfp-settings-action" id="mfp-upgrade-legacy">Upgrade Previous Installed Budget</button></div><p id="mfp-backup-status" role="status"></p><div id="mfp-backup-target" hidden></div><div id="mfp-backup-list"></div><input type="file" accept=".mfpbackup,application/octet-stream" hidden>';
  host.append(panel);const $=id=>panel.querySelector("#"+id),pw=$("mfp-backup-password"),message=$("mfp-backup-status"),picker=panel.querySelector("input[type=file]");let busy=false;
  async function run(fn){if(busy)return;busy=true;try{await fn();}catch(e){message.textContent=e.name==="AbortError"?"File selection cancelled.":e.message;log("Backup/recovery: "+message.textContent);}finally{busy=false;}}
  async function key(){const k=pw.value||await savedKey();if(!k)throw Error("Enter or configure a backup password first.");return k;}
  const eye=$("mfp-backup-show");function updateEye(){const visible=pw.type==="text",label=visible?"Hide backup password":"Show backup password";eye.setAttribute("aria-label",label);eye.title=label;eye.setAttribute("aria-pressed",String(visible));eye.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'+(visible?'<path d="M3 3l18 18"/>':'')+'</svg>';}eye.onclick=()=>{pw.type=pw.type==="password"?"text":"password";updateEye();};updateEye();
  $("mfp-backup-config").onclick=()=>run(async()=>{if(!pw.value)throw Error("Enter a backup password.");if(!confirm("Save this backup password on this device? Older backups retain their original password."))return;await store(await crypto.subtle.importKey("raw",enc.encode(pw.value),"PBKDF2",false,["deriveKey"]),false,"backup-key");pw.value="";runningDay=null;await daily();message.textContent="Backup password configured.";});
  $("mfp-backup-save").onclick=()=>run(async()=>{const k=await key(),data=await snapshot(),blob=await encryptBackup(k,data);await decryptBackup(blob,k);download(blob,nameFor(data.filename,"backup",".mfpbackup"));message.textContent="Encrypted backup verified; download requested.";});
  let prepared=null;
  function filenameForRestore(data){const name=String(data.filename||"Budget.sqlite").split(/[\\/]/).pop().replace(/[\\/:*?"<>|]/g,"_");return /\.(sqlite3?|db)$/i.test(name)?name:(name||"Budget")+".sqlite";}
  function clearDestination(){prepared=null;const box=$("mfp-backup-target");box.hidden=true;box.replaceChildren();}
  function showDestination(data){
   const bytes=verifiedSchema6Bytes(data.bytes);
   prepared={...data,bytes};const box=$("mfp-backup-target");box.hidden=false;box.replaceChildren();const hint=document.createElement("p");hint.textContent="Verified schema-6 database: "+data.filename+" ("+bytes.byteLength.toLocaleString()+" bytes). Save to a new file and load it. Source unchanged; existing files will not be overwritten.";box.append(hint);
   const save=document.createElement("button");save.type="button";save.className="mfp-settings-action";save.textContent=typeof window.showSaveFilePicker==="function"?"Save and Load Budget":"Download database";box.append(save);
   const select=document.createElement("button");select.type="button";select.className="mfp-settings-action";select.textContent="Select saved database and load";select.hidden=true;box.append(select);
   const cancel=document.createElement("button");cancel.type="button";cancel.className="editor-secondary";cancel.style.marginTop="8px";cancel.textContent="Cancel";cancel.onclick=()=>{if(busy)return;clearDestination();message.textContent="Operation cancelled.";};box.append(cancel);
   async function finish(handle){
    if(!prepared)throw Error("Prepare the backup again.");
    verifiedSchema6Bytes(prepared.bytes);
    const file=await handle.getFile(),bytes=verifiedSchema6Bytes(new Uint8Array(await file.arrayBuffer()));
    const hash=async a=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",a))).join(",");
    if(bytes.length!==prepared.bytes.length||await hash(bytes)!==await hash(prepared.bytes))throw Error("Selected file is not the verified restored database.");
    if(await activate(handle)){prepared=null;box.hidden=true;box.replaceChildren();message.textContent="Verified schema-6 budget loaded. Source unchanged.";}
    else message.textContent="Budget switch cancelled; current budget unchanged.";
   }
   select.onclick=()=>{if(busy)return;let selected;try{selected=pick();}catch(e){message.textContent=e.message;return;}run(async()=>{const [handle]=await selected;if(!handle)return;await handle.requestPermission({mode:"readwrite"});await finish(handle);});};
   save.onclick=()=>{if(busy||!prepared)return;
    try{verifiedSchema6Bytes(prepared.bytes);}catch(e){clearDestination();message.textContent=e.message;return;}
    if(typeof window.showSaveFilePicker!=="function"){download(prepared.bytes,prepared.filename);select.hidden=false;message.textContent="Select the downloaded SQLite file using the button below to complete loading.";return;}
    let selected;try{selected=window.showSaveFilePicker({suggestedName:prepared.filename,types:[{description:"SQLite budget",accept:{"application/vnd.sqlite3":[".sqlite",".db",".sqlite3"]}}]});}catch(e){message.textContent=e.message;return;}
    run(async()=>{const handle=await selected;if((await handle.getFile()).size!==0)throw Error("That file already contains data. Choose a new name or location; no file was overwritten.");let writer=await handle.createWritable({keepExistingData:false,mode:"exclusive"});try{await writer.write(prepared.bytes);await writer.close();writer=null;}finally{if(writer)await writer.abort().catch(()=>{});}select.hidden=false;await finish(handle);});
   };
  }
  async function restore(file){
   clearDestination();
   let data;try{data=await decryptBackup(file,await key());}catch(e){if(e.message!=="Incorrect password or damaged backup."&&e.message!=="Enter or configure a backup password first.")throw e;const original=prompt("Enter the original backup password.");if(original===null)return;data=await decryptBackup(file,original);}
   message.textContent="Verifying and preparing the restored budget…";const bytes=await prepare(data.bytes);showDestination({filename:filenameForRestore(data),bytes});message.textContent="Backup decrypted and verified. Choose where to save and load the primary database.";
  }
  const upgradePicker=document.createElement("input");upgradePicker.type="file";upgradePicker.accept=".sqlite,.sqlite3,.db,application/vnd.sqlite3";upgradePicker.hidden=true;panel.append(upgradePicker);
   async function upgrade(data){
    clearDestination();
    const source=schema5Bytes(data.bytes);
    if(!confirm("Upgrade "+data.filename+" from schema 5 to schema 6?\n\nThe original database will remain unchanged. Save the verified upgraded copy under a new filename. Legacy undo/redo history will not be transferred."+(data.storage&&data.storage!=="browser"?"\n\nThe old app used external storage; verify that its last changes were synchronized before proceeding.":""))){message.textContent="Upgrade cancelled; source unchanged.";return;}
    message.textContent="Upgrading and verifying a separate schema-6 copy…";
    const bytes=verifiedSchema6Bytes(await prepare(source));
    const original=filenameForRestore(data),filename=original.replace(/\.(sqlite3?|db)$/i,"")+"-schema6.sqlite";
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
   $("mfp-backup-restore").onclick=()=>{if(busy)return;picker.value="";picker.click();};picker.onchange=()=>{const file=picker.files[0];if(file)run(()=>restore(file));};
  $("mfp-backup-daily").onclick=()=>run(async()=>{const st=status(),list=await store(null,true,"daily:"+st.name)||[],box=$("mfp-backup-list");box.replaceChildren();if(!list.length){box.textContent="No daily backups for this budget yet.";return;}for(const entry of list){const row=document.createElement("div"),restoreButton=document.createElement("button"),saveButton=document.createElement("button");restoreButton.className=saveButton.className="mfp-settings-action";restoreButton.textContent="Restore "+entry.day;saveButton.textContent="Download encrypted copy";restoreButton.onclick=()=>run(()=>restore(entry.blob));saveButton.onclick=()=>download(entry.blob,entry.name);row.append(restoreButton,saveButton);box.append(row);}});
  savedKey().then(k=>{if(panel.isConnected&&!busy&&!message.textContent)message.textContent=k?"Backup password configured.":"Set a backup password to enable daily backups.";}).catch(e=>message.textContent=e.message);
 }
 return {install,daily};
}
