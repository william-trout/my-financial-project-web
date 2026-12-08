/* Read-only budget reconciliation diagnostic report. All amounts are integer cents. */
(function(){
"use strict";
const db=()=>window.MFPInstalledDatabase;
const money=n=>n==null?"—":(n/100).toLocaleString("en-US",{style:"currency",currency:"USD"});
const el=(tag,text,style)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;if(style)x.style.cssText=style;return x;};
const button=(text,fn)=>{const b=el("button",text);b.type="button";b.onclick=fn;return b;};
const currentMonth=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");};
const key="mfp-budget-reconciliation-report-v1";
let view={};try{view=JSON.parse(localStorage.getItem(key)||"{}")||{};}catch{}
function save(){try{localStorage.setItem(key,JSON.stringify(view));}catch{}}
function menu(host,open){const b=button("",open);b.className="tile";b.style.cssText="width:100%;min-height:82px";b.append(el("span","✓","font-size:26px"),el("strong","Budget Reconciliation"),el("small","Compare account balances with the budget and investigate differences"));host.append(b);}
let restoreActivity=null;
function render(host){
 const root=el("section");root.className="mfp-budget-reconciliation";host.append(root);let history=[],revision=null,selected=null,detailSerial=0,loadSerial=0;
 const active=()=>root.isConnected;
 const status=el("p","Calculating reconciliation…","margin:4px 0;font-size:13px");status.setAttribute("role","status");
 const controls=el("div",null,"display:flex;gap:6px;align-items:end;flex-wrap:wrap;margin:4px 0");
 const only=el("select");only.setAttribute("aria-label","History filter");
 for(const [value,label] of [["all","All history"],["differences","Differences only"]]){const option=el("option",label);option.value=value;only.append(option);}
 only.value="differences";
 const reload=button("Refresh",load);reload.title="Recalculate the entire report using the current working database";controls.append(only);
 const overview=el("div"),summary=el("div"),detail=el("div"),hist=el("div");summary.tabIndex=0;summary.setAttribute("aria-label","Selected month reconciliation");root.append(status,overview,hist,summary,detail);
 const num=n=>money(n);
 const grids=new Map();let pendingRestore=null;
 function dataGrid(parent,kind,columns,rows,action,tree=null){
  const wrap=el("div",null,"width:100%;min-width:0;margin:5px 0");
  const search=el("input");search.type="search";search.placeholder="Filter rows";search.setAttribute("aria-label","Filter "+kind);search.style.cssText="width:min(240px,100%);margin:4px 0";
  const gridHost=el("div",null,"width:100%;height:"+Math.min(420,Math.max(100,34+rows.length*27))+"px");gridHost.className="ag-theme-quartz mfp-report-grid";wrap.append(search,gridHost);parent.append(wrap);
  if(!window.MFPGridResize||!window.agGrid?.createGrid){gridHost.textContent="Grid unavailable. Refresh the app.";return;}
  const storage="mfp-report-grid-v1:"+kind;let api,ready=false;
  const persist=()=>{if(ready&&api&&!api.isDestroyed?.())try{localStorage.setItem(storage,JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width,flex:null}))));}catch{}};
  const defs=columns.map(([field,headerName,width,format])=>({field,headerName,width,minWidth:45,resizable:true,sortable:!tree,...(tree&&field==="activity"?{cellClass:"mfp-report-activity",cellStyle:{cursor:"pointer",textDecoration:"underline",textAlign:"right",fontVariantNumeric:"tabular-nums"}}:{}),...(tree&&field==="name"?{cellRenderer:p=>{const d=p.data;if(!d)return "";const x=el("span",(d.isGroup?(tree.collapsed.has(d.id)?"▸ ":"▾ "):"    ")+d.name,"white-space:pre");if(d.isGroup)x.style.fontWeight="bold";return x;}}:{}),...(format?{valueFormatter:p=>money(p.value),cellStyle:{textAlign:"right",fontVariantNumeric:"tabular-nums",...(tree&&field==="activity"?{cursor:"pointer",textDecoration:"underline"}:{})}}:{})}));
  api=window.MFPGridResize.createGrid(gridHost,{theme:"legacy",rowData:rows,columnDefs:defs,rowHeight:27,headerHeight:28,suppressDragLeaveHidesColumns:true,animateRows:false,defaultColDef:{resizable:true,sortable:!tree,filter:!tree},getRowStyle:p=>p.data?.isGroup?{fontWeight:"600",backgroundColor:"#edf2f7",color:"#183247"}:undefined,onColumnMoved:p=>{if(p.finished!==false)persist();},onColumnResized:p=>{if(p.finished)persist();},onCellClicked:p=>{if(action&&p.data)action(p.data,p.column.getColId(),p);},onCellKeyDown:p=>{if(action&&p.event.key==="Enter"&&p.data&&!p.event.repeat&&!p.event.ctrlKey&&!p.event.shiftKey&&!p.event.altKey&&!p.event.metaKey){p.event.preventDefault();action(p.data,p.column.getColId(),p);}}});
  try{const saved=JSON.parse(localStorage.getItem(storage)||"null");if(Array.isArray(saved))api.applyColumnState({state:saved.filter(c=>api.getColumn(c.colId)&&Number.isFinite(c.width)&&c.width>0),applyOrder:true});}catch{}ready=true;grids.set(kind,{api,host:gridHost});
  if(tree){
   function refreshTree(focusId,col="name"){api.setGridOption("rowData",tree.rows());api.refreshCells({force:true});if(focusId){for(let i=0;i<api.getDisplayedRowCount();i++){if(api.getDisplayedRowAtIndex(i)?.data?.id===focusId){api.ensureIndexVisible(i);api.setFocusedCell(i,col);break;}}}}
   tree.refresh=refreshTree;search.oninput=()=>{tree.search=search.value;refreshTree();};
   gridHost.addEventListener("keydown",e=>{if(!e.ctrlKey||e.shiftKey||e.altKey||e.metaKey||!["ArrowUp","ArrowDown"].includes(e.key))return;const f=api.getFocusedCell(),d=f&&api.getDisplayedRowAtIndex(f.rowIndex)?.data;if(!d)return;const id=d.isGroup?d.id:d.parentId;if(!id)return;e.preventDefault();e.stopImmediatePropagation();tree.toggle(id,e.key==="ArrowDown");refreshTree(e.key==="ArrowUp"?id:d.id,f.column.getColId());},true);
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
  hist.append(el("h3","Monthly history"),el("p","Change in difference = this month’s difference minus the previous calendar month’s difference.","font-size:12px;margin:3px 0"),controls);
  if(!rows.length){hist.append(el("p","No differences to display.","color:#16703c"));return;}
  dataGrid(hist,"history",[["month","Month",100],["account","Accounts",125,true],["bucket","Categories",125,true],["available","Available",115,true],["deferred","Next month",110,true],["difference","Difference",115,true],["change","Change in difference",155,true]],rows,r=>void selectMonth(r));
  
 }
 function summaryLine(parent,label,value,action){const row=el("div",null,"display:flex;justify-content:space-between;align-items:center;gap:8px;padding:3px 0;border-bottom:1px solid #e4ebf0;font-size:13px");row.append(el("span",label));const n=action?button(num(value),action):el("strong",num(value));n.style.fontVariantNumeric="tabular-nums";if(action)n.style.cssText="border:0;background:transparent;color:#245d91;font-weight:600;text-decoration:underline;padding:3px";row.append(n);parent.append(row);return n;}
 let detailData=null,detailKind="issues";
 const moveMonth=step=>{const i=history.findIndex(x=>x.month===selected?.month),r=history[i+step];if(i>=0&&r)void selectMonth(r,true);};
 summary.addEventListener("keydown",e=>{if(e.ctrlKey&&!e.shiftKey&&!e.altKey&&!e.metaKey&&["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();e.stopPropagation();moveMonth(e.key==="ArrowLeft"?-1:1);}});
 async function selectMonth(r,restoreFocus=false){
  if(!r)return;drillSerial++;
  selected=r;view.month=r.month;save();const ticket=++detailSerial;detailData=null;summary.replaceChildren();detail.replaceChildren(el("p","Loading month detail…"));
  const nav=el("div",null,"display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:4px 0");const idx=history.findIndex(x=>x.month===r.month),prev=button("‹",()=>moveMonth(-1)),next=button("›",()=>moveMonth(1));prev.disabled=idx<=0;next.disabled=idx>=history.length-1;prev.title="Previous month (Ctrl+Left)";next.title="Next month (Ctrl+Right)";const picker=el("input");picker.type="month";picker.min=history[0].month;picker.max=history.at(-1).month;picker.value=r.month;picker.setAttribute("aria-label","Reconciliation month and year");picker.onchange=()=>{const chosen=history.find(x=>x.month===picker.value);if(chosen)void selectMonth(chosen,true);else picker.value=r.month;};nav.append(prev,picker,next,reload);summary.append(el("h3","Month reconciliation"),nav);if(restoreFocus)summary.focus({preventScroll:true});
  if(!r.complete)summary.append(el("p","Missing calculation data. The difference cannot be verified.","color:#a02828"));
  summaryLine(summary,"Net on-budget account balances",r.account,()=>showDetail("accounts"));
  summaryLine(summary,"Category ending balances",r.bucket,()=>showDetail("categories"));
  summaryLine(summary,"Available to budget",r.available,()=>showDetail("available"));
  summaryLine(summary,"Income reserved for next month",r.deferred,()=>showDetail("deferred"));
  summaryLine(summary,"Total accounted for",r.accounted);
  const diff=summaryLine(summary,"Unexplained difference",r.difference);diff.style.color=r.difference===0&&r.complete?"#16703c":"#b91c1c";
  summaryLine(summary,"Change from previous month",r.change);
  if(r.cacheMismatch)summary.append(el("p","Budget cache differs from fresh calculation, or data is missing. Fresh accounted-for total: "+money(r.freshAccounted)+".","color:#a02828;font-size:13px"));
  const bar=el("div",null,"display:flex;flex-wrap:wrap;gap:5px;margin:6px 0");for(const [label,kind] of [["Investigate Difference","issues"],["Accounts","accounts"],["Categories","categories"],["Income","income"]])bar.append(button(label,()=>showDetail(kind)));summary.append(bar);
  try{const d=await db().loadBudgetReconciliation(r.month);if(!active()||ticket!==detailSerial)return;if(d.revision!==revision){detail.replaceChildren(el("p","Database changed during this report. Press Refresh."));return;}detailData=d;showDetail(detailKind);}catch(e){if(active()&&ticket===detailSerial)detail.replaceChildren(el("p",e.message));}
 }
 function txGrid(rows,title){detail.append(el("h4",title),el("p",rows.length+" rows · signed total "+money(rows.reduce((s,r)=>s+Number(r.cents||0),0)),"font-size:12px"));dataGrid(detail,"transactions",[["date","Date",106],["account","Account",145],["payee","Payee",165],["category","Category",170],["cents","Amount",110,true]],rows);}
 let drillSerial=0;
 async function drill(kind,id,title,back){
  const ticket=++drillSerial,month=selected?.month;detail.replaceChildren(button("‹ Back to detail",()=>showDetail(back)),el("p","Loading transactions…"));
  try{const d=await db().loadBudgetReconciliation(month,{kind,id});if(!active()||ticket!==drillSerial||selected?.month!==month)return;detail.replaceChildren(button("‹ Back to detail",()=>showDetail(back)));if(d.revision!==revision){detail.append(el("p","Database changed. Press Refresh."));return;}txGrid(d.rows,title);}catch(e){if(active()&&ticket===drillSerial)detail.append(el("p",e.message));}
 }
 function activity(d,kind,field,p){const grid=grids.get(kind),origin={kind,id:d.id,col:field,index:p?.node?.rowIndex??0,top:grid?.host.querySelector(".ag-body-viewport")?.scrollTop??0,left:grid?.host.querySelector(".ag-center-cols-viewport")?.scrollLeft??0};const opts={month:selected.month,title:d.name,origin,returnView:origin,categoryIds:kind==="category-tree"&&!d.isInvalid?(d.isGroup?d.children.map(c=>c.id):[d.id]):[],reportKind:d.isInvalid?"invalid":kind==="accounts"?"account":null,reportId:kind==="accounts"?d.id:null};void window.MFPOpenReportActivity(opts);}
 function showDetail(kind){
  drillSerial++;if(!detailData||!selected)return;
  const d=detailData,r=selected;detailKind=kind;detail.replaceChildren();
  if(kind==="accounts"){detail.append(el("h3","On-budget account balances"),el("p","Select an account to see its ledger through month end. Closed historical accounts are included if still on-budget.","font-size:12px"));dataGrid(detail,"accounts",[["name","Account",210],["cents","Balance",125,true]],d.accounts.filter(a=>Number(a.cents)!==0||Number(a.activityCount)>0),(a,field,p)=>activity(a,"accounts",field,p));return;}
  if(kind==="categories"){
   detail.append(el("h3","Category ending balances"),el("p","Hidden flags are ignored; deleted categories and inactive rows are omitted. Ctrl+Up / Ctrl+Down collapse or expand a group. Click Actual or press Enter in that cell to open the Budget activity popup.","font-size:12px"));
   const fields=["beginning","budgeted","activity","cents"],groups=new Map();
   for(const c of d.categories){if(!fields.slice(0,3).some(f=>Number(c[f]||0)!==0)||c.deleted)continue;const id="group:"+String(c.groupId??"");if(!groups.has(id))groups.set(id,{id,name:c.groupName||"Other categories",isGroup:true,children:[],beginning:0,budgeted:0,activity:0,cents:0});const g=groups.get(id);g.children.push({...c,parentId:id});for(const f of fields)g[f]+=Number(c[f]||0);}
   const tree={collapsed:new Set(Array.isArray(view.collapsed)?view.collapsed:[]),search:"",toggle(id,expand){if(expand)this.collapsed.delete(id);else this.collapsed.add(id);view.collapsed=[...this.collapsed];save();},rows(){const out=[],q=this.search.trim().toLowerCase();if(d.invalid.length&&(!q||"uncategorized invalid".includes(q)))out.push({id:"__invalid__",name:"Uncategorized / invalid",isInvalid:true,beginning:null,budgeted:null,activity:d.invalid.reduce((n,t)=>n+Number(t.cents||0),0),cents:null});for(const g of groups.values()){const children=q&&!g.name.toLowerCase().includes(q)?g.children.filter(c=>c.name.toLowerCase().includes(q)):g.children;if(!children.length)continue;out.push(g);if(q||!this.collapsed.has(g.id))out.push(...children);}return out;}};
   dataGrid(detail,"category-tree",[["name","Category",230],["beginning","Beginning",110,true],["budgeted","Budget",110,true],["activity","Actual",110,true],["cents","End",110,true]],tree.rows(),(c,field,p)=>{if(field==="activity"){activity(c,"category-tree",field,p);return;}if(c.isGroup&&field==="name"){tree.toggle(c.id,tree.collapsed.has(c.id));tree.refresh?.(c.id);}},tree);
   const omitted=d.categories.filter(c=>c.deleted&&Number(c.cents||0)!==0);if(omitted.length)detail.append(el("p","Unexpected historical balance in a deleted or missing category; review invalid activity.","font-size:12px;color:#a02828"));
   return;
  }
  if(kind==="available"){const s=d.summary||{};detail.append(el("h3","Available to budget calculation"));for(const [label,value] of [["Unbudgeted before prior overspending",Number(s.carryover||0)+Number(s.previous_overspending||0)],["Prior overspending adjustment",-Number(s.previous_overspending||0)],["Income this month",Number(s.immediate||0)+Number(s.deferred_released||0)],["Budgeted",-Number(s.budgeted||0)],["Available",s.available]])summaryLine(detail,label,value);detail.append(button("View income transactions",()=>showDetail("income")));return;}
  if(kind==="income"||kind==="deferred"){void drill(kind,null,kind==="income"?"Income available this month":"Income reserved for next month","issues");return;}
  detail.append(el("h3","Discrepancy analysis"));
  if(r.change===0&&r.difference!==0)detail.append(el("p","This month carries an earlier difference forward. Investigate the first month where the difference changed."));
  if(r.difference===0&&!r.cacheMismatch)detail.append(el("p","The account and budget totals agree for this month.","color:#16703c;font-weight:600"));
  detail.append(el("p","The two components below explain the month's change in discrepancy. Candidate transactions are not automatically classified as errors.","font-size:12px"));
  summaryLine(detail,"Account movement minus budget lines",r.ledgerVsLines);
  summaryLine(detail,"Budget lines minus change in accounted funds",r.budgetVsLines);
  if(d.invalid.length)txGrid(d.invalid,"Unassigned or invalid category activity (review candidates)");
  else detail.append(el("p","No invalid or unassigned budget lines this month.","font-size:12px"));
  if(r.ledgerVsLines!==0&&d.candidates.length)txGrid(d.candidates,"Transfers and split transactions to review");
  if(r.cacheMismatch)detail.append(el("p","A cache warning needs investigation independently of the ledger difference."));
 }
 async function load(){
  const ticket=++loadSerial;detailSerial++;drillSerial++;reload.disabled=true;status.textContent="Calculating reconciliation…";
  try{const d=await db().loadBudgetReconciliation();if(!active()||ticket!==loadSerial)return;history=d.history.filter(r=>r.month<=currentMonth());revision=d.revision;if(!history.length){status.textContent="No budget history available through the current month.";overview.replaceChildren();summary.replaceChildren();detail.replaceChildren();hist.replaceChildren();return;}delete view.start;delete view.end;save();
  status.textContent="Month-end ledger balances · all on-budget accounts and all categories · all transaction statuses"+(d.undated?" · Undated ledger activity: "+money(d.undated):"")+". Historical balances use current on-budget account classification.";
  selected=null;drawHistory();await selectMonth(history.find(r=>r.month===(pendingRestore?.month||view.month))||history.at(-1));reopen();
  }catch(e){if(active()&&ticket===loadSerial)status.textContent="Could not calculate report: "+e.message;}finally{if(active()&&ticket===loadSerial)reload.disabled=false;}
 }
 restoreActivity=async saved=>{
  if(!active())return;
  pendingRestore=saved;const origin=saved.origin||{};detailKind=origin.kind==="accounts"?"accounts":"categories";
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
