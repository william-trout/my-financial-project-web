/* v266: device-local Empower CSV import, preview, configuration and journaled commit. */
(function(){
"use strict";
const SOURCE="Empower", api=()=>window.MFPInstalledDatabase;let observedCsvTypes=[];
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
 return r.map((v,i)=>{try{if(v.length!==h.length)throw Error("Wrong column count");const get=k=>v[h.indexOf(k)]??"";const account=get("account").trim(),accountType=(get("account type")||get("account_type")||get("accounttype")).trim();if(!account)throw Error("Missing account");return {id:String(i+1),date:dateValue(get("date")),account,accountType,description:get("description").trim(),category:get("category").trim(),cents:centsValue(get("amount"))};}catch(e){throw Error("CSV data row "+(i+1)+": "+e.message);}});}
function config(db){const r=rows(db,"SELECT config_json FROM mfp_import_configuration WHERE source=?",[SOURCE])[0];const x=r?JSON.parse(r.config_json):{};return {accounts:Array.isArray(x.accounts)?x.accounts:[],rules:Array.isArray(x.rules)?x.rules:[],csvAccountTypes:Array.isArray(x.csvAccountTypes)?x.csvAccountTypes:[],matchTransfers:x.matchTransfers!==false};}
function load(db){const closed=new Set(table(db,"mfp_closed_accounts")?rows(db,"SELECT account_id FROM mfp_closed_accounts").map(x=>String(x.account_id)):[]);
 const active=rows(db,"SELECT entity_id id,name,account_type AS type,on_budget,hidden FROM accounts WHERE COALESCE(deleted,0)=0").filter(a=>!closed.has(String(a.id))&&!a.hidden);
 const accounts=window.MFPAccountsInDisplayOrder(active);
 const tx=rows(db,"SELECT t.entity_id id,t.account_id account,t.txn_date date,t.amount_milliunits amount,t.import_id,p.name payee FROM transactions t LEFT JOIN payees p ON p.entity_id=t.payee_id WHERE COALESCE(t.deleted,0)=0");
 return {accounts,tx,config:config(db)};}
// A source account is resolved only by a valid saved mapping or an explicit skip mode.
function unmatchedAccounts(raw,data){
 const names=[...new Set(raw.map(x=>x.account))].sort((a,b)=>a.localeCompare(b));
 const mappings=new Map(data.config.accounts.map(x=>[x.source,x]));
 const destinations=new Set(data.accounts.map(x=>String(x.id)));
 return names.filter(name=>{const m=mappings.get(name);return !m||(!["ignore","balance"].includes(m.mode)&&(!["all","external"].includes(m.mode)||!destinations.has(String(m.target))));});
}
function csvTypes(raw){return [...new Map(raw.filter(x=>norm(x.accountType)).map(x=>[norm(x.accountType),x.accountType])).values()].sort((a,b)=>a.localeCompare(b));}
function ruleTypeMatches(rule,sourceRow,destination){return !rule.accountType||(rule.accountTypeSource==="csv"?!!norm(sourceRow.accountType)&&norm(rule.accountType)===norm(sourceRow.accountType):norm(rule.accountType)===norm(destination.type||"other"));}
function missingCsvTypes(raw,config){return config.rules.some(r=>r.accountType&&r.accountTypeSource==="csv")&&raw.some(x=>!norm(x.accountType));}
function classify(raw,data){const c=data.config,accountMap=new Map(c.accounts.map(x=>[x.source,x])),accounts=new Map(data.accounts.map(x=>[String(x.id),x]));
 const ids=new Map(),exact=new Map(),near=new Set(),seen=new Set(),claimed=new Set();for(const t of data.tx){const cents=Math.round(Number(t.amount)*100),a=String(t.account);if(t.import_id)ids.set(t.import_id,t);const k=key(a,t.date,t.payee,cents);if(!exact.has(k))exact.set(k,[]);exact.get(k).push(t);near.add(shortKey(a,t.date,cents));}
 return raw.map(x=>{const r={...x,status:"Ready",reason:"",selected:true,target:"",categoryId:null};const done=(status,reason)=>Object.assign(r,{status,reason,selected:false});
 const m=accountMap.get(x.account);if(!m)return done("Unmapped","Configure account");
 const a=accounts.get(String(m.target));if(a){r.accountId=String(a.id);r.target=a.name;}
 if(m.mode==="ignore"||m.mode==="balance")return done("Excluded",m.mode==="ignore"?"Account ignored":"Balance only");
 if(!a||!["all","external"].includes(m.mode))return done("Unmapped","Choose an open destination account");
 const rule=c.rules.find(q=>ruleTypeMatches(q,x,a)&&(!q.accountId||String(q.accountId)===String(a.id))&&(!q.account||q.account===x.account)&&(!norm(q.category)||norm(q.category)===norm(x.category))&&(!norm(q.description)||norm(x.description).includes(norm(q.description)))&&(q.accountType||q.accountId||q.account||norm(q.category)||norm(q.description)));
 if(rule)return done("Excluded","Rule: "+[rule.accountType,rule.accountId?a.name:rule.account,rule.category,rule.description].filter(Boolean).join(" / "));
 if(m.mode==="external"&&(/^(investment income|securities trades)$/i.test(x.category)||/\b(purchase into core account|redemption from core account|reinvestment)\b/i.test(x.description)))return done("Excluded","Internal investment activity");
 r.importId=fingerprint(r.accountId,x.date,x.description,x.cents);const k=key(r.accountId,x.date,x.description,x.cents);
 if(seen.has(k))return done("Duplicates","Repeated row in CSV");seen.add(k);
 if(ids.has(r.importId)){claimed.add(ids.get(r.importId).id);return done("Duplicates","Stored import ID");}
 const candidates=exact.get(k)||[];if(candidates.length){const t=candidates.find(t=>!t.import_id&&!claimed.has(t.id));if(t){r.linkId=t.id;claimed.add(t.id);}return done("Duplicates","Existing account/date/payee/amount");}
 if(near.has(shortKey(r.accountId,x.date,x.cents)))r.reason="Possible duplicate: same account, date and amount";
 if(!r.categoryId&&a.on_budget)r.reason+=(r.reason?"; ":"")+"Needs category";
 return r;});}
function pairs(selected,enabled){const map=new Map();if(!enabled)return map;const t=selected.filter(x=>/^(transfers?|credit card payments?)$/i.test(x.category));const matches=x=>t.filter(y=>x!==y&&x.accountId!==y.accountId&&x.date===y.date&&x.cents!==0&&x.cents===-y.cents);
 for(const x of t){const m=matches(x);if(m.length===1&&matches(m[0]).length===1)map.set(x.id,m[0]);}return map;}
function commit(db,raw,preview,selectedIds,expectedConfig){const data=load(db);if(JSON.stringify(data.config)!==expectedConfig)throw Error("Import configuration changed. Reprocess before importing.");if(missingCsvTypes(raw,data.config))throw Error("CSV account types are missing; review your account-type exclusions before importing.");
 const fresh=classify(raw,data),old=new Map(preview.map(x=>[x.id,x])),selection=new Set(selectedIds),selected=fresh.filter(x=>selection.has(x.id));
 if(selected.length!==selection.size||selected.some(x=>x.status!=="Ready"||JSON.stringify([x.importId,x.categoryId,x.reason])!==JSON.stringify([old.get(x.id)?.importId,old.get(x.id)?.categoryId,old.get(x.id)?.reason])))throw Error("Transactions changed since preview. Reprocess and review.");
 const links=fresh.filter(x=>x.linkId);if(JSON.stringify(links.map(x=>[x.id,x.linkId]))!==JSON.stringify(preview.filter(x=>x.linkId).map(x=>[x.id,x.linkId])))throw Error("Duplicate matches changed. Reprocess and review.");
 const pair=pairs(selected,data.config.matchTransfers),newIds=new Map(selected.map(x=>[x.id,crypto.randomUUID()]));
 const payees=new Map(rows(db,"SELECT entity_id id,name FROM payees WHERE COALESCE(deleted,0)=0").map(p=>[norm(p.name),p.id]));
 for(const x of selected){let p=payees.get(norm(x.description))??null;if(x.description&&!p){p=crypto.randomUUID();db.run("INSERT INTO payees(entity_id,name,deleted,hidden) VALUES (?,?,0,0)",[p,x.description]);payees.set(norm(x.description),p);}
 const other=pair.get(x.id);const category=null;
 db.run("INSERT INTO transactions(entity_id,account_id,payee_id,category_id,amount_milliunits,txn_date,cleared,accepted,deleted,target_account_id,transfer_transaction_id,import_id) VALUES (?,?,?,?,?,?,?,0,0,?,?,?)",[newIds.get(x.id),x.accountId,p,category,x.cents/100,x.date,"Cleared",other?.accountId??null,other?newIds.get(other.id):null,x.importId]);}
 for(const x of links)db.run("UPDATE transactions SET import_id=? WHERE entity_id=? AND import_id IS NULL AND COALESCE(deleted,0)=0",[x.importId,x.linkId]);
}
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
const button=(text,fn)=>{const b=el("button",text);b.type="button";b.onclick=fn;return b;};
function options(list,value,label="Choose option"){return window.MFPDropdown.create(list,value,{label,minWidth:320});}
const field=(label,control)=>{const l=el("div");l.style.cssText="display:grid;gap:3px;min-width:0";control.setAttribute("aria-label",label);l.append(el("span",label),control);return l;};
function modal(title){const d=el("dialog");d.className="mfp-import-dialog";d.style.cssText="width:min(94vw,780px);max-height:90dvh;overflow:auto;border:1px solid #91a8bd;border-radius:10px;padding:12px;box-sizing:border-box;color:#173852;background:white";d.append(el("h3",title));document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();return d;}
// This is deliberately a focused mapping dialog, not the full settings editor.
function resolveAccounts(raw,data,names,isCurrent=()=>true){return new Promise(resolve=>{
 const d=modal("Match Empower Accounts");d.classList.add("mfp-account-match-dialog");
 const note=el("p","These Empower accounts do not have a valid saved mapping. Choose a destination in your Accounts table for each, or explicitly skip the account.");
 const body=el("div");body.className="mfp-account-match-list";const status=el("p");status.setAttribute("role","status");let busy=false,finished=false;
 const counts=new Map();for(const x of raw)counts.set(x.account,(counts.get(x.account)||0)+1);
 const saved=new Map(data.config.accounts.map(x=>[x.source,x]));
 const destinations=[["","Choose destination account"],...window.MFPDropdown.accountItems(data.accounts),["__mfp_ignore__","Ignore this account","Other Options"],["__mfp_balance__","Balance only — skip transactions","Other Options"]];
 const controls=names.map(name=>{const old=saved.get(name),valid=data.accounts.some(a=>String(a.id)===String(old?.target));
 // Exact names are suggestions only; nothing is saved without Continue.
 const matches=data.accounts.filter(a=>norm(a.name)===norm(name));
 const suggested=valid?String(old.target):matches.length===1?String(matches[0].id):"";
 const select=options(destinations,suggested,"Destination for "+name);
 const box=el("div");box.className="mfp-account-match-row";box.append(el("strong",name),el("small",counts.get(name)+" transaction"+(counts.get(name)===1?"":"s")),select);body.append(box);
 return {name,old,select};});
 const finish=value=>{if(finished)return;finished=true;resolve(value);};
 d.addEventListener("close",()=>finish(false),{once:true});
 d.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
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
    const next={...current.config,accounts:[...newMappings.values()],csvAccountTypes:[...new Map([...current.config.csvAccountTypes,...csvTypes(raw)].map(x=>[norm(x),x])).values()]};
    db.run("INSERT OR REPLACE INTO mfp_import_configuration(source,config_json) VALUES (?,?)",[SOURCE,JSON.stringify(next)]);
   },"Save Empower account mappings",null,null,true);
   finish(true);d.close();
  }catch(e){status.textContent=e.message;}finally{busy=false;cancel.disabled=save.disabled=false;controls.forEach(x=>x.select.disabled=false);}
 });save.className="editor-primary";
 const actions=el("div");actions.className="mfp-import-dialog-actions";actions.append(cancel,save);
 d.append(note,body,status,actions);
 controls[0]?.select.focus({preventScroll:true});
});}
function configUI(raw=[],onSave=()=>{}){return api().readImportData(load).then(data=>{
 const d=modal("Transaction Import Configuration"),c=structuredClone(data.config);d.classList.add("mfp-import-config");
 let busy=false,activeTab="accounts";
 d.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
 const status=el("p");status.setAttribute("role","status");const body=el("div");body.className="mfp-config-body";
 const accountNames=[...new Set([...c.accounts.map(x=>x.source),...raw.map(x=>x.account)])].sort((a,b)=>a.localeCompare(b));
 const typeNames=[...new Map([...data.config.csvAccountTypes,...observedCsvTypes,...csvTypes(raw)].map(x=>[norm(x),x])).values()].sort((a,b)=>a.localeCompare(b));c.csvAccountTypes=typeNames;
 const knownCategories=[...new Set([...raw.map(x=>x.category),...c.rules.map(x=>x.category)].filter(Boolean))].sort((a,b)=>a.localeCompare(b));
 const accountsById=new Map(data.accounts.map(a=>[String(a.id),a]));
 const accountItems=window.MFPDropdown.accountItems(data.accounts);
 const titleCase=x=>String(x??"").replace(/[_-]/g," ").replace(/^./,c=>c.toUpperCase());
 const tabs=el("div");tabs.className="mfp-config-tabs";tabs.setAttribute("role","tablist");
 const accountTab=button("Account Matching",()=>switchTab("accounts")),ruleTab=button("Transaction Exclusions",()=>switchTab("rules"));
 for(const t of [accountTab,ruleTab])t.setAttribute("role","tab");tabs.append(accountTab,ruleTab);
 d.append(tabs,body,status);
 function switchTab(tab){if(busy)return;activeTab=tab;status.textContent="";draw();}
 tabs.addEventListener("keydown",e=>{if(!["ArrowLeft","ArrowRight"].includes(e.key))return;e.preventDefault();switchTab(activeTab==="accounts"?"rules":"accounts");(activeTab==="accounts"?accountTab:ruleTab).focus();});
 function draw(){
  accountTab.setAttribute("aria-selected",String(activeTab==="accounts"));ruleTab.setAttribute("aria-selected",String(activeTab==="rules"));
  body.replaceChildren();if(activeTab==="accounts")drawAccounts();else drawRules();
 }
 function drawAccounts(){
  if(!accountNames.length)body.append(el("p","Choose an Empower CSV to discover its account names, or add a source account below."));
  const t=el("table");t.className="mfp-mapping-table";const h=el("thead"),hr=el("tr");hr.append(el("th","Empower account"),el("th","Database account"));h.append(hr);t.append(h);const tb=el("tbody");t.append(tb);
  for(const name of accountNames){
   let a=c.accounts.find(x=>x.source===name);if(!a){a={source:name,target:"",mode:"all"};c.accounts.push(a);}
   const target=String(a.target??"");const missing=target&&!accountsById.has(target);
   const destinations=[["","Select account"],...accountItems,...(missing?[[target,"Unavailable account ("+target+")"]]:[]),["__mfp_ignore__","Ignore account","Other Options"],["__mfp_balance__","Balance only","Other Options"]];
   const value=a.mode==="ignore"?"__mfp_ignore__":a.mode==="balance"?"__mfp_balance__":target;
   const dest=options(destinations,value,"Database account for "+name);
   dest.onchange=()=>{if(dest.value==="__mfp_ignore__"||dest.value==="__mfp_balance__"){a.mode=dest.value==="__mfp_ignore__"?"ignore":"balance";}else{a.target=dest.value;if(a.mode!=="external")a.mode="all";}};
   const tr=el("tr"),left=el("td",name),right=el("td");right.append(dest);tr.append(left,right);tb.append(tr);
  }
  if(accountNames.length)body.append(t);
  const row=el("div");row.className="mfp-config-add-account";const source=el("input");source.placeholder="Exact Empower account name";source.setAttribute("aria-label","Empower account name");const add=button("Add",()=>{const n=source.value.trim();if(n&&!accountNames.includes(n)){accountNames.push(n);accountNames.sort((a,b)=>a.localeCompare(b));draw();}});add.className="editor-secondary";row.append(source,add);body.append(row);
  const match=el("input");match.type="checkbox";match.checked=c.matchTransfers;match.onchange=()=>c.matchTransfers=match.checked;
  const matchLabel=el("label");matchLabel.className="mfp-config-check";matchLabel.append(match,el("span","Match unambiguous same-date opposite transfers"));body.append(matchLabel);
 }
 function ruleSummary(r){
  const scope=[r.accountType?(r.accountTypeSource==="csv"?r.accountType:"Database type: "+titleCase(r.accountType)):"",r.accountId?(accountsById.get(String(r.accountId))?.name||"Unavailable account ("+r.accountId+")"):r.account?"Empower: "+r.account:""].filter(Boolean).join(" · ")||"Any account";
  const conditions=[norm(r.category)?'Category: '+r.category:"",norm(r.description)?'Description contains: '+r.description:""].filter(Boolean).join(" · ")||"All transactions in this scope";
  return {scope,conditions};
 }
 function editRule(index){
  const existing=index==null?{}:c.rules[index],r=structuredClone(existing);const ed=modal(index==null?"Add Exclusion Rule":"Edit Exclusion Rule");ed.classList.add("mfp-rule-editor");
  const csvChoices=[...new Map([...typeNames,...(r.accountType&&r.accountTypeSource==="csv"?[r.accountType]:[])].map(x=>[norm(x),x])).values()];
  const legacyType=r.accountType&&r.accountTypeSource!=="csv"?"db:"+r.accountType:"";
  const typeItems=[["","Any account type"],...csvChoices.map(x=>["csv:"+x,x]),...(legacyType?[[legacyType,"Database type (existing rule): "+r.accountType]]:[])];
  const type=options(typeItems,r.accountType?(legacyType||"csv:"+r.accountType):"","CSV account type");
  const account=options([["","Any account"],...accountItems,...(r.accountId&&!accountsById.has(String(r.accountId))?[[String(r.accountId),"Unavailable account ("+r.accountId+")"]]:[]),...(r.account?[["legacy:"+r.account,"Empower: "+r.account]]:[])],r.accountId||(r.account?"legacy:"+r.account:""),"Specific account");
  const cat=el("input");cat.value=r.category||"";cat.placeholder="Any category";const desc=el("input");desc.value=r.description||"";desc.placeholder="Any description";
  const fields=el("div");fields.className="mfp-rule-fields";
  fields.append(field("CSV account type",type));if(!csvChoices.length)fields.append(el("p","No Account Type column values found in the CSV. Use a specific mapped account or Empower category instead."));fields.append(field("Specific account (optional)",account),field("Exact Empower category",cat));
  if(knownCategories.length){const pick=options([["","Choose category…"],...knownCategories.map(x=>[x,x])],"","Choose Empower category");pick.onchange=()=>{if(pick.value)cat.value=pick.value;pick.value="";};fields.append(pick);}
  fields.append(field("Description contains",desc));
  const note=el("p","All filled conditions must match. Leave a field blank to match any value.");const error=el("p");error.setAttribute("role","status");
  const cancel=button("Cancel",()=>ed.close());cancel.className="editor-secondary";
  const save=button("Save Rule",()=>{
   const rule={accountType:type.value?type.value.slice(type.value.indexOf(":")+1):"",accountTypeSource:type.value.startsWith("db:")?"database":"csv",accountId:account.value.startsWith("legacy:")?"":account.value,category:cat.value.trim(),description:desc.value.trim()};
   if(account.value.startsWith("legacy:"))rule.account=account.value.slice(7);
   if(!rule.accountType&&!rule.accountId&&!rule.account&&!rule.category&&!rule.description){error.textContent="Specify at least one condition.";return;}
   if(index==null)c.rules.push(rule);else c.rules[index]=rule;
   if(rule.category&&!knownCategories.includes(rule.category)){knownCategories.push(rule.category);knownCategories.sort((a,b)=>a.localeCompare(b));}
   ed.close();draw();
  });save.className="editor-primary";
  const actions=el("div");actions.className="mfp-import-dialog-actions";actions.append(cancel,save);ed.append(note,fields,error,actions);
 }
 function drawRules(){
  const header=el("div");header.className="mfp-rule-list-header";header.append(el("strong","Exclude when all listed conditions match"));const add=button("+ Add Rule",()=>editRule(null));add.className="editor-primary";header.append(add);body.append(header);
  const list=el("div");list.className="mfp-rule-list";body.append(list);
  function row(scope,conditions,edit,remove){
   const item=el("div");item.className="mfp-rule-summary";const detail=el("div");detail.className="mfp-rule-summary-text";detail.append(el("strong",scope),el("small",conditions));
   const actions=el("div");actions.className="mfp-rule-row-actions";
   if(edit){const b=button("Edit",edit);b.className="editor-secondary";b.setAttribute("aria-label","Edit rule: "+scope+" "+conditions);actions.append(b);}
   const del=button("×",remove);del.className="editor-secondary";del.setAttribute("aria-label","Remove rule: "+scope+" "+conditions);del.title="Remove rule";actions.append(del);item.append(detail,actions);list.append(item);
  }
  c.rules.forEach((r,i)=>{const {scope,conditions}=ruleSummary(r);row(scope,conditions,()=>editRule(i),()=>{c.rules.splice(i,1);draw();});});
  // Existing external-only mappings are retained and made visible in the exclusions tab.
  const legacy=c.accounts.filter(a=>a.mode==="external");
  for(const a of legacy)row(accountsById.get(String(a.target))?.name||a.source,"Internal investment activity (existing external-only setting)",null,()=>{a.mode="all";draw();});
  if(!c.rules.length&&!legacy.length)list.append(el("p","No transaction exclusion rules."));
  body.append(el("p","New account-type rules use CSV Account Type values, when provided. Existing database-type rules retain their original meaning. Categories are not imported."));
 }
 draw();
 const save=button("Save Configuration",async()=>{
  if(busy)return;
  if(c.rules.some(r=>!r.accountType&&!r.accountId&&!r.account&&!norm(r.category)&&!norm(r.description))){switchTab("rules");status.textContent="Each exclusion rule needs at least one condition.";return;}
  if(c.accounts.some(a=>!["ignore","balance"].includes(a.mode)&&!accountsById.has(String(a.target)))){switchTab("accounts");status.textContent="Map or explicitly skip every listed source account.";return;}
  try{busy=true;save.disabled=cancel.disabled=true;await api().commitWorkingCopy(db=>{
    if(JSON.stringify(config(db))!==JSON.stringify(data.config))throw Error("Configuration changed. Reopen it before saving.");
    db.run("INSERT OR REPLACE INTO mfp_import_configuration(source,config_json) VALUES (?,?)",[SOURCE,JSON.stringify(c)]);
   },"Save Empower import configuration",null,null,true);d.close();await onSave();}
  catch(e){status.textContent=e.message;}finally{busy=false;save.disabled=cancel.disabled=false;}
 });save.className="editor-primary";
 const cancel=button("Cancel",()=>d.close());cancel.className="editor-secondary";
 const actions=el("div");actions.className="mfp-import-dialog-actions";actions.append(cancel,save);d.append(actions);
 }).catch(e=>alert(e.message));}
