/* v268: device-local Empower CSV import, preview, configuration and journaled commit. */
(function(){
"use strict";
const SOURCE="Empower", api=()=>window.MFPInstalledDatabase;
const draftPrefix="mfp-empower-draft-v1:",draftMemory=new Map(),finishedDrafts=new Set();let flushActiveDraft=()=>{};
function readDraft(key){const cached=draftMemory.get(key);if(cached&&!finishedDrafts.has(cached.id))return cached;const text=localStorage.getItem(key);if(!text)return null;const draft=JSON.parse(text);if(draft?.version!==1||typeof draft.id!=="string"||!Array.isArray(draft.raw)||!draft.raw.length)throw Error("Saved import draft is invalid.");if(finishedDrafts.has(draft.id))return null;draftMemory.set(key,draft);return draft;}
function writeDraft(key,draft){if(finishedDrafts.has(draft.id))return;draftMemory.set(key,draft);localStorage.setItem(key,JSON.stringify(draft));}
function removeDraft(key,id){const current=readDraft(key);if(current&&current.id!==id)return false;const persisted=localStorage.getItem(key);if(persisted&&JSON.parse(persisted).id!==id)return false;finishedDrafts.add(id);draftMemory.delete(key);localStorage.removeItem(key);if(localStorage.getItem(key)!==null)throw Error("Draft storage deletion could not be verified.");return true;}
function completeDraft(key,id){finishedDrafts.add(id);const cached=draftMemory.get(key);if(cached?.id===id)draftMemory.delete(key);const persisted=localStorage.getItem(key);if(persisted&&JSON.parse(persisted).id===id)localStorage.removeItem(key);const remaining=localStorage.getItem(key);if(remaining&&JSON.parse(remaining).id===id)throw Error("Draft storage deletion could not be verified.");}
const {UNASSIGNED_MAPPING,mappingScope,blankPayee,payeeIndex,hasMappedNotes,importNotes,applyPayeeNotes,categorySelection,categoryMapping,categoryMappingKey,categoryMappingSpecificity,orderedCategoryMappings,applyCategoryOverrides,historicalCategories,norm,key,fingerprint,shortKey,parse,legacyRule,hasRuleCondition,unmatchedAccounts,ruleMatches,sourceExclusion,needsRuleReview,ruleReason,isTransfer,categoryChoices,assignOrdinaryCategories,classify,pairs,resolveTransferTargets}=globalThis.MFPEmpowerPreviewCore;
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
const button=(text,fn)=>{const b=el("button",text);b.type="button";b.onclick=fn;return b;};
function options(list,value,label="Choose option",gridNavigation=false){return window.MFPDropdown.create(list,value,{label,minWidth:320,gridNavigation});}
const field=(label,control)=>{const l=el("div");l.style.cssText="display:grid;gap:3px;min-width:0";control.setAttribute("aria-label",label);l.append(el("span",label),control);return l;};
function modal(title,wide=false){const d=el("dialog");d.className="mfp-import-dialog";d.style.cssText="width:min(94vw,780px);max-height:90dvh;overflow:auto;border:1px solid #91a8bd;border-radius:10px;padding:12px;box-sizing:border-box;color:#173852;background:white";if(wide){d.style.width="calc(100vw - 8px)";d.style.maxWidth="calc(100vw - 8px)";d.style.padding="6px";d.style.margin="auto";}d.append(el("h3",title));document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();return d;}
// This is deliberately a focused mapping dialog, not the full settings editor.
function resolveAccounts(raw,data,names,isCurrent=()=>true){return new Promise(resolve=>{
 const d=modal("Match Import Accounts");d.classList.add("mfp-account-match-dialog");
 const bank=raw.some(x=>x.sourceType);const note=el("p",bank?"Choose a destination account for every source account.":"These source accounts do not have a valid saved mapping. Choose a destination in your Accounts table for each, or explicitly skip the account.");
 const body=el("div");body.className="mfp-account-match-list";const status=el("p");status.setAttribute("role","status");let busy=false,finished=false;
 const counts=new Map();for(const x of raw)counts.set(x.account,(counts.get(x.account)||0)+1);
 const saved=new Map(data.config.accounts.map(x=>[x.source,x]));
 const destinations=[["","Choose destination account"],...window.MFPDropdown.accountItems(data.accounts),...(bank?[]:[["__mfp_ignore__","Ignore this account","Other Options"],["__mfp_balance__","Balance only — skip transactions","Other Options"]])];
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
  if(controls.some(x=>!x.select.value)){status.textContent=bank?"Choose a destination for every account.":"Choose a destination or skip option for every account.";return;}
  const changes=controls.map(({name,old,select})=>({source:name,target:select.value.startsWith("__mfp_")?"":select.value,mode:select.value==="__mfp_ignore__"?"ignore":select.value==="__mfp_balance__"?"balance":!bank&&old?.mode==="external"?"external":"all"}));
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

function categoryAutocomplete(choices,current,label,onChange,{placeholder="Unassigned",compact=false,required=false,gridNavigation=compact}={}){
 const wrap=el("div");wrap.className="mfp-import-category-autocomplete";const input=el("input");input.type="text";input.setAttribute("aria-label",label);input.placeholder=placeholder;input.spellcheck=false;wrap.append(input);
 const items=choices.filter(c=>c[0]).map(([id,name,group])=>({id:String(id),key:String(name),name:String(name),group:group||""}));
 let value=String(current||""),shown=items.find(c=>c.id===value)?.key||"";
 input.value=shown;input.title=shown;input.style.cssText=compact?"width:100%;max-width:100%;min-width:0;height:28px;font-size:12px;padding:1px 5px;box-sizing:border-box;text-overflow:ellipsis;border:1px solid #b9cbd8;border-radius:4px":"width:100%;max-width:100%;min-width:0;box-sizing:border-box";
 const search=q=>{const text=norm(q),words=text.split(" ").filter(Boolean);return items.filter(c=>!text||norm(c.key).includes(text)||norm(c.key.replace(/\s*[:→]\s*/g," ")).includes(text)||words.every(w=>norm(c.key).includes(w)));};
 function commit(id,picked=false){id=String(id||"");if(id===value&&!picked){input.value=shown;return;}const unchanged=id===value;value=id;shown=items.find(c=>c.id===id)?.key||"";input.value=shown;input.title=shown;if(required){input.style.color=value?"":"#a02828";input.style.fontWeight=value?"":"600";}onChange(id,{picked,unchanged});}
 window.TransactionEditor.attachAutocomplete(input,"import",[],()=>"",item=>commit(item.id,true),{search,floating:true,gridNavigation});
 input.addEventListener("focus",()=>input.select());
 input.addEventListener("blur",()=>{if(!input.isConnected)return;const typed=norm(input.value),matches=items.filter(c=>norm(c.key)===typed);if(!typed)commit("");else if(matches.length===1)commit(matches[0].id);else input.value=shown;});
 function paintCategory(id,displayText){
  value=String(id||"");shown=items.find(c=>c.id===value)?.key||String(displayText||"");input.value=shown;input.title=shown;input.style.color=value?"":"#a02828";input.style.fontWeight=value?"":"600";
 }
 if(compact){wrap._paintCategory=paintCategory;if(required&&!value){input.style.color="#a02828";input.style.fontWeight="600";}}
 return wrap;
}
function mappingChoices(accounts,categories,sourceId=null){
 return [...categories.map(c=>[c.id,c.label,c.group]),...window.MFPDropdown.accountItems(accounts.filter(a=>sourceId==null||String(a.id)!==String(sourceId))).map(([id,name,group])=>["transfer:"+id,"Transfer : "+name,group])];
}
// Category mapping sort changes only the visible row order, never rule precedence.
const mappingCollator=new Intl.Collator(undefined,{numeric:true,sensitivity:"base"});
function sortedMappingRows(rows,index,direction,readValue){
 return rows.map((row,order)=>({row,order,value:readValue(row,index)})).sort((a,b)=>direction*mappingCollator.compare(a.value,b.value)||a.order-b.order).map(x=>x.row);
}
function tableLayoutState(ids,defaults,saved,min){
 const seen=new Set(),out=[];
 for(const c of Array.isArray(saved)?saved:[]){if(!c||!ids.includes(c.id)||seen.has(c.id)||!Number.isFinite(c.width))continue;seen.add(c.id);out.push({id:c.id,width:Math.max(min(c.id),c.width)});}
 for(const id of ids)if(!seen.has(id))out.push({id,width:Math.max(min(id),defaults[id]||100)});
 return out;
}
function installSmallTableLayout(table,kind,ids){
 if(table._mfpLayout)return;
 const headers=[...table.tHead.rows[0].cells];if(headers.length!==ids.length)return;
 const key="mfp-small-grid-layout-v1:"+kind,min=id=>id==="action"?38:45;
 const defaults=Object.fromEntries(headers.map((h,i)=>[ids[i],Math.ceil(h.getBoundingClientRect().width)||120]));
 let saved;try{saved=JSON.parse(localStorage.getItem(key)||"null");}catch{}
 let state=tableLayoutState(ids,defaults,saved,min);
 let cols=table.querySelector("colgroup");if(!cols){cols=el("colgroup");table.prepend(cols);}
 for(const row of table.rows){if(row.cells.length!==ids.length)continue;[...row.cells].forEach((cell,i)=>{cell.dataset.mfpColumn=ids[i];});}
 table._mfpLayout=true;
 const parent=table.parentElement;if(parent){parent.style.overflowX="auto";parent.style.minWidth="0";}
 table.style.tableLayout="fixed";table.style.maxWidth="none";table.style.minWidth="0";
 function apply(){
  for(const row of table.rows){if(row.cells.length!==ids.length)continue;const cells=new Map([...row.cells].map(c=>[c.dataset.mfpColumn,c]));for(const c of state){const cell=cells.get(c.id);if(cell){if(row.cells[state.indexOf(c)]!==cell)row.insertBefore(cell,row.cells[state.indexOf(c)]||null);cell.style.width=c.width+"px";cell.style.maxWidth=c.width+"px";cell.style.boxSizing="border-box";cell.style.overflow="hidden";}}}
  cols.replaceChildren(...state.map(c=>{const col=el("col");col.style.width=c.width+"px";return col;}));
  table.style.width=state.reduce((n,c)=>n+c.width,0)+"px";
 }
 function save(){try{localStorage.setItem(key,JSON.stringify(state));}catch{}}
 function resize(id,delta){const c=state.find(c=>c.id===id);if(!c)return;c.width=Math.max(min(id),Math.round(c.width+delta));apply();save();}
 function move(id,target){const from=state.findIndex(c=>c.id===id),to=state.findIndex(c=>c.id===target);if(from<0||to<0||from===to)return;state.splice(to,0,state.splice(from,1)[0]);apply();save();}
 for(const h of headers){
  const id=h.dataset.mfpColumn;h.style.position="relative";h.style.paddingRight="14px";h.style.paddingLeft="14px";h.tabIndex=0;
  h.title="Ctrl+Left/Right: resize; Ctrl+Shift+Left/Right: reorder";
  const grip=el("span","⋮");grip.style.cssText="position:absolute;left:1px;top:0;bottom:0;display:flex;align-items:center;cursor:grab;touch-action:none;font-weight:bold";grip.setAttribute("aria-hidden","true");
  const edge=el("span");edge.style.cssText="position:absolute;right:0;top:0;bottom:0;width:9px;border-right:1px solid #91a8bd;cursor:col-resize;touch-action:none";edge.setAttribute("aria-hidden","true");
  h.append(grip,edge);
  for(const g of [grip,edge])g.addEventListener("click",e=>{e.preventDefault();e.stopPropagation();});
  edge.addEventListener("pointerdown",e=>{e.preventDefault();e.stopPropagation();edge.setPointerCapture(e.pointerId);let last=e.clientX;const drag=ev=>{const dx=ev.clientX-last;last=ev.clientX;const c=state.find(c=>c.id===id);c.width=Math.max(min(id),Math.round(c.width+dx));apply();};const end=()=>{edge.removeEventListener("pointermove",drag);edge.removeEventListener("lostpointercapture",end);save();};edge.addEventListener("pointermove",drag);edge.addEventListener("lostpointercapture",end);});
  grip.addEventListener("pointerdown",e=>{e.preventDefault();e.stopPropagation();grip.setPointerCapture(e.pointerId);const end=ev=>{grip.removeEventListener("pointerup",end);const target=document.elementFromPoint(ev.clientX,ev.clientY)?.closest("th[data-mfp-column]");if(target&&table.contains(target))move(id,target.dataset.mfpColumn);};grip.addEventListener("pointerup",end,{once:true});grip.addEventListener("pointercancel",()=>grip.removeEventListener("pointerup",end),{once:true});});
 }
 table.addEventListener("keydown",e=>{if(!e.ctrlKey||e.altKey||e.metaKey||e.isComposing||!["ArrowLeft","ArrowRight"].includes(e.key))return;const cell=e.target.closest("td[data-mfp-column],th[data-mfp-column]");if(!cell||!table.contains(cell))return;const id=cell.dataset.mfpColumn,dir=e.key==="ArrowLeft"?-1:1;e.preventDefault();e.stopImmediatePropagation();if(e.shiftKey){const i=state.findIndex(c=>c.id===id);if(state[i+dir])move(id,state[i+dir].id);}else resize(id,dir*12);},{capture:true});
 apply();
}
function sortableMappingHeaders(hr,tb,labels,state){
 const buttons=[];
 const readValue=(row,index)=>{const cell=row.cells[buttons[index]?.th.cellIndex??index],input=cell?.querySelector("input");return String(input?input.value:cell?.textContent??"").trim();};
 const apply=()=>{
  for(const [i,{th,b,label}] of buttons.entries()){
   const active=state.index===i;
   th.setAttribute("aria-sort",active?(state.direction===1?"ascending":"descending"):"none");
   b.textContent=label+(active?(state.direction===1?" ▲":" ▼"):"");
  }
  if(state.index==null)return;
  const rows=[...tb.rows],sorted=sortedMappingRows(rows,state.index,state.direction,readValue);
  for(const row of sorted)tb.append(row);
 };
 for(const [i,label] of labels.entries()){
  const th=el("th");th.scope="col";th.style.cssText="width:auto;white-space:nowrap";
  const b=button(label,()=>{state.direction=state.index===i?-state.direction:1;state.index=i;apply();});
  b.style.cssText="font:inherit;font-weight:inherit;color:inherit;background:transparent;border:0;box-shadow:none;margin:0;padding:0;text-align:left;white-space:nowrap;min-height:0;cursor:pointer";
  b.title="Sort by "+label+"; click again to reverse";th.append(b);hr.append(th);buttons.push({th,b,label});
 }
 const action=el("th");action.scope="col";hr.append(action);return apply;
}
function mappingInputValue(rule,k){return k==="payee"?rule.payee??rule.description??"":rule[k]??"";}
function updateMappingInput(rule,k,value){rule[k]=value;if(k==="payee")delete rule.description;}
function describeLegacyPayee(input,rule,k){if(k==="payee"&&rule.payee===undefined&&rule.description){input.title="Legacy description rule. Edit to match the MFP Payee instead.";}}
function editCategoryMapping(initial,choices,onSave,sourceFields=[["account","Empower Account"],["payee","MFP Payee"],["category","Empower Category"]]){
 const d=modal("Remember Category Mapping"),rule=categoryMapping(initial),fields=el("div");if(!rule.target)rule.target=UNASSIGNED_MAPPING;fields.className="mfp-rule-fields";
 for(const [k,label] of sourceFields){const input=el("input");input.type="text";input.value=mappingInputValue(rule,k);input.placeholder="Any";describeLegacyPayee(input,rule,k);input.oninput=()=>{updateMappingInput(rule,k,input.value);};fields.append(field(label,input));}
 const categoryControl=categoryAutocomplete([[UNASSIGNED_MAPPING,"Unassigned",""],...choices],rule.target,"MFP Category",id=>{rule.target=id||UNASSIGNED_MAPPING;});fields.append(field("MFP Category",categoryControl));
 const error=el("p");error.setAttribute("role","status");const actions=el("div");actions.className="mfp-import-dialog-actions";let busy=false;
 const cancel=button("Cancel",()=>d.close());cancel.className="editor-secondary";
 const save=button("Save Mapping",async()=>{if(busy)return;const m=categoryMapping(rule);if(!m.target){error.textContent="Choose an MFP category.";return;}if(!categoryMappingSpecificity(m)&&!confirm("All source fields are blank. Use this category as the default for every otherwise unmatched transaction?"))return;
  try{busy=true;save.disabled=cancel.disabled=true;await onSave(m);d.close();}catch(e){error.textContent=e.message;}finally{busy=false;save.disabled=cancel.disabled=false;}
 });save.className="editor-primary";d.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
 actions.append(cancel,save);d.append(el("p","Clear any condition to match any value. MFP Payee is the adjusted payee, without the original bank reference. Rules with more populated fields take priority. Unassigned is a saved match, not an exclusion."),fields,error,actions);const categoryInput=categoryControl.querySelector("input");categoryInput.focus({preventScroll:true});categoryInput.select();return d;
}

// Common configuration grid. AG Grid sorts only its display rows; rule arrays retain precedence.
function configGrid(body,kind,rows,columns,events={}){
 const host=el("div");host.className="ag-theme-quartz mfp-config-grid";body.append(host);
 const key="mfp-config-ag-layout:"+kind;
 const previous=(()=>{try{return JSON.parse(localStorage.getItem(key)||"null");}catch{return null;}})();
 const grid=window.MFPGridResize.createGrid(host,{theme:"legacy",rowData:rows,columnDefs:columns,defaultColDef:{resizable:true,sortable:true,minWidth:55,suppressKeyboardEvent:p=>{
  const e=p.event;if(e.isComposing||e.ctrlKey||e.metaKey||e.altKey)return false;
  const cell=e.target.closest?.(".ag-cell");if(!cell)return false;
  const control=cell.querySelector("input:not([type=hidden]),button:not(:disabled),select");
  if(e.target!==cell&&e.target.matches?.("input,button,select")&&e.target.getAttribute("aria-expanded")==="true")return true;
  if(e.key==="Enter"&&e.target===cell&&control){e.preventDefault();control.focus();if(control.matches("button"))control.click();else control.select?.();return true;}
  if(e.target!==cell&&e.target.matches?.("input,button,select")&&["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Tab"].includes(e.key)){if(e.key==="Tab")return false;return false;}
  return false;
 }},headerHeight:29,rowHeight:36,suppressCellFocus:false,animateRows:false,getRowId:p=>String(p.data._id),onColumnMoved:e=>{if(e.finished!==false)persist();},onColumnResized:e=>{if(e.finished)persist();},...events});
 function persist(){if(!grid||grid.isDestroyed?.())return;try{localStorage.setItem(key,JSON.stringify(grid.getColumnState().map(({colId,width})=>({colId,width}))));}catch{}}
 if(Array.isArray(previous))grid.applyColumnState({state:previous,applyOrder:true});
 const observer=new MutationObserver(()=>{if(!host.isConnected){observer.disconnect();if(!grid.isDestroyed?.())grid.destroy();}});observer.observe(body.closest("dialog")||body,{childList:true,subtree:true});const dialog=body.closest("dialog");dialog?.addEventListener("close",()=>{observer.disconnect();if(!grid.isDestroyed?.())grid.destroy();},{once:true});
 return grid;
}
function configFieldColumn(key,label,onChange){
 return {colId:key,headerName:label,width:155,valueGetter:p=>mappingInputValue(p.data.rule,key),cellRenderer:p=>{const rule=p.data.rule,input=el("input");input.type="text";input.value=mappingInputValue(rule,key);input.placeholder="Any";describeLegacyPayee(input,rule,key);input.setAttribute("aria-label",label);input.style.cssText="width:100%;min-width:0;box-sizing:border-box";input.oninput=()=>{updateMappingInput(rule,key,input.value);input.title="";onChange();};return input;}};
}
function configCategoryColumn(choices,onChange){
 return {colId:"target",headerName:"MFP Category",width:220,valueGetter:p=>choices.find(x=>x[0]===p.data.rule.target)?.[1]||p.data.rule.target||"",cellRenderer:p=>{const rule=p.data.rule,target=rule.target,list=target&&!choices.some(x=>x[0]===target)?[...choices,[target,"Unavailable category — choose another"]]:choices;return categoryAutocomplete(list,target,"MFP Category",id=>{rule.target=id;onChange();},{placeholder:"No mapping",gridNavigation:true});}};
}
function configRemoveColumn(remove){return {colId:"action",headerName:"",width:44,minWidth:44,maxWidth:44,sortable:false,resizable:false,cellRenderer:p=>{const b=button("×",()=>remove(p.data.rule));b.className="editor-secondary";b.title="Remove mapping";b.setAttribute("aria-label","Remove mapping");return b;}};}
function focusConfigRow(grid,id){const node=grid.getRowNode(String(id)),col=grid.getAllDisplayedColumns()[0];if(node&&col){grid.ensureIndexVisible(node.rowIndex);grid.setFocusedCell(node.rowIndex,col);requestAnimationFrame(()=>document.activeElement?.closest(".ag-cell")?.querySelector("input")?.focus());}}

function configUI(raw=[],onSave=()=>{}){return api().readImportConfiguration().then(data=>{
 const d=modal("Transaction Import Configuration",true),c=structuredClone(data.config);d.classList.add("mfp-import-config");
 let busy=false,activeTab="accounts",selectedRule=null;const categorySort={index:null,direction:1};const otherMappings=(c.categoryMappings||[]).map(categoryMapping).filter(m=>m.scope);c.categoryMappings=(c.categoryMappings||[]).map(categoryMapping).filter(m=>!m.scope);
 // Compare actual editable configuration, not generated empty suggestion rows.
 function configSnapshot(config){return JSON.stringify({...config,accounts:config.accounts.filter(a=>a.target||a.mode!=="all"),categoryMappings:config.categoryMappings.map(categoryMapping).filter(m=>m.target)});}
 const original=configSnapshot(c);
 function requestClose(){
  if(busy)return false;
  const focused=document.activeElement;
  // Commit any typed, exact autocomplete value before testing for changes.
  if(d.contains(focused)&&focused.matches("input[role=combobox]"))focused.blur();
  if(configSnapshot(c)!==original){window.MFPAbandonSave({onAbandon:()=>d.close(),onSave:()=>save.click()});return false;}
  d.close();return true;
 }
 d.addEventListener("cancel",e=>{e.preventDefault();e.stopPropagation();requestClose();});
 d._mfpRequestClose=requestClose;
 const status=el("p");status.setAttribute("role","status");const body=el("div");body.className="mfp-config-body";
 // Navigate editable table cells rather than reopening closed dropdowns.
 body.addEventListener("keydown",e=>{
  if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
  const target=e.target,cell=target.closest(".mfp-mapping-table td"),row=cell?.parentElement;
  if(!cell||!row||target.getAttribute("aria-expanded")==="true")return;
  const editable=td=>[...td.querySelectorAll("input:not([type=hidden]),select,button.mfp-shared-dropdown")].find(x=>!x.disabled&&x.getClientRects().length);
  const cells=[...row.cells],index=cells.indexOf(cell),rows=[...row.parentElement.rows],ri=rows.indexOf(row);
  let next;
  if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
   const delta=e.key==="ArrowLeft"?-1:1;
   for(let j=index+delta;j>=0&&j<cells.length;j+=delta){next=editable(cells[j]);if(next)break;}
  }else{
   const delta=e.key==="ArrowUp"?-1:1;
   for(let j=ri+delta;j>=0&&j<rows.length;j+=delta){const td=rows[j].cells[index];if(td&&(next=editable(td)))break;}
  }
  if(next){e.preventDefault();e.stopPropagation();next.focus();next.scrollIntoView({block:"nearest",inline:"nearest"});}
 });
 const accountNames=[...new Set([...c.accounts.filter(x=>!isBankAccountKey(x.source)).map(x=>x.source),...raw.filter(x=>!sourceExclusion(x,c)).map(x=>x.account)])].sort((a,b)=>a.localeCompare(b));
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
  const rows=accountNames.map(name=>{let a=c.accounts.find(x=>x.source===name);if(!a){a={source:name,target:"",mode:"all"};c.accounts.push(a);}return {_id:name,name,a};});
  configGrid(body,"empower-accounts",rows,[{field:"name",headerName:"Empower account",width:190},{colId:"target",headerName:"Database account",width:230,valueGetter:p=>accountsById.get(String(p.data.a.target))?.name||p.data.a.mode,cellRenderer:p=>{const {a,name}=p.data,target=String(a.target??""),missing=target&&!accountsById.has(target),destinations=[["","Select account"],...accountItems,...(missing?[[target,"Unavailable account ("+target+")"]]:[]),["__mfp_ignore__","Ignore account","Other Options"],["__mfp_balance__","Balance only","Other Options"]],value=a.mode==="ignore"?"__mfp_ignore__":a.mode==="balance"?"__mfp_balance__":target,dest=options(destinations,value,"Database account for "+name,true);dest.onchange=()=>{if(dest.value==="__mfp_ignore__"||dest.value==="__mfp_balance__")a.mode=dest.value==="__mfp_ignore__"?"ignore":"balance";else{a.target=dest.value;if(a.mode!=="external")a.mode="all";}};return dest;}}]);
  const row=el("div");row.className="mfp-config-add-account";const source=el("input");source.placeholder="Exact Empower account name";source.setAttribute("aria-label","Empower account name");const add=button("Add",()=>{const n=source.value.trim();if(n&&!accountNames.includes(n)){accountNames.push(n);accountNames.sort((a,b)=>a.localeCompare(b));draw();}});add.className="editor-secondary";row.append(source,add);body.append(row);
  const match=el("input");match.type="checkbox";match.checked=c.matchTransfers;match.onchange=()=>c.matchTransfers=match.checked;
  const matchLabel=el("label");matchLabel.className="mfp-config-check";matchLabel.append(match,el("span","Match unambiguous same-date opposite transfers"));body.append(matchLabel);
 }
 function drawCategories(){
  const existing=new Set(c.categoryMappings.map(categoryMappingKey));
  for(const x of raw){if(!norm(x.category)||sourceExclusion(x,c))continue;const m=categoryMapping({category:x.category});const k=categoryMappingKey(m);if(!existing.has(k)){existing.add(k);c.categoryMappings.push(m);}}
  const toolbar=el("div");toolbar.className="mfp-rule-table-toolbar";let grid;
  const add=button("+ Add Mapping",()=>{const m=categoryMapping({payee:"",target:UNASSIGNED_MAPPING});c.categoryMappings.unshift(m);draw();});add.className="editor-primary";toolbar.append(add);body.append(toolbar);
  const choices=[[UNASSIGNED_MAPPING,"Unassigned",""],...mappingChoices(data.accounts,categoryItems)];
  grid=configGrid(body,"empower-categories",c.categoryMappings.map((rule,i)=>({_id:i,rule})),[...["account","payee","category"].map((k,i)=>configFieldColumn(k,["Empower Account","MFP Payee","Empower Category"][i],()=>{})),configCategoryColumn(choices,()=>{}),configRemoveColumn(m=>{c.categoryMappings=c.categoryMappings.filter(x=>x!==m);draw();})]);
  const note=el("small","Blank conditions match anything. More specific rules win; ties use saved rule order. Unassigned is a deliberate match.");body.append(note);
 }
 function editRule(index){editExclusionRule(index==null?{}:c.rules[index],index!=null,rule=>{if(index==null)c.rules.push(rule);else c.rules[index]=rule;selectedRule=rule;draw();});}
 function drawRules(){
  const external=c.accounts.filter(a=>!isBankAccountKey(a.source)&&a.mode==="external");
  if(!c.rules.includes(selectedRule)&&!external.includes(selectedRule))selectedRule=null;
  const header=el("div");header.className="mfp-rule-table-toolbar";
  const add=button("+ Add Rule",()=>editRule(null));add.className="editor-primary";
  const edit=button("Edit",()=>{const i=c.rules.indexOf(selectedRule);if(i>=0)editRule(i);});edit.className="editor-secondary";
  const remove=button("Remove",()=>{if(!selectedRule)return;const i=c.rules.indexOf(selectedRule);if(i>=0)c.rules.splice(i,1);else if(external.includes(selectedRule))selectedRule.mode="all";selectedRule=null;draw();});remove.className="editor-secondary";
  header.append(add,edit,remove);body.append(header);
  const entries=[...c.rules.map((rule,i)=>({_id:"rule:"+i,rule,account:rule.account,description:rule.description,category:rule.category,tags:rule.tags,obsolete:legacyRule(rule)||!hasRuleCondition(rule)})),...external.map((rule,i)=>({_id:"external:"+i,rule,account:rule.source,description:"Internal investment activity (existing setting)",category:"",tags:""}))];
  const refresh=()=>{edit.disabled=!c.rules.includes(selectedRule);remove.disabled=!selectedRule;};
  configGrid(body,"empower-exclusions",entries,[{field:"account",headerName:"Account",width:150},{field:"description",headerName:"Description",width:190},{field:"category",headerName:"Category",width:140},{field:"tags",headerName:"Tags",width:100}],{getRowStyle:p=>p.data.obsolete?{backgroundColor:"#fff4d9"}:p.data.rule===selectedRule?{backgroundColor:"#dcecff"}:undefined,onCellClicked:p=>{selectedRule=p.data.rule;refresh();p.api.redrawRows();},onCellFocused:p=>{const r=p.api.getDisplayedRowAtIndex(p.rowIndex)?.data;if(r){selectedRule=r.rule;refresh();}},onCellDoubleClicked:p=>{selectedRule=p.data.rule;edit.click();},onCellKeyDown:p=>{if(p.event.key==="Enter"){p.event.preventDefault();selectedRule=p.data.rule;edit.click();}else if(p.event.key==="Delete"){p.event.preventDefault();selectedRule=p.data.rule;remove.click();}}});refresh();
  if(needsRuleReview(c)){const warning=el("p","Highlighted obsolete rules are inactive. Edit or remove them before importing.");warning.className="mfp-legacy-rule-note";body.append(warning);}
  body.append(el("p","Blank cells match any value. Rules use original CSV data before account matching. Categories and tags are not imported."));
 }

 draw();
 const save=button("Save Configuration",async()=>{
  if(busy)return;
  if(c.rules.some(r=>!legacyRule(r)&&!hasRuleCondition(r))){switchTab("rules");status.textContent="Each exclusion rule needs at least one condition.";return;}
  const mappings=c.categoryMappings.map(categoryMapping).filter(m=>m.target),keys=new Set();
  for(const m of mappings){const k=categoryMappingKey(m);if(keys.has(k)){switchTab("categories");status.textContent="Duplicate category mapping conditions. Keep one destination for each account, description and category combination.";return;}keys.add(k);}
  c.categoryMappings=mappings;
  // Unresolved accounts are prompted for only if their rows survive the exclusions.
  try{busy=true;save.disabled=cancel.disabled=true;await api().saveImportConfiguration({...c,categoryMappings:[...c.categoryMappings,...otherMappings]},data._occ);d.close();await onSave();}
  catch(e){status.textContent=e.code==="MFP_OCC"?"Configuration changed elsewhere. Your edits are still here; copy or review them before reopening. "+e.message:e.message;}finally{busy=false;save.disabled=cancel.disabled=false;}
 });save.className="editor-primary";
 const cancel=button("Cancel",requestClose);cancel.className="editor-secondary";
 const actions=el("div");actions.className="mfp-import-dialog-actions";actions.append(cancel,save);d.append(actions);
 d.addEventListener("keydown",e=>{if(e.defaultPrevented||e.isComposing||e.repeat)return;if(e.key==="Escape"){e.preventDefault();e.stopPropagation();requestClose();}else if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();e.stopPropagation();save.click();}});
 }).catch(e=>alert(e.message));}
function settings(host){if(!host||host.querySelector("#empower-import-settings"))return;const s=el("section");s.id="empower-import-settings";s.className="panel";const configure=button("Configure Empower Import",()=>configUI());configure.className="mfp-settings-action";const custom=button("Manage Custom CSV Formats",()=>manageCSVFormats());custom.className="mfp-settings-action";s.append(el("h3","Transaction Import Configuration"),configure,custom);host.append(s);}

const readers=()=>window.MFPTransactionReaders;
const isBankAccountKey=s=>/^QFX \/ | \[[0-9a-f-]{36}\] \/ /i.test(String(s));
function showSourceAccount(rows,formats){
 return rows.some(row=>{const scope=mappingScope(row);if(!scope.startsWith("csv:"))return true;const format=formats.find(f=>"csv:"+f.id===scope);return format?!!format.columns?.account:row.sourceType!==scope;});
}
const formatPrefix=f=>f.name+" ["+f.id+"] / ";
const csvAccount=(x,f)=>String(x.account).slice(formatPrefix(f).length);
function sourceFieldsFor(format,scope){return scope.startsWith("csv:")?[...(format?.columns.account?[["account","CSV Account"]]:[]),["payee","MFP Payee"],...(format?.columns.category?[["category","CSV Category"]]:[])]:scope==="ofx"?[["account","OFX Account"],["payee","MFP Payee"],["category","Source Category"]]:[["account","Empower Account"],["payee","MFP Payee"],["category","Empower Category"]];}
function csvFormatFields(headers,formats,existing=null,accounts=[],onChange=()=>{}){
  const name=el("input");name.value=existing?.name||"";
  const select=(items,value,label)=>options(items,items.some(([v])=>v===value)?value:items[0][0],label);
  const old=existing?.columns||{},guess=(names)=>headers.find(h=>names.includes(norm(h)))||"";
  const cols={};const make=(k,label,suggest="")=>{const s=select([["","Not provided"],...headers.map(h=>[h,h])],old[k]??suggest,label);cols[k]=s;return field(label,s);};
  const amount=select([["signed","Single amount — expenses negative"],["reverse","Single amount — expenses positive"],["separate","Separate debit and credit"]],existing?.amountMode||(guess(["debit","debit amount"])&&guess(["credit","credit amount"])?"separate":"signed"),"Amount format");
  const df=select([["auto","Automatic (US or ISO)"],["us","MM/DD/YYYY"],["iso","YYYY-MM-DD"],["eu","DD/MM/YYYY"]],existing?.dateFormat||"auto","Date format");
  const date=make("date","Transaction date *",guess(["transaction date","trans. date","date","posted date"]));
  const payee=make("payee","Payee *",guess(["description","payee","merchant","name"]));
  const cat=make("category","Category",guess(["category"])),id=make("externalId","Transaction ID",guess(["transaction id","fitid"])),notes=make("notes","Notes",guess(["notes","memo"]));
  const acct=make("account","Account column",guess(["account","account name","account number"]));
  const destination=options([["","Choose account"],...window.MFPDropdown.accountItems(accounts)],accounts.some(a=>String(a.id)===existing?.lastAccount)?existing.lastAccount:"","Destination account");
  const destinationField=field("Destination account * (when account column is not provided)",destination);
  const updateDestination=()=>{destinationField.hidden=!!cols.account.value;destinationField.style.display=destinationField.hidden?"none":"grid";};cols.account.onchange=updateDestination;updateDestination();
  const single=make("amount","Amount *",guess(["amount"])),debit=make("debit","Debit *",guess(["debit","debit amount"])),credit=make("credit","Credit *",guess(["credit","credit amount"]));
  const change=()=>{single.hidden=amount.value==="separate";debit.hidden=credit.hidden=amount.value!=="separate";for(const f of [single,debit,credit])f.style.display=f.hidden?"none":"grid";};amount.onchange=change;change();
  function read(){const n=name.value.trim();if(!n||formats.some(f=>f.id!==existing?.id&&norm(f.name)===norm(n))||["empower","qfx / ofx","other bank csv"].includes(norm(n)))throw Error("Enter a unique source name.");
    const f={id:existing?.id||crypto.randomUUID(),name:n,amountMode:amount.value,dateFormat:df.value,columns:Object.fromEntries(Object.entries(cols).map(([k,s])=>[k,s.value])),headers:[...headers],lastAccount:cols.account.value?"":destination.value};
    if(!f.columns.account&&!accounts.some(a=>String(a.id)===f.lastAccount))throw Error("Choose a destination account when the CSV has no account column.");
    readers().validFormat(f);return f;
  }
  const fields=el("div");fields.className="mfp-csv-fields";fields.append(field("Import source name",name),date,payee,cat,id,notes,field("Date format",df),field("Amount format",amount),single,debit,credit,acct,destinationField);fields.addEventListener("change",onChange);fields.addEventListener("input",onChange);return {fields,read,hasAccount:()=>!!cols.account.value};
}
function csvFormatDialog(text,formats,existing=null,accounts=[]){return new Promise(resolve=>{const headers=Array.isArray(text)?text:readers().table(text).headers,d=modal("Custom CSV Import Configuration",true),form=csvFormatFields(headers,formats,existing,accounts),error=el("p"),save=button("Save Configuration",()=>{try{resolve(form.read());d.close();}catch(e){error.textContent=e.message;}});save.className="editor-primary";const actions=el("div");actions.className="mfp-import-dialog-actions";actions.append(button("Cancel",()=>d.close()),save);d.classList.add("mfp-csv-config");d.append(form.fields,error,actions);d.addEventListener("close",()=>resolve(null),{once:true});});
}

async function manageCSVFormats(){
 try{
  const initial=await api().readImportConfiguration(),formats=initial.config.customFormats||[],d=modal("Manage Custom CSV Formats"),body=el("div"),status=el("p"),actions=el("div"),close=button("Close",()=>d.close());
  let busy=false;status.setAttribute("role","status");actions.className="mfp-import-dialog-actions";actions.style.cssText="display:flex;justify-content:flex-end;margin-top:12px";close.className="editor-secondary";actions.append(close);d.append(body,status,actions);
  function iconButton(label,svg,action){
   const b=button("",action);b.title=label;b.setAttribute("aria-label",label);b.className="editor-secondary";b.style.cssText="display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;min-width:34px;min-height:34px;padding:0;flex:0 0 34px;color:#173852";b.innerHTML='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+svg+'</svg>';return b;
  }
  function setBusy(value){busy=value;close.disabled=value;for(const b of body.querySelectorAll("button"))b.disabled=value;}
  d.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
  async function editFormat(format,headers){if(busy)return;setBusy(true);try{status.textContent="";const saved=await bankConfigUI([],"",null,{formatId:format.id,expectedFormat:format,headers:Array.isArray(headers)?headers:readers().table(headers).headers});if(saved){const current=await api().readImportConfiguration();formats.splice(0,formats.length,...(current.config.customFormats||[]));render();status.textContent="Saved.";}}catch(e){status.textContent=e.message;}finally{setBusy(false);}}
  function render(){body.replaceChildren();if(!formats.length)body.append(el("p","No custom CSV formats saved."));
   for(const format of formats){
    const line=el("div");line.style.cssText="display:flex;gap:6px;align-items:center;min-width:0;margin:6px 0;padding:4px 0;border-bottom:1px solid #d9e2ea";
    const input=el("input");input.type="file";input.accept=".csv,text/csv,text/plain";input.hidden=true;input.onchange=async()=>{try{const file=input.files?.[0];if(file)await editFormat(format,await file.text());}catch(e){status.textContent=e.message;}finally{input.value="";}};
    const remove=iconButton("Delete "+format.name,'<path d="M3 6h18M8 6V4h8v2M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',async()=>{if(busy||!confirm("Delete the saved format "+format.name+"? Existing transactions will not be changed."))return;setBusy(true);try{await persist(format,null);}catch(e){status.textContent=e.message;}finally{setBusy(false);}});
    const edit=iconButton("Edit "+format.name,'<path d="m14 5 5 5M4 20l5-1 12-12a2.1 2.1 0 0 0-5-5L4 14z"/>',()=>{if(busy)return;const headers=format.headers;if(Array.isArray(headers)&&headers.length)void editFormat(format,headers);else input.click();});
    const name=el("strong",format.name);name.style.cssText="min-width:0;overflow-wrap:anywhere";line.append(remove,edit,name,input);body.append(line);
   }
  }
  async function persist(old,updated){
   const current=await api().readImportConfiguration(),list=current.config.customFormats||[],stored=list.find(x=>x.id===old.id);
   if(JSON.stringify(stored)!==JSON.stringify(old))throw Error("Format changed; close and reopen this screen.");
   const next=updated?list.map(x=>x.id===old.id?updated:x):list.filter(x=>x.id!==old.id);
   const mappings=new Map(current.config.accounts.map(x=>[x.source,x]));
   if(updated&&updated.name!==old.name){const prefix=old.name+" ["+old.id+"] / ",replacement=updated.name+" ["+old.id+"] / ";for(const m of current.config.accounts)if(m.source.startsWith(prefix)){const source=replacement+m.source.slice(prefix.length);mappings.set(source,{...m,source});}}
   await api().saveImportConfiguration({...current.config,customFormats:next,accounts:[...mappings.values()]},current._occ);formats.splice(0,formats.length,...next);render();status.textContent="Saved.";
  }
  render();
 }catch(e){alert(e.message);}
}


async function bankConfigUI(raw,text,onSave,settings=null){
 try{
  const data=await api().readImportConfiguration(),c=structuredClone(data.config),scope=settings?"csv:"+settings.formatId:mappingScope(raw[0]),isCSV=scope.startsWith("csv:"),originalFormat=isCSV?c.customFormats.find(f=>"csv:"+f.id===scope):null;
  if(isCSV&&!originalFormat)throw Error(settings?"Saved CSV format is no longer available.":"Saved CSV format is unavailable. Discard this draft and select the file again.");
  if(settings&&JSON.stringify(originalFormat)!==JSON.stringify(settings.expectedFormat))throw Error("Format changed; close and reopen this screen.");
  const d=modal((originalFormat?.name||"QFX / OFX")+" — Configuration",true);d.classList.add("mfp-import-config","mfp-csv-config");
  let saved=false;const completion=settings?new Promise(resolve=>d.addEventListener("close",()=>resolve(saved),{once:true})):null;
  const tabs=el("div"),body=el("div"),status=el("p"),formatPanel=el("div");tabs.className="mfp-config-tabs";tabs.setAttribute("role","tablist");body.className="mfp-config-body";status.setAttribute("role","status");
  let tab=isCSV?"format":"accounts",form=null,busy=false,dirty=false,workingFormat=originalFormat,workingRows=raw,sourceText=text||"",rules=c.categoryMappings.map(categoryMapping).filter(m=>(m.scope||"")===scope),accountMap=new Map(c.accounts.map(m=>[m.source,{...m}]));const categorySort={index:null,direction:1};
  const accountChoices=[["","Choose destination account"],...window.MFPDropdown.accountItems(data.accounts)],categoryItems=[[UNASSIGNED_MAPPING,"Unassigned",""],...mappingChoices(data.accounts,categoryChoices(data))];
  const fmtTab=button("CSV Format",()=>switchTab("format")),acctTab=button("Account Matching",()=>switchTab("accounts")),catTab=button("Category Matching",()=>switchTab("categories"));
  const tabItems=[...(isCSV?[["format",fmtTab]]:[]),["accounts",acctTab],["categories",catTab]];
  for(const [,b] of tabItems){b.setAttribute("role","tab");tabs.append(b);}
  function mark(){dirty=true;acctTab.hidden=isCSV&&!form?.hasAccount();acctTab.style.display=acctTab.hidden?"none":"";}
  function accountNames(){const prefix=workingFormat?formatPrefix(workingFormat):"QFX / ";return [...new Set([...accountMap.keys()].filter(k=>k.startsWith(prefix)).concat(workingRows.map(r=>r.account)))].sort((a,b)=>a.localeCompare(b));}
  function syncFormat(){
   if(!isCSV)return;
   const next=form.read(),changed=JSON.stringify(next)!==JSON.stringify(originalFormat);
   if(changed&&!sourceText&&!settings)throw Error("Discard this older import draft and choose the CSV again before changing its format.");
   const destination=next.columns.account?null:data.accounts.find(a=>String(a.id)===next.lastAccount);
   // Settings edits use the saved column headers and rules, not a live import.
   // Reparse only when there is a transaction file in the current draft.
   const rows=settings?[]:changed?readers().custom(sourceText,next,destination):raw;
   if(next.name!==workingFormat.name){const from=formatPrefix(workingFormat),to=formatPrefix(next);for(const [key,m] of [...accountMap])if(key.startsWith(from)){const newKey=to+key.slice(from.length);accountMap.set(newKey,{...m,source:newKey});accountMap.delete(key);}}
   if(!settings&&changed&&destination)for(const r of rows)accountMap.set(r.account,{source:r.account,target:String(destination.id),mode:"all"});
   workingRows=rows;workingFormat=next;
  }
  if(isCSV){
   form=csvFormatFields(settings?.headers??originalFormat.headers,c.customFormats,originalFormat,data.accounts,mark);formatPanel.append(form.fields);
  }
  function switchTab(next){if(busy)return;try{if(tab==="format"&&next!=="format")syncFormat();tab=next;status.textContent="";draw();}catch(e){status.textContent=e.message;}}
  tabs.addEventListener("keydown",e=>{if(!["ArrowLeft","ArrowRight"].includes(e.key))return;const visible=tabItems.filter(([,b])=>!b.hidden),i=visible.findIndex(([k])=>k===tab),n=visible[(i+(e.key==="ArrowLeft"?visible.length-1:1))%visible.length];e.preventDefault();switchTab(n[0]);n[1].focus();});
  function draw(){
   acctTab.hidden=isCSV&&!form.hasAccount();acctTab.style.display=acctTab.hidden?"none":"";
   for(const [key,b] of tabItems)b.setAttribute("aria-selected",String(key===tab));
   body.replaceChildren();
   if(tab==="format"){formatPanel.classList.add("mfp-config-form-scroll");body.append(formatPanel);return;}
   if(tab==="accounts"){
    configGrid(body,(isCSV?"csv":"qfx")+"-accounts",accountNames().map(key=>({_id:key,key,name:workingFormat?key.slice(formatPrefix(workingFormat).length):key})),[{field:"name",headerName:isCSV?"CSV Account":"Source Account",width:190},{colId:"target",headerName:"MFP Account",width:230,valueGetter:p=>accountChoices.find(x=>x[0]===String(accountMap.get(p.data.key)?.target||""))?.[1]||"",cellRenderer:p=>{const key=p.data.key,m=accountMap.get(key)||{source:key,target:"",mode:"all"},select=options(accountChoices,String(m.target||""),"Destination for "+key,true);select.onchange=()=>{accountMap.set(key,{source:key,target:select.value,mode:"all"});dirty=true;};return select;}}]);return;
   }
   const fields=sourceFieldsFor(workingFormat,scope),changed=()=>{dirty=true;};
   const add=button("+ Add Mapping",()=>{rules.unshift(categoryMapping({scope,payee:"",target:UNASSIGNED_MAPPING}));dirty=true;draw();});add.className="editor-primary";body.append(add);
   configGrid(body,(isCSV?"csv":"qfx")+"-categories",rules.map((rule,i)=>({_id:i,rule})),[...fields.map(([key,label])=>configFieldColumn(key,label,changed)),configCategoryColumn(categoryItems,changed),configRemoveColumn(rule=>{rules=rules.filter(r=>r!==rule);dirty=true;draw();})]);
   body.append(el("small","Blank source fields match anything. Sorting does not change rule priority. More specific rules win."));
  }
  body.addEventListener("keydown",e=>{if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)||e.target.getAttribute("aria-expanded")==="true")return;const cell=e.target.closest("td"),row=cell?.parentElement;if(!cell||!row)return;const rows=[...row.parentElement.rows],i=rows.indexOf(row),j=cell.cellIndex,vertical=e.key==="ArrowUp"||e.key==="ArrowDown",delta=e.key==="ArrowUp"||e.key==="ArrowLeft"?-1:1;const next=vertical?rows[i+delta]?.cells[j]:row.cells[j+delta],control=next?.querySelector("input,button");if(control){e.preventDefault();e.stopPropagation();control.focus();}});
  function requestClose(){if(busy)return;if(!dirty){d.close();return;}window.MFPAbandonSave({onAbandon:()=>d.close(),onSave:()=>save.click()});}d._mfpRequestClose=requestClose;
  const cancel=button("Cancel",requestClose),save=button("Save Configuration",async()=>{if(busy)return;try{
   if(isCSV)syncFormat();
   const fields=new Set(sourceFieldsFor(workingFormat,scope).map(([k])=>k)),clean=rules.map(r=>categoryMapping({...r,scope,account:fields.has("account")?r.account:"",category:fields.has("category")?r.category:""})).filter(r=>r.target),keys=new Set();
   for(const r of clean){const k=categoryMappingKey(r);if(keys.has(k))throw Error("Duplicate category matching conditions.");keys.add(k);}
   const config={...c,accounts:[...accountMap.values()].filter(m=>m.target||m.mode!=="all"),categoryMappings:[...c.categoryMappings.filter(m=>(m.scope||"")!==scope),...clean],customFormats:isCSV?c.customFormats.map(f=>f.id===workingFormat.id?workingFormat:f):c.customFormats};
   busy=true;save.disabled=cancel.disabled=true;await api().saveImportConfiguration(config,data._occ);saved=true;d.close();if(!settings)await onSave(workingRows,sourceText,JSON.stringify(workingRows)!==JSON.stringify(raw));
  }catch(e){status.textContent=e.message;}finally{busy=false;save.disabled=cancel.disabled=false;}});save.className="editor-primary";const actions=el("div");actions.className="mfp-import-dialog-actions";actions.append(cancel,save);d.append(tabs,body,status,actions);
  d.addEventListener("cancel",e=>{e.preventDefault();requestClose();});d.addEventListener("keydown",e=>{if(e.defaultPrevented||e.repeat||e.isComposing)return;if(e.key==="Escape"){e.preventDefault();e.stopPropagation();requestClose();}else if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();save.click();}});
  draw();if(completion)return await completion;
 }catch(e){if(settings)throw e;alert(e.message);}
}

