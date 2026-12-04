/* v259: device-local Empower CSV import, preview, configuration and journaled commit. */
(function(){
"use strict";
const SOURCE="Empower", api=()=>window.MFPInstalledDatabase;
const norm=x=>String(x??"").trim().replace(/\s+/g," ").toLowerCase();
const key=(a,d,p,c)=>JSON.stringify([String(a),d,norm(p),c]);
const fingerprint=(a,d,p,c)=>"empower:v1:"+key(a,d,p,c);
const shortKey=(a,d,c)=>JSON.stringify([String(a),d,c]);
const rows=(db,sql,args=[])=>{const st=db.prepare(sql);try{st.bind(args);const out=[];while(st.step())out.push(st.getAsObject());return out;}finally{st.free();}};
const table=(db,n)=>rows(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[n]).length>0;
function csv(text){
 const out=[];let record=[],field="",quoted=false,closed=false;
 text=String(text).replace(/^\uFEFF/,"");
 for(let i=0;i<text.length;i++){const ch=text[i];if(quoted){if(ch==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=ch;continue;}
 if(ch==='"'&&!field&&!closed){quoted=true;continue;}if(ch==='"'||(closed&&!/[,\r\n]/.test(ch)))throw Error("Invalid CSV quoting near character "+i);
 if(ch===","){record.push(field);field="";closed=false;}else if(ch==="\r"||ch==="\n"){if(ch==="\r"&&text[i+1]==="\n")i++;record.push(field);out.push(record);record=[];field="";closed=false;}else field+=ch;}
 if(quoted)throw Error("Unclosed CSV quote");if(field||record.length||closed){record.push(field);out.push(record);}
 return out.filter(r=>r.some(x=>x.trim()));
}
function dateValue(s){s=String(s).trim();let m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/),y,mo,d;if(m){[,y,mo,d]=m;}else{m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);if(!m)throw Error("Unsupported date: "+s);[,mo,d,y]=m;if(y.length===2)y="20"+y;}
 const iso=y+"-"+mo.padStart(2,"0")+"-"+d.padStart(2,"0");const t=new Date(iso+"T00:00:00Z");if(!Number.isFinite(t.getTime())||t.toISOString().slice(0,10)!==iso)throw Error("Invalid date: "+s);return iso;}
function centsValue(s){s=String(s).trim();let neg=false;if(/^\(.*\)$/.test(s)){neg=true;s=s.slice(1,-1);}s=s.replace(/^\$/,"").replace(/^-[$]/,"-");if(!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s))throw Error("Invalid amount: "+s);const n=Math.round(Number(s.replace(/,/g,""))*100)*(neg?-1:1);if(!Number.isSafeInteger(n))throw Error("Amount out of range");return n;}
function parse(text){const r=csv(text);if(!r.length)throw Error("Empty CSV");const h=r.shift().map(norm),required=["date","account","description","category","amount"];for(const k of required)if(h.filter(x=>x===k).length!==1)throw Error("Missing or duplicate CSV column: "+k);
 return r.map((v,i)=>{try{if(v.length!==h.length)throw Error("Wrong column count");const get=k=>v[h.indexOf(k)]??"";const account=get("account").trim();if(!account)throw Error("Missing account");return {id:String(i+1),date:dateValue(get("date")),account,description:get("description").trim(),category:get("category").trim(),cents:centsValue(get("amount"))};}catch(e){throw Error("CSV data row "+(i+1)+": "+e.message);}});}
function config(db){const r=rows(db,"SELECT config_json FROM mfp_import_configuration WHERE source=?",[SOURCE])[0];const x=r?JSON.parse(r.config_json):{};return {accounts:Array.isArray(x.accounts)?x.accounts:[],rules:Array.isArray(x.rules)?x.rules:[],categories:Array.isArray(x.categories)?x.categories:[],matchTransfers:x.matchTransfers!==false};}
function load(db){const closed=new Set(table(db,"mfp_closed_accounts")?rows(db,"SELECT account_id FROM mfp_closed_accounts").map(x=>String(x.account_id)):[]);
 const accounts=rows(db,"SELECT entity_id id,name,on_budget,hidden FROM accounts WHERE COALESCE(deleted,0)=0 ORDER BY name").filter(a=>!closed.has(String(a.id))&&!a.hidden);
 const categories=rows(db,"SELECT c.entity_id id,c.name,g.name groupName FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE COALESCE(c.deleted,0)=0 AND COALESCE(c.hidden,0)=0 ORDER BY g.name,c.name");
 for(const [id,name] of [["Category/__ImmediateIncome__","Income available this month"],["Category/__DeferredIncome__","Income available next month"]])if(!categories.some(x=>x.id===id))categories.push({id,name});
 const tx=rows(db,"SELECT t.entity_id id,t.account_id account,t.txn_date date,t.amount_milliunits amount,t.import_id,p.name payee FROM transactions t LEFT JOIN payees p ON p.entity_id=t.payee_id WHERE COALESCE(t.deleted,0)=0");
 return {accounts,categories,tx,config:config(db)};}
