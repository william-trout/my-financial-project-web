/* v268: device-local Empower CSV import, preview, configuration and journaled commit. */
(function(){
"use strict";
const SOURCE="Empower", api=()=>window.MFPInstalledDatabase;
const norm=x=>String(x??"").trim().replace(/\s+/g," ").toLowerCase();
const key=(a,d,p,c)=>JSON.stringify([String(a),d,norm(p),c]);
const fingerprint=(a,d,p,c)=>"empower:v1:"+key(a,d,p,c);
const shortKey=(a,d,c)=>JSON.stringify([String(a),d,c]);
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
 return r.map((v,i)=>{try{if(v.length!==h.length)throw Error("Wrong column count");const get=k=>v[h.indexOf(k)]??"";const account=get("account").trim();if(!account)throw Error("Missing account");return {id:String(i+1),date:dateValue(get("date")),account,description:get("description").trim(),category:get("category").trim(),tags:get("tags").trim(),cents:centsValue(get("amount"))};}catch(e){throw Error("CSV data row "+(i+1)+": "+e.message);}});}
// A source account is resolved only by a valid saved mapping or an explicit skip mode.
function unmatchedAccounts(raw,data){
 const names=[...new Set(raw.filter(x=>!sourceExclusion(x,data.config)).map(x=>x.account))].sort((a,b)=>a.localeCompare(b));
 const mappings=new Map(data.config.accounts.map(x=>[x.source,x]));
 const destinations=new Set(data.accounts.map(x=>String(x.id)));
 return names.filter(name=>{const m=mappings.get(name);return !m||(!["ignore","balance"].includes(m.mode)&&(!["all","external"].includes(m.mode)||!destinations.has(String(m.target))));});
}
// Older rules with non-CSV conditions need explicit review; never silently broaden them.
function legacyRule(r){return !!r.accountId||!!norm(r.accountType);}
function hasRuleCondition(r){return !!(norm(r.account)||norm(r.category)||norm(r.tags)||norm(r.description));}
function ruleMatches(r,x){
 if(legacyRule(r)||!hasRuleCondition(r))return false;
 const eq=(wanted,actual)=>!norm(wanted)||norm(wanted)===norm(actual);
 const tags=String(x.tags??"").split(/[,;|]/).map(norm);
 return eq(r.account,x.account)&&eq(r.category,x.category)
  &&(!norm(r.tags)||norm(r.tags)===norm(x.tags)||tags.includes(norm(r.tags)))
  &&(!norm(r.description)||norm(x.description).includes(norm(r.description)));
}
function sourceExclusion(x,c){return c.rules.find(r=>ruleMatches(r,x));}
function needsRuleReview(config){return config.rules.some(r=>legacyRule(r)||!hasRuleCondition(r));}
function ruleReason(r){return "Rule: "+[r.account,r.description,r.category,r.tags?"Tag: "+r.tags:""].filter(Boolean).join(" / ");}
const isTransfer=x=>/^(transfers?|credit card payments?)$/i.test(String(x.category||"").trim());
function categoryChoices(data){
 // These are logical income buckets, not necessarily rows in the category catalog.
 // Use the same canonical IDs and display names as the transaction editor/worker.
 const income=[
  {id:"Category/__ImmediateIncome__",name:"Income Available This Month",group:"Income",label:"Income Available This Month"},
  {id:"Category/__DeferredIncome__",name:"Income Available Next Month",group:"Income",label:"Income Available Next Month"}
 ];
 const builtIn=new Set(income.map(c=>c.id)),groups=new Map((data.groups||[]).map(g=>[String(g.id),g]));
 const ordinary=(data.categories||[]).filter(c=>{
  const id=String(c.id),g=groups.get(String(c.groupId));
  return !builtIn.has(id)&&!!g&&!c.hidden&&!g.hidden&&!/^(?:MasterCategory\/__(?:Internal|Hidden)__)$/.test(String(g.id))&&!/^__internal__$/i.test(g.name||"")&&id!=="Category/__Split__";
 }).map(c=>{const g=groups.get(String(c.groupId));return {id:String(c.id),name:c.name,group:g?.name||c.group||"",label:[g?.name||c.group,c.name].filter(Boolean).join(" → ")};});
 return [...income,...ordinary];
}
function assignOrdinaryCategories(rows,accounts,choices,mappings,overrides=new Map()){
 const byId=new Map(choices.map(c=>[c.id,c])),bySource=new Map((mappings||[]).map(m=>[norm(m.source),String(m.target)])),accountById=new Map(accounts.map(a=>[String(a.id),a]));
 for(const x of rows){if(x.status!=="Ready"||isTransfer(x))continue;
  const manual=overrides.get(x.id),target=manual&&manual.accountId===String(x.accountId)&&manual.source===norm(x.category)?manual.categoryId:bySource.get(norm(x.category));
  const category=byId.get(target);x.categoryId=category?.id??null;x.transferPreview=category?.label||"";
  const base=String(x.reason||"").split("; ").filter(n=>n&&n!=="Needs category");
  const a=accountById.get(String(x.accountId));if(!category&&(a?.onBudget??a?.on_budget))base.push("Needs category");
  x.reviewReason=base.join("; ");
 }
 return rows;
}
function classify(raw,data){const c=data.config,accountMap=new Map(c.accounts.map(x=>[x.source,x])),accounts=new Map(data.accounts.map(x=>[String(x.id),x]));
 const ids=new Map(),exact=new Map(),near=new Set(),seen=new Set(),claimed=new Set();for(const t of data.tx){const cents=Math.round(Number(t.amount)*100),a=String(t.account);if(t.import_id)ids.set(t.import_id,t);const k=key(a,t.date,t.payee,cents);if(!exact.has(k))exact.set(k,[]);exact.get(k).push(t);near.add(shortKey(a,t.date,cents));}
 const mapped=raw.map(x=>{const r={...x,status:"Ready",reason:"",selected:true,target:"",categoryId:null};const done=(status,reason)=>Object.assign(r,{status,reason,selected:false});
 const m=accountMap.get(x.account),a=accounts.get(String(m?.target));if(a){r.accountId=String(a.id);r.target=a.name;}
 const sourceRule=sourceExclusion(x,c);if(sourceRule)return done("Excluded",ruleReason(sourceRule));
 if(!m)return done("Unmapped","Configure account");
 if(m.mode==="ignore"||m.mode==="balance")return done("Excluded",m.mode==="ignore"?"Account ignored":"Balance only");
 if(!a||!["all","external"].includes(m.mode))return done("Unmapped","Choose an open destination account");
 if(m.mode==="external"&&(/^(investment income|securities trades)$/i.test(x.category)||/\b(purchase into core account|redemption from core account|reinvestment)\b/i.test(x.description)))return done("Excluded","Internal investment activity");
 r.importId=fingerprint(r.accountId,x.date,x.description,x.cents);const k=key(r.accountId,x.date,x.description,x.cents);
 if(seen.has(k))return done("Duplicates","Repeated row in CSV");seen.add(k);
 if(ids.has(r.importId)){claimed.add(ids.get(r.importId).id);return done("Duplicates","Stored import ID");}
 const candidates=exact.get(k)||[];if(candidates.length){const t=candidates.find(t=>!t.import_id&&!claimed.has(t.id));if(t){r.linkId=t.id;claimed.add(t.id);}return done("Duplicates","Existing account/date/payee/amount");}
 if(near.has(shortKey(r.accountId,x.date,x.cents)))return done("Duplicates","Existing account/date/amount (payee may differ)");
 if(!isTransfer(r)&&!r.categoryId&&(a.onBudget??a.on_budget))r.reason+=(r.reason?"; ":"")+"Needs category";
 return r;});assignOrdinaryCategories(mapped,data.accounts,categoryChoices(data),c.categoryMappings);return mapped;}
function pairs(selected,enabled,manual=new Map()){const map=new Map();if(!enabled)return map;const t=selected.filter(isTransfer);const wanted=x=>manual.get(x.id)?.targetId;const matches=x=>t.filter(y=>x!==y&&x.accountId!==y.accountId&&x.date===y.date&&x.cents!==0&&x.cents===-y.cents&&(!wanted(x)||wanted(x)===String(y.accountId))&&(!wanted(y)||wanted(y)===String(x.accountId)));
 for(const x of t){const m=matches(x);if(m.length===1&&matches(m[0]).length===1)map.set(x.id,m[0]);}return map;}
function resolveTransferTargets(rows,selected,accounts,manual,enabled){
 const byId=new Map(accounts.map(a=>[String(a.id),a]));
 const valid=new Map();
 for(const x of rows){const m=manual.get(x.id);if(m&&m.sourceId===String(x.accountId)&&m.targetId!==String(x.accountId)&&byId.has(m.targetId)&&isTransfer(x)&&x.status==="Ready")valid.set(x.id,m);}
 const pair=pairs(rows.filter(x=>selected.has(x.id)&&x.status==="Ready"),enabled,valid);
 for(const x of rows){
  x.transferTargetId=null;x.transferPreview="";x.transferPairId=null;x.transferTargetManual=false;x.reviewReason=x.reason;
  if(x.status!=="Ready"||!isTransfer(x))continue;
  const other=pair.get(x.id),m=valid.get(x.id),id=m?.targetId??(other?String(other.accountId):null),target=byId.get(id),source=byId.get(String(x.accountId));
  x.transferTargetId=target?String(target.id):null;x.transferPairId=other?.id??null;x.transferTargetManual=!!m;
  x.transferPreview=target?"Transfer : "+target.name+(other?" (paired)":""):"Choose target account";
  const notes=[x.reason];
  if(!target)notes.push("Needs transfer target");
  else if(!other)notes.push("No matching CSV counterpart");
  if(target&&source&&Boolean(source.onBudget??source.on_budget)!==Boolean(target.onBudget??target.on_budget))notes.push("Needs category");
  x.reviewReason=notes.filter(Boolean).join("; ");
 }
 return rows;
}
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
const button=(text,fn)=>{const b=el("button",text);b.type="button";b.onclick=fn;return b;};
function options(list,value,label="Choose option"){return window.MFPDropdown.create(list,value,{label,minWidth:320});}
const field=(label,control)=>{const l=el("div");l.style.cssText="display:grid;gap:3px;min-width:0";control.setAttribute("aria-label",label);l.append(el("span",label),control);return l;};
function modal(title,wide=false){const d=el("dialog");d.className="mfp-import-dialog";d.style.cssText="width:min(94vw,780px);max-height:90dvh;overflow:auto;border:1px solid #91a8bd;border-radius:10px;padding:12px;box-sizing:border-box;color:#173852;background:white";if(wide){d.style.width="calc(100vw - 8px)";d.style.maxWidth="calc(100vw - 8px)";d.style.padding="6px";d.style.margin="auto";}d.append(el("h3",title));document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();return d;}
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
   if(!isCurrent())throw Error("Import screen was closed.");
   const current=await api().readImportConfiguration(),active=new Set(current.accounts.map(a=>String(a.id))),oldMappings=new Map(data.config.accounts.map(x=>[x.source,x])),newMappings=new Map(current.config.accounts.map(x=>[x.source,x]));
   for(const m of changes){
    if(JSON.stringify(oldMappings.get(m.source))!==JSON.stringify(newMappings.get(m.source)))throw Error("An account mapping changed. Cancel and select the file again.");
    if(!["ignore","balance"].includes(m.mode)&&!active.has(m.target))throw Error("A destination account is no longer available. Cancel and select the file again.");
    newMappings.set(m.source,m);
   }
   if(!isCurrent())throw Error("Import screen was closed.");
   await api().saveImportConfiguration({...current.config,accounts:[...newMappings.values()]},current._occ);
   finish(true);d.close();
  }catch(e){status.textContent=e.message;}finally{busy=false;cancel.disabled=save.disabled=false;controls.forEach(x=>x.select.disabled=false);}
 });save.className="editor-primary";
 const actions=el("div");actions.className="mfp-import-dialog-actions";actions.append(cancel,save);
 d.append(note,body,status,actions);
 controls[0]?.select.focus({preventScroll:true});
});}
function editExclusionRule(r,editing,onSave){
  const ed=modal(editing?"Edit Exclusion Rule":"Add Exclusion Rule");ed.classList.add("mfp-rule-editor");
  const input=(value,placeholder)=>{const e=el("input");e.type="text";e.value=value||"";e.placeholder=placeholder;return e;};
  const account=input(r.account,"Any account"),desc=input(r.description,"Any description"),cat=input(r.category,"Any category"),tags=input(r.tags,"Any tags");
  const fields=el("div");fields.className="mfp-rule-fields";
  fields.append(field("Account",account),field("Description",desc),field("Category",cat),field("Tags",tags));
  const note=el("p","Use the original CSV values. Blank means any. All populated fields must match. Account and Category match exactly; Description matches contained text; Tags match a whole tag or the full field. Matching ignores case and extra whitespace.");
  const error=el("p");error.setAttribute("role","status");
  if(legacyRule(r)){const previous=el("p","This rule used a removed condition. Re-enter the intended CSV conditions before saving; the old condition will no longer be used.");previous.className="mfp-legacy-rule-note";ed.append(previous);}
  const cancel=button("Cancel",()=>ed.close());cancel.className="editor-secondary";
  let busy=false;ed.addEventListener("cancel",ev=>{if(busy)ev.preventDefault();});
  const save=button("Save Rule",async()=>{if(busy)return;
   const rule={account:account.value.trim(),description:desc.value.trim(),category:cat.value.trim(),tags:tags.value.trim()};
   if(!hasRuleCondition(rule)){error.textContent="Specify at least one condition.";return;}
   if(legacyRule(r)&&!confirm("Replace the obsolete condition with these CSV conditions? The rule may match different transactions."))return;
   try{busy=true;save.disabled=cancel.disabled=true;await onSave(rule);ed.close();}catch(err){error.textContent=err.message;}finally{busy=false;save.disabled=cancel.disabled=false;}
  });save.className="editor-primary";
  const actions=el("div");actions.className="mfp-import-dialog-actions";actions.append(cancel,save);ed.append(note,fields,error,actions);return ed;
}

