/* Read-only budget reconciliation diagnostic report. All amounts are integer cents. */
(function(){
"use strict";
const db=()=>window.MFPInstalledDatabase;
const money=n=>n==null?"—":(n/100).toLocaleString("en-US",{style:"currency",currency:"USD"});
const el=(tag,text,style)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;if(style)x.style.cssText=style;return x;};
const button=(text,fn)=>{const b=el("button",text);b.type="button";b.onclick=fn;return b;};
const currentMonth=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");};

const fold=s=>String(s??"").trim().replace(/\s+/g," ").toLowerCase();
const hiddenRoot=s=>/^hidden(?:\s+categories)?$/i.test(String(s??"").trim());
const stripGuid=s=>String(s??"").replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,"").trim();
function legacyParts(name){const parts=String(name??"").split("`").map(x=>x.trim());return parts.length===3&&parts.every(Boolean)?{group:parts[0],name:parts[1],suffix:parts[2]}:null;}
function categoryLabel(name){const v=String(name??"");if(v==="Category/__ImmediateIncome__")return "Income this month";if(v==="Category/__DeferredIncome__")return "Income next month";const legacy=legacyParts(v);return legacy?stripGuid(legacy.group)+" → "+stripGuid(legacy.name):stripGuid(v)||"Uncategorized";}
function logicalCategories(categories,catalog){
 const fields=["beginning","budgeted","activity","cents"],groups=new Map(),groupCatalog=new Map();
 for(const g of catalog?.groups||[]){if(hiddenRoot(g.name)||g.id==="MasterCategory/__Hidden__")continue;const key=fold(g.name),previous=groupCatalog.get(key);if(!previous||previous.hidden&&!g.hidden)groupCatalog.set(key,g);}
 for(const c of categories){
  if(c.deleted||["Category/__ImmediateIncome__","Category/__DeferredIncome__","Category/__Split__"].includes(c.id))continue;
  const raw=String(c.groupName??"").trim(),legacy=(c.hidden||c.groupHidden||hiddenRoot(raw)||c.groupId==="MasterCategory/__Hidden__")?legacyParts(c.name):null;
  const label=stripGuid(legacy?.group||(!raw||hiddenRoot(raw)||c.groupId==="MasterCategory/__Hidden__"?"Other categories":raw))||"Other categories";
  const name=stripGuid(legacy?.name??c.name)||"Uncategorized",gid="group:"+fold(label),cid="category:"+JSON.stringify([fold(label),fold(name)]);
  if(!groups.has(gid)){const preferred=groupCatalog.get(fold(label));groups.set(gid,{id:gid,name:preferred?stripGuid(preferred.name):label,editGroupId:preferred?.id??(legacy||hiddenRoot(raw)?null:c.groupId),isGroup:true,children:[],byName:new Map(),beginning:0,budgeted:0,activity:0,cents:0});}
  const g=groups.get(gid);
  if(!g.byName.has(cid)){const child={id:cid,name,parentId:gid,memberIds:[],records:[],beginning:0,budgeted:0,activity:0,cents:0,hasValue:false};g.byName.set(cid,child);g.children.push(child);}
  const child=g.byName.get(cid);child.memberIds.push(c.id);child.records.push(c);if(!c.hidden&&!c.groupHidden&&!legacy)child.name=name;
  if(fields.slice(0,3).some(f=>Number(c[f]||0)!==0))child.hasValue=true;
  for(const f of fields){const n=Number(c[f]||0);child[f]+=n;g[f]+=n;}
 }
 for(const [id,g] of groups){g.children=g.children.filter(c=>c.hasValue);if(!g.children.length)groups.delete(id);}
 return groups;
}
window.MFPReportCategoryLabel=categoryLabel;
const key="mfp-budget-reconciliation-report-v1";
let view={};try{view=JSON.parse(localStorage.getItem(key)||"{}")||{};}catch{}
function save(){try{localStorage.setItem(key,JSON.stringify(view));}catch{}}
function menu(host,open){const b=button("",open);b.className="mfp-import-source-card";const icon=el("span");icon.className="mfp-import-source-icon";icon.innerHTML="<svg viewBox=\"0 0 24 24\" width=\"28\" height=\"28\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\" style=\"display:block;margin:auto\"><path d=\"M9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3\"/><path d=\"M9 2h6v4H9z\"/><path d=\"m8 14 3 3 5-6\"/></svg>";const label=el("span","Budget Reconciliation"),detail=el("span","Compare account balances with the budget and investigate differences");label.className="mfp-import-source-name";detail.className="mfp-import-source-detail";b.append(icon,label,detail);host.append(b);}
let restoreActivity=null;
function render(host){
 const root=el("section");root.className="mfp-budget-reconciliation";host.append(root);let history=[],revision=null,selected=null,detailSerial=0,loadSerial=0;
 const active=()=>root.isConnected;
 const status=el("p","Calculating reconciliation…","margin:4px 0;font-size:13px");status.setAttribute("role","status");
 const controls=el("div",null,"display:flex;gap:6px;align-items:end;flex-wrap:wrap;margin:4px 0");
 const only=el("select");only.setAttribute("aria-label","History filter");
 for(const [value,label] of [["all","All history"],["differences","Differences only"]]){const option=el("option",label);option.value=value;only.append(option);}
 only.value="differences";
 controls.append(only);
 const overview=el("div"),summary=el("div"),detail=el("div"),hist=el("div");summary.tabIndex=0;summary.setAttribute("aria-label","Selected month reconciliation");root.append(status,overview,hist,summary,detail);
 const num=n=>money(n);
 const grids=new Map();let pendingRestore=null;
 function dataGrid(parent,kind,columns,rows,action,tree=null){
  const wrap=el("div",null,"width:100%;min-width:0;margin:5px 0");
  const search=el("input");search.type="search";search.placeholder="Filter rows";search.setAttribute("aria-label","Filter "+kind);search.style.cssText="width:min(240px,100%);margin:4px 0";
  const gridHost=el("div",null,"width:100%;height:"+Math.min(420,Math.max(100,34+rows.length*27))+"px");gridHost.className="ag-theme-quartz mfp-report-grid";wrap.append(search,gridHost);parent.append(wrap);
  if(!window.MFPGridResize||!window.agGrid?.createGrid){gridHost.textContent="Grid unavailable. Refresh the app.";return;}
  const storage="mfp-report-grid-v1:"+kind;let api,ready=false;
  const persist=()=>{if(ready&&api&&!api.isDestroyed?.())try{localStorage.setItem(storage,JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width,flex:null,...(!tree?{sort:c.sort??null,sortIndex:c.sortIndex??null}:{})}))));}catch{}};
  const defs=columns.map(([field,headerName,width,format])=>({field,headerName,width,minWidth:45,resizable:true,sortable:!tree,...(tree&&field==="activity"?{cellClass:"mfp-report-activity",cellStyle:{cursor:"pointer",textDecoration:"underline",textAlign:"right",fontVariantNumeric:"tabular-nums"}}:{}),...(tree&&field==="name"?{cellRenderer:p=>{const d=p.data;if(!d)return "";const x=el("span",(d.isGroup?(tree.collapsed.has(d.id)?"▸ ":"▾ "):"    ")+d.name,"white-space:pre");if(d.isGroup){x.style.fontWeight="bold";const toggle=el("button",tree.collapsed.has(d.id)?"▸":"▾","border:0;padding:0 4px;background:transparent;color:inherit;cursor:pointer");toggle.type="button";toggle.setAttribute("aria-label","Expand or collapse "+d.name);toggle.onclick=e=>{e.stopPropagation();tree.toggle(d.id,tree.collapsed.has(d.id));tree.refresh?.(d.id);};x.textContent=d.name;x.prepend(toggle);}return x;}}:{}),...(format?{valueFormatter:p=>money(p.value),cellStyle:{textAlign:"right",fontVariantNumeric:"tabular-nums",...(tree&&field==="activity"?{cursor:"pointer",textDecoration:"underline"}:{})}}:{})}));
  api=window.MFPGridResize.createGrid(gridHost,{theme:"legacy",rowData:rows,columnDefs:defs,rowHeight:27,headerHeight:28,suppressDragLeaveHidesColumns:true,animateRows:false,defaultColDef:{resizable:true,sortable:!tree,filter:!tree},getRowStyle:p=>p.data?.isGroup?{fontWeight:"600",backgroundColor:"#edf2f7",color:"#183247"}:undefined,onSortChanged:()=>{if(!tree)persist();},onColumnMoved:p=>{if(p.finished!==false)persist();},onColumnResized:p=>{if(p.finished)persist();},onCellClicked:p=>{if(action&&p.data)action(p.data,p.column.getColId(),p);},onCellKeyDown:p=>{if(action&&p.event.key==="Enter"&&p.data&&!p.event.repeat&&!p.event.ctrlKey&&!p.event.shiftKey&&!p.event.altKey&&!p.event.metaKey){p.event.preventDefault();action(p.data,p.column.getColId(),p);}}});
  try{const saved=JSON.parse(localStorage.getItem(storage)||"null");if(Array.isArray(saved))api.applyColumnState({state:saved.filter(c=>api.getColumn(c.colId)&&Number.isFinite(c.width)&&c.width>0),applyOrder:true});}catch{}ready=true;grids.set(kind,{api,host:gridHost});
  if(tree){
   function refreshTree(focusId,col="name"){api.setGridOption("rowData",tree.rows());api.refreshCells({force:true});if(focusId){for(let i=0;i<api.getDisplayedRowCount();i++){if(api.getDisplayedRowAtIndex(i)?.data?.id===focusId){api.ensureIndexVisible(i);api.setFocusedCell(i,col);break;}}}}
   tree.refresh=refreshTree;search.oninput=()=>{tree.search=search.value;refreshTree();};
   gridHost.addEventListener("keydown",e=>{const keypad=window.MFPTreeKey(e),arrow=e.ctrlKey&&!e.shiftKey&&!e.altKey&&!e.metaKey&&["ArrowUp","ArrowDown"].includes(e.key);if(keypad===null&&!arrow)return;const f=api.getFocusedCell(),d=f&&api.getDisplayedRowAtIndex(f.rowIndex)?.data;if(!d)return;const id=d.isGroup?d.id:d.parentId;if(!id)return;e.preventDefault();e.stopImmediatePropagation();const expand=keypad===null?e.key==="ArrowDown":keypad;if(e.repeat||tree.collapsed.has(id)!==expand)return;tree.toggle(id,expand);refreshTree(expand?d.id:id,f.column.getColId());},true);
  }else search.oninput=()=>api.setGridOption("quickFilterText",search.value);
  const observer=new MutationObserver(()=>{if(!gridHost.isConnected){observer.disconnect();api.destroy();if(grids.get(kind)?.api===api)grids.delete(kind);}});observer.observe(document.body,{childList:true,subtree:true});
 }
 const flagged=r=>r.difference!==0||r.cacheMismatch||!r.complete;
 function filter(){view.only=only.value==="differences";save();if(history.length)drawHistory();}
 only.onchange=filter;
 const visibleHistory=()=>[...(only.value==="differences"?history.filter(flagged):history)].reverse();
 function drawHistory(){
  hist.replaceChildren();
  const bad=history.filter(flagged),rows=visibleHistory();
  overview.replaceChildren();
  const first=bad[0];
  overview.append(el("p",history[0].month+" through "+history.at(-1).month+" · "+history.length+" months checked · "+bad.length+" with a difference or cache warning.","margin:4px 0;font-size:13px"));
  if(first)overview.append(button("First discrepancy: "+first.month,()=>selectMonth(first)));
  else overview.append(el("p","No unexplained differences or cache warnings through the current month.","color:#16703c;margin:4px 0;font-weight:600"));
  hist.append(el("h3","Monthly History","text-align:center;font-size:1.17em;font-weight:700;margin:8px 0"),controls);
  if(!rows.length){hist.append(el("p","No differences to display.","color:#16703c"));return;}
  dataGrid(hist,"history",[["month","Month",100],["account","Accounts",125,true],["bucket","Categories",125,true],["available","Available",115,true],["deferred","Next month",110,true],["difference","Difference",115,true],["change","Delta",100,true]],rows,r=>void selectMonth(r));
  
 }
 function summaryLine(parent,label,value,action){const row=el("div",null,"display:flex;justify-content:space-between;align-items:center;gap:8px;padding:3px 0;border-bottom:1px solid #e4ebf0;font-size:13px");row.append(el("span",label));const n=action?button(num(value),action):el("strong",num(value));n.style.fontVariantNumeric="tabular-nums";if(action)n.style.cssText="border:0;background:transparent;color:#245d91;font-weight:600;text-decoration:underline;padding:3px";row.append(n);parent.append(row);return n;}
 let detailData=null,detailKind=["income","accounts","categories","analysis"].includes(view.tab)?view.tab:"accounts";let tabs=null;
 const moveMonth=step=>{const i=history.findIndex(x=>x.month===selected?.month),r=history[i+step];if(i>=0&&r)void selectMonth(r,true);};
 summary.addEventListener("keydown",e=>{if(e.ctrlKey&&!e.shiftKey&&!e.altKey&&!e.metaKey&&["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();e.stopPropagation();moveMonth(e.key==="ArrowLeft"?-1:1);}});
 async function selectMonth(r,restoreFocus=false){
  if(!r)return;drillSerial++;
  selected=r;view.month=r.month;save();const ticket=++detailSerial;detailData=null;summary.replaceChildren();detail.replaceChildren(el("p","Loading month detail…"));
  const nav=el("div",null,"display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:4px;margin:4px 0;width:100%;box-sizing:border-box");const idx=history.findIndex(x=>x.month===r.month),prev=button("‹",()=>moveMonth(-1)),next=button("›",()=>moveMonth(1));prev.style.cssText="justify-self:start;font-size:1.17em;line-height:1.2;min-width:38px";next.style.cssText="justify-self:end;font-size:1.17em;line-height:1.2;min-width:38px";prev.disabled=idx<=0;next.disabled=idx>=history.length-1;prev.title="Previous month (Ctrl+Left)";next.title="Next month (Ctrl+Right)";const picker=el("input");picker.type="month";picker.style.cssText="justify-self:center;font-family:inherit;font-size:1.17em;font-weight:700;min-width:0;max-width:100%;width:auto;text-align:center;box-sizing:border-box";picker.min=history[0].month;picker.max=history.at(-1).month;picker.value=r.month;picker.setAttribute("aria-label","Reconciliation month and year");picker.onchange=()=>{const chosen=history.find(x=>x.month===picker.value);if(chosen)void selectMonth(chosen,true);else picker.value=r.month;};nav.append(prev,picker,next);summary.append(el("h3","Monthly Reconciliation","text-align:center;font-size:1.17em;font-weight:700;margin:8px 0"),nav);if(restoreFocus)summary.focus({preventScroll:true});
  if(!r.complete)summary.append(el("p","Missing calculation data. The difference cannot be verified.","color:#a02828"));
  summaryLine(summary,"Net on-budget account balances",r.account,()=>showDetail("accounts"));
  summaryLine(summary,"Category ending balances",r.bucket,()=>showDetail("categories"));
  summaryLine(summary,"Available to budget",r.available,()=>showDetail("available"));
  summaryLine(summary,"Income reserved for next month",r.deferred,()=>showDetail("deferred"));
  summaryLine(summary,"Total accounted for",r.accounted);
  const diff=summaryLine(summary,"Unexplained difference",r.difference);diff.style.color=r.difference===0&&r.complete?"#16703c":"#b91c1c";
  summaryLine(summary,"Change from previous month",r.change);
  if(r.cacheMismatch)summary.append(el("p","Budget cache differs from fresh calculation, or data is missing. Fresh accounted-for total: "+money(r.freshAccounted)+".","color:#a02828;font-size:13px"));

  tabs=el("div",null,"display:flex;gap:0;border-bottom:1px solid #aabac8;margin:8px 0 0");tabs.setAttribute("role","tablist");for(const [label,kind] of [["Income","income"],["Accounts","accounts"],["Categories","categories"],["Analysis","analysis"]]){const b=button(label,()=>showDetail(kind));b.dataset.tab=kind;b.setAttribute("role","tab");tabs.append(b);}summary.append(tabs);updateTabs();
  try{const d=await db().loadBudgetReconciliation(r.month);if(!active()||ticket!==detailSerial)return;if(d.revision!==revision){void load();return;}const catalog=await db().loadCategoryCatalog();if(!active()||ticket!==detailSerial)return;detailData={...d,catalog};showDetail(detailKind);}catch(e){if(active()&&ticket===detailSerial)detail.replaceChildren(el("p",e.message));}
 }
 function txGrid(rows,title){detail.append(el("h4",title),el("p",rows.length+" rows · signed total "+money(rows.reduce((s,r)=>s+Number(r.cents||0),0)),"font-size:12px"));dataGrid(detail,"transactions",[["date","Date",106],["account","Account",145],["payee","Payee",165],["category","Category",170],["cents","Amount",110,true]],rows);}
 let drillSerial=0;
 async function drill(kind,id,title,back){
  const ticket=++drillSerial,month=selected?.month;detail.replaceChildren(button("‹ Back to detail",()=>showDetail(back)),el("p","Loading transactions…"));
  try{const d=await db().loadBudgetReconciliation(month,{kind,id});if(!active()||ticket!==drillSerial||selected?.month!==month)return;detail.replaceChildren(button("‹ Back to detail",()=>showDetail(back)));if(d.revision!==revision){detail.append(el("p","Database changed. Reopen the report to recalculate."));return;}txGrid(d.rows,title);}catch(e){if(active()&&ticket===drillSerial)detail.append(el("p",e.message));}
 }
 function activity(d,kind,field,p){const grid=grids.get(kind),origin={kind,id:d.id,col:field,index:p?.node?.rowIndex??0,top:grid?.host.querySelector(".ag-body-viewport")?.scrollTop??0,left:grid?.host.querySelector(".ag-center-cols-viewport")?.scrollLeft??0};const opts={month:selected.month,title:d.name,origin,returnView:origin,categoryIds:kind==="category-tree"&&!d.isInvalid?(d.isGroup?d.children.flatMap(c=>c.memberIds):d.memberIds):[],reportKind:d.isInvalid?"invalid":kind==="accounts"?"account":null,reportId:kind==="accounts"?d.id:null};void window.MFPOpenReportActivity(opts);}
 function updateTabs(){if(!tabs)return;for(const b of tabs.children){const on=b.dataset.tab===detailKind;b.setAttribute("aria-selected",String(on));b.style.cssText="flex:1;border:0;border-bottom:3px solid "+(on?"#245d91":"transparent")+";border-radius:0;background:"+(on?"#e4edf7":"transparent")+";font-weight:"+(on?"700":"400")+";padding:8px 5px;color:#183247";}}
 let openingEditor=false;
 function chooseRecord(records,row){return new Promise(resolve=>{const dialog=el("dialog",null,"width:min(90vw,460px);padding:16px;border:1px solid #173852;border-radius:10px");dialog.append(el("h3","Edit "+row.name),el("p","More than one historical record contributes to this row. Choose the record to edit."));let chosen=null;const ordered=[...records].sort((a,b)=>Number(a.hidden)-Number(b.hidden));ordered.forEach((c,i)=>{const r=row.records.find(x=>x.id===c.id);const b=button((c.hidden?"Historical":"Active")+" record "+(i+1)+" · "+(c.transactionCount||0)+" transactions"+(r?" · Ending "+money(r.cents):""),()=>{chosen=c;dialog.close();});b.style.cssText="display:block;width:100%;margin:4px 0;text-align:left";dialog.append(b);});dialog.append(button("Cancel",()=>dialog.close()));dialog.onclose=()=>{dialog.remove();resolve(chosen);};document.body.append(dialog);dialog.showModal();});}

 async function editCategory(row,kind,p){if(openingEditor||document.querySelector("dialog[open],.editor-overlay"))return;openingEditor=true;try{const catalog=await db().loadCategoryCatalog();if(!active())return;const isGroup=row.isGroup;let item;if(isGroup)item=catalog.groups.find(g=>String(g.id)===String(row.editGroupId));else{const records=catalog.categories.filter(c=>row.memberIds.includes(c.id));const relevant=records.filter(c=>row.records.some(r=>r.id===c.id&&["beginning","budgeted","activity","cents"].some(f=>Number(r[f]||0)!==0)));const choices=relevant.length?relevant:records;if(choices.length>1){item=await chooseRecord(choices,row);if(!item)return;}else item=choices[0];}if(!item){alert("No editable category is associated with this row.");return;}const origin={kind,id:row.id,col:"name",index:p?.node?.rowIndex??0};const legacy=!isGroup?legacyParts(item.name):null;const options=legacy?{displayName:legacy.name,encodeName:(name,groupId)=>String(groupId)===String(item.groupId)?(name===legacy.name?item.name:[legacy.group,name,legacy.suffix].join(" ` ")):name}:null;window.MFPEditBudgetCategory(isGroup?"editGroup":"editCategory",item,catalog.groups.filter(g=>!/^__internal__$/i.test(g.name||"")&&g.id!=="MasterCategory/__Internal__"),async()=>{if(active()){await load();focusOrigin(origin);}},catalog._occ,options);}catch(e){alert(e.message);}finally{openingEditor=false;}}
 function focusOrigin(o){const g=grids.get(o.kind);if(!g)return;const a=g.api;let index=-1;for(let i=0;i<a.getDisplayedRowCount();i++)if(a.getDisplayedRowAtIndex(i)?.data?.id===o.id){index=i;break;}if(index<0)index=Math.min(o.index||0,a.getDisplayedRowCount()-1);if(index>=0){a.ensureIndexVisible(index);a.setFocusedCell(index,a.getColumn(o.col)?o.col:a.getAllDisplayedColumns()[0]);const v=g.host.querySelector(".ag-body-viewport");if(v&&o.top!=null)v.scrollTop=o.top;const h=g.host.querySelector(".ag-center-cols-viewport");if(h&&o.left!=null)h.scrollLeft=o.left;}}
 function showDetail(kind){
  drillSerial++;if(!detailData||!selected)return;
  const d=detailData,r=selected;if(kind==="available"||kind==="deferred")kind="income";if(!["income","accounts","categories","analysis"].includes(kind))kind="accounts";detailKind=kind;view.tab=kind;save();updateTabs();detail.replaceChildren();detail.setAttribute("role","tabpanel");
  if(kind==="accounts"){detail.append(el("h3","On-budget account balances"),el("p","Select the account name to edit its setup, or the balance to see its ledger through month end.","font-size:12px"));dataGrid(detail,"accounts",[["name","Account",210],["cents","Balance",125,true]],d.accounts.filter(a=>Number(a.cents)!==0||Number(a.activityCount)>0),(a,field,p)=>{if(field==="name")void window.MFPEditReportAccount(a.id);else if(field==="cents")activity(a,"accounts",field,p);});return;}
  if(kind==="categories"){
   detail.append(el("h3","Category ending balances"),el("p","Category name opens its editor; Actual opens the Budget activity popup. Ctrl+Up / keypad Minus collapse; Ctrl+Down / keypad Plus expand a group.","font-size:12px"));
   const groups=logicalCategories(d.categories,d.catalog);
   const tree={collapsed:new Set(Array.isArray(view.collapsed)?view.collapsed:[]),search:"",toggle(id,expand){if(expand)this.collapsed.delete(id);else this.collapsed.add(id);view.collapsed=[...this.collapsed];save();},rows(){const out=[],q=this.search.trim().toLowerCase();if(d.invalid.length&&(!q||"uncategorized invalid".includes(q)))out.push({id:"__invalid__",name:"Uncategorized / invalid",isInvalid:true,beginning:null,budgeted:null,activity:d.invalid.reduce((n,t)=>n+Number(t.cents||0),0),cents:null});for(const g of groups.values()){const children=q&&!g.name.toLowerCase().includes(q)?g.children.filter(c=>c.name.toLowerCase().includes(q)):g.children;if(!children.length)continue;out.push(g);if(q||!this.collapsed.has(g.id))out.push(...children);}return out;}};
   dataGrid(detail,"category-tree",[["name","Category",230],["beginning","Beginning",110,true],["budgeted","Budget",110,true],["activity","Actual",110,true],["cents","End",110,true]],tree.rows(),(c,field,p)=>{if(field==="activity"){activity(c,"category-tree",field,p);return;}if(field==="name"&&!c.isInvalid&&(!c.isGroup||c.editGroupId))void editCategory(c,"category-tree",p);},tree);
   const omitted=d.categories.filter(c=>c.deleted&&Number(c.cents||0)!==0);if(omitted.length)detail.append(el("p","Unexpected historical balance in a deleted or missing category; review invalid activity.","font-size:12px;color:#a02828"));
   return;
  }
  if(kind==="analysis"){
   summaryLine(detail,"Account movement minus budget lines",r.ledgerVsLines);summaryLine(detail,"Budget lines minus change in accounted funds",r.budgetVsLines);
   if(r.change===0&&r.difference!==0)detail.append(el("p","This month carries forward an earlier difference."));
   if(r.cacheMismatch)detail.append(el("p","Budget cache differs from the fresh calculation or data is missing.","color:#a02828"));
   if(r.difference===0&&!r.cacheMismatch)detail.append(el("p","No unexplained discrepancy in this month."));
   if(d.invalid.length)detail.append(button("Review uncategorized transactions",()=>{const origin={kind:"analysis",id:"__invalid__",col:"activity"};void window.MFPOpenReportActivity({month:r.month,title:"Uncategorized transactions",reportKind:"invalid",categoryIds:[],origin,returnView:origin});}));
   if(r.ledgerVsLines!==0&&d.candidates.length){detail.append(el("p","Transfer and split candidates to review (not necessarily errors).","font-size:12px"));dataGrid(detail,"diagnostic-candidates",[["date","Date",106],["account","Account",145],["payee","Payee",165],["category","Category",170],["cents","Amount",110,true]],d.candidates.map(t=>({...t,category:categoryLabel(t.category)})));}
   return;
  }
  if(kind==="income"){const m=d.summary||{};const rows=[{id:"income",name:"Income this month",cents:Number(m.immediate||0)+Number(m.deferred_released||0)},{id:"deferred",name:"Income next month",cents:Number(m.deferred_received||0)}];dataGrid(detail,"income",[["name","Income",230],["cents","Amount",130,true]],rows,(x,field,p)=>{const g=grids.get("income"),origin={kind:"income",id:x.id,col:field,index:p.node.rowIndex,top:g?.host.querySelector(".ag-body-viewport")?.scrollTop||0};void window.MFPOpenReportActivity({month:r.month,title:x.name,categoryIds:[],reportKind:x.id,origin,returnView:origin});});for(const [label,value] of [["Unbudgeted before prior overspending",Number(m.carryover||0)+Number(m.previous_overspending||0)],["Prior overspending adjustment",-Number(m.previous_overspending||0)],["Budgeted",-Number(m.budgeted||0)],["Available to budget",m.available]])summaryLine(detail,label,value);return;}
 }

 async function load(){
  const ticket=++loadSerial;detailSerial++;drillSerial++;status.textContent="Calculating reconciliation…";
  try{const d=await db().loadBudgetReconciliation();if(!active()||ticket!==loadSerial)return;history=d.history.filter(r=>r.month<=currentMonth());revision=d.revision;if(!history.length){status.textContent="No budget history available through the current month.";overview.replaceChildren();summary.replaceChildren();detail.replaceChildren();hist.replaceChildren();return;}delete view.start;delete view.end;save();
  status.textContent="Month-end ledger balances · all on-budget accounts and all categories · all transaction statuses"+(d.undated?" · Undated ledger activity: "+money(d.undated):"")+". Historical balances use current on-budget account classification.";
  selected=null;drawHistory();await selectMonth(history.find(r=>r.month===(pendingRestore?.month||view.month))||history.at(-1));reopen();
  }catch(e){if(active()&&ticket===loadSerial)status.textContent="Could not calculate report: "+e.message;}
 }
 restoreActivity=async saved=>{
  if(!active())return;
  pendingRestore=saved;const origin=saved.origin||{};detailKind=origin.kind==="accounts"?"accounts":origin.kind==="income"?"income":origin.kind==="analysis"?"analysis":"categories";
  if(!history.length)return;
  const month=history.find(r=>r.month===saved.month);if(!month)return;
  if(!detailData||selected?.month!==month.month)await selectMonth(month);else showDetail(detailKind);
  reopen();
 };
 function reopen(){const saved=pendingRestore;if(!saved||!active()||!detailData||selected?.month!==saved.month)return;pendingRestore=null;const o=saved.origin||{},g=grids.get(o.kind);if(g){const a=g.api;let index=-1;for(let i=0;i<a.getDisplayedRowCount();i++)if(a.getDisplayedRowAtIndex(i)?.data?.id===o.id){index=i;break;}if(index<0)index=Math.min(o.index||0,a.getDisplayedRowCount()-1);if(index>=0){a.ensureIndexVisible(index);a.setFocusedCell(index,a.getColumn(o.col)?o.col:a.getAllDisplayedColumns()[0]);const viewport=g.host.querySelector(".ag-body-viewport");if(viewport)viewport.scrollTop=o.top||0;const h=g.host.querySelector(".ag-center-cols-viewport");if(h)h.scrollLeft=o.left||0;}}
   void window.MFPOpenReportActivity(saved,true);
 }
 void load();
}
window.MFPBudgetReconciliationReport=Object.freeze({menu,render,restoreActivity:view=>restoreActivity?.(view)});
})();
