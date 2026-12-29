/* v252 YNAB4 folder/ZIP reconstruction -> standalone SQLite download. Never touches the installed budget. */
(function(){
"use strict";
const scriptURL=document.currentScript.src;
const BASE=String.raw`
CREATE TABLE accounts(entity_id TEXT PRIMARY KEY,name TEXT,account_type TEXT,on_budget INTEGER,hidden INTEGER,deleted INTEGER DEFAULT 0,sortable_index INTEGER,note TEXT,last_reconciled_date TEXT,last_reconciled_balance REAL);
CREATE TABLE payees(entity_id TEXT PRIMARY KEY,name TEXT,deleted INTEGER DEFAULT 0,hidden INTEGER DEFAULT 0,target_account_id TEXT);
CREATE TABLE category_groups(entity_id TEXT PRIMARY KEY,name TEXT,hidden INTEGER DEFAULT 0,deleted INTEGER DEFAULT 0,sortable_index INTEGER);
CREATE TABLE categories(entity_id TEXT PRIMARY KEY,name TEXT,group_id TEXT,hidden INTEGER DEFAULT 0,deleted INTEGER DEFAULT 0,sortable_index INTEGER);
CREATE TABLE transactions(entity_id TEXT PRIMARY KEY,account_id TEXT,payee_id TEXT,category_id TEXT,amount_milliunits REAL,txn_date TEXT,cleared TEXT,accepted INTEGER,deleted INTEGER DEFAULT 0,target_account_id TEXT,transfer_transaction_id TEXT,memo TEXT,check_number TEXT);
CREATE TABLE transaction_splits(entity_id TEXT PRIMARY KEY,parent_transaction_id TEXT,category_id TEXT,amount_milliunits REAL,payload_json TEXT,memo TEXT);
CREATE TABLE monthly_budgets(entity_id TEXT PRIMARY KEY,month TEXT,deleted INTEGER DEFAULT 0);
CREATE TABLE monthly_allocations(entity_id TEXT PRIMARY KEY,monthly_budget_id TEXT,category_id TEXT,budgeted_milliunits REAL,overspending_handling TEXT,deleted INTEGER DEFAULT 0,note TEXT);
CREATE TABLE mfp_transaction_notes(transaction_id TEXT PRIMARY KEY,notes TEXT NOT NULL DEFAULT '');
CREATE TABLE schema_upgrade_history(schema_version INTEGER PRIMARY KEY,previous_schema INTEGER,app_version INTEGER NOT NULL,js_version INTEGER NOT NULL,upgraded_at TEXT NOT NULL,database_id TEXT NOT NULL,previous_database_id TEXT,description TEXT NOT NULL,verification TEXT NOT NULL);
CREATE TABLE mfp_migration_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
`;
const bool=v=>v?1:0;
const yieldUI=()=>new Promise(r=>setTimeout(r,0));
function queryOne(db,q){const result=db.exec(q);return result[0]?.values?.[0]?.[0]??0;}
function validateSource(x){
 if(!x||!Array.isArray(x.accounts)||!Array.isArray(x.transactions)||!Array.isArray(x.masterCategories)||!Array.isArray(x.monthlyBudgets)||!Array.isArray(x.payees))throw Error("Not a supported YNAB4 .yfull budget.");
 for(const [key,field] of [["accounts","entityId"],["transactions","entityId"],["masterCategories","entityId"],["monthlyBudgets","entityId"]]){
  const seen=new Set();for(const item of x[key]){if(!item?.[field]||seen.has(item[field]))throw Error("Missing or duplicate "+field+" in "+key);seen.add(item[field]);}
 }
}
function countSplits(x){return x.transactions.reduce((n,t)=>n+(t.subTransactions?.length||0),0);}
function importInto(db,x,progress){
 const run=(q,values)=>{db.run(q,values);};
 db.run("BEGIN");
 try{
  for(const a of x.accounts)run("INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?,?,?)",[a.entityId,a.accountName,a.accountType||null,bool(a.onBudget),bool(a.hidden),bool(a.isTombstone),a.sortableIndex??null,a.note??null,a.lastReconciledDate??null,a.lastReconciledBalance??null]);
  progress("Importing payees and categories…");
  for(const p of x.payees)run("INSERT INTO payees VALUES (?,?,?,?,?)",[p.entityId,p.name??null,bool(p.isTombstone),bool(p.enabled===false),p.targetAccountId??null]);
  for(const g of x.masterCategories){
   const hidden=bool(g.entityId==="MasterCategory/__Hidden__"||g.hidden);
   run("INSERT INTO category_groups VALUES (?,?,?,?,?)",[g.entityId,g.name??null,hidden,bool(g.isTombstone),g.sortableIndex??null]);
   for(const c of g.subCategories||[])run("INSERT INTO categories VALUES (?,?,?,?,?,?)",[c.entityId,c.name??null,c.masterCategoryId||g.entityId,bool(c.hidden||hidden),bool(c.isTombstone),c.sortableIndex??null]);
  }
  progress("Importing transactions and splits…");
  for(const t of x.transactions){
   run("INSERT INTO transactions(entity_id,account_id,payee_id,category_id,amount_milliunits,txn_date,cleared,accepted,deleted,target_account_id,transfer_transaction_id,memo,check_number) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",[t.entityId,t.accountId??null,t.payeeId??null,t.categoryId??null,t.amount??0,t.date??null,t.cleared??null,bool(t.accepted),bool(t.isTombstone),t.targetAccountId??null,t.transferTransactionId??null,t.memo??null,t.checkNumber??null]);
   if(t.memo)run("INSERT INTO mfp_transaction_notes VALUES (?,?)",[t.entityId,t.memo]);
   for(const s of t.subTransactions||[]){
    const payload={...s};for(const key of ["entityId","parentTransactionId","categoryId","amount","memo"])delete payload[key];
    run("INSERT INTO transaction_splits VALUES (?,?,?,?,?,?)",[s.entityId,t.entityId,s.categoryId??null,s.amount??0,Object.keys(payload).length?JSON.stringify(payload):null,s.memo??null]);
    if(s.transferTransactionId&&s.targetAccountId)run("INSERT OR REPLACE INTO mfp_split_transfers VALUES (?,?,?)",[s.entityId,s.transferTransactionId,s.targetAccountId]);
   }
  }
  progress("Importing monthly budgets…");
  for(const m of x.monthlyBudgets){
   run("INSERT INTO monthly_budgets VALUES (?,?,?)",[m.entityId,m.month,bool(m.isTombstone)]);
   for(const a of m.monthlySubCategoryBudgets||[])run("INSERT INTO monthly_allocations VALUES (?,?,?,?,?,?,?)",[a.entityId,m.entityId,a.categoryId??null,a.budgeted??0,a.overspendingHandling??null,bool(a.isTombstone),a.note??null]);
  }
  db.run("COMMIT");
 }catch(e){db.run("ROLLBACK");throw e;}
}
function revision(s){
 const m=/^([A-Za-z0-9]+)-(\d+)$/.exec(s||"");
 if(!m||!Number.isSafeInteger(+m[2]))throw Error("Unrecognized YNAB revision: "+s);
 return [m[1],+m[2]];
}
function knowledge(s){
 const k=new Map();
 if(s==null||s==="")return k;
 if(typeof s!=="string")throw Error("Unsupported YNAB knowledge format.");
 for(const part of s.split(",")){const [d,n]=revision(part.trim());k.set(d,Math.max(k.get(d)??-1,n));}
 return k;
}
// YNAB4 diff boundaries are version vectors, even though individual entity
// versions remain a single device-counter pair. Older files may have one component.
function diffRange(f,path){
 const start=knowledge(f.startVersion),end=knowledge(f.endVersion);
 if(!start.size||!end.size||!f.shortDeviceId||!f.deviceGUID||!end.has(f.shortDeviceId)||!Array.isArray(f.items))throw Error("Invalid update range: "+path);
 for(const [d,n] of start)if(!end.has(d)||(end.get(d)<n))throw Error("Update knowledge moves backwards: "+path+" ("+d+")");
 return {start,end};
}
function coversVector(base,end){return [...end].every(([d,n])=>(base.get(d)??-1)>=n);}
function covers(k,v){const [d,n]=revision(v);return (k.get(d)??-1)>=n;}
function canonical(o){
 if(o===null||typeof o!=="object")return JSON.stringify(o);
 if(Array.isArray(o))return "["+o.map(canonical).join(",")+"]";
 return "{"+Object.keys(o).sort().map(k=>JSON.stringify(k)+":"+canonical(o[k])).join(",")+"}";
}
function reconstruct(snapshot,diffs,devices,snapshotKnowledge=[]){
 const x=snapshot, base=knowledge(x.fileMetaData?.currentKnowledge);
 if(!base.size)throw Error("Snapshot lacks internal revision knowledge.");
 const target=new Map(base),byDevice=new Map(),guidById=new Map();
 const extend=k=>{for(const [d,n] of k)target.set(d,Math.max(target.get(d)??-1,n));};
 const bind=(id,guid)=>{if(!id||!guid)throw Error("Missing device identifier.");if(guidById.has(id)&&guidById.get(id)!==guid)throw Error("Conflicting device identifiers: "+id);guidById.set(id,guid);};
 for(const d of devices){bind(d.shortDeviceId,d.deviceGUID);extend(knowledge(d.knowledge));extend(knowledge(d.knowledgeInFullBudgetFile));}
 for(const s of snapshotKnowledge)extend(s);
 for(const {data:f,path} of diffs){
  const {start,end}=diffRange(f,path);
  bind(f.shortDeviceId,f.deviceGUID);extend(end);
  if(coversVector(base,end))continue;
  for(const item of f.items){
   const [d,n]=revision(item?.entityVersion);
   if(!end.has(d)||n>(end.get(d))||!item.entityId||!item.entityType)throw Error("Invalid update item in "+path);
   if(n<=(base.get(d)??-1))continue;
   if(n<=(start.get(d)??0))throw Error("Update item precedes its advertised starting knowledge: "+path);
   const revisions=byDevice.get(d)||new Map();byDevice.set(d,revisions);
   const old=revisions.get(n);
   if(old&&canonical(old.item)!==canonical(item))throw Error("Different updates have revision "+item.entityVersion);
   if(!old)revisions.set(n,{item,path});
  }
 }
 const pending=[];
 for(const [d,end] of target){
  const start=base.get(d)??0,rs=byDevice.get(d)||new Map();
  if(end<=start)continue;
  const ordered=[...rs.keys()].sort((a,b)=>a-b);
  let expected=start+1;
  for(const n of ordered){if(n!==expected)throw Error("Missing update "+d+"-"+expected+" (next available "+d+"-"+n+").");expected++;pending.push(rs.get(n));}
  if(expected!==end+1)throw Error("Missing update "+d+"-"+expected+"; device reports "+d+"-"+end+".");
 }
 const top={account:"accounts",payee:"payees",masterCategory:"masterCategories",transaction:"transactions",monthlyBudget:"monthlyBudgets",scheduledTransaction:"scheduledTransactions",accountMapping:"accountMappings"};
 const child={category:["masterCategories","subCategories","masterCategoryId"],monthlyCategoryBudget:["monthlyBudgets","monthlySubCategoryBudgets","parentMonthlyBudgetId"]};
 const maps=new Map(), children=new Map();
 for(const [type,key] of Object.entries(top)){
  const m=new Map();maps.set(type,m);
  for(const a of x[key]||[]){if(!a.entityId||m.has(a.entityId))throw Error("Duplicate snapshot "+type);m.set(a.entityId,a);}
 }
 for(const [type,[parentKey,childKey,field]] of Object.entries(child)){
  const m=new Map();children.set(type,m);
  for(const p of x[parentKey]||[])for(const a of p[childKey]||[]){
   if(!a.entityId||m.has(a.entityId))throw Error("Duplicate snapshot "+type);
   m.set(a.entityId,{...a,[field]:a[field]||p.entityId});
  }
 }
 let applied=0,skipped=0,ignored=0;const used=new Set();
 function accept(old,item){
  if(!old)return true;
  if(old.entityVersion===item.entityVersion)return false;
  if(!old.entityVersion)throw Error("Existing entity lacks revision: "+item.entityId);
  const [a,n]=revision(old.entityVersion),[b,m]=revision(item.entityVersion);
  if(a===b)return m>n;
  if(covers(knowledge(item.madeWithKnowledge),old.entityVersion))return true;
  if(covers(knowledge(old.madeWithKnowledge),item.entityVersion))return false;
  throw Error("Unresolved cross-device change for "+item.entityType+" "+item.entityId+" ("+old.entityVersion+" versus "+item.entityVersion+").");
 }
 // Dependencies across independent device streams are handled through explicit
 // madeWithKnowledge; unresolved concurrent updates are not guessed.
 const remaining=pending.slice(),seen=new Map(base);
 while(remaining.length){
  let progressed=false;
  for(let i=0;i<remaining.length;i++){
   const {item,path}=remaining[i], [d,n]=revision(item.entityVersion);
   if(n!==(seen.get(d)??0)+1)continue;
   const dependencies=knowledge(item.madeWithKnowledge);
   if([...dependencies].some(([k,v])=>k!==d&&(seen.get(k)??0)<v))continue;
   const type=item.entityType;
   const m=maps.get(type)||children.get(type);
   if(m){
    const old=m.get(item.entityId);
    if(accept(old,item)){
     const next={...item};
     // Group/month children are separate entities, not embedded changes.
     if(type==="masterCategory")delete next.subCategories;
     if(type==="monthlyBudget")delete next.monthlySubCategoryBudgets;
     if(child[type]&&!next[child[type][2]]&&old?.[child[type][2]])next[child[type][2]]=old[child[type][2]];
     m.set(item.entityId,next);applied++;
    }else skipped++;
   }else if(type==="budgetMetaData"){
    if(accept(x.budgetMetaData,item)){x.budgetMetaData={...item};applied++;}else skipped++;
   }else if(["scheduledTransaction","accountMapping"].includes(type)){ignored++;}
   else throw Error("Unsupported update entity type: "+type+" in "+path);
   seen.set(d,n);used.add(path);remaining.splice(i,1);i--;progressed=true;
  }
  if(!progressed)throw Error("Missing or circular cross-device update dependencies.");
 }
 for(const [type,key] of Object.entries(top))if(Array.isArray(x[key])||maps.get(type).size)x[key]=[...maps.get(type).values()];
 for(const [type,[parentKey,childKey,field]] of Object.entries(child)){
  const parents=new Map((x[parentKey]||[]).map(p=>[p.entityId,p]));
  for(const p of parents.values())p[childKey]=[];
  for(const a of children.get(type).values()){
   const p=parents.get(a[field]);
   if(!p)throw Error("Missing parent for "+type+" "+a.entityId);
   p[childKey].push(a);
  }
 }
 x.fileMetaData.currentKnowledge=[...target].map(([d,n])=>d+"-"+n).join(",");
 return {x,report:{applied,skipped,ignored,updates:used.size,knowledge:x.fileMetaData.currentKnowledge}};
}
async function readZip(file){
 const buf=await file.arrayBuffer(),v=new DataView(buf),b=new Uint8Array(buf);
 let e=-1;for(let i=b.length-22;i>=Math.max(0,b.length-65557);i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===b.length){e=i;break;}
 if(e<0||v.getUint16(e+4,true)||v.getUint16(e+6,true))throw Error("Unsupported or invalid ZIP archive.");
 const count=v.getUint16(e+10,true),size=v.getUint32(e+12,true);let p=v.getUint32(e+16,true);
 if(count===65535||p+size>e)throw Error("ZIP64 or invalid directory; extract the folder first.");
 const entries=[],names=new Set();let total=0;
 for(let i=0;i<count;i++){
  if(p+46>e||v.getUint32(p,true)!==0x02014b50)throw Error("Invalid ZIP entry.");
  const flags=v.getUint16(p+8,true),method=v.getUint16(p+10,true),packed=v.getUint32(p+20,true),unpacked=v.getUint32(p+24,true),nl=v.getUint16(p+28,true),xl=v.getUint16(p+30,true),cl=v.getUint16(p+32,true),off=v.getUint32(p+42,true);
  if(p+46+nl+xl+cl>e)throw Error("Truncated ZIP entry.");
  const path=new TextDecoder().decode(b.subarray(p+46,p+46+nl));p+=46+nl+xl+cl;
  if(!/(?:Budget\.ymeta|Budget\.yfull|\.ydiff|\.ydevice)$/i.test(path))continue;
  if(names.has(path)||path.split("/").includes("..")||path.startsWith("/")||flags&1||![0,8].includes(method))throw Error("Unsupported or duplicate ZIP entry: "+path);
  names.add(path);total+=unpacked;
  if(total>512*1024*1024||unpacked>128*1024*1024)throw Error("ZIP budget exceeds safe memory limits; select an extracted folder.");
  entries.push({path,async text(){
   if(off+30>b.length||v.getUint32(off,true)!==0x04034b50)throw Error("Invalid ZIP local header.");
   const begin=off+30+v.getUint16(off+26,true)+v.getUint16(off+28,true);
   if(begin+packed>b.length)throw Error("Truncated ZIP data.");
   const bytes=b.subarray(begin,begin+packed);
   let out=bytes;if(method===8){
    if(typeof DecompressionStream!=="function")throw Error("ZIP extraction unsupported; select an extracted folder.");
    const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(),parts=[];let n=0;
    try{for(;;){const r=await reader.read();if(r.done)break;n+=r.value.length;if(n>unpacked)throw Error("Invalid ZIP expanded size.");parts.push(r.value);}}finally{await reader.cancel();}
    out=new Uint8Array(n);let at=0;for(const part of parts){out.set(part,at);at+=part.length;}
   }
   if(out.length!==unpacked)throw Error("ZIP size mismatch: "+path);
   let crc=0xffffffff;for(const byte of out){crc^=byte;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
   // Central directory CRC is captured per entry below.
   if(((crc^0xffffffff)>>>0)!==entries.find(a=>a.path===path).crc)throw Error("ZIP checksum mismatch: "+path);
   return new TextDecoder().decode(out);
  },crc:v.getUint32(p-46-nl-xl-cl+16,true)});
 }
 return entries;
}
async function loadBudgetSource(files,progress,signal){
 const check=()=>{if(signal?.aborted)throw Error("Import cancelled.");};
 const parse=async f=>{check();try{const raw=await f.text();check();return JSON.parse(raw);}catch(e){throw Error("Cannot read "+f.path+": "+e.message);}};
 if(files.length===1&&/\.yfull$/i.test(files[0].name)&&!files[0].webkitRelativePath){
  const f=files[0];return {x:await parse({path:f.name,text:()=>f.text()}),report:{mode:"snapshot only; updates not checked",applied:0,updates:0},source:f.name};
 }
 const entries=files.length===1&&/\.zip$/i.test(files[0].name)?await readZip(files[0]):files.map(f=>({path:f.webkitRelativePath||f.name,text:()=>f.text()}));
 const metas=entries.filter(f=>/(^|\/)Budget\.ymeta$/i.test(f.path));
 if(metas.length!==1)throw Error("Select one complete .ynab4 budget folder or ZIP (exactly one Budget.ymeta is required).");
 const meta=await parse(metas[0]),rel=meta.relativeDataFolderName;
 if(typeof rel!=="string"||!/^[^/\\]+$/.test(rel)||rel==="."||rel==="..")throw Error("Invalid active budget folder in Budget.ymeta.");
 const prefix=metas[0].path.slice(0,-"Budget.ymeta".length)+rel+"/",active=entries.filter(f=>f.path.startsWith(prefix));
 const snapshots=active.filter(f=>/(^|\/)Budget\.yfull$/i.test(f.path));
 if(!snapshots.length)throw Error("No Budget.yfull in the active data folder.");
 const candidates=[],diffs=[],devices=[];
 let retained=null;
 for(let n=0;n<snapshots.length;n++){
  check();progress("Reading snapshots "+(n+1)+" / "+snapshots.length+"…");await yieldUI();
  const f=snapshots[n],data=await parse(f);validateSource(data);
  const c={f,path:f.path,k:knowledge(data.fileMetaData?.currentKnowledge)};
  candidates.push(c);
  // Retain just one full snapshot in memory; reload another only if needed.
  if(!retained||[...retained.c.k].every(([d,v])=>(c.k.get(d)??-1)>=v))retained={c,data};
 }
 const revisions=candidates.map(c=>c.k),max=new Map();
 for(const k of revisions)for(const [d,n] of k)max.set(d,Math.max(max.get(d)??-1,n));
 candidates.sort((a,b)=>[...max].filter(([d,n])=>(b.k.get(d)??-1)<n).length-[...max].filter(([d,n])=>(a.k.get(d)??-1)<n).length);
 const diffFiles=active.filter(f=>/\.ydiff$/i.test(f.path));
 let completed=0,covered=0,next=0,failure=null,failed=false;
 progress("Reading updates 0 / "+diffFiles.length+"…");await yieldUI();
 // Four in flight at most; preserve file order and do not trust timestamps or names.
 async function worker(){
  while(!failed&&next<diffFiles.length){
   try{
    check();const n=next++,f=diffFiles[n],data=await parse(f);
    if(data.budgetDataGUID&&data.budgetDataGUID!==rel)throw Error("Update belongs to a different budget: "+f.path);
    const {end}=diffRange(data,f.path);
    if(revisions.every(k=>coversVector(k,end))){
     data.items=[];covered++;
    }
    diffs[n]={data,path:f.path};completed++;
    const stats=files.stats?.();
    progress("Reading updates "+completed+" / "+diffFiles.length+" · "+covered+" already covered"+(stats?" · "+stats.cacheHits+" cached":"")+"…");
    await yieldUI();
   }catch(e){if(!failed){failed=true;failure=e;}return;}
  }
 }
 await Promise.all(Array.from({length:Math.min(4,diffFiles.length)},worker));if(failed)throw failure;check();
 for(const f of active.filter(f=>/\.ydevice$/i.test(f.path)))devices.push(await parse(f));
 let errors=[];
 for(const c of candidates){
  try{
   progress("Reconstructing budget from "+c.path+"…");await yieldUI();
   check();let data;if(retained?.c===c){data=retained.data;retained=null;}else{retained=null;data=await parse(c.f);}const r=reconstruct(data,diffs,devices,revisions);validateSource(r.x);
   return {...r,source:c.path,report:{...r.report,mode:"folder reconstruction",snapshots:snapshots.length,diffs:diffFiles.length,coveredDiffs:covered,devices:devices.length,...(files.stats?.()||{})}};
  }catch(e){check();errors.push(e.message);}
 }
 throw Error("No snapshot can be safely brought up to date. "+errors.slice(0,3).join(" | "));
}
async function convert(files,progress,signal,useCache){
 const check=()=>{if(signal?.aborted)throw Error("Import cancelled.");};
 if(files.length===1&&files[0].prepare)files=await files[0].prepare(progress,signal,useCache);check();
 const schema=window.MFPImportSchema?.();if(!schema||schema.version!==5)throw Error("Import schema is unavailable or unsupported. Please update the application.");
 progress("Reading YNAB4 file…");await yieldUI();
 const {x,report,source}=await loadBudgetSource(files,progress,signal);check();
 return buildBudgetImage(x,progress,signal,{source,report});
}
async function buildBudgetImage(x,progress,signal,{source,report,starter=false}){
 const check=()=>{if(signal?.aborted)throw Error("Import cancelled.");};
 const schema=window.MFPImportSchema?.();if(!schema||schema.version!==5)throw Error("Budget schema is unavailable or unsupported. Please update the application.");
 validateSource(x);progress("Creating new budget…");await yieldUI();
 if(!window.initSqlJs)await new Promise((resolve,reject)=>{const script=document.createElement("script");script.src=new URL("../vendor/sql-js/sql-wasm.js",scriptURL).href;script.onload=resolve;script.onerror=()=>{script.remove();reject(Error("Could not load the YNAB conversion library."));};document.head.append(script);});
 const SQL=await window.initSqlJs({locateFile:f=>new URL(f,new URL("../vendor/sql-js/",scriptURL)).href});
 check();const db=new SQL.Database();
 try{
  db.run(BASE);
  // Use the same schema-3 and schema-4 SQL definitions as the application's loader.
  db.run(schema.sql3);db.run(schema.sql4);db.run(schema.sql5);
  importInto(db,x,progress);
  progress("Building budget calculations (this may take a minute)…");await yieldUI();check();
  db.run("INSERT INTO mfp_monthly_activity SELECT * FROM mfp_category_activity");
  await yieldUI();check();
  db.run("INSERT INTO mfp_monthly_balances SELECT * FROM mfp_bucket_month");
  await yieldUI();check();
  db.run("INSERT INTO mfp_monthly_summary SELECT * FROM mfp_budget_summary");
  db.run("INSERT INTO schema_upgrade_history VALUES (?,?,?,?,?,?,?,?,?)",[5,null,starter?625:259,starter?625:259,new Date().toISOString(),crypto.randomUUID(),null,starter?"New MFP budget":"YNAB4 import into schema 5","Integrity and source record count checks"]);
  if(starter)db.run("INSERT INTO mfp_migration_metadata VALUES (?,?)",["created_at",new Date().toISOString()]);
  else{
   db.run("INSERT INTO mfp_migration_metadata VALUES (?,?)",["source_file",source]);
   db.run("INSERT INTO mfp_migration_metadata VALUES (?,?)",["imported_at",new Date().toISOString()]);
   db.run("INSERT INTO mfp_migration_metadata VALUES (?,?)",["ynab4_reconstruction",JSON.stringify(report)]);
  }
  db.run("PRAGMA user_version=5");
  progress(starter?"Validating new budget…":"Validating imported records…");await yieldUI();
  if(queryOne(db,"PRAGMA integrity_check")!=="ok")throw Error("Budget integrity check failed.");
  const expected={accounts:x.accounts.length,transactions:x.transactions.length,transaction_splits:countSplits(x),monthly_budgets:x.monthlyBudgets.length};
  for(const [table,n] of Object.entries(expected))if(queryOne(db,"SELECT COUNT(*) FROM "+table)!==n)throw Error("Validation failed for "+table);
  // Compare source and SQLite balances, including tombstones, in integer cents.
  const expectedBalances=new Map();
  for(const t of x.transactions)if(!t.isTombstone&&t.accountId)expectedBalances.set(t.accountId,(expectedBalances.get(t.accountId)||0)+Math.round(Number(t.amount||0)*100));
  const balanceRows=db.exec("SELECT account_id,CAST(ROUND(SUM(amount_milliunits)*100) AS INTEGER) FROM transactions WHERE COALESCE(deleted,0)=0 GROUP BY account_id")[0]?.values||[];
  for(const [id,cents] of balanceRows)if(cents!==(expectedBalances.get(id)||0))throw Error("Account balance validation failed.");
  check();const result=db.export();return {bytes:result,counts:expected,report};
 }finally{db.close();}
}
// The starter uses the same base schema and integrity checks as the importer.
const STARTER_GROUPS=[
 ["Housing & Utilities",["Rent / Mortgage","Electricity","Water / Sewer","Internet","Phone"]],
 ["Everyday Expenses",["Groceries","Household Supplies","Dining Out","Clothing","Personal Care"]],
 ["Transportation",["Fuel","Vehicle Maintenance","Vehicle Registration","Transportation"]],
 ["Insurance & Health",["Auto Insurance","Home / Renters Insurance","Health Insurance","Medical / Dental"]],
 ["Savings & Other",["Emergency Fund","Vacation / Travel","Gifts & Donations","Entertainment","Miscellaneous"]]
];
function starterSource({categories=true,account=true}={}){
 const id=()=>crypto.randomUUID();
 const masterCategories=categories?STARTER_GROUPS.map(([name,names],sortableIndex)=>{
  const entityId=id();
  return {entityId,name,sortableIndex,subCategories:names.map((name,sortableIndex)=>({entityId:id(),name,masterCategoryId:entityId,sortableIndex}))};
 }):[];
 return {accounts:account?[{entityId:id(),accountName:"Checking",accountType:"checking",onBudget:true,sortableIndex:0}]:[],
  transactions:[],payees:[],masterCategories,monthlyBudgets:[]};
}
window.MFPCreateStarterImage=async(options,progress=()=>{})=>(await buildBudgetImage(starterSource(options),progress,null,{starter:true})).bytes;
function cleanName(value){
 const name=value.trim();if(!name||name.length>160||/[\\/:*?"<>|]/.test(name)||/\.sqlite$/i.test(name)||name==="."||name==="..")throw Error("Enter a budget name without an extension or path characters.");
 return name+".sqlite";
}
function registry(){try{return JSON.parse(localStorage.getItem("mfp-ynab4-exported-names")||"[]");}catch{return [];}}
function reserveName(name){const names=registry();if(names.some(x=>x.toLowerCase()===name.toLowerCase()))throw Error("A budget named "+name.replace(/\.sqlite$/i,"")+" has already been exported from this application. Choose a different name.");}
function rememberName(name){const names=registry();if(!names.some(x=>x.toLowerCase()===name.toLowerCase()))localStorage.setItem("mfp-ynab4-exported-names",JSON.stringify([...names,name]));}
async function saveFile(bytes,name){
 if(!(bytes instanceof Uint8Array)||bytes.byteLength<100||new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(60)!==10||String.fromCharCode(...bytes.subarray(0,16))!=="SQLite format 3\u0000")throw Error("Conversion returned no valid schema-10 database.");
 const blob=new Blob([bytes],{type:"application/x-sqlite3"});if(blob.size!==bytes.byteLength)throw Error("Database download size mismatch.");
 // Android Chrome normally uses Downloads; browser ultimately controls the destination.
 // showSaveFilePicker could silently overwrite a file, so never use it here.
 const url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download=name;a.dataset.mfpVerifiedDownload="true";a.style.display="none";document.body.append(a);a.click();
 setTimeout(()=>{a.remove();URL.revokeObjectURL(url);},300000);
}
function panel(){
 if(document.getElementById("pageTitle")?.textContent!=="Settings")return;
 const host=document.getElementById("accountContent");if(!host||host.querySelector("#ynab4-import-settings"))return;
 const section=document.createElement("section");section.id="ynab4-import-settings";section.className="panel";
 const heading=document.createElement("h3");heading.textContent="Import YNAB4";
 const info=document.createElement("p");info.textContent="Browse a local folder or OneDrive to discover budgets and reconstruct outstanding updates. Browse Local File imports one .yfull snapshot without checking updates. Your working database will not be changed.";
 const label=document.createElement("label");label.textContent="New Budget Name";label.style.cssText="display:block;font-weight:600;margin:10px 0 4px";
 const name=document.createElement("input");name.type="text";name.placeholder="Personal Budget";name.maxLength=160;name.style.cssText="display:block;box-sizing:border-box;width:100%;padding:10px;border:1px solid #9aafc0;border-radius:7px";
 const sources=document.createElement("div");sources.style.cssText="display:grid;gap:6px;margin:10px 0";
 const sourceStatus=document.createElement("p");sourceStatus.setAttribute("role","status");sourceStatus.style.overflowWrap="anywhere";sourceStatus.textContent="No source selected.";
 let selected=[],sourceKind="",controller=null;
 function showImportControls(){
  if(!section.isConnected||document.getElementById("pageTitle")?.textContent!=="Settings")return;
  const accordion=section.closest("details.mfp-settings-accordion");if(accordion)accordion.open=true;
  requestAnimationFrame(()=>{
   if(!section.isConnected||document.querySelector("dialog[open]"))return;
   const details=section.closest("details.mfp-settings-accordion");if(details)details.open=true;
   button.focus({preventScroll:true});
   button.scrollIntoView({block:"nearest",inline:"nearest"});
  });
 }
 function setSource(files,kind,label){selected=Array.from(files);sourceKind=kind;sourceStatus.textContent=label;showImportControls();}
 const sourceButton=(text,fn)=>{const b=document.createElement("button");b.type="button";b.textContent=text;b.className="mfp-settings-action";b.style.margin="0";b.onclick=fn;return b;};
 function selectBudget(files,kind,path){
  if(!section.isConnected)return;
  setSource(files,kind,(kind==="folder"?"Local folder: ":"OneDrive: ")+path+(kind==="onedrive"?" (active files scanned on import)":" ("+files.length+" listed YNAB files)"));
  if(!name.value)name.value=path.split("/").pop().replace(/\.ynab4$/i,"").replace(/[\\/:*?"<>|]/g,"-").slice(0,160);
 }
 function localPicker(title,folder=false){
  const input=document.createElement("input");input.type="file";input.hidden=true;
  if(folder){input.setAttribute("webkitdirectory","");input.multiple=true;}else input.accept=".yfull";
  const b=sourceButton(title,()=>{input.value="";input.click();});
  input.onchange=()=>{
   if(!input.files.length)return;
   try{
    const files=Array.from(input.files);
    if(folder){
     if(!window.MFPOneDrive?.browseLocal)throw Error("Budget discovery unavailable; refresh the application.");
     window.MFPOneDrive.browseLocal(files,(chosen,path)=>selectBudget(chosen,"folder",path));
    }else{
     if(files.length!==1||!/\.yfull$/i.test(files[0].name))throw Error("Select one .yfull file.");
     setSource(files,"snapshot","Local file: "+files[0].name);
    }
   }catch(e){sourceStatus.textContent=e.message+" Previously selected source, if any, is unchanged.";}
  };
  sources.append(b,input);
 }
 localPicker("Browse Local File");
 localPicker("Browse Local Folder",true);
 const cloud=sourceButton("Browse OneDrive",async()=>{try{const details=section.closest("details.mfp-settings-accordion");if(details)details.open=true;if(!window.MFPOneDrive)throw Error("OneDrive browser is unavailable; refresh the application.");await window.MFPOneDrive.browse((files,path)=>selectBudget(files,"onedrive",path));}catch(e){sourceStatus.textContent=e.message;}});
 cloud.id="ynab4-browse-onedrive";sources.append(cloud,sourceStatus);
 const button=document.createElement("button");button.type="button";button.textContent="Import and Download";button.className="mfp-settings-action";button.style.width="100%";
 const status=document.createElement("p");status.setAttribute("role","status");status.style.cssText="overflow-wrap:anywhere";
 const cancel=document.createElement("button");cancel.type="button";cancel.textContent="Cancel import";cancel.hidden=true;cancel.onclick=()=>{controller?.abort();status.textContent="Cancelling import…";};
 const checkpointLabel=document.createElement("label"),checkpoint=document.createElement("input");checkpoint.type="checkbox";checkpointLabel.append(checkpoint,document.createTextNode(" Resume interrupted OneDrive downloads (temporary unencrypted files stored on this device, up to 128 MB of listed source files per budget)."));checkpointLabel.style.cssText="display:block;margin:8px 0;font-size:13px";
 const clear=document.createElement("button");clear.type="button";clear.className="mfp-settings-action";clear.textContent="Clear import checkpoint";clear.onclick=async()=>{try{await window.MFPOneDrive.clearCheckpoint();status.textContent="Import checkpoint cleared.";}catch(e){status.textContent="Could not clear checkpoint: "+e.message;}};
 const warning=document.createElement("p");warning.textContent="For privacy, conversion runs on this device. Android Chrome chooses the download destination. The app can detect names it previously exported, but cannot inspect your Downloads folder for existing filenames. Check there before importing; Chrome may rename a duplicate download.";warning.style.cssText="font-size:12px;color:#555";
 button.onclick=async()=>{
  if(button.disabled)return;let filename;
  try{filename=cleanName(name.value);reserveName(filename);if(!selected.length)throw Error("Select a local or OneDrive budget source.");if(sourceKind==="snapshot"&&!confirm("Import a snapshot only? Outstanding YNAB4 updates will not be checked."))return;
   button.disabled=true;cancel.hidden=false;clear.disabled=true;checkpoint.disabled=true;controller=new AbortController();for(const b of sources.querySelectorAll("button"))b.disabled=true;const result=await convert(selected.slice(),message=>{status.textContent=message;},controller.signal,sourceKind==="onedrive"&&checkpoint.checked);if(controller.signal.aborted)throw Error("Import cancelled.");
   // Repeat check immediately before offering the file.
   reserveName(filename);status.textContent="Upgrading and verifying the new budget for schema 10…";const bytes=await window.MFPInstalledDatabase.prepareBudgetFile(result.bytes);if(controller.signal.aborted)throw Error("Import cancelled.");await saveFile(bytes,filename);rememberName(filename);
   if(sourceKind==="onedrive"&&checkpoint.checked){try{await window.MFPOneDrive.clearCheckpoint();}catch{}}
   status.textContent="Download requested: "+filename.replace(/\.sqlite$/i,"")+" — "+result.counts.accounts+" accounts, "+result.counts.transactions+" transactions. "+result.report.mode+"; "+result.report.applied+" entity changes applied from "+result.report.updates+" update files. "+(result.report.coveredDiffs!=null?result.report.coveredDiffs+" already-covered update files; "+(result.report.cacheHits||0)+" cached reads. ":"")+(result.report.knowledge?"Final knowledge: "+result.report.knowledge+". ":"")+"Verify the file in Downloads before using Load Budget. Current budget unchanged.";
  }catch(e){status.textContent=controller?.signal.aborted?"Import cancelled. No database exported.":("Import failed: "+(e?.message||String(e)));if(!controller?.signal.aborted)alert(status.textContent);}
  finally{controller=null;cancel.hidden=true;clear.disabled=false;checkpoint.disabled=false;button.disabled=false;for(const b of sources.querySelectorAll("button"))b.disabled=false;}
 };
 const checkpointGroup=document.createElement("div");checkpointGroup.className="mfp-settings-subgroup";checkpointGroup.append(checkpointLabel,clear);const importActions=document.createElement("div");importActions.className="mfp-settings-actions";importActions.append(button,cancel);cancel.className="editor-secondary";section.append(heading,info,sources,label,name,checkpointGroup,importActions,status,warning);
 const load=host.querySelector("#local-database-setup");if(load)load.after(section);else host.append(section);
}
const observer=new MutationObserver(panel);observer.observe(document.getElementById("accountContent"),{childList:true,subtree:false});
document.addEventListener("DOMContentLoaded",panel);
})();