function classify(raw,data){const c=data.config,accountMap=new Map(c.accounts.map(x=>[x.source,x])),catMap=new Map(c.categories.map(x=>[x.source,x.target])),accounts=new Map(data.accounts.map(x=>[String(x.id),x])),categories=new Set(data.categories.map(x=>String(x.id)));
 const ids=new Map(),exact=new Map(),near=new Set(),seen=new Set(),claimed=new Set();for(const t of data.tx){const cents=Math.round(Number(t.amount)*100),a=String(t.account);if(t.import_id)ids.set(t.import_id,t);const k=key(a,t.date,t.payee,cents);if(!exact.has(k))exact.set(k,[]);exact.get(k).push(t);near.add(shortKey(a,t.date,cents));}
 return raw.map(x=>{const r={...x,status:"Ready",reason:"",selected:true,target:"",categoryId:null};const done=(status,reason)=>Object.assign(r,{status,reason,selected:false});
 const m=accountMap.get(x.account);if(!m)return done("Unmapped","Configure account");if(m.mode==="ignore"||m.mode==="balance")return done("Excluded",m.mode==="ignore"?"Account ignored":"Balance only");
 const a=accounts.get(String(m.target));if(!a)return done("Unmapped","Choose an open destination account");r.accountId=String(a.id);r.target=a.name;
 const rule=c.rules.find(q=>(!q.account||q.account===x.account)&&(!q.category||norm(q.category)===norm(x.category))&&(!q.description||norm(x.description).includes(norm(q.description)))&&(q.category||q.description));
 if(rule)return done("Excluded","Rule: "+[rule.category,rule.description].filter(Boolean).join(" / "));
 if(m.mode==="external"&&(/^(investment income|securities trades)$/i.test(x.category)||/\b(purchase into core account|redemption from core account|reinvestment)\b/i.test(x.description)))return done("Excluded","Internal investment activity");
 r.importId=fingerprint(r.accountId,x.date,x.description,x.cents);const k=key(r.accountId,x.date,x.description,x.cents);
 if(seen.has(k))return done("Duplicates","Repeated row in CSV");seen.add(k);
 if(ids.has(r.importId)){claimed.add(ids.get(r.importId).id);return done("Duplicates","Stored import ID");}
 const candidates=exact.get(k)||[];if(candidates.length){const t=candidates.find(t=>!t.import_id&&!claimed.has(t.id));if(t){r.linkId=t.id;claimed.add(t.id);}return done("Duplicates","Existing account/date/payee/amount");}
 if(near.has(shortKey(r.accountId,x.date,x.cents)))r.reason="Possible duplicate: same account, date and amount";
 const category=catMap.get(x.category);if(category&&categories.has(String(category)))r.categoryId=String(category);
 if(!r.categoryId&&a.on_budget)r.reason+=(r.reason?"; ":"")+"Needs category";
 return r;});}
function pairs(selected,enabled){const map=new Map();if(!enabled)return map;const t=selected.filter(x=>/^(transfers?|credit card payments?)$/i.test(x.category));const matches=x=>t.filter(y=>x!==y&&x.accountId!==y.accountId&&x.date===y.date&&x.cents!==0&&x.cents===-y.cents);
 for(const x of t){const m=matches(x);if(m.length===1&&matches(m[0]).length===1)map.set(x.id,m[0]);}return map;}
