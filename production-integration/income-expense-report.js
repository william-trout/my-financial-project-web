/* Income and Expense report: budget activity, expandable category/payee hierarchy. */
(function(){
"use strict";
const el=(tag,text,style)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(style)e.style.cssText=style;return e;};
const button=(text,action)=>{const b=el("button",text);b.type="button";b.onclick=action;return b;};
const money=c=>(Number(c||0)/100).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
const periodOf=(date,mode)=>date.slice(0,mode==="year"?4:7);
function periods(from,to,mode){const result=[];let y=Number(from.slice(0,4)),m=mode==="year"?1:Number(from.slice(5,7)),end=periodOf(to,mode);for(let i=0;i<12000;i++){const k=String(y).padStart(4,"0")+(mode==="year"?"":"-"+String(m).padStart(2,"0"));if(k>end)break;result.push(k);if(mode==="year")y++;else if(++m>12){m=1;y++;}}return result;}
function buildReport(postings,categories,mode,selectedIds){
 const catalog=new Map(categories.map(c=>[String(c.id),c])),nodes=new Map(),order=new Map(categories.map((c,i)=>[String(c.id),i]));
 function node(id,name,depth,parent=null){let n=nodes.get(id);if(!n){n={id,name,depth,children:[],values:{},total:0,lines:[],order:Infinity};nodes.set(id,n);if(parent)parent.children.push(n);}return n;}
 const income=node("income","Income",0),expenses=node("expenses","Expenses",0),net=node("net","Net Income",0);
 function categoryNode(c,section){const group=node(JSON.stringify([section.id,c.groupId||c.group||"other"]),c.group||"Other",1,section),cat=node(JSON.stringify([group.id,c.id]),c.name,2,group);cat.order=order.get(String(c.id));group.order=Math.min(group.order,cat.order);return [group,cat];}
 function add(n,p,value){const key=periodOf(p.date,mode);n.values[key]=(n.values[key]||0)+value;n.total+=value;n.lines.push(p);}
 for(const id of selectedIds||[]){const c=catalog.get(String(id));if(c&&!c.optional)categoryNode(c,c.income?income:expenses);}
 for(const p of postings){const c=catalog.get(String(p.categoryId));if(!c)continue;const isIncome=!!c.income,section=isIncome?income:expenses,value=isIncome?Number(p.cents):-Number(p.cents),[group,cat]=categoryNode(c,section),payee=node(JSON.stringify([cat.id,p.payeeKey||p.displayPayee||p.payee]),p.displayPayee||p.payee||"(No payee)",3,cat);for(const n of [section,group,cat,payee])add(n,p,value);add(net,p,Number(p.cents));}
 const byOrder=(a,b)=>a.order-b.order||a.name.localeCompare(b.name);
 for(const section of [income,expenses]){section.children.sort(byOrder);for(const g of section.children){g.children.sort(byOrder);for(const c of g.children)c.children.sort((a,b)=>a.name.localeCompare(b.name));}}return {roots:[income,expenses,net],nodes};
}
let saved=null,active=null,activity=null;
function menu(host,open){const b=button("",open);b.className="tile";b.style.cssText="width:100%;min-height:82px";b.append(el("span","$","font-size:26px"),el("strong","Income and Expense"),el("small","Monthly or annual budget activity with drilldown and print"));host.append(b);}
function closeActivity(){if(!activity)return;const a=activity;activity=null;a.internal=true;a.api?.destroy();if(a.dialog.open)a.dialog.close();a.dialog.remove();}
function restoreActivity(view){if(active?.root.isConnected)active.restore(view);}
function render(host){
 const root=el("section",null,"min-width:0;display:flex;flex-direction:column;gap:5px");root.className="mfp-income-expense";host.append(root);
 const controls=el("div",null,"display:flex;align-items:center;gap:5px;flex-wrap:wrap"),summary=el("div","","font-size:12px;color:#40566a"),status=el("div","Loading report filter…","font-size:13px");status.setAttribute("role","status");
 const gh=el("div",null,"width:100%;height:50vh;min-height:140px");gh.className="ag-theme-quartz mfp-report-grid";
 let catalog=null,filter=null,model=null,postings=[],api=null,expanded=new Set(["income","expenses"]),mode="month",serial=0,signature="",pending=null,lastOrigin=null;
 const options={onBudgetOnly:true};
 const filterButton=button("Filter…",()=>{if(!catalog)return;window.MFPReportFilter.open(catalog,filter,next=>{filter=next;expanded=new Set(["income","expenses"]);lastOrigin=null;void load();},options);});filterButton.disabled=true;
 const month=button("Monthly",()=>setMode("month")),year=button("Annual",()=>setMode("year")),expandAll=button("Expand all",()=>{if(!model)return;expanded=new Set([...model.nodes.values()].filter(n=>n.children.length).map(n=>n.id));refresh();}),collapse=button("Collapse all",()=>{expanded=new Set();refresh();}),print=button("Print",printReport);print.disabled=true;controls.append(filterButton,month,year,expandAll,collapse,print);root.append(controls,summary,status,gh);
 const connected=()=>root.isConnected;
 function save(){if(filter)saved={signature,filter:window.MFPReportFilter.copy(filter),mode,expanded:[...expanded],origin:lastOrigin};}
 function setMode(next){if(mode===next||!model)return;mode=next;lastOrigin=null;rebuild();save();}
 function flatten(){const rows=[];const walk=n=>{rows.push(n);if(expanded.has(n.id))n.children.forEach(walk);};model.roots.forEach(walk);return rows;}
 function focus(id,col="name"){if(!api||!id)return;for(let i=0;i<api.getDisplayedRowCount();i++){if(api.getDisplayedRowAtIndex(i)?.data?.id===id){api.ensureIndexVisible(i);api.setFocusedCell(i,api.getColumn(col)?col:"name");break;}}}
 function refresh(id,col="name"){if(!api||!model)return;api.setGridOption("rowData",flatten());api.refreshCells({force:true});save();if(id)focus(id,col);}
 function resize(){if(!connected())return;const main=document.querySelector("main"),rect=gh.getBoundingClientRect(),bottom=Math.min(window.innerHeight,main?.getBoundingClientRect().bottom||window.innerHeight);gh.style.height=Math.max(140,bottom-rect.top-8)+"px";}
 function printReport(){
  if(!model)return;const w=window.open("","_blank");if(!w){alert("Allow popups to print this report.");return;}
  const doc=w.document;doc.title="Income and Expense";const style=doc.createElement("style");style.textContent="@page{size:landscape;margin:9mm}body{font:10px Arial;color:#172b3c}h1{font-size:20px;margin:0 0 5px}p{margin:4px 0 8px}table{border-collapse:collapse;width:100%;font-size:9px}th,td{padding:4px 5px;border-bottom:1px solid #bdc8d2;text-align:right;white-space:nowrap}th:first-child,td:first-child{text-align:left;white-space:normal}thead{display:table-header-group}tr{break-inside:avoid}tr.major{font-weight:bold;background:#e5ecf2}tr.group{font-weight:bold}th:last-child,td:last-child{font-weight:bold;border-left:1px solid #9aafc0}@media print{button{display:none}}";doc.head.append(style);
  const heading=doc.createElement("h1");heading.textContent="My Financial Project — Income and Expense";const details=doc.createElement("p");details.textContent=window.MFPReportFilter.summarize(filter)+" · "+(mode==="year"?"Annual":"Monthly");doc.body.append(heading,details);
  const keys=periods(filter.from,filter.to,mode),rows=flatten();
  // Keep all dates and the overall total, with repeated headings on wide reports.
  const chunks=[];for(let i=0;i<keys.length;i+=12)chunks.push(keys.slice(i,i+12));
  for(const chunk of chunks){const table=doc.createElement("table"),thead=doc.createElement("thead"),tr=doc.createElement("tr");for(const v of ["Category / Payee",...chunk,"Total"]){const th=doc.createElement("th");th.textContent=v;tr.append(th);}thead.append(tr);table.append(thead);const body=doc.createElement("tbody");for(const n of rows){const tr=doc.createElement("tr");tr.className=n.depth===0?"major":n.depth===1?"group":"";for(const [i,v] of [n.name,...chunk.map(k=>money(n.values[k])),money(n.total)].entries()){const td=doc.createElement("td");td.textContent=v;if(i===0)td.style.paddingLeft=(5+n.depth*10)+"px";tr.append(td);}body.append(tr);}table.append(body);doc.body.append(table);if(chunk!==chunks.at(-1))table.style.breakAfter="page";}
  const note=doc.createElement("p");note.textContent="Budget activity basis; income is shown by transaction date. Expenses shown as positive outflows; refunds reduce expenses.";doc.body.append(note);const b=doc.createElement("button");b.textContent="Print";b.onclick=()=>w.print();doc.body.append(b);w.focus();w.print();
 }
 function rebuild(){
  if(!connected())return;model=buildReport(postings,catalog.categories,mode,filter.categoryIds);summary.textContent=window.MFPReportFilter.summarize(filter);for(const [b,m] of [[month,"month"],[year,"year"]]){b.setAttribute("aria-pressed",String(mode===m));b.style.fontWeight=mode===m?"700":"400";b.style.backgroundColor=mode===m?"#dce9f4":"";}
  const keys=periods(filter.from,filter.to,mode),columnKey="mfp-income-expense-columns:"+mode;
  const amount=(key,headerName)=>({colId:key,headerName,width:110,minWidth:55,valueGetter:p=>key==="total"?p.data?.total:p.data?.values[key]||0,valueFormatter:p=>money(p.value),cellStyle:{textAlign:"right",fontVariantNumeric:"tabular-nums",fontWeight:key==="total"?"bold":undefined}});
  const defs=[{field:"name",headerName:"Category / Payee",width:200,minWidth:85,pinned:"left",cellRenderer:p=>{const n=p.data;if(!n)return "";const marker=n.children.length?(expanded.has(n.id)?"▾ ":"▸ "):n.depth===3?"↳ ":"";const span=el("span",marker+n.name,"white-space:nowrap;display:inline-block;padding-left:"+(n.depth*13)+"px");span.title=n.name;return span;}},...keys.map(k=>amount(k,k)),amount("total","Total")];
  if(api){api.destroy();api=null;}if(!window.MFPGridResize||!window.agGrid?.createGrid){status.textContent="Report grid unavailable. Refresh MFP.";return;}
  let ready=false;const persist=()=>{if(ready&&api)try{localStorage.setItem(columnKey,JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width}))));}catch{}};
  const action=p=>{const n=p.data;if(!n)return;const col=p.column.getColId();lastOrigin={id:n.id,col};if(n.children.length){expanded.has(n.id)?expanded.delete(n.id):expanded.add(n.id);refresh(n.id,col);}else if(n.lines.length){openActivity({source:"Income and Expense",nodeId:n.id,period:col==="name"||col==="total"?null:col,origin:lastOrigin});}};
  api=window.MFPGridResize.createGrid(gh,{theme:"legacy",rowData:flatten(),columnDefs:defs,getRowId:p=>p.data.id,rowHeight:27,headerHeight:28,animateRows:false,defaultColDef:{resizable:true,sortable:false,suppressMovable:true},getRowStyle:p=>p.data.depth===0?{backgroundColor:"#dce8f2",fontWeight:"700"}:p.data.depth===1?{backgroundColor:"#eff4f8",fontWeight:"600"}:undefined,onColumnResized:p=>{if(p.finished)persist();},onCellClicked:action,onCellKeyDown:p=>{if(p.event.key==="Enter"&&!p.event.repeat){p.event.preventDefault();action(p);}}});
  try{const widths=JSON.parse(localStorage.getItem(columnKey)||"null");if(Array.isArray(widths))api.applyColumnState({state:widths.filter(c=>api.getColumn(c.colId)&&Number.isFinite(c.width)&&c.width>0),applyOrder:false});}catch{}ready=true;resize();if(lastOrigin)focus(lastOrigin.id,lastOrigin.col);status.textContent=postings.length.toLocaleString()+" report postings · Budget activity · Refunds reduce expenses";print.disabled=false;
  if(pending){const v=pending;pending=null;openActivity(v,true);}
 }
 gh.addEventListener("keydown",e=>{const keypad=window.MFPTreeKey?.(e);if(keypad==null)return;const f=api?.getFocusedCell(),n=f&&api.getDisplayedRowAtIndex(f.rowIndex)?.data;if(!n?.children.length)return;e.preventDefault();e.stopImmediatePropagation();if(keypad)expanded.add(n.id);else expanded.delete(n.id);refresh(n.id,f.column.getColId());},true);
 async function load(){const ticket=++serial;status.textContent="Calculating report…";filterButton.disabled=true;print.disabled=true;try{const rows=await window.MFPInstalledDatabase.loadReportPostings(filter);if(!connected()||ticket!==serial)return;postings=rows;save();rebuild();}catch(e){if(connected()&&ticket===serial)status.textContent="Report failed: "+e.message;}finally{if(connected()&&ticket===serial)filterButton.disabled=false;}}
 function openActivity(view,restoring=false){
  const n=model?.nodes.get(view.nodeId);if(!n)return;const lines=n.lines.filter(p=>!view.period||periodOf(p.date,mode)===view.period);
  if(!restoring&&!window.MFPBeginBudgetActivity(view))return;closeActivity();lastOrigin=view.origin;save();
  const d=el("dialog",null,"width:min(96vw,1000px);height:min(82dvh,620px);box-sizing:border-box;padding:8px;border:1px solid #9aafc0;border-radius:8px;overflow:hidden");d.className="mfp-income-expense-activity";
  const top=el("div",null,"display:flex;align-items:center;justify-content:space-between;gap:6px");top.append(el("strong",n.name+" · "+(view.period||"All selected dates")),button("Close",()=>window.MFPCloseBudgetActivity()));d.append(top,el("div",lines.length+" postings · "+money(lines.reduce((s,p)=>s+Number(p.cents),0))+" signed total · Enter opens register","font-size:12px;margin:3px 0"));
  const grid=el("div",null,"height:calc(100% - 57px);min-height:90px;width:100%");grid.className="ag-theme-quartz mfp-report-grid";d.append(grid);document.body.append(d);const a={dialog:d,api:null,internal:false};activity=a;
  d.addEventListener("cancel",e=>{e.preventDefault();window.MFPCloseBudgetActivity();});d.addEventListener("close",()=>{if(!a.internal){if(!window.MFPCloseBudgetActivity())closeActivity();}if(connected()&&view.origin)focus(view.origin.id,view.origin.col);});d.showModal();
  let opening=false;const visit=async p=>{if(!p.data||opening)return;opening=true;try{await window.MFPJumpToBudgetTransaction(p.data.id,()=>{closeActivity();return true;},view);}catch(e){alert(e.message);}finally{opening=false;}};
  const categoryMap=new Map(catalog.categories.map(c=>[String(c.id),c.name])),cols=[{field:"date",headerName:"Date",width:104},{field:"account",headerName:"Account",width:150},{field:"payee",headerName:"Original Payee",width:175},{field:"categoryId",headerName:"Category",width:140,valueGetter:p=>categoryMap.get(String(p.data.categoryId))||p.data.categoryId},{field:"cents",headerName:"Amount",width:105,valueFormatter:p=>money(p.value),cellStyle:{textAlign:"right"}}];
  a.api=window.MFPGridResize.createGrid(grid,{theme:"legacy",rowData:lines,columnDefs:cols,getRowId:p=>p.data.lineId,rowHeight:27,headerHeight:28,defaultColDef:{resizable:true,sortable:true,filter:true},onCellDoubleClicked:visit,onCellKeyDown:p=>{if(p.event.key==="Enter"){p.event.preventDefault();visit(p);}},onFirstDataRendered:p=>{if(lines.length)p.api.setFocusedCell(0,"date");}});
 }
 const observer=new MutationObserver(()=>{if(!connected()){observer.disconnect();window.removeEventListener("resize",resize);api?.destroy();api=null;}});observer.observe(document.body,{childList:true,subtree:true});window.addEventListener("resize",resize);
 active={root,restore(view){if(model)openActivity(view,true);else pending=view;}};
 (async()=>{try{catalog=await window.MFPInstalledDatabase.loadReportCatalog();if(!connected())return;signature=JSON.stringify(catalog.accounts.map(a=>String(a.id)).sort());const initial=window.MFPReportFilter.defaults(catalog,options);if(saved?.signature===signature){filter=window.MFPReportFilter.copy(saved.filter);const a=new Set(catalog.accounts.map(a=>String(a.id))),c=new Set(catalog.categories.map(c=>String(c.id)));filter.accountIds=filter.accountIds.filter(x=>a.has(x));filter.categoryIds=filter.categoryIds.filter(x=>c.has(x));mode=saved.mode;expanded=new Set(saved.expanded);lastOrigin=saved.origin;}else filter=initial;await load();}catch(e){if(connected())status.textContent="Cannot load report: "+e.message;}})();
}
window.MFPIncomeExpenseReport=Object.freeze({menu,render,closeActivity,restoreActivity,buildReport,periods});
})();
