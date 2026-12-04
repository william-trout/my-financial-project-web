/* Budget worker v258. SQLite and full-byte persistence run off the UI thread. */
"use strict";
const NAME="mfp-installed-ynab4",STORE="files",KEY="source",JOURNAL="undo-journal",LIMIT=50,PAGE=4096;
let SQL,db,bytes,revision,filename,queue=Promise.resolve();
async function engine(){if(!SQL){importScripts("https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/sql-wasm.js");SQL=await initSqlJs({locateFile:f=>"https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.13.0/"+f});}return SQL;}
function store(){return new Promise((ok,bad)=>{const r=indexedDB.open(NAME,1);r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error);});}
async function snapshot(){const idb=await store();return new Promise((ok,bad)=>{const tx=idb.transaction(STORE),os=tx.objectStore(STORE),a=os.get(KEY),j=os.get(JOURNAL),f=os.get("source-filename");tx.oncomplete=()=>{idb.close();ok({bytes:a.result,journal:j.result||{revision:null,undo:[],redo:[]},filename:f.result});};tx.onerror=()=>{idb.close();bad(tx.error);};});}
async function currentRevision(){const idb=await store();return new Promise((ok,bad)=>{const tx=idb.transaction(STORE),r=tx.objectStore(STORE).get(JOURNAL);tx.oncomplete=()=>{idb.close();ok(r.result?.revision||null);};tx.onerror=()=>{idb.close();bad(tx.error);};});}
async function ensureOpen(){const rev=await currentRevision();if(db&&rev===revision)return;db?.close();db=null;const snap=await snapshot();if(!snap.bytes)throw Error("No installed budget");await engine();db=new SQL.Database(new Uint8Array(snap.bytes));if(db.exec("PRAGMA user_version")[0]?.values[0][0]!==5)throw Error("Database schema 5 required");bytes=new Uint8Array(snap.bytes);revision=snap.journal.revision||null;filename=snap.filename;}
function refreshBudgetCache(db){db.run("DELETE FROM mfp_monthly_activity; INSERT INTO mfp_monthly_activity SELECT * FROM mfp_category_activity; DELETE FROM mfp_monthly_balances; INSERT INTO mfp_monthly_balances SELECT * FROM mfp_bucket_month; DELETE FROM mfp_monthly_summary; INSERT INTO mfp_monthly_summary SELECT * FROM mfp_budget_summary;");}
function refreshBudgetAssignment(db,{month,categoryId}){
 const m=month+"-01", bounds=db.exec("SELECT MIN(month),MAX(month) FROM mfp_monthly_summary")[0]?.values[0];
 if(!bounds||!bounds[0]||m<bounds[0]||m>bounds[1]){refreshBudgetCache(db);return;}
 const q=(sql,args)=>{const st=db.prepare(sql),rows=[];try{st.bind(args);while(st.step())rows.push(st.getAsObject());return rows;}finally{st.free();}};
 const rows=q("SELECT * FROM mfp_monthly_balances WHERE category_id=? AND month>=? ORDER BY month",[categoryId,m]);
 if(!rows.length){refreshBudgetCache(db);return;}
 const allocation=q("SELECT budgeted_cents,handling FROM mfp_category_allocations WHERE category_id=? AND month=?",[categoryId,m])[0];
 let beginning=rows[0].beginning;
 for(const row of rows){const budgeted=row.month===m?(allocation?.budgeted_cents||0):row.budgeted,handling=row.month===m?(allocation?.handling||"AffectsBuffer"):row.handling,ending=beginning+budgeted+row.activity,reduction=ending<0&&handling==="AffectsBuffer"?-ending:0;
 db.run("UPDATE mfp_monthly_balances SET beginning=?,budgeted=?,handling=?,ending=?,next_buffer_reduction=? WHERE month=? AND category_id=?",[beginning,budgeted,handling,ending,reduction,row.month,categoryId]);beginning=reduction?0:ending;}
 const summaries=q("SELECT * FROM mfp_monthly_summary WHERE month>=? ORDER BY month",[m]);
 let available=summaries[0].available-summaries[0].immediate-summaries[0].deferred_released+summaries[0].budgeted+summaries[0].previous_overspending;
 let previous=summaries[0].previous_overspending;
 for(const row of summaries){const t=q("SELECT COALESCE(SUM(budgeted),0) b,COALESCE(SUM(ending),0) e,COALESCE(SUM(next_buffer_reduction),0) n FROM mfp_monthly_balances WHERE month=?",[row.month])[0];available+=row.immediate+row.deferred_released-t.b-previous;db.run("UPDATE mfp_monthly_summary SET budgeted=?,bucket_total=?,previous_overspending=?,available=?,carryover=? WHERE month=?",[t.b,t.e,previous,available,available-row.immediate-row.deferred_released+t.b,row.month]);previous=t.n;}
}
function readBudgetWindow(db,months){
 const read=(q,args)=>{const st=db.prepare(q),out=[];try{st.bind(args);while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
 const args=months.map(m=>m+"-01"),marks=args.map(()=>"?").join(","),maps=new Map(months.map(m=>[m,new Map()]));
 for(const row of read("SELECT month,category_id,beginning,budgeted,activity,ending,handling FROM mfp_monthly_balances WHERE month IN ("+marks+")",args))maps.get(row.month.slice(0,7)).set(String(row.category_id),row);
 return {monthMaps:months.map(m=>maps.get(m)),summaries:new Map(read("SELECT * FROM mfp_monthly_summary WHERE month IN ("+marks+")",args).map(row=>[row.month.slice(0,7),row]))};
}
function delta(a,b){const pages=[];for(let i=0;i<Math.max(a.length,b.length);i+=PAGE){const x=a.slice(i,i+PAGE),y=b.slice(i,i+PAGE);if(x.length!==y.length||x.some((v,k)=>v!==y[k]))pages.push({offset:i,before:x,after:y});}return {beforeLength:a.length,afterLength:b.length,pages};}
async function persist(next,entry){const idb=await store();return new Promise((ok,bad)=>{const tx=idb.transaction(STORE,"readwrite"),os=tx.objectStore(STORE),j=os.get(JOURNAL),f=os.get("source-filename");let conflict=false;function check(){if(j.readyState!=="done"||f.readyState!=="done")return;if((j.result?.revision||null)!==revision||f.result!==filename){conflict=true;tx.abort();return;}const journal={revision:crypto.randomUUID(),undo:[...(j.result?.undo||[]),entry].slice(-LIMIT),redo:[]};os.put(next,KEY);os.put(journal,JOURNAL);os.put(new Date().toISOString(),"database-last-saved");revision=journal.revision;}j.onsuccess=f.onsuccess=check;tx.oncomplete=()=>{idb.close();ok();};tx.onabort=()=>{idb.close();bad(Error(conflict?"Database changed in another tab; retry.":tx.error?.message||"Save aborted"));};});}
async function save({month,categoryId,amount,months,context,prepareOnly=false}){if(!/^\d{4}-\d{2}$/.test(month)||!Number.isFinite(amount))throw Error("Invalid budget assignment");await ensureOpen();const cents=Math.round(amount*100),before=bytes;db.run("BEGIN");try{const read=(sql,args=[])=>{const st=db.prepare(sql),out=[];try{st.bind(args);while(st.step())out.push(st.getAsObject());}finally{st.free();}return out;};
  const budgets=read("PRAGMA table_info(monthly_budgets)").map(x=>x.name);
  const alloc=read("PRAGMA table_info(monthly_allocations)").map(x=>x.name);
  if(!budgets.includes("month")||!alloc.includes("budgeted_milliunits"))throw Error("Monthly budget schema not supported");
  const m=month+"-01";
  let budget=read("SELECT entity_id FROM monthly_budgets WHERE substr(month,1,7)=? LIMIT 1",[month])[0]?.entity_id;
  if(!budget){
   budget=crypto.randomUUID();
   const data={entity_id:budget,month:m};
   for(const col of read("PRAGMA table_info(monthly_budgets)"))if(col.notnull&&!col.dflt_value&&!(col.name in data)){
    if(col.name==="budget_id")data[col.name]=budget;
    else throw Error("Monthly budget requires additional field: "+col.name);
   }
   const cols=Object.keys(data);db.run("INSERT INTO monthly_budgets("+cols.join(",")+") VALUES ("+cols.map(()=>"?").join(",")+")",cols.map(k=>data[k]));
  }
  const prior=read("SELECT entity_id FROM monthly_allocations WHERE monthly_budget_id=? AND category_id=? LIMIT 1",[budget,categoryId])[0];
  if(prior)db.run("UPDATE monthly_allocations SET budgeted_milliunits=? WHERE entity_id=?",[cents/100,prior.entity_id]);
  else {
   const data={entity_id:crypto.randomUUID(),monthly_budget_id:budget,category_id:categoryId,budgeted_milliunits:cents/100};
   for(const col of read("PRAGMA table_info(monthly_allocations)"))if(col.notnull&&!col.dflt_value&&!(col.name in data)){
    if(col.name==="overspending_handling")data[col.name]="AffectsBuffer";
    else throw Error("Monthly allocation requires additional field: "+col.name);
   }
   const cols=Object.keys(data);db.run("INSERT INTO monthly_allocations("+cols.join(",")+") VALUES ("+cols.map(()=>"?").join(",")+")",cols.map(k=>data[k]));
  }
 refreshBudgetAssignment(db,{month,categoryId});db.run("COMMIT");}catch(e){db.run("ROLLBACK");throw e;}const next=db.export(),patch=delta(before,next);if(patch.pages.length){const entry={...patch,description:"Budget "+month+" "+categoryId,time:new Date().toISOString(),beforeContext:context,afterContext:context};if(prepareOnly){const result=readBudgetWindow(db,months);db.close();db=null;return {prepared:true,result,next,entry,revision};}try{await persist(next,entry);}catch(e){db.close();db=null;throw e;}bytes=next;}const result=readBudgetWindow(db,months);return prepareOnly?{prepared:true,result,next:null,revision}:result;}

function copyPlan(source,destination){
 const protectedIds=new Set(destination.filter(r=>Number(r.budgeted_milliunits||0)!==0).map(r=>String(r.category_id)));
 const zeroRows=new Map();
 for(const r of destination)if(!Number(r.deleted||0)&&!protectedIds.has(String(r.category_id))&&!zeroRows.has(String(r.category_id)))zeroRows.set(String(r.category_id),r.entity_id);
 const changes=[];let skipped=0;
 for(const r of source){
  const cents=Number(r.budgeted_cents||0);if(!Number.isSafeInteger(cents))throw Error("Invalid source budget amount");
  if(!cents)continue;
  const id=String(r.category_id);
  if(protectedIds.has(id)){skipped++;continue;}
  changes.push({id,cents,existing:zeroRows.get(id)||null});
 }
 return {changes,skipped};
}
async function copyForward({month,context,prepareOnly=false}){
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error("Invalid source budget month");
 const [year,number]=month.split("-").map(Number),target=new Date(Date.UTC(year,number,1)).toISOString().slice(0,7);
 await ensureOpen();
 const read=(sql,args=[])=>{const st=db.prepare(sql),out=[];try{st.bind(args);while(st.step())out.push(st.getAsObject());}finally{st.free();}return out;};
 const before=bytes;
 let report;
 db.run("BEGIN");
 try{
  const source=read("SELECT a.category_id,a.budgeted_cents FROM mfp_category_allocations a JOIN categories c ON c.entity_id=a.category_id LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE a.month=? AND COALESCE(c.deleted,0)=0 AND c.entity_id NOT IN ('Category/__ImmediateIncome__','Category/__DeferredIncome__','Category/__Split__') AND LOWER(COALESCE(c.name,''))<>'__internal__' AND LOWER(COALESCE(g.name,''))<>'__internal__' AND LOWER(COALESCE(c.group_id,''))<>'mastercategory/__internal__'",[month+"-01"]);
  const destination=read("SELECT a.* FROM monthly_allocations a JOIN monthly_budgets b ON b.entity_id=a.monthly_budget_id WHERE substr(b.month,1,7)=?",[target]);
  const {changes,skipped}=copyPlan(source,destination);
  report={target,copied:changes.length,skipped};
  if(changes.length){
   let budget=read("SELECT entity_id FROM monthly_budgets WHERE substr(month,1,7)=? AND COALESCE(deleted,0)=0 ORDER BY entity_id LIMIT 1",[target])[0]?.entity_id;
   if(!budget){
    budget=crypto.randomUUID();
    const data={entity_id:budget,month:target+"-01"};
    for(const col of read("PRAGMA table_info(monthly_budgets)"))if(col.notnull&&!col.dflt_value&&!(col.name in data)){
     if(col.name==="budget_id")data[col.name]=budget;else throw Error("Monthly budget requires additional field: "+col.name);
    }
    const keys=Object.keys(data);db.run("INSERT INTO monthly_budgets("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")",keys.map(k=>data[k]));
   }
   const columns=read("PRAGMA table_info(monthly_allocations)");
   for(const c of changes){
    if(c.existing)db.run("UPDATE monthly_allocations SET budgeted_milliunits=? WHERE entity_id=? AND COALESCE(budgeted_milliunits,0)=0",[c.cents/100,c.existing]);
    else{
     const data={entity_id:crypto.randomUUID(),monthly_budget_id:budget,category_id:c.id,budgeted_milliunits:c.cents/100,overspending_handling:"AffectsBuffer"};
     for(const col of columns)if(col.notnull&&!col.dflt_value&&!(col.name in data))throw Error("Monthly allocation requires additional field: "+col.name);
     const keys=Object.keys(data);db.run("INSERT INTO monthly_allocations("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")",keys.map(k=>data[k]));
    }
   }
   refreshBudgetCache(db);
  }
  db.run("COMMIT");
 }catch(e){db.run("ROLLBACK");throw e;}
 if(report.copied){
  const next=db.export(),patch=delta(before,next);
  if(patch.pages.length){
   const entry={...patch,description:"Copy budget "+month+" to "+target+" ("+report.copied+" categories)",time:new Date().toISOString(),beforeContext:context,afterContext:context};
   if(prepareOnly){db.close();db=null;return {prepared:true,result:report,next,entry,revision};}try{await persist(next,entry);}catch(e){db.close();db=null;throw e;}bytes=next;
  }
 }
 return prepareOnly?{prepared:true,result:report,next:null,revision}:report;
}

self.onmessage=e=>{const {id,request}=e.data;queue=queue.then(async()=>{try{self.postMessage({id,result:await (request.operation==="copyForward"?copyForward(request):save(request))});}catch(error){self.postMessage({id,error:error.message||String(error)});}});};