function commit(db,raw,preview,selectedIds,expectedConfig){const data=load(db);if(JSON.stringify(data.config)!==expectedConfig)throw Error("Import configuration changed. Reprocess before importing.");
 const fresh=classify(raw,data),old=new Map(preview.map(x=>[x.id,x])),selection=new Set(selectedIds),selected=fresh.filter(x=>selection.has(x.id));
 if(selected.length!==selection.size||selected.some(x=>x.status!=="Ready"||JSON.stringify([x.importId,x.categoryId,x.reason])!==JSON.stringify([old.get(x.id)?.importId,old.get(x.id)?.categoryId,old.get(x.id)?.reason])))throw Error("Transactions changed since preview. Reprocess and review.");
 const links=fresh.filter(x=>x.linkId);if(JSON.stringify(links.map(x=>[x.id,x.linkId]))!==JSON.stringify(preview.filter(x=>x.linkId).map(x=>[x.id,x.linkId])))throw Error("Duplicate matches changed. Reprocess and review.");
 const accountMap=new Map(data.accounts.map(a=>[String(a.id),a])),pair=pairs(selected,data.config.matchTransfers),newIds=new Map(selected.map(x=>[x.id,crypto.randomUUID()]));
 const payees=new Map(rows(db,"SELECT entity_id id,name FROM payees WHERE COALESCE(deleted,0)=0").map(p=>[norm(p.name),p.id]));
 for(const x of selected){let p=payees.get(norm(x.description))??null;if(x.description&&!p){p=crypto.randomUUID();db.run("INSERT INTO payees(entity_id,name,deleted,hidden) VALUES (?,?,0,0)",[p,x.description]);payees.set(norm(x.description),p);}
 const other=pair.get(x.id),bothBudget=other&&accountMap.get(x.accountId).on_budget&&accountMap.get(other.accountId).on_budget;const category=bothBudget?null:x.categoryId;
 db.run("INSERT INTO transactions(entity_id,account_id,payee_id,category_id,amount_milliunits,txn_date,cleared,accepted,deleted,target_account_id,transfer_transaction_id,import_id) VALUES (?,?,?,?,?,?,?,0,0,?,?,?)",[newIds.get(x.id),x.accountId,p,category,x.cents/100,x.date,"Cleared",other?.accountId??null,other?newIds.get(other.id):null,x.importId]);}
 for(const x of links)db.run("UPDATE transactions SET import_id=? WHERE entity_id=? AND import_id IS NULL AND COALESCE(deleted,0)=0",[x.importId,x.linkId]);
}
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
const button=(text,fn)=>{const b=el("button",text);b.type="button";b.onclick=fn;return b;};
function options(list,value){const s=el("select");for(const [id,label] of list){const o=el("option",label);o.value=id;s.append(o);}s.value=String(value??"");return s;}
const field=(label,control)=>{const l=el("label");l.style.cssText="display:grid;gap:3px;min-width:0";l.append(el("span",label),control);return l;};
function modal(title){const d=el("dialog");d.style.cssText="width:min(94vw,780px);max-height:90dvh;overflow:auto;border:1px solid #91a8bd;border-radius:10px;padding:12px;box-sizing:border-box;color:#173852;background:white";d.append(el("h3",title));document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();return d;}
function configUI(raw=[],onSave=()=>{}){return api().readImportData(load).then(data=>{const d=modal("Empower import configuration"),c=structuredClone(data.config);let busy=false;d.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
 const status=el("p"),body=el("div");d.append(body,status);
 const accountNames=[...new Set([...c.accounts.map(x=>x.source),...raw.map(x=>x.account)])].sort();
 const categoryNames=[...new Set([...c.categories.map(x=>x.source),...raw.map(x=>x.category).filter(Boolean)])].sort();
 const destinations=[["","Select account"],...data.accounts.map(a=>[String(a.id),a.name])],cats=[["","Uncategorized"],...data.categories.map(a=>[String(a.id),[a.groupName,a.name].filter(Boolean).join(" → ")])];
 function draw(){body.replaceChildren(el("h4","Account mapping"));if(!accountNames.length)body.append(el("p","Load a CSV to discover source accounts, or add an exact source account name below."));
 for(const name of accountNames){let a=c.accounts.find(x=>x.source===name);if(!a){a={source:name,target:"",mode:"all"};c.accounts.push(a);}const box=el("div");box.style.cssText="border-bottom:1px solid #ddd;padding:6px 0;display:grid;gap:4px";const dest=options(destinations,a.target),mode=options([["all","All transactions"],["external","External only"],["balance","Balance only (no transactions)"],["ignore","Ignore account"]],a.mode);dest.onchange=()=>a.target=dest.value;mode.onchange=()=>a.mode=mode.value;box.append(el("strong",name),field("Destination",dest),field("Mode",mode));body.append(box);}
 const source=el("input");source.placeholder="Exact Empower account name";body.append(source,button("Add account",()=>{const n=source.value.trim();if(n&&!accountNames.includes(n)){accountNames.push(n);draw();}}));
 body.append(el("h4","Exclusion rules"),el("p","All filled conditions must match. Category is exact; description is contains; blank account means any account."));
 c.rules.forEach((r,i)=>{const box=el("div");box.style.cssText="border-bottom:1px solid #ddd;padding:6px;display:grid;gap:4px";const a=options([["","Any account"],...accountNames.map(n=>[n,n])],r.account),cat=el("input"),desc=el("input");cat.value=r.category||"";desc.value=r.description||"";a.onchange=()=>r.account=a.value;cat.oninput=()=>r.category=cat.value;desc.oninput=()=>r.description=desc.value;box.append(field("Account",a),field("Exact category",cat),field("Description contains",desc),button("Remove rule",()=>{c.rules.splice(i,1);draw();}));body.append(box);});body.append(button("Add exclusion rule",()=>{c.rules.push({account:"",category:"",description:""});draw();}));
 body.append(el("h4","Category mapping"));for(const name of categoryNames){let a=c.categories.find(x=>x.source===name);if(!a){a={source:name,target:""};c.categories.push(a);}const select=options(cats,a.target);select.onchange=()=>a.target=select.value;body.append(field(name,select));}
 const category=el("input");category.placeholder="Exact Empower category";body.append(category,button("Add category",()=>{const n=category.value.trim();if(n&&!categoryNames.includes(n)){categoryNames.push(n);draw();}}));
 const match=el("input");match.type="checkbox";match.checked=c.matchTransfers;match.onchange=()=>c.matchTransfers=match.checked;body.append(field("Match unambiguous same-date opposite transfers",match));}
 draw();const save=button("Save configuration",async()=>{if(c.rules.some(r=>!norm(r.category)&&!norm(r.description))){status.textContent="Each exclusion rule needs a category or description.";return;}if(c.accounts.some(a=>!["ignore","balance"].includes(a.mode)&&!a.target)){status.textContent="Map or ignore every listed source account.";return;}
 try{busy=true;save.disabled=cancel.disabled=true;await api().commitWorkingCopy(db=>db.run("INSERT OR REPLACE INTO mfp_import_configuration(source,config_json) VALUES (?,?)",[SOURCE,JSON.stringify(c)]),"Save Empower import configuration",null,null,true);d.close();await onSave();}catch(e){status.textContent=e.message;}finally{busy=false;save.disabled=cancel.disabled=false;}});
 const cancel=button("Cancel",()=>d.close());save.className="editor-primary";d.append(cancel,save);
 }).catch(e=>alert(e.message));}