function settings(host){if(!host||host.querySelector("#empower-import-settings"))return;const s=el("section");s.id="empower-import-settings";s.className="panel";const configure=button("Configure Empower Import",()=>configUI());configure.className="mfp-settings-action";s.append(el("h3","Transaction Import Configuration"),configure);host.append(s);}
function render(host){
 let raw=[],preview=[],view="Ready",expectedConfig="",grid=null,working=false,generation=0,previewReady=false,filename="",matchTransfers=true,missingTypes=false;
 const selected=new Set(),file=el("input");file.type="file";file.accept=".csv,text/csv,text/plain,application/vnd.ms-excel";file.setAttribute("aria-label","Choose Empower CSV file");
 const picker=el("label");picker.className="mfp-settings-action mfp-import-file-picker";const pickerText=el("span","Choose File");picker.append(pickerText,file);
 const status=el("p","Choose the Empower CSV export. No transactions are changed during preview.");status.setAttribute("role","status");
 const summary=el("p"),toolbar=el("div");toolbar.style.cssText="display:flex;gap:5px;flex-wrap:wrap;align-items:center";
 const stage=el("div");stage.className="mfp-import-preview-stage";stage.hidden=true;
 const tabs=options([["Ready","Ready"],["Excluded","Excluded"],["Duplicates","Duplicates"]],view,"Preview status");tabs.onchange=()=>{view=tabs.value;draw();};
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
 doImport.textContent="Import "+selected.size;doImport.disabled=working||missingTypes||!previewReady||!grid||!raw.length||!!counts.Unmapped||(!selected.size&&!preview.some(x=>x.linkId));
 configure.disabled=working||!previewReady;run.disabled=working||!previewReady;file.disabled=working;picker.setAttribute("aria-disabled",String(working));all.disabled=none.disabled=working||!counts.Ready;}
 function clearPreview(){missingTypes=false;previewReady=false;preview=[];expectedConfig="";selected.clear();if(grid){grid.destroy();grid=null;}gridHost.replaceChildren();update();}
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
   preview=results;missingTypes=missingCsvTypes(raw,data.config);expectedConfig=JSON.stringify(data.config);matchTransfers=data.config.matchTransfers;
   preview.filter(x=>x.status==="Ready").forEach(x=>selected.add(x.id));view="Ready";tabs.value=view;previewReady=true;
   status.textContent=filename+" — preview only"+(missingTypes?" — Import blocked: CSV account types missing for account-type rules.":!csvTypes(raw).length?" — No Account Type column values in this file.":"");update();draw();
  }catch(e){if(current()){clearPreview();status.textContent=e.message;}}
 }
 file.onchange=async()=>{const f=file.files?.[0];if(!f||working)return;
  try{working=true;raw=[];filename=f.name;pickerText.textContent="Choose Another File";clearPreview();status.textContent="Scanning "+filename+"…";update();raw=parse(await f.text());observedCsvTypes=csvTypes(raw);if(!raw.length){resetFile("The selected CSV contains no transactions.");return;}await reprocess();}
  catch(e){resetFile(e.message);}finally{working=false;update();file.value="";}
 };
 // Prevent interaction during any reprocess, including configuration-triggered runs.
 const reprocessCore=reprocess;
 reprocess=async function(){const wasWorking=working;working=true;update();try{await reprocessCore();}finally{working=wasWorking;update();}};
 const observer=new MutationObserver(()=>{if(!gridHost.isConnected){grid?.destroy();observer.disconnect();generation++;}});observer.observe(document.getElementById("detail"),{childList:true,subtree:true});update();
}
window.MFPEmpowerImport={render,settings,parse,classify,pairs,unmatchedAccounts,csvTypes,missingCsvTypes};
})();