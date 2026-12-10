/* Shared pure Empower preview rules: browser and database worker. */
(function(){
"use strict";
const aliases={amzn:"amazon",amazn:"amazon",mkt:"marketplace",mktp:"marketplace",mkpl:"marketplace",mktplace:"marketplace",mkp:"marketplace",marketplace:"marketplace",wm:"walmart",wal:"wal"};
const noise=new Set(["pos","debit","credit","purchase","payment","checkcard","visa","mastercard","inc","llc","ltd","corp","co","the","www","com","us"]);
function normalize(name){
 return String(name??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
 .replace(/['’]/g,"").replace(/\b(?:ref|reference|auth|order|txn|transaction|store|terminal)\s*[:#-]?\s*[a-z0-9-]*\d[a-z0-9-]*/g," ")
 .replace(/\b[a-z0-9]*\d[a-z0-9]*\b/g,t=>/^\d+$/.test(t)||t.length>=7?" ":t)
 .split(/[^a-z0-9]+/).filter(Boolean).map(t=>aliases[t]||t).filter(t=>!noise.has(t)).join(" ").trim();
}
function distance(a,b){
 let prev=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){const row=[i];for(let j=1;j<=b.length;j++)row[j]=Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+Number(a[i-1]!==b[j-1]));prev=row;}
 return prev[b.length];
}
function similarity(a,b){
 if(!a||!b)return 0;if(a===b)return 1;
 const aa=a.split(" "),bb=b.split(" "),first=aa[0],other=bb[0];
 if(first.length>=4&&first===other)return .90;
 if(Math.min(a.length,b.length)>=5&&(a.startsWith(b+" ")||b.startsWith(a+" ")))return .94;
 const x=a.replace(/ /g,""),y=b.replace(/ /g,"");
 if(Math.min(x.length,y.length)<5||Math.abs(x.length-y.length)>Math.max(x.length,y.length)*.3)return 0;
 return 1-distance(x.slice(0,100),y.slice(0,100))/Math.max(x.length,y.length);
}
const UNASSIGNED_MAPPING="__mfp_unassigned__";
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
 return r.map((v,i)=>{try{if(v.length!==h.length)throw Error("Wrong column count");const get=k=>v[h.indexOf(k)]??"";const account=get("account").trim();if(!account)throw Error("Missing account");return {id:String(i+1),date:dateValue(get("date")),account,description:get("description").trim(),category:get("category").trim(),tags:get("tags").trim(),...(h.includes("notes")||h.includes("memo")?{notes:get(h.includes("notes")?"notes":"memo"),notesMapped:true}:{}),cents:centsValue(get("amount"))};}catch(e){throw Error("CSV data row "+(i+1)+": "+e.message);}});}
// A source account is resolved only by a valid saved mapping or an explicit skip mode.
function unmatchedAccounts(raw,data){
 const names=[...new Set(raw.filter(x=>!sourceExclusion(x,data.config)).map(x=>x.account))].sort((a,b)=>a.localeCompare(b));
 const mappings=new Map(data.config.accounts.map(x=>[x.source,x]));
 const destinations=new Set(data.accounts.map(x=>String(x.id))),bankNames=new Set(raw.filter(x=>x.sourceType).map(x=>x.account));
 return names.filter(name=>{const m=mappings.get(name);return !m||(bankNames.has(name)&&(!["all","external"].includes(m.mode)||!destinations.has(String(m.target))))||(!["ignore","balance"].includes(m.mode)&&(!["all","external"].includes(m.mode)||!destinations.has(String(m.target))));});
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
function sourceExclusion(x,c){return x.sourceType?undefined:c.rules.find(r=>ruleMatches(r,x));}
function needsRuleReview(config){return config.rules.some(r=>legacyRule(r)||!hasRuleCondition(r));}
function ruleReason(r){return "Rule: "+[r.account,r.description,r.category,r.tags?"Tag: "+r.tags:""].filter(Boolean).join(" / ");}
const sourceIsTransfer=x=>/^(transfers?|credit card payments?)$/i.test(String(x.category||"").trim());
const isTransfer=x=>typeof x.transferMode==="boolean"?x.transferMode:sourceIsTransfer(x);
// Apply the same explicit category choice in both the preview and worker validation.
function applyCategoryOverrides(rows,manualTargets,manualCategories,mappings=[]){
 const ordered=orderedCategoryMappings(mappings);
 for(const x of rows){
  const t=manualTargets.get(x.id),c=manualCategories.get(x.id),explicitTransfer=t&&t.sourceId===String(x.accountId),explicitCategory=c&&c.accountId===String(x.accountId)&&c.source===norm(x.category);
  const mapped=matchCategoryMapping(x,ordered);
  x.mappedCategory=explicitTransfer||explicitCategory?null:mapped??null;
  x.mappedUnassigned=false;
  x.transferMode=explicitTransfer?true:explicitCategory?false:mapped?mapped.target.startsWith("transfer:"):sourceIsTransfer(x);
 }
}
function categorySelection(x){return x.mappedUnassigned?UNASSIGNED_MAPPING:isTransfer(x)?(x.transferTargetId?"transfer:"+x.transferTargetId:""):String(x.categoryId??"");}
// Match existing payee names exactly (case-insensitive, outer spaces ignored).
const payeeKey=name=>String(name??"").trim().toLowerCase();
const blankPayee=name=>!String(name??"").trim();
function payeeIndex(payees=[],groups=[]){
 const original=new Map();
 for(const item of payees){const name=String(typeof item==="string"?item:item.name??"").trim(),key=payeeKey(name);if(key&&!original.has(key))original.set(key,name);}
 const result=new Map(original),canonicalGroups=new Map(),groupById=new Map(),groupCounts=new Map(),aliases=new Map(),blocked=new Set();
 for(const g of groups){const key=payeeKey(g.name);if(!key)continue;groupById.set(String(g.id),g);groupCounts.set(key,(groupCounts.get(key)||0)+1);}
 // Never route a duplicate/ambiguous group name or a name already linked elsewhere.
 for(const item of payees){if(typeof item==="string"||!item.groupId)continue;const g=groupById.get(String(item.groupId));const key=payeeKey(item.name);if(!g||!key)continue;const prev=aliases.get(key);if(prev&&String(prev.id)!==String(g.id))blocked.add(key);else aliases.set(key,g);}
 for(const g of groups){const key=payeeKey(g.name),linked=aliases.get(key);if(!key||groupCounts.get(key)!==1||blocked.has(key)||(linked&&String(linked.id)!==String(g.id)))continue;canonicalGroups.set(key,String(g.id));result.set(key,String(g.name).trim());}
 for(const [key,g] of aliases){if(!blocked.has(key)&&canonicalGroups.get(payeeKey(g.name))===String(g.id))result.set(key,String(g.name).trim());}
 result.originalIndex=original;result.canonicalGroups=canonicalGroups;result.fuzzy=buildFuzzyPayeeIndex(result);return result;
}

function importSimilarity(a,b){
 if(!a||!b||Math.min(a.length,b.length)<5)return 0;
 if(a===b)return 1;
 if(a.length>b.length&&a.startsWith(b+" ")&&b.length>=5)return .94+Math.min(.04,b.length/a.length*.04);
 // A common first token alone is not enough to justify import substitution.
 const x=a.replace(/ /g,""),y=b.replace(/ /g,"");
 if(Math.min(x.length,y.length)<6||Math.max(x.length,y.length)>120||Math.abs(x.length-y.length)>Math.max(x.length,y.length)*.14)return 0;
 return 1-distance(x,y)/Math.max(x.length,y.length);
}
function buildFuzzyPayeeIndex(index){
 const buckets=new Map(),seen=new Set();
 for(const [alias,target] of index){
  const n=normalize(alias),destination=payeeKey(target);
  if(n.length<5||!destination)continue;
  const unique=JSON.stringify([n,destination]);if(seen.has(unique))continue;seen.add(unique);
  const k=n.slice(0,2),row={normalized:n,target,alias};
  if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(row);
 }
 return {buckets,cache:new Map()};
}
function fuzzyPayee(description,index){
 const fuzzy=index.fuzzy;if(!fuzzy)return null;
 const source=String(description??"").trim();if(fuzzy.cache.has(source))return fuzzy.cache.get(source);
 const star=source.search(/[*#]/),parts=star<0?[source]:[source.slice(star+1),source.slice(0,star),source];
 const variants=new Set(parts.flatMap(part=>[normalize(part),normalize(part.replace(/\s+\d{2,}\s*$/,""))]));
 const best=new Map();
 for(const n of variants){
  if(n.length<5)continue;
  for(const row of fuzzy.buckets.get(n.slice(0,2))||[]){
   const score=importSimilarity(n,row.normalized);if(score<.89)continue;
   const dest=payeeKey(row.target),prev=best.get(dest);
   if(!prev||score>prev.score)best.set(dest,{name:row.target,alias:row.alias,score});
  }
 }
 const ranked=[...best.values()].sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name));
 const first=ranked[0],second=ranked[1];
 const result=first&&(!second||first.score-second.score>=.025)?first:null;
 fuzzy.cache.set(source,result);return result;
}
function exactPayee(description,index){
 const original=String(description??""),star=original.search(/[*#]/),full=payeeKey(original);
 if(index.canonicalGroups&&index.has(full)&&index.canonicalGroups.has(payeeKey(index.get(full))))return index.get(full);
 if(star>=0){const detail=payeeKey(original.slice(star+1)),prefix=payeeKey(original.slice(0,star));if(detail&&index.has(detail))return index.get(detail);if(prefix&&index.has(prefix))return index.get(prefix);}
 return index.get(full)??null;
}
// A terminal merchant location ID is not part of the imported payee.
 // Require 3+ unmarked digits; explicit store/#/* markers may use shorter IDs.
function stripStoreNumber(description){
 const source=String(description??"").trim();
 const match=source.match(/^(.+?)(?:\s+(?:store|location)\s*[:#*-]?\s*\d+|\s*[#*]\s*\d+|\s+\d{3,}|(?<=[\p{L}])\d{3,})$/iu);
 const base=match?.[1]?.trim();
 return base&&/\p{L}/u.test(base)?base:source;
}
function proposedPayee(description,index){
 const original=String(description??""),star=original.search(/[*#]/),full=payeeKey(original);
 if(index.canonicalGroups&&index.has(full)&&index.canonicalGroups.has(payeeKey(index.get(full))))return index.get(full);
 if(star>=0){const detail=original.slice(star+1).trim(),prefix=original.slice(0,star).trim();if(detail&&index.has(payeeKey(detail)))return index.get(payeeKey(detail));if(prefix&&index.has(payeeKey(prefix)))return index.get(payeeKey(prefix));if(prefix)return prefix;}
 return index.get(payeeKey(original))??original.trim();
}
// An explicit mapped notes column wins even when its value is empty.
function hasMappedNotes(row,config={}){
 const scope=mappingScope(row);
 if(scope.startsWith("csv:")){const format=(config.customFormats||[]).find(f=>"csv:"+f.id===scope);if(format)return !!format.columns?.notes;}
 if(typeof row.notesMapped==="boolean")return row.notesMapped;
 return scope==="ofx"?!!row.notes:!scope&&typeof row.notes==="string";
}
function importNotes(description,notes,mapped=false){return mapped?String(notes??""):String(description??"");}
function applyPayeeNotes(rows,index,payeeOverrides=new Map(),noteOverrides=new Map(),config={}){
 const candidates=new Map(index);candidates.canonicalGroups=index.canonicalGroups;
 for(const name of payeeOverrides.values()){const key=payeeKey(name);if(key&&!candidates.has(key))candidates.set(key,String(name).trim());}
 for(const r of rows){
  const manual=payeeOverrides.get(r.id);r.payeeMatch=null;r.originalMatchedPayee=null;
  if(manual!==undefined){r.mfpPayee=String(manual).trim();r.payeeMatch={kind:"manual"};}
  else{
   const source=String(r.description??"").trim(),cleaned=stripStoreNumber(source),changed=cleaned!==source;
   const original=exactPayee(source,index.originalIndex||index);
   // Explicit group membership on the original merchant always wins.
   const full=candidates.get(payeeKey(source));
   const group=full!==undefined&&index.canonicalGroups?.has(payeeKey(full));
   const exact=group?full:exactPayee(cleaned,candidates);
   if(exact!==null){
    r.mfpPayee=exact;r.originalMatchedPayee=original??exactPayee(cleaned,index.originalIndex||index);r.payeeMatch={kind:"exact"};
   }else{
    const match=fuzzyPayee(cleaned,index);
    if(match){
     const target=index.canonicalGroups?.has(payeeKey(match.name))?match.name:changed?stripStoreNumber(match.name):match.name;
     r.mfpPayee=target;r.originalMatchedPayee=original??index.originalIndex?.get(match.alias)??null;r.payeeMatch={kind:"fuzzy",alias:match.alias,score:match.score};
    }
    else{r.mfpPayee=proposedPayee(cleaned,candidates);r.originalMatchedPayee=original;}
   }
  }
  const mapped=hasMappedNotes(r,config);r.mfpNotes=importNotes(r.description,noteOverrides.has(r.id)?noteOverrides.get(r.id):r.notes,mapped);
 }
 return rows;
}
function historicalCategories(data,choices){
 const valid=new Set(choices.map(c=>c.id)),byPayee=new Map();
 for(const t of data.payeeHistory||[]){const id=String(t.category_id??"");if(!valid.has(id)||!t.date)continue;
  for(const name of new Set([norm(t.payee),norm(t.groupPayee)].filter(Boolean))){const list=byPayee.get(name)||[];list.push({date:String(t.date),id,sign:Math.sign(Number(t.amount)),txId:String(t.id)});byPayee.set(name,list);}
 }
 for(const list of byPayee.values())list.sort((a,b)=>b.date.localeCompare(a.date)||b.txId.localeCompare(a.txId));
 return byPayee;
}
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
// Legacy source-only mappings become category-only rules.
function mappingScope(x){const t=String(x?.sourceType||"");return t.startsWith("csv:")?t.split(":").slice(0,2).join(":"):t.startsWith("ofx:")?"ofx":"";}
function categoryMapping(m){return {...(m?.scope?{scope:String(m.scope)}:{}),account:String(m?.account??"").trim(),...(m?.payee!==undefined?{payee:String(m.payee??"").trim()}:{description:String(m?.description??"").trim()}),category:String(m?.category??m?.source??"").trim(),target:String(m?.target??"").trim()};}
function categoryMappingKey(m){const r=categoryMapping(m);return JSON.stringify([r.scope||"",norm(r.account),norm(r.payee??r.description),norm(r.category)]);}
function categoryMappingSpecificity(m){const r=categoryMapping(m);return [r.account,r.payee??r.description,r.category].filter(norm).length;}
function orderedCategoryMappings(mappings){return (mappings||[]).map(categoryMapping).filter(m=>m.target).sort((a,b)=>categoryMappingSpecificity(b)-categoryMappingSpecificity(a)||Number(b.payee!==undefined)-Number(a.payee!==undefined));}
function matchCategoryMapping(x,ordered){const scope=mappingScope(x),account=scope.startsWith("csv:")?String(x.account).split(" ["+scope.slice(4)+"] / ").slice(1).join(" ["+scope.slice(4)+"] / "):x.account;return ordered.find(m=>(m.scope||"")===scope&&(!norm(m.account)||norm(m.account)===norm(account))&&(!norm(m.category)||norm(m.category)===norm(x.category))&&(m.payee!==undefined?(!norm(m.payee)||norm(m.payee)===norm(x.mfpPayee)||norm(m.payee)===norm(x.originalMatchedPayee)):(!norm(m.description)||norm(m.description)===norm(x.description)||norm(m.description)===norm(x.mfpPayee))));}
function assignOrdinaryCategories(rows,accounts,choices,mappings,overrides=new Map(),history=new Map()){
 const byId=new Map(choices.map(c=>[c.id,c])),ordered=orderedCategoryMappings(mappings),accountById=new Map(accounts.map(a=>[String(a.id),a]));
 for(const x of rows){if(x.status!=="Ready"||isTransfer(x))continue;
  const manual=overrides.get(x.id),explicit=manual&&manual.accountId===String(x.accountId)&&manual.source===norm(x.category),historical=(history.get(norm(x.originalMatchedPayee))?.find(t=>t.date<=x.date&&t.sign===Math.sign(x.cents))||history.get(norm(x.mfpPayee??x.description))?.find(t=>t.date<=x.date&&t.sign===Math.sign(x.cents))),mapped=matchCategoryMapping(x,ordered),target=explicit?manual.categoryId:mapped?mapped.target:historical?.id;
  const category=byId.get(target);x.mappedUnassigned=target===UNASSIGNED_MAPPING;x.categoryId=category?.id??null;x.transferPreview=x.mappedUnassigned?"Unassigned":category?.label||"";
  const base=String(x.reason||"").split("; ").filter(n=>n&&n!=="Needs category");x.categorySource=explicit?"Manual":mapped?(x.sourceType?"Source mapping (":"Empower mapping (")+categoryMappingSpecificity(mapped)+" fields)":historical?"Payee history":"";if((category||x.mappedUnassigned)&&x.categorySource)base.push(x.categorySource+(x.mappedUnassigned?" — deliberately unassigned":""));
  const a=accountById.get(String(x.accountId));if(!category&&!x.mappedUnassigned&&(a?.onBudget??a?.on_budget))base.push("Needs category");
  x.reviewReason=x.fuzzyDuplicate||base.join("; ");
 }
 return rows;
}
function merchantTokens(s){
 const aliases={amzn:"amazon",mktp:"marketplace",mktpl:"marketplace",mkpl:"marketplace",wmt:"walmart",wm:"walmart",intl:"international",svcs:"services"};
 const ignored=new Set(["pos","debit","credit","purchase","payment","card","online","us","usa","inc","llc","ltd","corp","co","the"]);
 return String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/['’]/g,"").replace(/[^a-z0-9]+/g," ").trim().split(/\s+/).filter(t=>t&& !/\d/.test(t)&&!ignored.has(t)).map(t=>aliases[t]||t);
}
function jaroWinkler(a,b){
 if(a===b)return 1;
 if(!a.length||!b.length)return 0;
 const radius=Math.max(0,Math.floor(Math.max(a.length,b.length)/2)-1),am=Array(a.length).fill(false),bm=Array(b.length).fill(false);
 let n=0;for(let i=0;i<a.length;i++)for(let j=Math.max(0,i-radius);j<Math.min(b.length,i+radius+1);j++)if(!bm[j]&&a[i]===b[j]){am[i]=bm[j]=true;n++;break;}
 if(!n)return 0;
 const x=[...a].filter((_,i)=>am[i]),y=[...b].filter((_,i)=>bm[i]);let t=0;for(let i=0;i<n;i++)if(x[i]!==y[i])t++;
 const j=(n/a.length+n/b.length+(n-t/2)/n)/3;let p=0;while(p<4&&a[p]&&a[p]===b[p])p++;
 return j>.7?j+p*.1*(1-j):j;
}
function strongMerchantMatch(a,b){
 const x=merchantTokens(a),y=merchantTokens(b),s=x.join(""),t=y.join("");
 if(!s||!t)return false;
 if(s===t)return s.length>=4;
 const short=x.length<=y.length?x:y,long=short===x?y:x;
 const generic=new Set(["amazon","google","apple","paypal","square","stripe","visa","mastercard","discover","market","store","shop","food","restaurant","gas","fuel","services","bank"]);
 if(short.join("").length>=5&&short.every((v,i)=>long[i]===v)&&short.some(v=>v.length>=5&&!generic.has(v)))return true;
 return Math.min(s.length,t.length)>=6&&Math.min(s.length,t.length)/Math.max(s.length,t.length)>=.85&&jaroWinkler(s,t)>=.94;
}
function duplicateReferences(matches){
 return [...new Map(matches.map(t=>[String(t.id),{id:String(t.id),date:t.date,payee:String(t.payee??""),cents:Math.round(Number(t.amount)*100)}])).values()].sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
}
function markNearDuplicates(rows,byAmount,claimed,existingPayees){
 const found=new Map(),counts=new Map();
 for(const r of rows){
  if(r.status!=="Ready")continue;
  const candidates=(byAmount.get(JSON.stringify([r.accountId,r.cents]))||[]).filter(t=>{const d=Math.abs(Date.parse(r.date)-Date.parse(t.date))/86400000;return d>=1&&d<=3;});
  if(!candidates.length)continue;
  const payee=proposedPayee(r.description,existingPayees);
  const strong=candidates.filter(t=>!claimed.has(t.id)&&(strongMerchantMatch(r.description,t.payee)||strongMerchantMatch(payee,t.payee)));
  found.set(r.id,{candidates,strong});
  for(const t of strong)counts.set(t.id,(counts.get(t.id)||0)+1);
 }
 for(const r of rows){
  const match=found.get(r.id);if(!match)continue;
  const confirmed=match.candidates.length===1&&match.strong.length===1&&counts.get(match.strong[0].id)===1;
  r.duplicateMatches=duplicateReferences(match.candidates);r.fuzzyDuplicate=confirmed?"Duplicate":"Potential duplicate";r.reason=r.fuzzyDuplicate;r.reviewReason=r.fuzzyDuplicate;r.selected=false;
 }
}
function classify(raw,data){const c=data.config,accountMap=new Map(c.accounts.map(x=>[x.source,x])),accounts=new Map(data.accounts.map(x=>[String(x.id),x]));
 const ids=new Map(),exact=new Map(),near=new Map(),byAmount=new Map(),seen=new Set(),claimed=new Set();for(const t of data.tx){const cents=Math.round(Number(t.amount)*100),a=String(t.account);if(t.import_id)ids.set(t.import_id,t);const k=key(a,t.date,t.payee,cents);if(!exact.has(k))exact.set(k,[]);exact.get(k).push(t);const sk=shortKey(a,t.date,cents),ak=JSON.stringify([a,cents]);if(!near.has(sk))near.set(sk,[]);near.get(sk).push(t);if(!byAmount.has(ak))byAmount.set(ak,[]);byAmount.get(ak).push(t);}
 const mapped=raw.map(x=>{const r={...x,status:"Ready",reason:"",selected:true,target:"",categoryId:null};const done=(status,reason)=>Object.assign(r,{status,reason,selected:false});
 const m=accountMap.get(x.account),a=accounts.get(String(m?.target));if(a){r.accountId=String(a.id);r.target=a.name;}
 const sourceRule=sourceExclusion(x,c);if(sourceRule)return done("Excluded",ruleReason(sourceRule));
 if(!m)return done("Unmapped","Configure account");
 if(m.mode==="ignore"||m.mode==="balance")return x.sourceType?done("Unmapped","Choose an open destination account"):done("Excluded",m.mode==="ignore"?"Account ignored":"Balance only");
 if(!a||!["all","external"].includes(m.mode))return done("Unmapped","Choose an open destination account");
 if(!x.sourceType&&m.mode==="external"&&(/^(investment income|securities trades)$/i.test(x.category)||/\b(purchase into core account|redemption from core account|reinvestment)\b/i.test(x.description)))return done("Excluded","Internal investment activity");
 r.importId=x.externalId&&x.sourceType?"bank:v1:"+JSON.stringify([r.accountId,x.sourceType,x.externalId]):fingerprint(r.accountId,x.date,x.description,x.cents);const k=x.externalId&&x.sourceType?r.importId:key(r.accountId,x.date,x.description,x.cents);
 if(seen.has(k))return done("Duplicates","Duplicate");seen.add(k);
 if(ids.has(r.importId)){const match=ids.get(r.importId);claimed.add(match.id);r.duplicateMatches=duplicateReferences([match]);return done("Duplicates","Duplicate");}
 const candidates=exact.get(k)||[];if(candidates.length){const t=candidates.find(t=>!t.import_id&&!claimed.has(t.id));if(t){r.linkId=t.id;claimed.add(t.id);}for(const match of candidates)claimed.add(match.id);r.duplicateMatches=duplicateReferences(candidates);return done("Duplicates","Duplicate");}
 const same=near.get(shortKey(r.accountId,x.date,x.cents));if(same?.length){for(const t of same)claimed.add(t.id);r.duplicateMatches=duplicateReferences(same);return done("Duplicates","Duplicate");}
 if(!isTransfer(r)&&!r.categoryId&&(a.onBudget??a.on_budget))r.reason+=(r.reason?"; ":"")+"Needs category";
 return r;});markNearDuplicates(mapped,byAmount,claimed,payeeIndex(data.payees||[]));applyPayeeNotes(mapped,payeeIndex(data.payees||[],data.payeeGroups||[]),new Map(),new Map(),c);const choices=categoryChoices(data);applyCategoryOverrides(mapped,new Map(),new Map(),c.categoryMappings);assignOrdinaryCategories(mapped,data.accounts,choices,c.categoryMappings,new Map(),historicalCategories(data,choices));return mapped;}
function pairs(selected,enabled,manual=new Map()){const map=new Map();const t=selected.filter(x=>isTransfer(x)&&(enabled||manual.has(x.id)));const wanted=x=>manual.get(x.id)?.targetId;const matches=x=>t.filter(y=>x!==y&&x.accountId!==y.accountId&&x.date===y.date&&x.cents!==0&&x.cents===-y.cents&&(!wanted(x)||wanted(x)===String(y.accountId))&&(!wanted(y)||wanted(y)===String(x.accountId)));
 for(const x of t){const m=matches(x);if(m.length===1&&matches(m[0]).length===1)map.set(x.id,m[0]);}return map;}
function resolveTransferTargets(rows,selected,accounts,manual,enabled){
 const byId=new Map(accounts.map(a=>[String(a.id),a]));
 const valid=new Map();
 for(const x of rows){const mapped=x.mappedCategory?.target,explicit=manual.get(x.id),m=explicit&&explicit.sourceId===String(x.accountId)?explicit:mapped?.startsWith("transfer:")?{sourceId:String(x.accountId),targetId:mapped.slice(9),mapping:true}:null;
  if(m&&m.sourceId===String(x.accountId)&&m.targetId!==String(x.accountId)&&byId.has(m.targetId)&&isTransfer(x)&&x.status==="Ready")valid.set(x.id,m);}
 const pair=pairs(rows.filter(x=>selected.has(x.id)&&x.status==="Ready"),enabled,valid);
 for(const x of rows){
  x.transferTargetId=null;x.transferPreview="";x.transferPairId=null;x.transferTargetManual=false;x.reviewReason=x.reason;if(isTransfer(x))x.categoryId=null;
  if(x.status!=="Ready"||!isTransfer(x))continue;
  const other=pair.get(x.id),m=valid.get(x.id),id=m?.targetId??(x.mappedCategory?.target.startsWith("transfer:")?null:other?String(other.accountId):null),target=byId.get(id),source=byId.get(String(x.accountId));
  x.transferTargetId=target?String(target.id):null;x.transferPairId=other?.id??null;x.transferTargetManual=!!m&&!m.mapping;
  x.transferPreview=target?"Transfer : "+target.name+(other?" (paired)":""):"Choose target account";
  const notes=String(x.reason||"").split("; ").filter(n=>n&&n!=="Needs category");if(m?.mapping)notes.push("Empower mapping ("+categoryMappingSpecificity(x.mappedCategory)+" fields)");else if(m)notes.push("Manual");
  if(!target)notes.push("Needs transfer target — import for review");
  else if(!other)notes.push("Link existing counterpart or create transfer side");
  if(target&&source&&Boolean(source.onBudget??source.on_budget)!==Boolean(target.onBudget??target.on_budget))notes.push("Needs budget category — import for review");
  x.reviewReason=x.fuzzyDuplicate||notes.filter(Boolean).join("; ");
 }
 return rows;
}

function validateEmpowerPlan(core,raw,data,selection){
 if(!Array.isArray(raw)||!Array.isArray(selection)||!selection.length)throw Error("Select transactions to import.");
 const ids=new Set();
 for(const r of raw){
  if(!r||typeof r.id!=="string"||ids.has(r.id)||typeof r.account!=="string"||typeof r.description!=="string"||typeof r.category!=="string"||typeof r.tags!=="string"||(r.sourceType!==undefined&&(typeof r.sourceType!=="string"||!r.sourceType))||(r.externalId!==undefined&&typeof r.externalId!=="string")||(r.notes!==undefined&&typeof r.notes!=="string")||!Number.isSafeInteger(r.cents)||typeof r.date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(r.date))throw Error("Invalid Empower source row.");
  const date=new Date(r.date+"T00:00:00Z");
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==r.date)throw Error("Invalid Empower transaction date.");
  ids.add(r.id);
 }
 if(raw.some(r=>!r.sourceType)&&core.needsRuleReview(data.config))throw Error("Review obsolete exclusion rules before importing.");
 if(core.unmatchedAccounts(raw,data).length)throw Error("Resolve all account mappings before importing.");
 const existingPayeeIndex=payeeIndex(data.payees||[]),groupedIndex=payeeIndex(data.payees||[],data.payeeGroups||[]),fresh=core.classify(raw,data),byId=new Map(fresh.map(r=>[r.id,r])),accounts=new Map(data.accounts.map(a=>[String(a.id),a])),choices=core.categoryChoices(data),categories=new Set(choices.map(c=>c.id)),selected=new Set(),manualTargets=new Map(),manualCategories=new Map();
 for(const s of selection){
  const r=byId.get(s?.id);
  if(!r||selected.has(s.id)||r.status!=="Ready"||s.importId!==r.importId)throw Error("Preview changed; reprocess and review before importing.");
  selected.add(s.id);
  if(s.mfpPayee!==undefined){if(typeof s.mfpPayee!=="string")throw Error("Invalid imported payee.");const k=payeeKey(s.mfpPayee);if(k!==payeeKey(r.mfpPayee))r.originalMatchedPayee=null;r.mfpPayee=groupedIndex.canonicalGroups.has(k)?groupedIndex.get(k):(existingPayeeIndex.get(k)??s.mfpPayee.trim());}
  if(s.mfpNotes!==undefined){if(typeof s.mfpNotes!=="string")throw Error("Invalid imported notes.");r.mfpNotes=importNotes(r.description,s.mfpNotes,hasMappedNotes(r,data.config));}
  if(blankPayee(r.mfpPayee))throw Error("Import stopped: blank MFP Payee for transaction "+r.date+" ("+r.description+"). No transactions were imported.");
  if(s.transferMode===true||(s.transferMode===undefined&&core.isTransfer(r))){
   if(s.categoryId)throw Error("A transfer cannot also use an ordinary category in this build.");
   if(s.transferTargetId){const target=String(s.transferTargetId);if(!accounts.has(target)||target===String(r.accountId))throw Error("Invalid transfer destination.");manualTargets.set(r.id,{sourceId:String(r.accountId),targetId:target});}
  }else{
   const categoryId=String(s.categoryId||"");if(categoryId&&!categories.has(categoryId))throw Error("A category is no longer available; reprocess.");
   if(s.transferTargetId)throw Error("Invalid ordinary category selection.");manualCategories.set(r.id,{accountId:String(r.accountId),source:core.norm(r.category),categoryId});
  }
 }
 core.applyCategoryOverrides(fresh,manualTargets,manualCategories,data.config.categoryMappings);
 core.resolveTransferTargets(fresh,selected,data.accounts,manualTargets,data.config.matchTransfers);
 core.assignOrdinaryCategories(fresh,data.accounts,choices,data.config.categoryMappings,manualCategories,core.historicalCategories(data,choices));
 const selectedRows=fresh.filter(r=>selected.has(r.id)),claimedExisting=new Set(),claimedNew=new Set();
 // Every explicit destination must become a real reciprocal transfer, even if
 // the opposite posting was excluded, deduplicated, or not in this CSV.
 for(const r of selectedRows){
  if(!core.isTransfer(r))continue;
  const other=byId.get(r.transferPairId),a=accounts.get(String(r.accountId)),b=accounts.get(String(r.transferTargetId));
  if(!b){
   // Empower called it a transfer but the user has not selected a destination.
   r.pendingTransferLabel="Transfer (destination not selected)";
   r.importReviewNote="Empower import: choose the transfer destination during review.";
   r.transferTargetId=null;r.transferPairId=null;r.categoryId=null;continue;
  }
  if(r.cents===0)throw Error("Zero-amount transfer: "+r.description+". Choose a regular category or deselect it.");
  const cross=Boolean(a.onBudget??a.on_budget)!==Boolean(b.onBudget??b.on_budget);
  if(other){
   if(!selected.has(other.id)||other.transferPairId!==r.id||String(other.accountId)!==String(r.transferTargetId)||r.cents!==-other.cents)throw Error("Transfer pair changed; reprocess the preview.");
  }else{
   const candidates=selectedRows.filter(t=>t.id!==r.id&&String(t.accountId)===String(b.id)&&t.date===r.date&&t.cents===-r.cents);
   if(candidates.length)throw Error("The selected opposite posting for "+r.description+" ("+b.name+") has a conflicting category or ambiguous transfer match. Choose reciprocal transfer categories before importing.");
   const existing=(data.tx||[]).filter(t=>String(t.account)===String(b.id)&&t.date===r.date&&Math.round(Number(t.amount)*100)===-r.cents);
   if(existing.length>1)throw Error("Multiple existing counterparts for "+r.description+" in "+b.name+". Resolve the ambiguity before importing.");
   if(existing.length){
    const t=existing[0],id=String(t.id);
    if(t.target_account_id||t.transfer_transaction_id||t.is_split||t.is_split_counterpart||claimedExisting.has(id))throw Error("The existing counterpart for "+r.description+" in "+b.name+" is already linked, split or reserved. Review it before importing.");
    claimedExisting.add(id);r.existingTransferId=id;r.existingTransferCategoryId=t.category_id??null;
   }else{
    const k=JSON.stringify([String(b.id),r.date,-r.cents]);if(claimedNew.has(k))throw Error("Ambiguous generated counterpart in "+b.name+". Review the transfer selections.");claimedNew.add(k);r.createTransferCounterpart=true;
   }
  }
  if(cross&&(a.onBudget??a.on_budget))r.importReviewNote="Empower import: choose the budget category for this linked transfer to/from "+b.name+".";
  if(cross&&!(a.onBudget??a.on_budget)&&(r.createTransferCounterpart||(r.existingTransferId&&!r.existingTransferCategoryId)))r.counterpartReviewNote="Empower import: choose the budget category for this linked transfer to/from "+a.name+".";
 }
 return selectedRows;
}
 globalThis.MFPEmpowerPreviewCore=Object.freeze({normalize,similarity,importSimilarity,fuzzyPayee,exactPayee,UNASSIGNED_MAPPING,mappingScope,payeeKey,blankPayee,payeeIndex,proposedPayee,stripStoreNumber,hasMappedNotes,importNotes,applyPayeeNotes,csv,dateValue,centsValue,categorySelection,categoryMapping,categoryMappingKey,categoryMappingSpecificity,orderedCategoryMappings,matchCategoryMapping,applyCategoryOverrides,historicalCategories,validateEmpowerPlan,norm,key,fingerprint,shortKey,parse,legacyRule,hasRuleCondition,unmatchedAccounts,ruleMatches,sourceExclusion,needsRuleReview,ruleReason,isTransfer,categoryChoices,assignOrdinaryCategories,classify,pairs,resolveTransferTargets});
})();
