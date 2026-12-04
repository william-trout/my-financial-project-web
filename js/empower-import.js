/* v263: device-local Empower CSV import, preview, configuration and journaled commit. */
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
 const active=rows(db,"SELECT entity_id id,name,account_type AS type,on_budget,hidden FROM accounts WHERE COALESCE(deleted,0)=0").filter(a=>!closed.has(String(a.id))&&!a.hidden);
 const accounts=window.MFPAccountsInDisplayOrder(active);
 const categories=rows(db,"SELECT c.entity_id id,c.name,g.name groupName FROM categories c LEFT JOIN category_groups g ON g.entity_id=c.group_id WHERE COALESCE(c.deleted,0)=0 AND COALESCE(c.hidden,0)=0 ORDER BY g.name,c.name");
 for(const [id,name] of [["Category/__ImmediateIncome__","Income available this month"],["Category/__DeferredIncome__","Income available next month"]])if(!categories.some(x=>x.id===id))categories.push({id,name});
 const tx=rows(db,"SELECT t.entity_id id,t.account_id account,t.txn_date date,t.amount_milliunits amount,t.import_id,p.name payee FROM transactions t LEFT JOIN payees p ON p.entity_id=t.payee_id WHERE COALESCE(t.deleted,0)=0");
 return {accounts,categories,tx,config:config(db)};}