function destinationDialog(accounts,format){
 return new Promise(resolve=>{const d=modal("Choose destination account"),s=options([["","Choose account"],...window.MFPDropdown.accountItems(accounts)],accounts.some(a=>String(a.id)===format.lastAccount)?format.lastAccount:"","Destination account");
 const go=button("Continue",()=>{const a=accounts.find(a=>String(a.id)===s.value);if(a){resolve(a);d.close();}});d.append(field("Import all transactions into",s),button("Cancel",()=>d.close()),go);d.addEventListener("close",()=>resolve(null),{once:true});});
}

function render(host){
 let raw=[],preview=[],accounts=[],categories=[],categoryMappings=[],payeeHistory=new Map(),view="Preview",expectedConfig="",previewBaseline=null,grid=null,working=false,generation=0,previewReady=false,filename="",matchTransfers=true,reviewRules=false;
 let sourceText="";let draftKey="",draftId="",selectionSnapshot=null,position=null,filterState=null,sortState=null,restorePosition=false,restoringGrid=false,disposed=false,scrollTimer=0;
 const selected=new Set(),manualTargets=new Map(),manualCategories=new Map(),manualPayees=new Map(),manualNotes=new Map(),manualIncomeTypes=new Map(),file=el("input");let incomeHistory=new Map();let existingPayees=new Map(),scheduleRows=[],schedulePayees=[],scheduleGroups=[];const scheduleLinks=new Map();file.type="file";file.accept=".csv,text/csv,text/plain,application/vnd.ms-excel";file.setAttribute("aria-label","Choose Empower CSV file");
 let formats=[],sourceChoice="empower";const sources=el("div");sources.className="mfp-import-source-grid";
 function drawSources(){sources.replaceChildren();for(const [id,name] of [["empower","Empower"],["qfx","QFX / OFX"],...formats.map(f=>[f.id,f.name]),["new","Other Bank CSV"]]){const b=button(name,()=>{if(working||draftId)return;sourceChoice=id;file.accept=id==="qfx"?".qfx,.ofx,text/plain":".csv,text/csv,text/plain,application/vnd.ms-excel";file.click();});b.className="mfp-import-source-card";const kind=id==="empower"?"empower":id==="qfx"?"qfx":id==="new"?"new":"csv";const icons={empower:'<path d="M3 3v18h18M7 14l4-4 4 3 5-7"/>',qfx:'<path d="M7 3h7l4 4v14H6V3zM14 3v5h4M9 12h6m-6 4h6"/>',csv:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M9 5v14M15 5v14M3 15h18"/>',new:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M12 8v8m-4-4h8"/>'};const icon=el("span");icon.className="mfp-import-source-icon";icon.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[kind]+'</svg>';const label=el("span",name);label.className="mfp-import-source-name";const detail=el("span",kind==="empower"?"CSV export":kind==="qfx"?"Bank transaction file":kind==="new"?"Set up a CSV format":"Saved CSV format");detail.className="mfp-import-source-detail";b.replaceChildren(icon,label,detail);b.disabled=working||!draftKey||!!draftId;sources.append(b);}}
 const picker=el("label");picker.className="mfp-settings-action mfp-import-file-picker";const pickerText=el("span","Choose File");picker.append(pickerText,file);
 const status=el("p","Checking for an unfinished import…");status.setAttribute("role","status");
 const draftWarning=el("p");draftWarning.setAttribute("role","alert");draftWarning.hidden=true;draftWarning.style.cssText="color:#a02828;margin:4px 0;font-size:12px";
 const summary=el("p"),actions=el("div"),toolbar=el("div");summary.className="mfp-import-summary";actions.className="mfp-import-actions";toolbar.className="mfp-import-grid-tools";
 const stage=el("div");stage.className="mfp-import-preview-stage";stage.hidden=true;
 const tabs=options([["Preview","Preview"],["Ready","Ready only"],["Needs category","Needs category"],["Excluded","Excluded"],["Duplicates","Duplicates"]],view,"Preview status");tabs.onchange=()=>{view=tabs.value;position=null;filterState=null;sortState=null;saveDraft();draw();};
 const gridHost=el("div");gridHost.className="financial-grid ag-theme-quartz mfp-import-preview-grid";gridHost.style.height="max(160px,75dvh)";gridHost.setAttribute("aria-label","Import preview. Click a read-only cell or press Control C to copy its value. Control Left or Right Arrow resizes the focused column.");gridHost.tabIndex=-1;
 const configure=button("Configure",()=>raw.some(x=>x.sourceType)?bankConfigUI(raw,sourceText,async(rows,text,changed)=>{raw=rows;sourceText=text;if(changed){manualTargets.clear();manualCategories.clear();manualPayees.clear();manualNotes.clear();manualIncomeTypes.clear();scheduleLinks.clear();selectionSnapshot=null;position=null;filterState=null;sortState=null;}saveDraft();await reprocess({preserveSelection:!changed});}):configUI(raw,reprocess)),run=button("Reprocess",()=>reprocess()),discard=button("Discard Draft",()=>discardDraft()),doImport=button("Import 0",()=>commitSelected());
 discard.title="Discard the unfinished import without changing budget transactions";
 doImport.title="Import selected ready transactions as one undo operation.";
 doImport.className="editor-primary";
 const layoutKey="mfp-empower-preview-column-layout-v1";
 let layoutReady=false,layoutFrame=0,activeColumnId=null;
 
 function minimumWidth(column){return column.getColDef().minWidth??25;}
 function boundedWidth(column,width){const def=column.getColDef();return def.resizable===false?def.width:Math.max(minimumWidth(column),Math.min(def.maxWidth??Number.MAX_SAFE_INTEGER,width));}
 function saveLayout(api){if(!layoutReady)return;try{localStorage.setItem(layoutKey,JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width}))));}catch{}}
 function defaultLayout(api){api.resetColumnState();api.autoSizeColumns?.((api.getColumns()||[]).filter(c=>c.getColDef().resizable!==false&&c.getColDef().field&&c.getColId()!=="transferPreview").map(c=>c.getColId()),false);api.applyColumnState({state:[{colId:"transferPreview",hide:false,width:215}],applyOrder:false});}
 function resetLayout(){if(working||!grid)return;layoutReady=false;try{localStorage.removeItem(layoutKey);}catch{}try{defaultLayout(grid);}finally{layoutReady=true;saveLayout(grid);}}
 const reset=button("Reset Grid",resetLayout);reset.title="Restore default column order and content-based widths";
 const findCategory=button("Category",()=>{if(!grid||working)return;const a=grid,focused=a.getFocusedCell(),index=Math.min(focused?.rowIndex??Math.max(0,a.getFirstDisplayedRowIndex?.()??0),a.getDisplayedRowCount()-1);a.ensureColumnVisible("transferPreview");if(index>=0){a.ensureIndexVisible(index);a.setFocusedCell(index,"transferPreview");}});findCategory.title="Go to the MFP Category column without resetting the grid";findCategory.setAttribute("aria-label",findCategory.title);
 function columnAt(target){
  if(!grid||!gridHost.contains(target))return null;
  const marker=target?.closest?.("[data-preview-column],.ag-cell[col-id],.ag-header-cell[col-id]");
  const id=marker?.dataset?.previewColumn||marker?.getAttribute("col-id");
  return id?grid.getColumn(id):grid.getFocusedCell()?.column??null;
 }
 function rememberColumn(event){const column=columnAt(event.target);if(column&&column.getColDef().resizable!==false)activeColumnId=column.getColId();updateResizeButtons();}
 function adjustColumn(column,delta){
  if(working||!grid||!column||column.getColDef().resizable===false)return false;
  const id=column.getColId(),width=boundedWidth(column,column.getActualWidth()+delta);
  activeColumnId=id;
  if(width!==column.getActualWidth()){
   // A single-column state update uses the same supported API as saved-layout restore.
   grid.applyColumnState({state:[{colId:id,width}],applyOrder:false});
   saveLayout(grid);
  }
  updateResizeButtons();
  return true;
 }
 function resizeFocusedColumn(event){
  if(event.defaultPrevented||working||!grid||!event.ctrlKey||event.shiftKey||event.altKey||event.metaKey||event.isComposing)return;
  const direction=event.key==="ArrowLeft"||event.keyCode===37?-12:event.key==="ArrowRight"||event.keyCode===39?12:0;
  if(!direction)return;
  const target=event.composedPath?.()[0]||event.target;
  const column=columnAt(target)||columnAt(document.activeElement);
  if(!column||column.getColDef().resizable===false)return;
  event.preventDefault();event.stopImmediatePropagation();
  adjustColumn(column,direction);
 }
 // Capture before AG Grid and the autocomplete text input can handle word navigation.
 window.addEventListener("keydown",resizeFocusedColumn,true);

 function visiblePreviewRange(){
  const count=grid?.getDisplayedRowCount()||0,v=gridHost.querySelector(".ag-body-viewport"),range=grid?.getVerticalPixelRange?.(),top=v?.scrollTop??range?.top??0,height=v?.clientHeight||((range?.bottom??top+32)-top);
  const first=Math.min(Math.max(0,count-1),Math.ceil(top/32)),last=Math.max(first,Math.min(count-1,Math.floor((top+height)/32)-1));return [first,last];
 }
 function focusPreviewRow(index,col,align){
  if(!grid||!grid.getDisplayedRowCount())return;const count=grid.getDisplayedRowCount();index=Math.max(0,Math.min(count-1,index));const column=col||grid.getColumn("description")||grid.getAllDisplayedColumns()[0];if(!column)return;grid.ensureIndexVisible(index,align);grid.ensureColumnVisible(column);grid.setFocusedCell(index,column);if(["transferPreview","mfpPayee","mfpNotes"].includes(column.getColId())){const cell=[...gridHost.querySelectorAll('.ag-row[row-index="'+index+'"] .ag-cell')].find(c=>c.getAttribute("col-id")===column.getColId());cell?.querySelector("input,textarea")?.focus({preventScroll:true});}queuePosition();
 }
 gridHost._focusVisibleRow=()=>{if(grid&&previewReady&&!working)focusPreviewRow(visiblePreviewRange()[0]);};
 // Tab and Shift+Tab traverse the same displayed cells in opposite directions.
 function nextPreviewCell(row,column,count,columns,backwards){
  const index=row*columns+column+(backwards?-1:1);
  return index<0||index>=count*columns?null:{row:Math.floor(index/columns),column:index%columns};
 }
 // Copy the full value (not the possibly truncated rendered text).
 function previewCellText(row,column,editor){
  const def=column?.getColDef(),field=def?.field;if(!field||!row)return null;
  if(editor&&editor.matches("input:not([type=checkbox]),textarea"))return editor.value;
  const value=row[field];return value==null?"":field==="cents"?(Number(value)/100).toFixed(2):String(value);
 }
 function copyPreviewText(value){
  if(value===null)return;
  const fallback=()=>{const active=document.activeElement,selection=window.getSelection(),ranges=[];if(selection)for(let i=0;i<selection.rangeCount;i++)ranges.push(selection.getRangeAt(i).cloneRange());
   const savedSelection=active?.matches?.("input,textarea")?[active.selectionStart,active.selectionEnd]:null;
   const input=el("textarea");input.value=value;input.setAttribute("readonly","");input.style.cssText="position:fixed;left:0;top:0;opacity:0;pointer-events:none;width:1px;height:1px";document.body.append(input);let ok=false;try{input.focus({preventScroll:true});input.select();ok=document.execCommand("copy");}catch{}finally{input.remove();active?.focus?.({preventScroll:true});if(savedSelection&&savedSelection[0]!=null)try{active.setSelectionRange(...savedSelection);}catch{}if(selection&&ranges.length){selection.removeAllRanges();for(const range of ranges)try{selection.addRange(range);}catch{}}}
   if(!ok)status.textContent="Unable to copy to the clipboard. Select the cell text and use your browser’s Copy command.";
  };
  if(navigator.clipboard?.writeText){try{navigator.clipboard.writeText(value).catch(fallback);}catch{fallback();}}else fallback();
 }
 function previewKeys(e){
  if(disposed||working||!host.isConnected||e.defaultPrevented||e.isComposing||e.altKey||e.metaKey||document.querySelector("dialog[open],.editor-overlay,.amount-calculator-overlay"))return;
  const target=e.target,inside=gridHost.contains(target),open=target?.getAttribute?.("aria-expanded")==="true";
  if(inside&&grid&&e.ctrlKey&&!e.shiftKey&&e.key.toLowerCase()==="c"&&!open){
   const cell=target.closest?.(".ag-cell[col-id]"),domRow=cell?.closest(".ag-row[row-index]"),focused=grid.getFocusedCell(),rowIndex=domRow?Number(domRow.getAttribute("row-index")):focused?.rowIndex,col=cell?grid.getColumn(cell.getAttribute("col-id")):focused?.column;
   const editor=target.matches?.("input:not([type=checkbox]),textarea")?target:null;
   // Keep ordinary selection copying when editing only part of a text value.
   if(editor&&editor.selectionStart!==editor.selectionEnd)return;
   const value=previewCellText(grid.getDisplayedRowAtIndex(rowIndex)?.data,col,editor);
   if(value!==null){e.preventDefault();e.stopImmediatePropagation();copyPreviewText(value);}return;
  }
  if(open&&e.key!=="Tab")return;
  const arrow=["ArrowUp","ArrowDown"].includes(e.key),tab=e.key==="Tab",page=["PageUp","PageDown","Home","End"].includes(e.key);
  const focusables=()=>[...document.querySelectorAll("button,input,select,textarea,a[href],[tabindex],.financial-grid")].filter(x=>!x.disabled&&x.getClientRects().length&&!x.closest("[hidden]")&&(x===gridHost?previewReady&&!!grid:x.tabIndex>=0&&!x.closest(".financial-grid")));
  const stop=()=>{e.preventDefault();e.stopImmediatePropagation();};
  if(inside&&grid&&page&&!e.shiftKey){
   const current=grid.getFocusedCell(),[first,last]=visiblePreviewRange(),count=grid.getDisplayedRowCount();if(!count)return;
   const up=e.key==="PageUp"||e.key==="Home";let index,align;
   if(e.key==="Home"||e.key==="End"){index=e.ctrlKey?(up?0:count-1):(up?first:last);align=e.ctrlKey?(up?"top":"bottom"):undefined;}
   else {index=(current?.rowIndex??first)+(up?-1:1)*Math.max(1,last-first+1);align=up?"top":"bottom";}
   stop();focusPreviewRow(index,current?.column,align);return;
  }
  if(inside&&grid&&tab&&!e.ctrlKey){
   const a=grid,cols=a.getAllDisplayedColumns(),count=a.getDisplayedRowCount(),current=a.getFocusedCell(),cell=target.closest?.(".ag-cell[col-id]"),domRow=cell?.closest(".ag-row[row-index]"),row=domRow?Number(domRow.getAttribute("row-index")):current?.rowIndex,colId=cell?.getAttribute("col-id")||current?.column?.getColId(),column=cols.findIndex(c=>c.getColId()===colId);
   if(!Number.isInteger(row)||row<0||row>=count||column<0||!cols.length)return;
   const next=nextPreviewCell(row,column,count,cols.length,e.shiftKey);
   const afterCommit=fn=>{if(restoringGrid)requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(fn)));else fn();};
   if(next){
    stop();const rowId=a.getDisplayedRowAtIndex(next.row)?.data?.id,col=cols[next.column];
    if(target.matches?.("input,textarea"))target.blur();
    afterCommit(()=>{if(disposed||working||grid!==a)return;const node=rowId!=null?a.getRowNode(String(rowId)):null;focusPreviewRow(node?.rowIndex??next.row,col);});return;
   }
   // Leave the grid only at its actual first/last cell, not merely because
   // a toolbar button exists before or after the grid.
   const items=focusables(),i=items.indexOf(gridHost),outside=items[i+(e.shiftKey?-1:1)];
   if(i>=0&&outside){stop();if(target.matches?.("input,textarea"))target.blur();afterCommit(()=>{if(grid!==a||disposed)return;a.clearFocusedCell();outside.focus();});}return;
  }
  if(!inside&&!e.ctrlKey&&((arrow&&!e.shiftKey&&target?.matches?.("button"))||tab)){
   const items=focusables(),i=items.indexOf(target),next=items[i+((e.key==="ArrowUp"||e.shiftKey)?-1:1)];if(i<0||!next)return;
   if(tab&&next!==gridHost)return;
   stop();if(next===gridHost)gridHost._focusVisibleRow();else next.focus();
  }
 }
 window.addEventListener("keydown",previewKeys,true);

 gridHost.addEventListener("focusin",rememberColumn,true);
 gridHost.addEventListener("pointerdown",rememberColumn,true);
 const narrow=button("−",()=>adjustColumn(grid?.getColumn(activeColumnId),-12)),widen=button("+",()=>adjustColumn(grid?.getColumn(activeColumnId),12));
 narrow.title="Narrow selected column (Ctrl+Left)";widen.title="Widen selected column (Ctrl+Right)";
 narrow.setAttribute("aria-label",narrow.title);widen.setAttribute("aria-label",widen.title);
 for(const b of [narrow,widen]){b.classList.add("mfp-preview-resize-button");b.addEventListener("pointerdown",event=>event.preventDefault());}
 function updateResizeButtons(){
  const column=activeColumnId&&grid?.getColumn(activeColumnId);
  const disabled=working||!column||column.getColDef().resizable===false;
  narrow.disabled=disabled||column.getActualWidth()<=minimumWidth(column);
  widen.disabled=disabled;
 }
 function scheduleGridHeight(){if(layoutFrame)return;layoutFrame=requestAnimationFrame(()=>{layoutFrame=0;if(!gridHost.isConnected||!previewReady)return;const main=host.closest("main"),available=main?.clientHeight||window.innerHeight;const toolbarHeight=toolbar.getBoundingClientRect().height;const style=main?getComputedStyle(main):null;const inset=(parseFloat(style?.paddingTop)||0)+(parseFloat(style?.paddingBottom)||0)+6;const height=Math.max(160,Math.floor(available-toolbarHeight-inset));const next=height+"px";if(gridHost.style.height!==next)gridHost.style.height=next;});}
 const resizeObserver=typeof ResizeObserver==="function"?new ResizeObserver(scheduleGridHeight):null;
 resizeObserver?.observe(actions);resizeObserver?.observe(toolbar);resizeObserver?.observe(status);resizeObserver?.observe(summary);const main=host.closest("main");if(main)resizeObserver?.observe(main);window.addEventListener("resize",scheduleGridHeight);window.visualViewport?.addEventListener("resize",scheduleGridHeight);
 actions.append(configure,run,discard,doImport);toolbar.append(tabs,narrow,widen,reset,findCategory);stage.append(toolbar,gridHost);host.append(sources,picker,status,draftWarning,summary,actions,stage);
 function showDraftWarning(message){draftWarning.hidden=!message;draftWarning.textContent=message;}
 function saveDraft(){
  if(disposed||!draftKey||!draftId||!raw.length||finishedDrafts.has(draftId))return;
  try{writeDraft(draftKey,{version:1,id:draftId,filename,raw,sourceText,manualTargets:[...manualTargets],manualCategories:[...manualCategories],manualPayees:[...manualPayees],manualNotes:[...manualNotes],manualIncomeTypes:[...manualIncomeTypes],scheduleLinks:[...scheduleLinks],selected:selectionSnapshot,view,position,filterState,sortState});showDraftWarning("");}
  catch(e){showDraftWarning("Draft could not be saved to device storage. It is available in this open app session only; do not refresh until you import or discard it. "+e.message);}
 }
 function capturePosition(){
  if(disposed||restoringGrid||!previewReady||!grid)return;
  const focused=grid.getFocusedCell(),row=focused&&grid.getDisplayedRowAtIndex(focused.rowIndex);
  const first=grid.getFirstDisplayedRowIndex?.(),firstRow=first>=0?grid.getDisplayedRowAtIndex(first):null;
  const viewport=gridHost.querySelector(".ag-body-viewport"),horizontal=gridHost.querySelector(".ag-center-cols-viewport");
  position={rowId:row?.data?.id??position?.rowId??null,rowIndex:focused?.rowIndex??position?.rowIndex??0,column:focused?.column?.getColId()??position?.column??null,firstRowId:firstRow?.data?.id??null,vertical:viewport?.scrollTop??0,horizontal:horizontal?.scrollLeft??0,main:main?.scrollTop??0};
  filterState=grid.getFilterModel?.()??null;
  sortState=grid.getColumnState().filter(c=>c.sort).map(c=>({colId:c.colId,sort:c.sort,sortIndex:c.sortIndex}));
 }
   // Restore by transaction ID, falling back to the previous visible index.
  function restoredRowIndex(api,saved){
   const count=api.getDisplayedRowCount();if(!count)return null;
   const node=saved.rowId&&api.getRowNode(saved.rowId);
   if(node?.rowIndex!=null&&node.rowIndex>=0&&node.rowIndex<count&&api.getDisplayedRowAtIndex(node.rowIndex)?.data?.id===saved.rowId)return node.rowIndex;
   const index=Number.isInteger(saved.rowIndex)?saved.rowIndex:0;
   return Math.max(0,Math.min(index,count-1));
  }
  function restoreGridFocus(api,saved){
   if(!saved||disposed||grid!==api||!gridHost.isConnected)return;
   const first=saved.firstRowId&&api.getRowNode(saved.firstRowId);
   const vertical=gridHost.querySelector(".ag-body-viewport"),horizontal=gridHost.querySelector(".ag-center-cols-viewport");
   if(vertical&&Number.isFinite(saved.vertical))vertical.scrollTop=saved.vertical;
   else if(first?.rowIndex!=null&&first.rowIndex>=0)api.ensureIndexVisible(first.rowIndex,"top");
   if(horizontal&&Number.isFinite(saved.horizontal))horizontal.scrollLeft=saved.horizontal;
   if(main&&Number.isFinite(saved.main))main.scrollTop=saved.main;
   const index=restoredRowIndex(api,saved);
   const column=(saved.column&&api.getColumn(saved.column))||api.getAllDisplayedColumns()?.[0];
   if(index==null||!column){gridHost.focus({preventScroll:true});return;}
   const id=column.getColId();
   api.ensureColumnVisible(id);api.ensureIndexVisible(index);api.setFocusedCell(index,id);
   const cell=[...gridHost.querySelectorAll('.ag-row[row-index="'+index+'"] .ag-cell')].find(el=>el.getAttribute("col-id")===id);
   cell?.focus({preventScroll:true});
   if(["transferPreview","mfpPayee","mfpNotes"].includes(id))cell?.querySelector("input,textarea")?.focus({preventScroll:true});
   // Focusing a cell can scroll the grid; restore the captured pixel offsets last.
   if(vertical&&Number.isFinite(saved.vertical))vertical.scrollTop=saved.vertical;
   if(horizontal&&Number.isFinite(saved.horizontal))horizontal.scrollLeft=saved.horizontal;
   if(main&&Number.isFinite(saved.main))main.scrollTop=saved.main;
  }
  function queuePosition(){if(disposed||restoringGrid||!previewReady)return;capturePosition();clearTimeout(scrollTimer);scrollTimer=setTimeout(saveDraft,150);}
 function flush(){clearTimeout(scrollTimer);if(disposed)return;capturePosition();saveDraft();}
 flushActiveDraft=flush;
 window.addEventListener("pagehide",flush);main?.addEventListener("scroll",queuePosition,{passive:true});
 function discardDraft(){
  if(working||!draftId||!confirm("Discard this unfinished import and all preview corrections? No budget transactions will be changed."))return;
  try{if(!removeDraft(draftKey,draftId))throw Error("The draft has changed; reopen Transaction Import.");}catch(e){showDraftWarning("Could not discard draft: "+e.message);return;}
  draftId="";selectionSnapshot=null;position=null;filterState=null;sortState=null;showDraftWarning("");resetFile("Choose an import source. No transactions are changed during preview.");
 }
 async function openDraft(){
  working=true;update();
  try{
   const info=await api().readImportConfiguration();if(disposed||!gridHost.isConnected)return;
   if(!info.draftBudgetId)throw Error("Cannot identify the open budget. Reopen the budget before importing.");
   draftKey=draftPrefix+info.draftBudgetId;formats=info.config.customFormats||[];drawSources();
   let draft=readDraft(draftKey);
   if(draft&&draft.id===info.lastCompletedEmpowerDraft){try{completeDraft(draftKey,draft.id);}catch(e){showDraftWarning("The previous import completed, but draft cleanup failed: "+e.message);}draft=null;}
   if(!draft){status.textContent="Choose an import source. No transactions are changed during preview.";return;}
   draftId=draft.id;filename=draft.filename||"Empower CSV";raw=draft.raw;sourceText=typeof draft.sourceText==="string"?draft.sourceText:"";
   for(const entry of draft.manualTargets||[])manualTargets.set(...entry);
   for(const entry of draft.manualPayees||[])manualPayees.set(...entry);
   for(const entry of draft.manualNotes||[])manualNotes.set(...entry);for(const entry of draft.manualIncomeTypes||[])manualIncomeTypes.set(...entry);
   for(const entry of draft.scheduleLinks||[])scheduleLinks.set(...entry);
   for(const entry of draft.manualCategories||[])manualCategories.set(...entry);
   selectionSnapshot=Array.isArray(draft.selected)?draft.selected:null;view=["Preview","Ready","Needs category","Excluded","Duplicates"].includes(draft.view)?draft.view:"Preview";position=draft.position||null;filterState=draft.filterState||null;sortState=draft.sortState||null;
   status.textContent="Restoring "+filename+"…";await reprocess({resume:true});
  }catch(e){if(!disposed){status.textContent="Could not open import draft: "+e.message;if(!draftId)draftKey="";}}
  finally{working=false;if(!disposed)update();}
 }
 function update(){const counts={};for(const x of preview)counts[x.status]=(counts[x.status]||0)+1;
 stage.hidden=!previewReady;summary.hidden=!previewReady;actions.hidden=!draftId;picker.hidden=true;sources.hidden=!!draftId||!draftKey;for(const b of sources.querySelectorAll("button"))b.disabled=working||!draftKey||!!draftId;discard.disabled=working||!draftId;summary.textContent="Read "+raw.length+" | Ready "+(counts.Ready||0)+" | Excluded "+(counts.Excluded||0)+" | Duplicates "+((counts.Duplicates||0)+preview.filter(x=>x.fuzzyDuplicate==="Duplicate").length)+" | Potential duplicates "+preview.filter(x=>x.fuzzyDuplicate==="Potential duplicate").length+" | Missing transfer targets "+preview.filter(x=>selected.has(x.id)&&isTransfer(x)&&!x.transferTargetId).length;
 const review=transferReviewCount();if(review)summary.textContent+=" | "+review+" transfer row"+(review===1?"":"s")+" need review";doImport.title="Import selected ready transactions as one undo operation.";doImport.textContent="Import "+selected.size;doImport.disabled=working||!previewReady||!selected.size||reviewRules;reset.disabled=working||!grid;findCategory.disabled=working||!grid;updateResizeButtons();scheduleGridHeight();
 configure.disabled=working||!draftId;run.disabled=working||!raw.length;file.disabled=working||!!draftId||!draftKey;picker.setAttribute("aria-disabled",String(working));tabs.disabled=working||!previewReady;}
 function clearPreview(){activeColumnId=null;reviewRules=false;previewReady=false;preview=[];expectedConfig="";previewBaseline=null;selected.clear();if(grid){grid.destroy();grid=null;}gridHost.replaceChildren();update();}
 function resetFile(message){manualTargets.clear();manualCategories.clear();manualPayees.clear();manualNotes.clear();manualIncomeTypes.clear();scheduleLinks.clear();raw=[];sourceText="";filename="";file.value="";pickerText.textContent="Choose File";clearPreview();status.textContent=message;}
 const importIncomeTypes=["Ignore","Social Security","Self-Employment","W2 Wages","Pension","Interest","Dividends","Capital Gains","Other Taxable","Non-Taxable","Traditional Distribution","Roth Conversion"];const needsIncomeType=x=>x.status==="Ready"&&!isTransfer(x)&&!!window.TransactionLookups.incomeCode(x.categoryId);const incomeTypeFor=x=>needsIncomeType(x)?(manualIncomeTypes.has(x.id)?manualIncomeTypes.get(x.id):incomeHistory.get(norm(x.mfpPayee))||""):"";
 function needsCategory(x){return x.status==="Ready"&&!categorySelection(x);}
 function draw(){if(!previewReady)return;activeColumnId=null;restoringGrid=true;if(grid){grid.destroy();grid=null;}gridHost.replaceChildren();const resolveCategories=()=>{applyPayeeNotes(preview,existingPayees,manualPayees,manualNotes,{customFormats:formats});applyCategoryOverrides(preview,manualTargets,manualCategories,categoryMappings);resolveTransferTargets(preview,selected,accounts,manualTargets,matchTransfers);assignOrdinaryCategories(preview,accounts,categories,categoryMappings,manualCategories,payeeHistory);for(const x of preview){x.scheduleCandidates=window.MFPScheduleCore.importMatches(x,scheduleRows,schedulePayees,scheduleGroups);const link=scheduleLinks.get(x.id);if(link&&!x.scheduleCandidates.some(c=>c.id===link.id&&c.date===link.date))scheduleLinks.delete(x.id);}};resolveCategories();const data=preview.filter(x=>view==="Preview"||x.status===view||(view==="Duplicates"&&!!x.fuzzyDuplicate)||(view==="Needs category"&&x.status==="Ready"));
 if(!window.agGrid?.createGrid){restoringGrid=false;gridHost.append(el("p","AG Grid unavailable. Reload before importing."));update();return;}
 const col=(field,headerName,width)=>({field,headerName,width,minWidth:25,filter:true,sortable:true,resizable:true,cellClass:"mfp-preview-text",tooltipValueGetter:p=>p.value==null?"":field==="cents"?(p.value/100).toFixed(2):String(p.value)});
 async function visitDuplicate(p,match){
  if(working||disposed||!previewReady)return;
  const active=document.activeElement;if(gridHost.contains(active)&&active.matches("input,textarea"))active.blur();
  capturePosition();
  if(position){position={...position,rowId:p.data.id,rowIndex:p.node.rowIndex,column:"reviewReason"};}
  selectionSnapshot=[...selected];saveDraft();
  try{await window.MFPJumpToImportDuplicate(match.id);}
  catch(error){alert("Could not open existing transaction: "+error.message);}
 }
 function chooseDuplicate(p){
  const matches=p.data.duplicateMatches||[];if(!matches.length||working||disposed)return;
  if(matches.length===1){void visitDuplicate(p,matches[0]);return;}
  const d=el("dialog");d.style.cssText="width:min(90vw,420px);max-height:75dvh;overflow:auto;padding:12px;border:1px solid #173852;border-radius:8px;color:#173852;background:white";
  d.append(el("h3","Choose existing transaction"));
  for(const match of matches){const b=button(match.date+" · "+(match.payee||"Unknown payee")+" · "+(match.cents/100).toFixed(2),()=>{d.close();void visitDuplicate(p,match);});b.style.cssText="display:block;width:100%;text-align:left;margin:6px 0;padding:8px;white-space:normal";d.append(b);}
  d.append(button("Cancel",()=>d.close()));d.addEventListener("close",()=>{d.remove();},{once:true});document.body.append(d);d.showModal();
 }
 const scheduledCol={...col("scheduleMatch","Scheduled",145),sortable:false,filter:false,suppressKeyboardEvent:p=>activatePreviewControl(p,"button"),cellRenderer:p=>{
  const x=p.data,candidates=x.scheduleCandidates||[];if(x.status!=="Ready"||!candidates.length)return "";
  const link=scheduleLinks.get(x.id),b=button(link?"✓ "+link.date:candidates.length===1?"Match "+candidates[0].date:candidates.length+" possible matches",()=>{
   if(working)return;const d=el("dialog");d.style.cssText="width:min(92vw,560px);padding:10px;border:1px solid #9aafc0;border-radius:8px";d.append(el("h3","Fulfill scheduled occurrence"));
   for(const c of candidates){const choice=button(c.date+" · "+(c.payee||"Scheduled transaction")+" · "+Number(c.amount).toFixed(2),()=>{if([...scheduleLinks].some(([id,v])=>id!==x.id&&v.id===c.id&&selected.has(id))){alert("That occurrence is already selected on another import row.");return;}scheduleLinks.set(x.id,{id:c.id,date:c.date});d.close();saveDraft();p.api.refreshCells({rowNodes:[p.node],columns:["scheduleMatch"],force:true});});choice.style.cssText="display:block;width:100%;text-align:left;margin:5px 0";d.append(choice);}
   d.append(button("Do not match",()=>{scheduleLinks.delete(x.id);d.close();saveDraft();p.api.refreshCells({rowNodes:[p.node],columns:["scheduleMatch"],force:true});}),button("Cancel",()=>d.close()));document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();
  });b.style.cssText="max-width:100%;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:3px 4px;";b.title="Review a possible scheduled transaction match";return b;
 }};
 const duplicateReviewCol={...col("reviewReason","Review / reason",220),suppressKeyboardEvent:p=>activatePreviewControl(p,"button"),cellRenderer:p=>{
  const wrap=el("span");wrap.style.cssText="display:flex;align-items:center;gap:5px;height:100%;overflow:hidden";
  if(p.data.duplicateMatches?.length){const b=button("↔",()=>chooseDuplicate(p));b.title="View existing transaction";b.setAttribute("aria-label",b.title);b.style.cssText="flex:none;border:0;background:transparent;color:#245d91;font-size:19px;line-height:1;padding:2px 3px";b.addEventListener("click",e=>e.stopPropagation());wrap.append(b);}
  const label=el("span",p.value||"");label.style.cssText="overflow:hidden;text-overflow:ellipsis;white-space:nowrap";wrap.append(label);return wrap;
 }};
 function activatePreviewControl(p,selector){
  const e=p.event;if(e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||!["Enter"," ","Spacebar"].includes(e.key))return false;
  const cell=e.target?.closest?.(".ag-cell"),control=cell?.querySelector(selector);
  if(!control)return false;
  e.preventDefault();if(!e.repeat&&!working&&!control.disabled)control.click();return true;
 }
 const ruleCol={headerName:"",colId:"excludeRule",width:38,minWidth:38,maxWidth:38,sortable:false,filter:false,resizable:false,suppressKeyboardEvent:p=>activatePreviewControl(p,"button"),cellRenderer:p=>{
  const x=p.data;if(x.sourceType)return "";const b=button("",()=>{if(working||document.querySelector("dialog[open]"))return;
    capturePosition();
    const index=p.node.rowIndex,focused=p.api.getFocusedCell();
    position={...position,rowId:x.id,rowIndex:index,column:focused?.rowIndex===index?focused.column.getColId():"excludeRule"};
    saveDraft();
    let savedRule=false;
    const editor=editExclusionRule({account:x.account,description:x.description,category:x.category,tags:x.tags},false,async rule=>{
    const current=await api().readImportConfiguration();
    const same=r=>["account","description","category","tags"].every(k=>norm(r[k])===norm(rule[k]))&&!legacyRule(r);
    if(!current.config.rules.some(same))await api().saveImportConfiguration({...current.config,rules:[...current.config.rules,rule]},current._occ);
    savedRule=true;
    });
    editor.addEventListener("close",()=>{if(!gridHost.isConnected||disposed)return;if(savedRule)void reprocess({preserveSelection:true});else if(grid){restoringGrid=true;restoreGridFocus(grid,position);restoringGrid=false;queuePosition();}},{once:true});
  });b.title="Create exclusion rule from this transaction";b.setAttribute("aria-label",b.title);
  b.style.cssText="display:flex;align-items:center;justify-content:center;width:29px;height:27px;border:0;background:transparent;color:#173a59;padding:0;cursor:pointer";
  b.innerHTML='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h18l-7 8v6l-4 2v-8z"/><path d="M16 17h6"/></svg>';
  return b;
 }};

 let focusRestoreSequence=0;
 const refreshTransfers=(edited=null)=>{
  const a=grid;if(!a)return;
  capturePosition();
  const index=edited?.rowIndex;
  const saved=edited&&Number.isInteger(index)?{...position,rowId:edited.rowId??null,rowIndex:index,column:edited.column||"transferPreview",firstRowId:null}:position&&{...position};
  const ticket=++focusRestoreSequence;
  restoringGrid=true;
  try{
   resolveCategories();
   // Update the actual live input immediately, rather than relying on AG Grid
   // to replace a focused function renderer during its own change event.
   const byId=new Map(preview.map(r=>[String(r.id),r]));
   for(const control of gridHost.querySelectorAll(".mfp-import-category-autocomplete[data-preview-row-id]")){
    const row=byId.get(control.dataset.previewRowId);
    if(row)control._paintCategory?.(categorySelection(row),categorySelection(row)?row.transferPreview:"");
   }
   saveDraft();update();
  }catch(e){restoringGrid=false;throw e;}
  // Let the Enter/click event and autocomplete change dispatch finish before
  // rebuilding rows. Explicit redraw also refreshes review reasons and paired
  // transfer rows, including the focused category input.
  requestAnimationFrame(()=>{
   if(disposed||grid!==a||ticket!==focusRestoreSequence)return;
   try{
    if(view==="Needs category")a.onFilterChanged();
    const nodes=a.getRenderedNodes();
    if(nodes.length)a.redrawRows({rowNodes:nodes});
   }catch(e){restoringGrid=false;console.error("Import preview redraw failed",e);return;}
   requestAnimationFrame(()=>{
    if(disposed||grid!==a||ticket!==focusRestoreSequence)return;
    try{if(saved)restoreGridFocus(a,saved);}
    finally{restoringGrid=false;queuePosition();}
   });
  });
 };
 function focusCategoryRow(id,api,attempt=0){
  if(disposed||grid!==api||!gridHost.isConnected||working)return;
  const node=api.getRowNode(String(id)),index=node?.rowIndex;
  if(index==null||index<0||index>=api.getDisplayedRowCount()||api.getDisplayedRowAtIndex(index)?.data?.id!==String(id))return;
  api.ensureColumnVisible("transferPreview");api.ensureIndexVisible(index);
  api.setFocusedCell(index,"transferPreview");
  const row=gridHost.querySelector('.ag-row[row-index="'+index+'"] [col-id="transferPreview"]');
  if(row){row.querySelector("input[role=combobox]")?.focus({preventScroll:true});}
  else if(attempt<2)requestAnimationFrame(()=>focusCategoryRow(id,api,attempt+1));
 }
 const mappingCol={headerName:"",headerTooltip:"Remember Category Mapping",colId:"categoryMappingRule",width:38,minWidth:38,maxWidth:38,sortable:false,filter:false,resizable:false,suppressKeyboardEvent:p=>activatePreviewControl(p,"button"),cellRenderer:p=>{
  const x=p.data;
  const b=button("",()=>{if(working||document.querySelector("dialog[open]"))return;
   capturePosition();position={...position,rowId:x.id,rowIndex:p.node.rowIndex,column:"categoryMappingRule"};saveDraft();
   let savedRule=false;
   const scope=mappingScope(x),format=formats.find(f=>"csv:"+f.id===scope),fields=sourceFieldsFor(format,scope),editor=editCategoryMapping({scope,account:fields.some(([k])=>k==="account")?(format?csvAccount(x,format):x.account):"",payee:x.mfpPayee??"",category:fields.some(([k])=>k==="category")?x.category:"",target:categorySelection(x)},mappingChoices(accounts,categories,x.accountId??null),async rule=>{
    const current=await api().readImportConfiguration(),mappings=(current.config.categoryMappings||[]).map(categoryMapping),k=categoryMappingKey(rule),index=mappings.findIndex(m=>categoryMappingKey(m)===k);
    if(index>=0&&mappings[index].target!==rule.target&&!confirm("Replace the existing mapping with these same conditions?"))throw Error("Existing mapping unchanged.");
    if(index>=0)mappings[index]=rule;else mappings.push(rule);
    await api().saveImportConfiguration({...current.config,categoryMappings:mappings},current._occ);
    // The remembered rule should apply immediately to the source row.
    // Other explicit per-row choices remain authoritative.
    manualCategories.delete(x.id);manualTargets.delete(x.id);
    savedRule=true;saveDraft();
   },fields);
   editor.addEventListener("close",()=>{if(!gridHost.isConnected||disposed)return;if(savedRule)void reprocess({preserveSelection:true});else if(grid){restoringGrid=true;restoreGridFocus(grid,position);restoringGrid=false;queuePosition();}},{once:true});
  });
  b.title="Remember Category Mapping";b.setAttribute("aria-label",b.title);
  b.style.cssText="display:flex;align-items:center;justify-content:center;width:29px;height:27px;border:0;background:transparent;color:#173a59;padding:0;cursor:pointer";
  b.innerHTML='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3h8l10 10-8 8L3 11V3z"/><circle cx="7.5" cy="7.5" r="1"/><path d="M13 10v6m-3-3h6"/></svg>';
  return b;
 }};

 // Use the same autocomplete implementation as the transaction editor. A
 // typed new payee is also allowed; no payee is created until import commits.
 const importTextRenderer=(fieldName,isPayee)=>p=>{
  const x=p.data;if(x.status!=="Ready")return String(x[fieldName]||"");
  const wrap=el("div"),input=el(isPayee?"input":"textarea");wrap.className="mfp-import-category-autocomplete";wrap.append(input);if(isPayee)input.type="text";else{input.rows=1;input.wrap="off";input.style.resize="none";}input.value=String(x[fieldName]||"");input.title=isPayee&&x.payeeMatch?.kind==="fuzzy"?input.value+" — fuzzy match to "+x.payeeMatch.alias+" (review before importing)":input.value;input.setAttribute("aria-label",(isPayee?"MFP Payee":"Notes")+" for "+x.description+(isPayee&&x.payeeMatch?.kind==="fuzzy"?" (fuzzy match)":""));
  input.style.cssText="width:100%;min-width:0;box-sizing:border-box;height:28px;padding:1px 5px;font-size:12px;text-overflow:ellipsis;resize:none";wrap.dataset.previewColumn=p.column.getColId();if(isPayee&&x.payeeMatch?.kind==="fuzzy"){input.classList.add("mfp-fuzzy-payee");wrap.title=input.title;}
  let committed=input.value,dirty=false;
  const markPayee=()=>{if(!isPayee)return;const invalid=blankPayee(input.value);input.classList.toggle("mfp-blank-payee",invalid);input.setAttribute("aria-invalid",String(invalid));input.placeholder=invalid?"Required":"";};markPayee();
  const commit=()=>{
   if(disposed||working||grid!==p.api||restoringGrid||!input.isConnected)return;
   const live=preview.find(r=>r.id===x.id);if(!live||live.status!=="Ready")return;
   const next=isPayee?input.value.trim():importNotes(live.description,input.value,true);
   if(next===committed){dirty=false;input.value=next;return;}
   committed=next;dirty=false;input.value=next;input.title=next;input.classList.remove("mfp-fuzzy-payee");wrap.title="";markPayee();
   if(isPayee){manualPayees.set(live.id,next);live.mfpPayee=next;live.payeeMatch={kind:"manual"};live.originalMatchedPayee=null;}else{manualNotes.set(live.id,next);live.mfpNotes=next;}
   saveDraft();
   const rowIndex=p.api.getRowNode(String(live.id))?.rowIndex??p.node.rowIndex;
   if(isPayee)refreshTransfers({rowIndex,rowId:live.id,column:fieldName});else requestAnimationFrame(()=>{if(grid===p.api&&!disposed)grid.refreshCells({rowNodes:[p.node],columns:[fieldName],force:true});});
  };
  if(isPayee){input.setAttribute("autocomplete","off");input.spellcheck=false;}
  input.addEventListener("input",()=>{dirty=true;markPayee();});
  input.addEventListener("focus",()=>input.select());
  input.addEventListener("blur",()=>{if(dirty)commit();});
  input.addEventListener("keydown",e=>{
   if(!isPayee&&e.key==="Enter"&&e.shiftKey){e.stopImmediatePropagation();return;}
   if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||input.getAttribute("aria-expanded")==="true")return;
   if(e.key==="Escape"){e.preventDefault();e.stopImmediatePropagation();input.value=committed;dirty=false;markPayee();return;}
   if(e.key==="Enter"||e.key==="ArrowUp"||e.key==="ArrowDown"){
    if(e.key==="Enter"){e.preventDefault();e.stopImmediatePropagation();if(dirty)commit();return;}
    e.preventDefault();e.stopImmediatePropagation();const rowIndex=p.api.getRowNode(String(x.id))?.rowIndex??p.node.rowIndex,next=rowIndex+(e.key==="ArrowDown"?1:-1);if(next<0||next>=p.api.getDisplayedRowCount())return;
    if(dirty)commit();const target=p.api.getDisplayedRowAtIndex(next);const go=()=>{if(disposed||grid!==p.api)return;const node=p.api.getRowNode(String(target?.data?.id));if(node?.rowIndex!=null)focusPreviewRow(node.rowIndex,p.column);};
    if(restoringGrid)requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(go)));else go();
   }
  },true);
  return wrap;
 };
 const textSuppress=p=>{const input=p.event.target?.closest?.(".mfp-import-category-autocomplete input,.mfp-import-category-autocomplete textarea");return !!input&&p.event.key!=="Tab";};
 const payeeCol={...col("mfpPayee","MFP Payee",180),minWidth:80,cellClass:"mfp-preview-editable",cellRenderer:importTextRenderer("mfpPayee",true),suppressKeyboardEvent:textSuppress};
 const notesCol={...col("mfpNotes","Notes",220),minWidth:80,cellClass:"mfp-preview-editable",cellRenderer:importTextRenderer("mfpNotes",false),suppressKeyboardEvent:textSuppress};

 const transferCol={...col("transferPreview","MFP Category",215),colId:"transferPreview",hide:false,lockVisible:true,minWidth:140,cellClass:"mfp-preview-transfer mfp-preview-editable",suppressKeyboardEvent:p=>{const input=p.event.target?.closest?.(".mfp-import-category-autocomplete input");return !!input&&p.event.key!=="Tab"&&!(["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(p.event.key)&&input.getAttribute("aria-expanded")!=="true");},cellRenderer:p=>{
  if(p.data.status!=="Ready")return "";
  const x=p.data,choices=[...(x.mappedUnassigned?[[UNASSIGNED_MAPPING,"Unassigned",""]]:[]),...mappingChoices(accounts,categories,x.accountId)];
  const control=categoryAutocomplete(choices,categorySelection(x),"MFP Category for "+x.description,(id,change={})=>{if(disposed||working||grid!==p.api||(!change.picked&&(change.unchanged||restoringGrid)))return;const live=preview.find(r=>String(r.id)===String(x.id));if(!live||live.status!=="Ready")return;const node=p.api.getRowNode(String(live.id)),rowIndex=node?.rowIndex??p.node.rowIndex;if(id.startsWith("transfer:")){manualCategories.delete(live.id);manualTargets.set(live.id,{sourceId:String(live.accountId),targetId:id.slice(9)});}else{manualTargets.delete(live.id);manualCategories.set(live.id,{accountId:String(live.accountId),source:norm(live.category),categoryId:id});}refreshTransfers({rowIndex,rowId:live.id});},{placeholder:"Unassigned",compact:true,required:needsCategory(x)});
  control.dataset.previewColumn=p.column.getColId();control.dataset.previewRowId=String(x.id);const input=control.querySelector("input");input.addEventListener("keydown",resizeFocusedColumn,true);
  // Only the category input intercepts closed-popup vertical arrows. Other grid cells
  // and open autocomplete suggestions retain their original keyboard behavior.
  input.addEventListener("keydown",event=>{
   if(event.defaultPrevented||event.isComposing||event.ctrlKey||event.altKey||event.metaKey||event.shiftKey||input.getAttribute("aria-expanded")==="true"||!["ArrowUp","ArrowDown"].includes(event.key))return;
   const row=p.api.getRowNode(String(x.id)),current=row?.rowIndex;
   if(current==null)return;
   event.preventDefault();event.stopImmediatePropagation();
   const next=current+(event.key==="ArrowDown"?1:-1),target=p.api.getDisplayedRowAtIndex(next);
   if(!target||next<0||next>=p.api.getDisplayedRowCount())return;
   const id=target.data.id;input.blur();if(!restoringGrid)focusCategoryRow(id,p.api);
  },true);return control;
 }};

 layoutReady=false;
 function initialLayout(api){let saved=null;try{saved=JSON.parse(localStorage.getItem(layoutKey)||"null");}catch{}const state=Array.isArray(saved)?saved.filter(c=>c&&typeof c.colId==="string"&&Number.isFinite(c.width)&&c.width>0&&api.getColumn(c.colId)).map(c=>{const column=api.getColumn(c.colId),def=column.getColDef();return {colId:c.colId,width:boundedWidth(column,c.width)};}):[];if(state.length){let after=state.findIndex(c=>c.colId==="description")+1;for(const [colId,width] of [["mfpPayee",180],["mfpNotes",220]]){if(!api.getColumn(colId))continue;if(!state.some(c=>c.colId===colId))state.splice(after++,0,{colId,width});else after=state.findIndex(c=>c.colId===colId)+1;}if(!state.some(c=>c.colId==="transferPreview")){const i=state.findIndex(c=>c.colId==="categoryMappingRule");state.splice(i<0?state.length:i,0,{colId:"transferPreview",width:215,hide:false});}else{const category=state.find(c=>c.colId==="transferPreview");category.hide=false;if(category.width<140)category.width=215;}if(!state.some(c=>c.colId==="categoryMappingRule")){const i=state.findIndex(c=>c.colId==="transferPreview");state.splice(i<0?state.length:i+1,0,{colId:"categoryMappingRule",width:38});}api.applyColumnState({state,applyOrder:true});}else defaultLayout(api);api.setColumnsVisible?.(["transferPreview"],true);api.setColumnsVisible?.(["tags","excludeRule"],raw.some(x=>!x.sourceType));layoutReady=true;saveLayout(api);}
 grid=window.MFPGridResize.createGrid(gridHost,{theme:"legacy",rowData:data,isExternalFilterPresent:()=>view==="Needs category",doesExternalFilterPass:p=>needsCategory(p.data),suppressColumnVirtualisation:true,enableCellTextSelection:true,ensureDomOrder:true,onCellClicked:p=>{
  if(working||disposed||p.event?.target?.closest?.("input,textarea,button,[role=option],.autocomplete-results"))return;
  const selection=window.getSelection()?.toString();if(selection)return;
  const value=previewCellText(p.data,p.column,null);if(value!==null)copyPreviewText(value);
 },onCellFocused:p=>{if(p.column?.getColDef()?.resizable!==false&&p.column)activeColumnId=p.column.getColId();updateResizeButtons();queuePosition();if(restoringGrid||!["transferPreview","mfpPayee","mfpNotes"].includes(p.column?.getColId())||p.rowIndex==null)return;const active=document.activeElement;if(!active?.matches?.(".ag-cell")||!gridHost.contains(active))return;active.querySelector("input,textarea")?.focus({preventScroll:true});},getRowId:p=>p.data.id,getRowClass:p=>p.data.status==="Excluded"?"mfp-preview-excluded":p.data.status==="Duplicates"||p.data.fuzzyDuplicate==="Duplicate"?"mfp-preview-duplicate":undefined,defaultColDef:{sortable:true,filter:true,resizable:true},columnDefs:[...(raw.some(x=>x.sourceType)?[]:[ruleCol]),{headerName:"✓",colId:"include",width:48,minWidth:48,maxWidth:48,resizable:false,sortable:false,filter:false,suppressKeyboardEvent:p=>activatePreviewControl(p,"input[type=checkbox]"),cellRenderer:p=>{const c=el("input");c.type="checkbox";const ready=p.data.status==="Ready";c.disabled=!ready;c.checked=ready&&selected.has(p.data.id);c.setAttribute("aria-label",ready?"Include transaction":p.data.status==="Excluded"?"Excluded — skipped":"Duplicate — skipped");c.onchange=()=>{if(!ready)return;if(c.checked)selected.add(p.data.id);else selected.delete(p.data.id);selectionSnapshot=[...selected];refreshTransfers();};return c;}},col("date","Date",105),col("target","MFP Account",145),col("description","Description",200),payeeCol,...(raw.some(x=>hasMappedNotes(x,{customFormats:formats}))?[notesCol]:[]),{...col("cents","Amount",100),valueFormatter:p=>(p.value/100).toFixed(2)},col("category","Source Category",150),duplicateReviewCol,transferCol,{headerName:"Income Type",colId:"incomeType",width:175,sortable:false,filter:false,suppressKeyboardEvent:p=>!!p.event.target?.closest?.("select"),cellRenderer:p=>{const x=p.data;if(!needsIncomeType(x))return "";const dd=el("select");dd.setAttribute("aria-label","Income type for "+x.description);dd.style.cssText="width:100%;min-width:0;font-size:12px";dd.add(new Option("Choose Income Type",""));for(const t of importIncomeTypes)dd.add(new Option(t==="Ignore"?"Budget Only (Not Income)":t==="Non-Taxable"?"Non-Taxable Income":t,t));dd.value=incomeTypeFor(x);dd.onchange=()=>{manualIncomeTypes.set(x.id,dd.value);saveDraft();};return dd;}},mappingCol,scheduledCol,...(showSourceAccount(raw,formats)?[col("account","Source Account",155)]:[]),...(raw.some(x=>x.sourceType)?[]:[col("tags","Tags",125)])],rowHeight:32,headerHeight:32,onFirstDataRendered:p=>{initialLayout(p.api);const a=p.api,saved=position;if(filterState)a.setFilterModel(filterState);if(sortState?.length)a.applyColumnState({state:sortState,defaultState:{sort:null},applyOrder:false});requestAnimationFrame(()=>requestAnimationFrame(()=>{if(disposed||grid!==a)return;if(restorePosition&&saved)restoreGridFocus(a,saved);restorePosition=false;restoringGrid=false;queuePosition();}));},onBodyScrollEnd:queuePosition,onFilterChanged:queuePosition,onSortChanged:queuePosition,onColumnResized:p=>{if(layoutReady&&p.finished)saveLayout(p.api);updateResizeButtons();},onColumnMoved:p=>{if(layoutReady&&p.finished!==false)saveLayout(p.api);}});update();}
  function transferReviewCount(){const byId=new Map(accounts.map(a=>[String(a.id),a]));return preview.filter(x=>selected.has(x.id)&&isTransfer(x)&&(!x.transferTargetId||!x.transferPairId||!selected.has(x.transferPairId)||Boolean(byId.get(String(x.accountId))?.onBudget??byId.get(String(x.accountId))?.on_budget)!==Boolean(byId.get(String(x.transferTargetId))?.onBudget??byId.get(String(x.transferTargetId))?.on_budget))).length;}
 async function commitSelected(){
  if(working||!previewReady||!selected.size||reviewRules||!previewBaseline)return;
  // Flush an active text editor before checking the selected transactions.
  const active=document.activeElement;if(gridHost.contains(active)&&active.matches("input,textarea"))active.blur();
  const invalid=preview.filter(x=>selected.has(x.id)&&x.status==="Ready"&&blankPayee(x.mfpPayee));
  if(invalid.length){
   const first=invalid[0];saveDraft();alert("Import stopped: "+invalid.length+" selected transaction"+(invalid.length===1?" has":"s have")+" a blank MFP Payee. Enter a payee before importing. No transactions were imported.");
   // A status view or column filter may hide the offending transaction.
   const node=grid?.getRowNode(String(first.id)),index=node?.rowIndex;
   if(grid&&Number.isInteger(index)&&grid.getDisplayedRowAtIndex(index)?.data?.id===first.id){
    const a=grid;requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{if(!disposed&&grid===a)focusPreviewRow(a.getRowNode(String(first.id))?.rowIndex??index,a.getColumn("mfpPayee"));})));
   }else{
    view="Ready";tabs.value=view;filterState=null;position={rowId:first.id,rowIndex:0,column:"mfpPayee",firstRowId:null};restorePosition=true;draw();
   }
   return;
  }
  const missingIncome=preview.filter(x=>selected.has(x.id)&&needsIncomeType(x)&&!incomeTypeFor(x));if(missingIncome.length){alert("Choose Income Type for "+missingIncome.length+" selected income transaction(s) before importing.");const first=missingIncome[0];view="Ready";tabs.value=view;filterState=null;position={rowId:first.id,rowIndex:0,column:"incomeType",firstRowId:null};restorePosition=true;draw();return;}
  const chosen=preview.filter(x=>selected.has(x.id)&&x.status==="Ready").map(x=>({incomeType:incomeTypeFor(x)||null,id:x.id,importId:x.importId,categoryId:x.categoryId,transferTargetId:x.transferTargetId,transferMode:isTransfer(x),mfpPayee:x.mfpPayee,mfpNotes:x.mfpNotes,scheduleLink:scheduleLinks.get(x.id)||null}));
  const linked=chosen.filter(x=>x.scheduleLink);if(new Set(linked.map(x=>x.scheduleLink.id)).size!==linked.length){alert("The same scheduled occurrence is selected more than once. Review the Scheduled column.");return;}
  const review=transferReviewCount();if(!chosen.length||!confirm("Import "+chosen.length+" transactions? The entire import can be undone in one operation."+(linked.length?"\n"+linked.length+" scheduled occurrence(s) will be advanced.":"")+(review?"\n\n"+review+" transfer row(s) need review. Selected transfer destinations are authoritative. Matching sides will be linked; a unique existing counterpart will be reused, or an uncleared counterpart created if none matches. Transfers without a destination and cross-budget categories may need review.":"")))return;
  const processing=el("dialog");processing.className="mfp-import-processing";processing.setAttribute("aria-label","Processing transaction import");processing.setAttribute("aria-busy","true");processing.style.cssText="width:min(88vw,360px);box-sizing:border-box;padding:22px;text-align:center;border:1px solid #173852;border-radius:12px;color:#173852;background:white";const progress=el("progress");progress.style.cssText="width:100%;margin:12px 0";processing.append(el("h3","Importing "+chosen.length+" transactions…"),progress,el("p","Updating the database. Please do not close this page."));processing.addEventListener("cancel",e=>e.preventDefault());processing.addEventListener("keydown",e=>{e.preventDefault();e.stopImmediatePropagation();},true);function closeProcessing(){window.MFPImportProcessing=false;if(processing.open)processing.close();processing.remove();}
  try{working=true;update();flush();window.MFPImportProcessing=true;document.body.append(processing);processing.showModal();const id=draftId,key=draftKey;let warning="";const finalize=()=>{clearTimeout(scrollTimer);generation++;finishedDrafts.add(id);try{completeDraft(key,id);}catch(e){warning=" The transactions were imported, but local draft cleanup failed: "+e.message;}if(draftId===id){draftId="";selectionSnapshot=null;position=null;filterState=null;sortState=null;if(!disposed){resetFile("Import completed. Choose another CSV file to start a new import.");if(warning)showDraftWarning(warning);}}};const result=await api().commitEmpowerImport(raw,chosen,previewBaseline,id,finalize);closeProcessing();alert("Imported "+result.imported+" transactions. The entire import can be undone or redone in one operation."+(result.fulfilled?"\n"+result.fulfilled+" scheduled occurrence(s) advanced.":"")+(result.createdCounterparts?"\n"+result.createdCounterparts+" uncleared transfer counterpart(s) created.":"")+(result.linkedExisting?"\n"+result.linkedExisting+" existing counterpart(s) linked.":"")+(result.pendingTransfers?"\n"+result.pendingTransfers+" transfer(s) without a selected destination imported for review.":"")+(result.needsTransferCategory?"\n"+result.needsTransferCategory+" linked cross-budget transfer(s) need a budget category.":"")+warning);}
  catch(e){closeProcessing();if(gridHost.isConnected)status.textContent="Import not completed: "+e.message+" Reprocess before retrying.";alert("Import not completed: "+e.message);}
  finally{closeProcessing();working=false;if(gridHost.isConnected)update();}
 }
 async function reprocess({resume=false,preserveSelection=false}={}){
  const ticket=++generation,current=()=>!disposed&&ticket===generation&&gridHost.isConnected;
  if(!resume){if(grid&&!preserveSelection)capturePosition();if(!preserveSelection)selectionSnapshot=null;saveDraft();}
  clearPreview();if(!raw.length)return;
  try{
   let data=await api().readImportPreviewData();if(!current())return;if(draftKey!==draftPrefix+data.draftBudgetId)throw Error("The open budget changed. Reopen Transaction Import.");
   const missing=unmatchedAccounts(raw,data);
   if(missing.length){
    status.textContent=filename+" — "+missing.length+" account"+(missing.length===1?" needs":"s need")+" mapping.";
    const resolved=await resolveAccounts(raw,data,missing,current);if(!current())return;
    if(!resolved){status.textContent="Account mapping cancelled. Draft retained; choose Reprocess to continue.";return;}
    data=await api().readImportPreviewData();if(!current())return;if(draftKey!==draftPrefix+data.draftBudgetId)throw Error("The open budget changed. Reopen Transaction Import.");
    if(unmatchedAccounts(raw,data).length)throw Error("Account mappings changed. Select the file again.");
   }
   const results=classify(raw,data);
   if(results.some(x=>x.status==="Unmapped"))throw Error("Unresolved account mapping. Select the file again.");
   const seenIncome=new Map();for(const h of data.payeeHistory||[]){if(!importIncomeTypes.includes(h.income_type)||!window.TransactionLookups.incomeCode(h.category_id))continue;for(const k of [norm(h.payee),norm(h.groupPayee)].filter(Boolean)){if(!seenIncome.has(k))seenIncome.set(k,new Set());seenIncome.get(k).add(h.income_type);}}incomeHistory=new Map([...seenIncome].filter(([,v])=>v.size===1).map(([k,v])=>[k,[...v][0]]));scheduleRows=data.schedules||[];schedulePayees=data.payees||[];scheduleGroups=data.payeeGroups||[];formats=data.config.customFormats||[];accounts=data.accounts;existingPayees=payeeIndex(data.payees||[],data.payeeGroups||[]);categories=categoryChoices(data);categoryMappings=data.config.categoryMappings||[];payeeHistory=historicalCategories(data,categories);preview=results;reviewRules=raw.some(r=>!r.sourceType)&&needsRuleReview(data.config);expectedConfig=JSON.stringify(data.config);previewBaseline=data._occ;matchTransfers=data.config.matchTransfers;
   const kept=(resume||preserveSelection)&&Array.isArray(selectionSnapshot)?new Set(selectionSnapshot):null;selected.clear();preview.filter(x=>x.status==="Ready"&&(kept?kept.has(x.id):!x.fuzzyDuplicate)).forEach(x=>selected.add(x.id));selectionSnapshot=[...selected];tabs.value=view;previewReady=true;restorePosition=!!position;saveDraft();
   status.textContent=filename+" — review and select transactions to import"+(reviewRules?" — Import blocked: edit or remove obsolete exclusion rules in Configure.":"");update();draw();
  }catch(e){if(current()){clearPreview();status.textContent=e.message;}}
 }
 file.onchange=async()=>{const f=file.files?.[0];if(!f||working||draftId||!draftKey)return;
  try{working=true;manualTargets.clear();manualCategories.clear();manualPayees.clear();manualNotes.clear();manualIncomeTypes.clear();scheduleLinks.clear();raw=[];filename=f.name;pickerText.textContent="Choose Another File";clearPreview();status.textContent="Scanning "+filename+"…";update();const text=await f.text();if(sourceChoice==="empower")raw=parse(text);else if(sourceChoice==="qfx")raw=readers().qfx(text);else{const info=await api().readImportConfiguration();let format=info.config.customFormats?.find(x=>x.id===sourceChoice);const isNew=!format;if(!format){format=await csvFormatDialog(text,info.config.customFormats||[],null,info.accounts);if(!format){resetFile("Import cancelled.");return;}}let destination=null;if(!format.columns.account){destination=isNew?info.accounts.find(a=>String(a.id)===format.lastAccount):await destinationDialog(info.accounts,format);if(!destination){resetFile("Import cancelled.");return;}format={...format,lastAccount:String(destination.id)};}raw=readers().custom(text,format,destination);sourceText=text;const current=await api().readImportConfiguration();const nextFormats=[...(current.config.customFormats||[]).filter(x=>x.id!==format.id),format];const mappings=new Map(current.config.accounts.map(x=>[x.source,x]));if(destination)for(const r of raw)mappings.set(r.account,{source:r.account,target:String(destination.id),mode:"all"});const config={...current.config,customFormats:nextFormats,accounts:[...mappings.values()]};if(JSON.stringify(config)!==JSON.stringify(current.config))await api().saveImportConfiguration(config,current._occ);formats=nextFormats;drawSources();}if(!raw.length){resetFile("The selected CSV contains no transactions.");return;}if(disposed)return;draftId=crypto.randomUUID();selectionSnapshot=null;position=null;filterState=null;sortState=null;view="Preview";saveDraft();await reprocess();}
  catch(e){if(draftId)status.textContent=e.message;else resetFile(e.message);}finally{working=false;if(!disposed)update();file.value="";}
 };
 // Prevent interaction during any reprocess, including configuration-triggered runs.
 const reprocessCore=reprocess;
 reprocess=async function(options={}){const wasWorking=working;working=true;update();try{await reprocessCore(options);}finally{working=wasWorking;if(!disposed)update();}};
 const detail=document.getElementById("detail");
 const observer=new MutationObserver(()=>{if(!gridHost.isConnected||detail.hidden){clearTimeout(scrollTimer);saveDraft();disposed=true;if(flushActiveDraft===flush)flushActiveDraft=()=>{};grid?.destroy();observer.disconnect();resizeObserver?.disconnect();window.removeEventListener("pagehide",flush);main?.removeEventListener("scroll",queuePosition);window.removeEventListener("keydown",resizeFocusedColumn,true);window.removeEventListener("keydown",previewKeys,true);window.removeEventListener("resize",scheduleGridHeight);window.visualViewport?.removeEventListener("resize",scheduleGridHeight);if(layoutFrame)cancelAnimationFrame(layoutFrame);generation++;}});observer.observe(detail,{childList:true,subtree:true,attributes:true,attributeFilter:["hidden"]});update();void openDraft();
}
window.MFPEmpowerImport={flushDraft:()=>flushActiveDraft(),render,settings,parse,classify,pairs,resolveTransferTargets,categoryChoices,assignOrdinaryCategories,unmatchedAccounts,ruleMatches,needsRuleReview};
})();