function categoryAutocomplete(choices,current,label,onChange,{placeholder="Unassigned",compact=false,required=false}={}){
 const wrap=el("div");wrap.className="mfp-import-category-autocomplete";const input=el("input");input.type="text";input.setAttribute("aria-label",label);input.placeholder=placeholder;input.spellcheck=false;wrap.append(input);
 const items=choices.filter(c=>c[0]).map(([id,name,group])=>({id:String(id),key:String(name),name:String(name),group:group||""}));
 let value=String(current||""),shown=items.find(c=>c.id===value)?.key||"";
 input.value=shown;input.title=shown;input.style.cssText=compact?"width:100%;max-width:100%;min-width:0;height:28px;font-size:12px;padding:1px 5px;box-sizing:border-box;text-overflow:ellipsis;border:1px solid #b9cbd8;border-radius:4px":"width:100%;max-width:100%;min-width:0;box-sizing:border-box";
 const search=q=>{const text=norm(q),words=text.split(" ").filter(Boolean);return items.filter(c=>!text||norm(c.key).includes(text)||norm(c.key.replace(/\s*[:→]\s*/g," ")).includes(text)||words.every(w=>norm(c.key).includes(w)));};
 function commit(id){id=String(id||"");if(id===value){input.value=shown;return;}value=id;shown=items.find(c=>c.id===id)?.key||"";input.value=shown;input.title=shown;onChange(id);}
 window.TransactionEditor.attachAutocomplete(input,"import",[],()=>"",item=>commit(item.id),{search,floating:true});
 input.addEventListener("focus",()=>input.select());
 input.addEventListener("blur",()=>{const typed=norm(input.value),matches=items.filter(c=>norm(c.key)===typed);if(!typed)commit("");else if(matches.length===1)commit(matches[0].id);else input.value=shown;});
 if(required&&!value){input.style.color="#a02828";input.style.fontWeight="600";}
 return wrap;
}
function configUI(raw=[],onSave=()=>{}){return api().readImportConfiguration().then(data=>{
 const d=modal("Transaction Import Configuration",true),c=structuredClone(data.config);d.classList.add("mfp-import-config");
 let busy=false,activeTab="accounts",selectedRule=null;c.categoryMappings=Array.isArray(c.categoryMappings)?c.categoryMappings:[];
 d.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
 const status=el("p");status.setAttribute("role","status");const body=el("div");body.className="mfp-config-body";
 const accountNames=[...new Set([...c.accounts.map(x=>x.source),...raw.filter(x=>!sourceExclusion(x,c)).map(x=>x.account)])].sort((a,b)=>a.localeCompare(b));
 const accountsById=new Map(data.accounts.map(a=>[String(a.id),a]));
 const accountItems=window.MFPDropdown.accountItems(data.accounts),categoryItems=categoryChoices(data);
 const titleCase=x=>String(x??"").replace(/[_-]/g," ").replace(/^./,c=>c.toUpperCase());
 const tabs=el("div");tabs.className="mfp-config-tabs";tabs.setAttribute("role","tablist");
 const accountTab=button("Account Matching",()=>switchTab("accounts")),categoryTab=button("Category Matching",()=>switchTab("categories")),ruleTab=button("Transaction Exclusions",()=>switchTab("rules"));
 for(const t of [accountTab,categoryTab,ruleTab])t.setAttribute("role","tab");tabs.append(accountTab,categoryTab,ruleTab);
 d.append(tabs,body,status);
 function switchTab(tab){if(busy)return;activeTab=tab;status.textContent="";draw();}
 tabs.addEventListener("keydown",e=>{if(!["ArrowLeft","ArrowRight"].includes(e.key))return;e.preventDefault();const keys=["accounts","categories","rules"],buttons=[accountTab,categoryTab,ruleTab],i=(keys.indexOf(activeTab)+(e.key==="ArrowLeft"?2:1))%3;switchTab(keys[i]);buttons[i].focus();});
 function draw(){
  accountTab.setAttribute("aria-selected",String(activeTab==="accounts"));categoryTab.setAttribute("aria-selected",String(activeTab==="categories"));ruleTab.setAttribute("aria-selected",String(activeTab==="rules"));
  body.replaceChildren();if(activeTab==="accounts")drawAccounts();else if(activeTab==="categories")drawCategories();else drawRules();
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
 function drawCategories(){
  const names=new Map();
  for(const m of c.categoryMappings)if(norm(m.source))names.set(norm(m.source),m.source);
  for(const x of raw)if(norm(x.category)&&!isTransfer(x)&&!sourceExclusion(x,c.config||c)&&!names.has(norm(x.category)))names.set(norm(x.category),x.category);
  const t=el("table");t.className="mfp-mapping-table";const h=el("thead"),hr=el("tr");hr.append(el("th","Empower Category"),el("th","MFP Category"));h.append(hr);t.append(h);const tb=el("tbody");t.append(tb);
  const choices=[["","Unassigned"],...categoryItems.map(x=>[x.id,x.label,x.group])];
  for(const name of [...names.values()].sort((a,b)=>a.localeCompare(b))){
   const m=c.categoryMappings.find(x=>norm(x.source)===norm(name));const target=String(m?.target||"");
   const list=target&&!categoryItems.some(x=>x.id===target)?[...choices,[target,"Unavailable category — choose another"]]:choices;
   const dest=categoryAutocomplete(list,target,"MFP Category for "+name,id=>{c.categoryMappings=c.categoryMappings.filter(x=>norm(x.source)!==norm(name));if(id)c.categoryMappings.push({source:name,target:id});});
   const tr=el("tr"),right=el("td");right.append(dest);tr.append(el("td",name),right);tb.append(tr);
  }
  body.append(el("p","Mappings are optional defaults. Leave a category unassigned to review it transaction by transaction. Transfers use account destinations, not category mappings."));
  if(names.size)body.append(t);
  const row=el("div");row.className="mfp-config-add-account";const source=el("input");source.placeholder="Empower category name";source.setAttribute("aria-label","Empower category name");
  const add=button("Add",()=>{const name=source.value.trim();if(name&&!isTransfer({category:name})&&!names.has(norm(name))){c.categoryMappings.push({source:name,target:""});draw();}});add.className="editor-secondary";row.append(source,add);body.append(row);
 }
 function editRule(index){editExclusionRule(index==null?{}:c.rules[index],index!=null,rule=>{if(index==null)c.rules.push(rule);else c.rules[index]=rule;selectedRule=rule;draw();});}
 function drawRules(){
  const external=c.accounts.filter(a=>a.mode==="external");
  if(!c.rules.includes(selectedRule)&&!external.includes(selectedRule))selectedRule=null;
  const header=el("div");header.className="mfp-rule-table-toolbar";
  const add=button("+ Add Rule",()=>editRule(null));add.className="editor-primary";
  const edit=button("Edit",()=>{const i=c.rules.indexOf(selectedRule);if(i>=0)editRule(i);});edit.className="editor-secondary";
  const remove=button("Remove",()=>{if(!selectedRule)return;const i=c.rules.indexOf(selectedRule);if(i>=0)c.rules.splice(i,1);else if(external.includes(selectedRule))selectedRule.mode="all";selectedRule=null;draw();});remove.className="editor-secondary";
  header.append(add,edit,remove);body.append(header);
  const table=el("table");table.className="mfp-exclusion-table";table.setAttribute("aria-label","Transaction exclusion rules");
  const thead=el("thead"),hr=el("tr");for(const label of ["Account","Description","Category","Tags"]){const th=el("th",label);th.scope="col";hr.append(th);}thead.append(hr);table.append(thead);
  const tbody=el("tbody");table.append(tbody);
  const entries=[];
  function refresh(){edit.disabled=!c.rules.includes(selectedRule);remove.disabled=!selectedRule;for(const {tr,rule} of entries){const on=rule===selectedRule;tr.classList.toggle("mfp-rule-selected",on);tr.setAttribute("aria-selected",String(on));tr.tabIndex=on||(!selectedRule&&tr===entries[0]?.tr)?0:-1;}}
  function row(rule,values,editable=true,obsolete=false){
   const tr=el("tr");tr.setAttribute("role","row");
   if(obsolete){tr.classList.add("mfp-rule-obsolete");tr.title="Obsolete rule: edit or remove before importing";tr.setAttribute("aria-label","Obsolete rule: edit or remove before importing");}
   for(const value of values)tr.append(el("td",value||""));
   const choose=()=>{selectedRule=rule;refresh();tr.focus({preventScroll:true});};
   tr.onclick=choose;tr.ondblclick=()=>{choose();if(editable)editRule(c.rules.indexOf(rule));};
   tr.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();e.stopPropagation();choose();if(editable)editRule(c.rules.indexOf(rule));}
    else if(e.key===" "){e.preventDefault();choose();}
    else if(["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();e.stopPropagation();const index=entries.findIndex(x=>x.tr===tr),next=entries[index+(e.key==="ArrowUp"?-1:1)];if(next){selectedRule=next.rule;refresh();next.tr.focus();}}
    else if(e.key==="Delete"){e.preventDefault();e.stopPropagation();choose();remove.click();}};
   entries.push({tr,rule});tbody.append(tr);
  }
  for(const r of c.rules)row(r,[r.account,r.description,r.category,r.tags],true,legacyRule(r)||!hasRuleCondition(r));
  for(const a of external)row(a,[a.source,"Internal investment activity (existing setting)","",""],false);
  if(!entries.length){const tr=el("tr"),td=el("td","No transaction exclusion rules.");td.colSpan=4;tr.append(td);tbody.append(tr);}
  body.append(table);refresh();
  if(needsRuleReview(c)){const warning=el("p","Highlighted obsolete rules are inactive. Edit or remove them before importing.");warning.className="mfp-legacy-rule-note";body.append(warning);}
  body.append(el("p","Blank cells match any value. Rules use original CSV data before account matching. Categories and tags are not imported."));
 }

 draw();
 const save=button("Save Configuration",async()=>{
  if(busy)return;
  if(c.rules.some(r=>!legacyRule(r)&&!hasRuleCondition(r))){switchTab("rules");status.textContent="Each exclusion rule needs at least one condition.";return;}
  // Unresolved accounts are prompted for only if their rows survive the exclusions.
  try{busy=true;save.disabled=cancel.disabled=true;await api().saveImportConfiguration(c,data._occ);d.close();await onSave();}
  catch(e){if(e.code==="MFP_OCC"){alert(e.message);d.close();await configUI(raw,onSave);}else status.textContent=e.message;}finally{busy=false;save.disabled=cancel.disabled=false;}
 });save.className="editor-primary";
 const cancel=button("Cancel",()=>d.close());cancel.className="editor-secondary";
 const actions=el("div");actions.className="mfp-import-dialog-actions";actions.append(cancel,save);d.append(actions);
 }).catch(e=>alert(e.message));}
function settings(host){if(!host||host.querySelector("#empower-import-settings"))return;const s=el("section");s.id="empower-import-settings";s.className="panel";const configure=button("Configure Empower Import",()=>configUI());configure.className="mfp-settings-action";s.append(el("h3","Transaction Import Configuration"),configure);host.append(s);}
function render(host){
 let raw=[],preview=[],accounts=[],categories=[],categoryMappings=[],view="Preview",expectedConfig="",grid=null,working=false,generation=0,previewReady=false,filename="",matchTransfers=true,reviewRules=false;
 const selected=new Set(),manualTargets=new Map(),manualCategories=new Map(),file=el("input");file.type="file";file.accept=".csv,text/csv,text/plain,application/vnd.ms-excel";file.setAttribute("aria-label","Choose Empower CSV file");
 const picker=el("label");picker.className="mfp-settings-action mfp-import-file-picker";const pickerText=el("span","Choose File");picker.append(pickerText,file);
 const status=el("p","Choose the Empower CSV export. No transactions are changed during preview.");status.setAttribute("role","status");
 const summary=el("p"),toolbar=el("div");toolbar.style.cssText="display:flex;gap:5px;flex-wrap:wrap;align-items:center";
 const stage=el("div");stage.className="mfp-import-preview-stage";stage.hidden=true;
 const tabs=options([["Preview","Preview — all rows"],["Ready","Ready only"],["Excluded","Excluded"],["Duplicates","Duplicates"]],view,"Preview status");tabs.onchange=()=>{view=tabs.value;draw();};
 const gridHost=el("div");gridHost.className="financial-grid ag-theme-quartz mfp-import-preview-grid";gridHost.style.height="min(58dvh,480px)";
 const configure=button("Configure",()=>configUI(raw,reprocess)),run=button("Reprocess",()=>reprocess()),doImport=button("Import 0",()=>{});
 doImport.title="Transaction writing is not yet enabled in this integration build.";
 const previewNotice=el("p","Gray = duplicate; gray with a line through it = excluded. Both will be skipped. Use the filter icon to create an exclusion rule. Preview only — transaction writing is not enabled yet.");
 let copyValue=null;
 async function copyCell(value){if(value===null||working)return;try{await navigator.clipboard.writeText(value);status.textContent="Cell copied to clipboard.";}catch(err){status.textContent="Could not copy: "+err.message;}}
 const copy=button("Copy Cell",()=>copyCell(copyValue));
 copy.disabled=true;
 doImport.className="editor-primary";
 const all=button("Select all ready",()=>{preview.filter(x=>x.status==="Ready").forEach(x=>selected.add(x.id));draw();}),none=button("Deselect all",()=>{selected.clear();draw();});
 toolbar.append(configure,run,tabs,all,none,copy,doImport);stage.append(summary,toolbar,previewNotice,gridHost);host.append(picker,status,stage);
 function update(){const counts={};for(const x of preview)counts[x.status]=(counts[x.status]||0)+1;
 stage.hidden=!previewReady;summary.textContent="Read "+raw.length+" | Ready "+(counts.Ready||0)+" | Excluded "+(counts.Excluded||0)+" | Duplicates "+(counts.Duplicates||0)+" | Missing transfer targets "+preview.filter(x=>selected.has(x.id)&&isTransfer(x)&&!x.transferTargetId).length;
 doImport.textContent="Import "+selected.size;doImport.disabled=true;copy.disabled=working||copyValue===null;
 configure.disabled=working||!previewReady;run.disabled=working||!previewReady;file.disabled=working;picker.setAttribute("aria-disabled",String(working));all.disabled=none.disabled=working||!counts.Ready;}
 function clearPreview(){copyValue=null;reviewRules=false;previewReady=false;preview=[];expectedConfig="";selected.clear();if(grid){grid.destroy();grid=null;}gridHost.replaceChildren();update();}
 function resetFile(message){manualTargets.clear();manualCategories.clear();raw=[];filename="";file.value="";pickerText.textContent="Choose File";clearPreview();status.textContent=message;}
 function draw(){if(!previewReady)return;copyValue=null;if(grid){grid.destroy();grid=null;}gridHost.replaceChildren();const data=preview.filter(x=>view==="Preview"||x.status===view);const resolveCategories=()=>{resolveTransferTargets(preview,selected,accounts,manualTargets,matchTransfers);assignOrdinaryCategories(preview,accounts,categories,categoryMappings,manualCategories);};resolveCategories();
 if(!window.agGrid?.createGrid){gridHost.append(el("p","AG Grid unavailable. Reload before importing."));update();return;}
 const col=(field,headerName,width)=>({field,headerName,width,filter:true,sortable:true,resizable:true,cellClass:"mfp-preview-text",tooltipValueGetter:p=>p.value==null?"":field==="cents"?(p.value/100).toFixed(2):String(p.value)});
 const ruleCol={headerName:"",colId:"excludeRule",width:38,minWidth:38,maxWidth:38,sortable:false,filter:false,resizable:false,cellRenderer:p=>{
  const x=p.data,b=button("",()=>{if(working||document.querySelector("dialog[open]"))return;
   editExclusionRule({account:x.account,description:x.description,category:x.category,tags:x.tags},false,async rule=>{
    const current=await api().readImportConfiguration();
    const same=r=>["account","description","category","tags"].every(k=>norm(r[k])===norm(rule[k]))&&!legacyRule(r);
    if(!current.config.rules.some(same))await api().saveImportConfiguration({...current.config,rules:[...current.config.rules,rule]},current._occ);
    requestAnimationFrame(()=>{if(gridHost.isConnected)void reprocess();});
   });
  });b.title="Create exclusion rule from this transaction";b.setAttribute("aria-label",b.title);
  b.style.cssText="display:flex;align-items:center;justify-content:center;width:29px;height:27px;border:0;background:transparent;color:#173a59;padding:0;cursor:pointer";
  b.innerHTML='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h18l-7 8v6l-4 2v-8z"/><path d="M16 17h6"/></svg>';
  return b;
 }};

 const refreshTransfers=()=>{resolveCategories();grid?.refreshCells({columns:["transferPreview","reviewReason"],force:true});update();};
 const transferCol={...col("transferPreview","MFP Category",215),cellClass:"mfp-preview-transfer",suppressKeyboardEvent:p=>!!p.event.target?.closest?.(".mfp-import-category-autocomplete")&&p.event.key!=="Tab",cellRenderer:p=>{
  if(p.data.status!=="Ready")return "";
  const x=p.data,transfer=isTransfer(x),choices=transfer?[["","Automatic / choose target"],...window.MFPDropdown.accountItems(accounts.filter(a=>String(a.id)!==String(x.accountId))).map(([id,name,group])=>[id,"Transfer : "+name,group])]:[["","Unassigned"],...categories.map(c=>[c.id,c.label,c.group])];
  return categoryAutocomplete(choices,(transfer?x.transferTargetId:x.categoryId)??"","MFP Category for "+x.description,id=>{if(transfer){if(id)manualTargets.set(x.id,{sourceId:String(x.accountId),targetId:id});else manualTargets.delete(x.id);}else manualCategories.set(x.id,{accountId:String(x.accountId),source:norm(x.category),categoryId:id});refreshTransfers();},{placeholder:transfer?"Choose target account":"Unassigned",compact:true,required:transfer?!x.transferTargetId:(!x.categoryId&&x.reviewReason.includes("Needs category"))});
 }};

 const layoutKey="mfp-empower-preview-column-layout-v1";let layoutReady=false;
 function saveLayout(api){try{localStorage.setItem(layoutKey,JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width}))));}catch{}}
 function initialLayout(api){let saved=null;try{saved=JSON.parse(localStorage.getItem(layoutKey)||"null");}catch{}if(Array.isArray(saved)&&saved.length){api.applyColumnState({state:saved.filter(c=>typeof c.colId==="string"&&Number.isFinite(c.width)&&c.width>0),applyOrder:true});}else api.autoSizeColumns?.(api.getColumns().filter(c=>c.getColDef().field).map(c=>c.getColId()));layoutReady=true;saveLayout(api);}
 grid=window.agGrid.createGrid(gridHost,{theme:"legacy",rowData:data,enableCellTextSelection:true,ensureDomOrder:true,onCellFocused:p=>{const field=p.column?.getColDef()?.field,row=p.rowIndex==null?null:p.api.getDisplayedRowAtIndex(p.rowIndex)?.data;copyValue=field&&row?String(field==="cents"?(row.cents/100).toFixed(2):row[field]??""):null;update();},onCellClicked:p=>{const field=p.colDef.field;if(p.event?.target?.closest?.("button,input,select"))return;copyValue=field?String(field==="cents"?(p.data.cents/100).toFixed(2):p.data[field]??""):null;update();void copyCell(copyValue);},getRowId:p=>p.data.id,getRowClass:p=>p.data.status==="Excluded"?"mfp-preview-excluded":p.data.status==="Duplicates"?"mfp-preview-duplicate":undefined,defaultColDef:{sortable:true,filter:true,resizable:true},columnDefs:[ruleCol,{headerName:"✓",colId:"include",width:48,sortable:false,filter:false,cellRenderer:p=>{const c=el("input");c.type="checkbox";const ready=p.data.status==="Ready";c.disabled=!ready;c.checked=ready&&selected.has(p.data.id);c.setAttribute("aria-label",ready?"Include transaction":p.data.status==="Excluded"?"Excluded — skipped":"Duplicate — skipped");c.onchange=()=>{if(!ready)return;if(c.checked)selected.add(p.data.id);else selected.delete(p.data.id);refreshTransfers();};return c;}},col("date","Date",105),col("target","MFP Account",145),col("description","Description",200),{...col("cents","Amount",100),valueFormatter:p=>(p.value/100).toFixed(2)},col("category","Empower Category",150),col("reviewReason","Review / reason",220),transferCol,col("account","Empower Account",155),col("tags","Tags",125)],rowHeight:32,headerHeight:32,onFirstDataRendered:p=>initialLayout(p.api),onColumnResized:p=>{if(layoutReady&&p.finished)saveLayout(p.api);},onColumnMoved:p=>{if(layoutReady&&p.finished!==false)saveLayout(p.api);}});update();}
 async function reprocess(){
  const ticket=++generation,current=()=>ticket===generation&&gridHost.isConnected;
  clearPreview();if(!raw.length)return;
  try{
   let data=await api().readImportPreviewData();if(!current())return;
   const missing=unmatchedAccounts(raw,data);
   if(missing.length){
    status.textContent=filename+" — "+missing.length+" account"+(missing.length===1?" needs":"s need")+" mapping.";
    const approved=await resolveAccounts(raw,data,missing,current);if(!current())return;
    if(!approved){resetFile("Account mapping cancelled. No transactions imported. Choose a file to try again.");return;}
    data=await api().readImportPreviewData();if(!current())return;
    if(unmatchedAccounts(raw,data).length)throw Error("Account mappings changed. Select the file again.");
   }
   const results=classify(raw,data);
   if(results.some(x=>x.status==="Unmapped"))throw Error("Unresolved account mapping. Select the file again.");
   accounts=data.accounts;categories=categoryChoices(data);categoryMappings=data.config.categoryMappings||[];preview=results;reviewRules=needsRuleReview(data.config);expectedConfig=JSON.stringify(data.config);matchTransfers=data.config.matchTransfers;
   preview.filter(x=>x.status==="Ready").forEach(x=>selected.add(x.id));view="Preview";tabs.value=view;previewReady=true;
   status.textContent=filename+" — preview only"+(reviewRules?" — Import blocked: edit or remove obsolete exclusion rules in Configure.":"");update();draw();
  }catch(e){if(current()){clearPreview();status.textContent=e.message;}}
 }
 file.onchange=async()=>{const f=file.files?.[0];if(!f||working)return;
  try{working=true;manualTargets.clear();manualCategories.clear();raw=[];filename=f.name;pickerText.textContent="Choose Another File";clearPreview();status.textContent="Scanning "+filename+"…";update();raw=parse(await f.text());if(!raw.length){resetFile("The selected CSV contains no transactions.");return;}await reprocess();}
  catch(e){resetFile(e.message);}finally{working=false;update();file.value="";}
 };
 // Prevent interaction during any reprocess, including configuration-triggered runs.
 const reprocessCore=reprocess;
 reprocess=async function(){const wasWorking=working;working=true;update();try{await reprocessCore();}finally{working=wasWorking;update();}};
 const observer=new MutationObserver(()=>{if(!gridHost.isConnected){grid?.destroy();observer.disconnect();generation++;}});observer.observe(document.getElementById("detail"),{childList:true,subtree:true});update();
}
window.MFPEmpowerImport={render,settings,parse,classify,pairs,resolveTransferTargets,categoryChoices,assignOrdinaryCategories,unmatchedAccounts,ruleMatches,needsRuleReview};
})();