// A source account is resolved only by a valid saved mapping or an explicit skip mode.
function unmatchedAccounts(raw,data){
 const names=[...new Set(raw.map(x=>x.account))].sort((a,b)=>a.localeCompare(b));
 const mappings=new Map(data.config.accounts.map(x=>[x.source,x]));
 const destinations=new Set(data.accounts.map(x=>String(x.id)));
 return names.filter(name=>{const m=mappings.get(name);return !m||(!["ignore","balance"].includes(m.mode)&&(!["all","external"].includes(m.mode)||!destinations.has(String(m.target))));});
}
function classify(raw,data){const c=data.config,accountMap=new Map(c.accounts.map(x=>[x.source,x])),catMap=new Map(c.categories.map(x=>[x.source,x.target])),accounts=new Map(data.accounts.map(x=>[String(x.id),x])),categories=new Set(data.categories.map(x=>String(x.id)));
 const ids=new Map(),exact=new Map(),near=new Set(),seen=new Set(),claimed=new Set();for(const t of data.tx){const cents=Math.round(Number(t.amount)*100),a=String(t.account);if(t.import_id)ids.set(t.import_id,t);const k=key(a,t.date,t.payee,cents);if(!exact.has(k))exact.set(k,[]);exact.get(k).push(t);near.add(shortKey(a,t.date,cents));}
 return raw.map(x=>{const r={...x,status:"Ready",reason:"",selected:true,target:"",categoryId:null};const done=(status,reason)=>Object.assign(r,{status,reason,selected:false});
 const m=accountMap.get(x.account);if(!m)return done("Unmapped","Configure account");
 const a=accounts.get(String(m.target));if(a){r.accountId=String(a.id);r.target=a.name;}
 if(m.mode==="ignore"||m.mode==="balance")return done("Excluded",m.mode==="ignore"?"Account ignored":"Balance only");
 if(!a||!["all","external"].includes(m.mode))return done("Unmapped","Choose an open destination account");
 const rule=c.rules.find(q=>(!q.accountType||norm(q.accountType)===norm(a.type||"other"))&&(!q.accountId||String(q.accountId)===String(a.id))&&(!q.account||q.account===x.account)&&(!norm(q.category)||norm(q.category)===norm(x.category))&&(!norm(q.description)||norm(x.description).includes(norm(q.description)))&&(q.accountType||q.accountId||q.account||norm(q.category)||norm(q.description)));
 if(rule)return done("Excluded","Rule: "+[rule.accountType,rule.accountId?a.name:rule.account,rule.category,rule.description].filter(Boolean).join(" / "));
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
function options(list,value){const s=el("select");let group=null,container=s;for(const [id,label,section] of list){if((section||null)!==group){group=section||null;container=s;if(group){container=el("optgroup");container.label=group;s.append(container);}}const o=el("option",label);o.value=id;container.append(o);}s.value=String(value??"");return s;}
const field=(label,control)=>{const l=el("label");l.style.cssText="display:grid;gap:3px;min-width:0";l.append(el("span",label),control);return l;};
function modal(title){const d=el("dialog");d.className="mfp-import-dialog";d.style.cssText="width:min(94vw,780px);max-height:90dvh;overflow:auto;border:1px solid #91a8bd;border-radius:10px;padding:12px;box-sizing:border-box;color:#173852;background:white";d.append(el("h3",title));document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();return d;}
// This is deliberately a focused mapping dialog, not the full settings editor.
function resolveAccounts(raw,data,names,isCurrent=()=>true){return new Promise(resolve=>{
 const d=modal("Match Empower Accounts");d.classList.add("mfp-account-match-dialog");
 const note=el("p","These Empower accounts do not have a valid saved mapping. Choose a destination in your Accounts table for each, or explicitly skip the account.");
 const body=el("div");body.className="mfp-account-match-list";const status=el("p");status.setAttribute("role","status");let busy=false,finished=false,picker=null;
 const heading=d.querySelector("h3");const matchView=el("div");matchView.className="mfp-match-view";
 function closePicker(){if(!picker)return;const {panel,trigger,scroll}=picker;picker=null;panel.remove();heading.textContent="Match Empower Accounts";matchView.hidden=false;d.scrollTop=scroll;trigger.setAttribute("aria-expanded","false");trigger.focus({preventScroll:true});}
 function openPicker(trigger,name,destinations){
  if(busy||picker)return;
  const scroll=d.scrollTop;matchView.hidden=true;heading.textContent="Choose Destination Account";
  const panel=el("div");panel.className="mfp-destination-picker";const source=el("p",name);source.className="mfp-picker-source";
  const search=el("input");search.type="search";search.placeholder="Search accounts";search.setAttribute("aria-label","Search destination accounts");
  const list=el("div");list.className="mfp-destination-list";list.setAttribute("role","group");list.setAttribute("aria-label","Destination accounts");
  const back=button("Back",closePicker);back.className="editor-secondary";
  picker={panel,trigger,scroll};trigger.setAttribute("aria-expanded","true");
  function draw(){list.replaceChildren();const filter=norm(search.value);let group=null;for(const [id,label,section] of destinations){if(!id||filter&&!norm(label).includes(filter))continue;
   if(section!==group){group=section;const header=el("div",section);header.className="mfp-destination-group";list.append(header);}
   const option=button(label,()=>{trigger.value=id;trigger.textContent=label;trigger.classList.add("mfp-account-selected");closePicker();});
   option.className="mfp-destination-option";option.setAttribute("aria-pressed",String(trigger.value===id));if(trigger.value===id)option.classList.add("mfp-destination-selected");list.append(option);}
   if(!list.children.length)list.append(el("p","No matching accounts."));list.scrollTop=0;}
  search.addEventListener("input",draw);
  panel.addEventListener("keydown",e=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();closePicker();return;}if(!["ArrowDown","ArrowUp","Home","End"].includes(e.key))return;
   const items=[...list.querySelectorAll("button")];if(!items.length)return;const i=items.indexOf(document.activeElement);
   if(document.activeElement===search&&["Home","End"].includes(e.key))return;
   e.preventDefault();e.stopPropagation();const n=e.key==="Home"?0:e.key==="End"?items.length-1:e.key==="ArrowDown"?Math.min(items.length-1,i+1):i<0?items.length-1:i-1;if(n<0){search.focus();return;}items[n].focus({preventScroll:true});items[n].scrollIntoView({block:"nearest"});});
  panel.append(source,search,list,back);d.append(panel);draw();d.scrollTop=0;
  // Focus a real button, not the search box: avoid opening the mobile keyboard automatically.
  (list.querySelector('[aria-pressed="true"]')||list.querySelector("button")||back).focus({preventScroll:true});
 }

 const counts=new Map();for(const x of raw)counts.set(x.account,(counts.get(x.account)||0)+1);
 const saved=new Map(data.config.accounts.map(x=>[x.source,x]));
 const destinations=[["","Choose destination account"],...data.accounts.map(a=>[String(a.id),a.name,a.on_budget?"On-Budget Accounts":"Off-Budget Accounts"]),["__mfp_ignore__","Ignore this account","Other Options"],["__mfp_balance__","Balance only — skip transactions","Other Options"]];
 const controls=names.map(name=>{const old=saved.get(name),valid=data.accounts.some(a=>String(a.id)===String(old?.target));
 // Exact names are suggestions only; nothing is saved without Continue.
 const matches=data.accounts.filter(a=>norm(a.name)===norm(name));
 const suggested=valid?String(old.target):matches.length===1?String(matches[0].id):"";
 const select=button(destinations.find(([id])=>id===suggested)?.[1]||"Choose destination account",()=>openPicker(select,name,destinations));select.value=suggested;select.className="mfp-account-choice editor-secondary";if(suggested)select.classList.add("mfp-account-selected");select.setAttribute("aria-label","Destination for "+name);select.setAttribute("aria-expanded","false");
 const box=el("div");box.className="mfp-account-match-row";box.append(el("strong",name),el("small",counts.get(name)+" transaction"+(counts.get(name)===1?"":"s")),select);body.append(box);
 return {name,old,select};});
 const finish=value=>{if(finished)return;finished=true;resolve(value);};
 d.addEventListener("close",()=>finish(false),{once:true});
 d.addEventListener("cancel",e=>{if(picker){e.preventDefault();closePicker();}else if(busy)e.preventDefault();});
 const cancel=button("Cancel",()=>d.close());cancel.className="editor-secondary";
 const save=button("Save and Continue",async()=>{
  if(busy||finished||!isCurrent())return;
  if(controls.some(x=>!x.select.value)){status.textContent="Choose a destination or skip option for every account.";return;}
  const changes=controls.map(({name,old,select})=>({source:name,target:select.value.startsWith("__mfp_")?"":select.value,mode:select.value==="__mfp_ignore__"?"ignore":select.value==="__mfp_balance__"?"balance":old?.mode==="external"?"external":"all"}));
  try{busy=true;cancel.disabled=save.disabled=true;controls.forEach(x=>x.select.disabled=true);
   await api().commitWorkingCopy(db=>{
    if(!isCurrent())throw Error("Import screen was closed.");
    const current=load(db),active=new Set(current.accounts.map(a=>String(a.id))),oldMappings=new Map(data.config.accounts.map(x=>[x.source,x])),newMappings=new Map(current.config.accounts.map(x=>[x.source,x]));
    for(const m of changes){
     if(JSON.stringify(oldMappings.get(m.source))!==JSON.stringify(newMappings.get(m.source)))throw Error("An account mapping changed. Cancel and select the file again.");
     if(!["ignore","balance"].includes(m.mode)&&!active.has(m.target))throw Error("A destination account is no longer available. Cancel and select the file again.");
     newMappings.set(m.source,m);
    }
    const next={...current.config,accounts:[...newMappings.values()]};
    db.run("INSERT OR REPLACE INTO mfp_import_configuration(source,config_json) VALUES (?,?)",[SOURCE,JSON.stringify(next)]);
   },"Save Empower account mappings",null,null,true);
   finish(true);d.close();
  }catch(e){status.textContent=e.message;}finally{busy=false;cancel.disabled=save.disabled=false;controls.forEach(x=>x.select.disabled=false);}
 });save.className="editor-primary";
 const actions=el("div");actions.className="mfp-import-dialog-actions";actions.append(cancel,save);
 matchView.append(note,body,status,actions);d.append(matchView);
 controls[0]?.select.focus({preventScroll:true});
});}
function configUI(raw=[],onSave=()=>{}){return api().readImportData(load).then(data=>{const d=modal("Transaction Import Configuration"),c=structuredClone(data.config);let busy=false;d.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
 const status=el("p"),body=el("div");d.append(body,status);
 const accountNames=[...new Set([...c.accounts.map(x=>x.source),...raw.map(x=>x.account)])].sort();
 const typeNames=[...new Set(data.accounts.map(a=>norm(a.type||"other")))].sort();
 const categoryNames=[...new Set([...c.categories.map(x=>x.source),...raw.map(x=>x.category).filter(Boolean)])].sort();
 const destinations=[["","Select account"],...data.accounts.map(a=>[String(a.id),a.name,a.on_budget?"On-Budget Accounts":"Off-Budget Accounts"])],cats=[["","Uncategorized"],...data.categories.map(a=>[String(a.id),[a.groupName,a.name].filter(Boolean).join(" → ")])];
 function draw(){body.replaceChildren(el("h4","Account mapping"));if(!accountNames.length)body.append(el("p","Load a CSV to discover source accounts, or add an exact source account name below."));
 for(const name of accountNames){let a=c.accounts.find(x=>x.source===name);if(!a){a={source:name,target:"",mode:"all"};c.accounts.push(a);}const box=el("div");box.style.cssText="border-bottom:1px solid #ddd;padding:6px 0;display:grid;gap:4px";const dest=options(destinations,a.target),mode=options([["all","All transactions"],["external","External only"],["balance","Balance only (no transactions)"],["ignore","Ignore account"]],a.mode);dest.onchange=()=>a.target=dest.value;mode.onchange=()=>a.mode=mode.value;box.append(el("strong",name),field("Destination",dest),field("Mode",mode));body.append(box);}
 const source=el("input");source.placeholder="Exact Empower account name";body.append(source,button("Add account",()=>{const n=source.value.trim();if(n&&!accountNames.includes(n)){accountNames.push(n);draw();}}));
 body.append(el("h4","Transaction exclusion rules"),el("p","Rules use the destination account type from our Accounts table. Optionally narrow a rule to one account. All filled conditions must match; category is exact and description is contains."));
 c.rules.forEach((r,i)=>{const box=el("div");box.className="mfp-import-rule";box.style.cssText="border-bottom:1px solid #ddd;padding:6px 0;display:grid;gap:4px";
 // Preserve v259 rules until explicitly mapped to a destination account; never broaden silently.
 if(r.account&&!r.accountId){const mapped=c.accounts.find(m=>m.source===r.account)?.target;if(mapped&&data.accounts.some(a=>String(a.id)===String(mapped))){r.accountId=String(mapped);delete r.account;}}
 const type=options([["","Any account type"],...new Set([...typeNames,...(r.accountType?[norm(r.accountType)]:[])])].map(x=>Array.isArray(x)?x:[x,x.replace(/([a-z])([A-Z])/g,"$1 $2").replace(/[_-]/g," ").replace(/^./,c=>c.toUpperCase())]),norm(r.accountType));
 const a=options([["","Any account"],...data.accounts.map(x=>[String(x.id),x.name,x.on_budget?"On-Budget Accounts":"Off-Budget Accounts"]),...(r.accountId&&!data.accounts.some(x=>String(x.id)===String(r.accountId))?[[String(r.accountId),"Unavailable account ("+r.accountId+")"]]:[]),...(r.account?[["legacy:"+r.account,"Legacy source: "+r.account]]:[])],r.accountId|| (r.account?"legacy:"+r.account:""));
 const cat=el("input"),desc=el("input");cat.value=r.category||"";desc.value=r.description||"";type.onchange=()=>r.accountType=type.value;a.onchange=()=>{if(a.value.startsWith("legacy:"))return;r.accountId=a.value;delete r.account;};cat.oninput=()=>r.category=cat.value;desc.oninput=()=>r.description=desc.value;const remove=button("Remove rule",()=>{c.rules.splice(i,1);draw();});remove.className="editor-secondary";box.append(field("Account type",type),field("Specific account (optional)",a),field("Exact category",cat),field("Description contains",desc),remove);body.append(box);});const addRule=button("Add exclusion rule",()=>{c.rules.push({accountType:"",accountId:"",category:"",description:""});draw();});addRule.className="editor-secondary";body.append(addRule);
 body.append(el("h4","Category mapping"));for(const name of categoryNames){let a=c.categories.find(x=>x.source===name);if(!a){a={source:name,target:""};c.categories.push(a);}const select=options(cats,a.target);select.onchange=()=>a.target=select.value;body.append(field(name,select));}
 const category=el("input");category.placeholder="Exact Empower category";body.append(category,button("Add category",()=>{const n=category.value.trim();if(n&&!categoryNames.includes(n)){categoryNames.push(n);draw();}}));
 const match=el("input");match.type="checkbox";match.checked=c.matchTransfers;match.onchange=()=>c.matchTransfers=match.checked;body.append(field("Match unambiguous same-date opposite transfers",match));}
 draw();const save=button("Save configuration",async()=>{if(c.rules.some(r=>!r.accountType&&!r.accountId&&!r.account&&!norm(r.category)&&!norm(r.description))){status.textContent="Each exclusion rule needs at least one condition.";return;}if(c.accounts.some(a=>!["ignore","balance"].includes(a.mode)&&!a.target)){status.textContent="Map or ignore every listed source account.";return;}
 try{busy=true;save.disabled=cancel.disabled=true;await api().commitWorkingCopy(db=>db.run("INSERT OR REPLACE INTO mfp_import_configuration(source,config_json) VALUES (?,?)",[SOURCE,JSON.stringify(c)]),"Save Empower import configuration",null,null,true);d.close();await onSave();}catch(e){status.textContent=e.message;}finally{busy=false;save.disabled=cancel.disabled=false;}});
 const cancel=button("Cancel",()=>d.close());cancel.className="editor-secondary";save.className="editor-primary";const actions=el("div");actions.className="mfp-import-dialog-actions";actions.append(cancel,save);d.append(actions);
 }).catch(e=>alert(e.message));}
function settings(host){if(!host||host.querySelector("#empower-import-settings"))return;const s=el("section");s.id="empower-import-settings";s.className="panel";const configure=button("Configure Empower Import",()=>configUI());configure.className="mfp-settings-action";s.append(el("h3","Transaction Import Configuration"),configure);host.append(s);}
function render(host){
 let raw=[],preview=[],view="Ready",expectedConfig="",grid=null,working=false,generation=0,previewReady=false,filename="",matchTransfers=true;
 const selected=new Set(),file=el("input");file.type="file";file.accept=".csv,text/csv,text/plain,application/vnd.ms-excel";file.setAttribute("aria-label","Choose Empower CSV file");
 const picker=el("label");picker.className="mfp-settings-action mfp-import-file-picker";const pickerText=el("span","Choose File");picker.append(pickerText,file);
 const status=el("p","Choose the Empower CSV export. No transactions are changed during preview.");status.setAttribute("role","status");
 const summary=el("p"),toolbar=el("div");toolbar.style.cssText="display:flex;gap:5px;flex-wrap:wrap;align-items:center";
 const stage=el("div");stage.className="mfp-import-preview-stage";stage.hidden=true;
 const tabs=options([["Ready","Ready"],["Excluded","Excluded"],["Duplicates","Duplicates"]],view);tabs.onchange=()=>{view=tabs.value;draw();};
 const gridHost=el("div");gridHost.className="financial-grid ag-theme-quartz";gridHost.style.height="min(58dvh,480px)";
 const configure=button("Configure",()=>configUI(raw,reprocess)),run=button("Reprocess",()=>reprocess()),doImport=button("Import 0",async()=>{
  if(working||!previewReady||!grid||!raw.length)return;
  try{working=true;update();const chosen=[...selected];await api().commitWorkingCopy(db=>commit(db,raw,preview,chosen,expectedConfig),"Empower import: "+chosen.length+" transactions");status.textContent="Imported "+chosen.length+" transactions. Undo/redo is available.";await reprocess();}
  catch(e){status.textContent=e.message;}finally{working=false;update();}
 });
 doImport.className="editor-primary";
 const all=button("Select all ready",()=>{preview.filter(x=>x.status==="Ready").forEach(x=>selected.add(x.id));draw();}),none=button("Deselect all",()=>{selected.clear();draw();});
 toolbar.append(configure,run,tabs,all,none,doImport);stage.append(summary,toolbar,gridHost);host.append(picker,status,stage);
 function update(){const counts={};for(const x of preview)counts[x.status]=(counts[x.status]||0)+1;
 stage.hidden=!previewReady;summary.textContent="Read "+raw.length+" | Ready "+(counts.Ready||0)+" | Excluded "+(counts.Excluded||0)+" | Duplicates "+(counts.Duplicates||0);
 doImport.textContent="Import "+selected.size;doImport.disabled=working||!previewReady||!grid||!raw.length||!!counts.Unmapped||(!selected.size&&!preview.some(x=>x.linkId));
 configure.disabled=working||!previewReady;run.disabled=working||!previewReady;file.disabled=working;picker.setAttribute("aria-disabled",String(working));all.disabled=none.disabled=working||!counts.Ready;}
 function clearPreview(){previewReady=false;preview=[];expectedConfig="";selected.clear();if(grid){grid.destroy();grid=null;}gridHost.replaceChildren();update();}
 function resetFile(message){raw=[];filename="";file.value="";pickerText.textContent="Choose File";clearPreview();status.textContent=message;}
 function draw(){if(!previewReady)return;if(grid){grid.destroy();grid=null;}gridHost.replaceChildren();const data=preview.filter(x=>x.status===view);const selectedRows=preview.filter(x=>selected.has(x.id)),pair=pairs(selectedRows,matchTransfers);
 for(const x of data){x.transferPreview=pair.has(x.id)?"Paired with "+pair.get(x.id).target:/^(transfers?|credit card payments?)$/i.test(x.category)&&x.status==="Ready"?"Unpaired; review":"";}
 if(!window.agGrid?.createGrid){gridHost.append(el("p","AG Grid unavailable. Reload before importing."));update();return;}
 const col=(field,headerName,width)=>({field,headerName,width,filter:true,sortable:true,resizable:true});
 grid=window.agGrid.createGrid(gridHost,{theme:"legacy",rowData:data,getRowId:p=>p.data.id,defaultColDef:{sortable:true,filter:true,resizable:true},columnDefs:[...(view==="Ready"?[{headerName:"✓",width:48,sortable:false,filter:false,cellRenderer:p=>{const c=el("input");c.type="checkbox";c.checked=selected.has(p.data.id);c.setAttribute("aria-label","Include transaction");c.onchange=()=>{if(c.checked)selected.add(p.data.id);else selected.delete(p.data.id);const sel=preview.filter(x=>selected.has(x.id)),m=pairs(sel,matchTransfers);for(const x of data)x.transferPreview=m.has(x.id)?"Paired with "+m.get(x.id).target:/^(transfers?|credit card payments?)$/i.test(x.category)?"Unpaired; review":"";grid?.refreshCells({columns:["transferPreview"],force:true});update();};return c;}}]:[]),col("date","Date",105),col("target","Account",145),col("description","Description",200),{...col("cents","Amount",100),valueFormatter:p=>(p.value/100).toFixed(2)},col("category","Source category",150),col("reason","Review / reason",220),col("transferPreview","Transfer",165),col("account","Empower account",155)],rowHeight:32,headerHeight:32});update();}
 async function reprocess(){
  const ticket=++generation,current=()=>ticket===generation&&gridHost.isConnected;
  clearPreview();if(!raw.length)return;
  try{
   let data=await api().readImportData(load);if(!current())return;
   const missing=unmatchedAccounts(raw,data);
   if(missing.length){
    status.textContent=filename+" — "+missing.length+" account"+(missing.length===1?" needs":"s need")+" mapping.";
    const approved=await resolveAccounts(raw,data,missing,current);if(!current())return;
    if(!approved){resetFile("Account mapping cancelled. No transactions imported. Choose a file to try again.");return;}
    data=await api().readImportData(load);if(!current())return;
    if(unmatchedAccounts(raw,data).length)throw Error("Account mappings changed. Select the file again.");
   }
   const results=classify(raw,data);
   if(results.some(x=>x.status==="Unmapped"))throw Error("Unresolved account mapping. Select the file again.");
   preview=results;expectedConfig=JSON.stringify(data.config);matchTransfers=data.config.matchTransfers;
   preview.filter(x=>x.status==="Ready").forEach(x=>selected.add(x.id));view="Ready";tabs.value=view;previewReady=true;
   status.textContent=filename+" — preview only";update();draw();
  }catch(e){if(current()){clearPreview();status.textContent=e.message;}}
 }
 file.onchange=async()=>{const f=file.files?.[0];if(!f||working)return;
  try{working=true;raw=[];filename=f.name;pickerText.textContent="Choose Another File";clearPreview();status.textContent="Scanning "+filename+"…";update();raw=parse(await f.text());if(!raw.length){resetFile("The selected CSV contains no transactions.");return;}await reprocess();}
  catch(e){resetFile(e.message);}finally{working=false;update();file.value="";}
 };
 // Prevent interaction during any reprocess, including configuration-triggered runs.
 const reprocessCore=reprocess;
 reprocess=async function(){const wasWorking=working;working=true;update();try{await reprocessCore();}finally{working=wasWorking;update();}};
 const observer=new MutationObserver(()=>{if(!gridHost.isConnected){grid?.destroy();observer.disconnect();generation++;}});observer.observe(document.getElementById("detail"),{childList:true,subtree:true});update();
}
window.MFPEmpowerImport={render,settings,parse,classify,pairs,unmatchedAccounts};
})();