function settings(host){if(!host||host.querySelector("#empower-import-settings"))return;const s=el("section");s.id="empower-import-settings";s.className="panel";s.append(el("h3","Import Configuration"),button("Configure Empower CSV",()=>configUI()));host.append(s);}
function render(host){
 let raw=[],preview=[],view="Ready",expectedConfig="",grid=null,working=false,generation=0;const selected=new Set();const file=el("input");file.type="file";file.accept=".csv,text/csv,text/plain,application/vnd.ms-excel";const status=el("p","Choose the Empower CSV export. No transactions are changed during preview.");status.setAttribute("role","status");const summary=el("p"),toolbar=el("div");toolbar.style.cssText="display:flex;gap:5px;flex-wrap:wrap;align-items:center";
 const tabs=options([["Ready","Ready"],["Excluded","Excluded"],["Duplicates","Duplicates"],["Unmapped","Unmapped"]],view);tabs.onchange=()=>{view=tabs.value;draw();};const gridHost=el("div");gridHost.className="financial-grid ag-theme-quartz";gridHost.style.height="min(58dvh,480px)";
 const configure=button("Configure",()=>configUI(raw,reprocess)),run=button("Reprocess",()=>reprocess()),doImport=button("Import 0",async()=>{if(working||!raw.length)return;try{working=true;update();const chosen=[...selected];await api().commitWorkingCopy(db=>commit(db,raw,preview,chosen,expectedConfig),"Empower import: "+chosen.length+" transactions");status.textContent="Imported "+chosen.length+" transactions. Undo/redo is available.";await reprocess();}catch(e){status.textContent=e.message;}finally{working=false;update();}});
 doImport.className="editor-primary";const all=button("Select all ready",()=>{preview.filter(x=>x.status==="Ready").forEach(x=>selected.add(x.id));draw();}),none=button("Deselect all",()=>{selected.clear();draw();});toolbar.append(configure,run,tabs,all,none,doImport);
 host.append(file,status,summary,toolbar,gridHost);
 function update(){const counts={};for(const x of preview)counts[x.status]=(counts[x.status]||0)+1;summary.textContent="Read "+raw.length+" | Ready "+(counts.Ready||0)+" | Excluded "+(counts.Excluded||0)+" | Duplicates "+(counts.Duplicates||0)+" | Unmapped "+(counts.Unmapped||0);doImport.textContent="Import "+selected.size;doImport.disabled=working||!raw.length||!!counts.Unmapped||(!selected.size&&!preview.some(x=>x.linkId));configure.disabled=working;run.disabled=working||!raw.length;file.disabled=working;all.disabled=none.disabled=working||!counts.Ready;}
 function draw(){if(grid){grid.destroy();grid=null;}gridHost.replaceChildren();const data=preview.filter(x=>x.status===view);const selectedRows=preview.filter(x=>selected.has(x.id)),pair=pairs(selectedRows,matchTransfers);for(const x of data){x.transferPreview=pair.has(x.id)?"Paired with "+pair.get(x.id).target:/^(transfers?|credit card payments?)$/i.test(x.category)&&x.status==="Ready"?"Unpaired; review":"";}
 if(!window.agGrid?.createGrid){gridHost.append(el("p","AG Grid unavailable. Reload before importing."));doImport.disabled=true;return;}
 const col=(field,headerName,width)=>({field,headerName,width,filter:true,sortable:true,resizable:true});
 grid=window.agGrid.createGrid(gridHost,{theme:"legacy",rowData:data,getRowId:p=>p.data.id,defaultColDef:{sortable:true,filter:true,resizable:true},columnDefs:[...(view==="Ready"?[{headerName:"✓",width:48,sortable:false,filter:false,cellRenderer:p=>{const c=el("input");c.type="checkbox";c.checked=selected.has(p.data.id);c.setAttribute("aria-label","Include transaction");c.onchange=()=>{if(c.checked)selected.add(p.data.id);else selected.delete(p.data.id);const sel=preview.filter(x=>selected.has(x.id)),m=pairs(sel,matchTransfers);for(const x of data)x.transferPreview=m.has(x.id)?"Paired with "+m.get(x.id).target:/^(transfers?|credit card payments?)$/i.test(x.category)?"Unpaired; review":"";grid?.refreshCells({columns:["transferPreview"],force:true});update();};return c;}}]:[]),col("date","Date",105),col("target","Destination",145),col("description","Description",200),{...col("cents","Amount",100),valueFormatter:p=>(p.value/100).toFixed(2)},col("account","Source account",155),col("category","Source category",150),col("reason","Review / reason",220),col("transferPreview","Transfer",165)],rowHeight:32,headerHeight:32});update();}
 let matchTransfers=true;
 async function reprocess(){const ticket=++generation;if(!raw.length){update();return;}try{const data=await api().readImportData(load);if(ticket!==generation||!host.isConnected)return;preview=classify(raw,data);expectedConfig=JSON.stringify(data.config);matchTransfers=data.config.matchTransfers;selected.clear();preview.filter(x=>x.status==="Ready").forEach(x=>selected.add(x.id));view=preview.some(x=>x.status==="Unmapped")?"Unmapped":"Ready";tabs.value=view;draw();}catch(e){preview=[];selected.clear();update();status.textContent=e.message;}}
 file.onchange=async()=>{const f=file.files?.[0];if(!f)return;try{working=true;update();raw=parse(await f.text());status.textContent=f.name+" — preview only";await reprocess();}catch(e){raw=[];preview=[];selected.clear();status.textContent=e.message;draw();}finally{working=false;update();}};
 const observer=new MutationObserver(()=>{if(!gridHost.isConnected){grid?.destroy();observer.disconnect();generation++;}});observer.observe(document.getElementById("detail"),{childList:true,subtree:true});update();
}
window.MFPEmpowerImport={render,settings,parse,classify,pairs};
})();