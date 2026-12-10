/* Annual Budget Worksheet — read-only planning report. */
(function(){
"use strict";
const db=()=>window.MFPInstalledDatabase;
const el=(tag,text,style)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(style)n.style.cssText=style;return n;};
const button=(label,fn)=>{const n=el("button",label);n.type="button";n.onclick=fn;return n;};
function reportIcon(b,label,path){
 const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg"),p=document.createElementNS(ns,"path");
 for(const [k,v] of Object.entries({viewBox:"0 0 24 24",width:18,height:18,fill:"none",stroke:"currentColor","stroke-width":1.8,"stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true",focusable:"false"}))svg.setAttribute(k,v);
 p.setAttribute("d",path);svg.append(p);svg.style.cssText="display:block;pointer-events:none";b.replaceChildren(svg);b.title=label;b.setAttribute("aria-label",label);b.style.cssText="display:inline-flex;align-items:center;justify-content:center;flex:none;height:30px;width:32px;min-width:32px;box-sizing:border-box;padding:0";return b;
}
const monthNames=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const yearMonths=y=>monthNames.map((_,i)=>y+"-"+String(i+1).padStart(2,"0"));
const shift=(m,delta)=>{const [y,n]=m.split("-").map(Number);return new Date(Date.UTC(y,n-1+delta,1)).toISOString().slice(0,7);};
const money=n=>n==null?"—":(Number(n)/100).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
const whole=n=>n==null?"—":(Number(n)/100).toLocaleString("en-US",{maximumFractionDigits:0});
const months=n=>n==null?"N/A":Number(n).toLocaleString("en-US",{minimumFractionDigits:1,maximumFractionDigits:1});
const color=n=>n==null?"#68727c":n<3?"#b91c1c":n<6?"#80752a":"#16703c";
function buildModel(categories, maps, budgetMonths, historyMonths){
 const groups=new Map(), total=make("total","Total","total");
 function make(id,name,kind){return {id,name,kind,dec:0,expense:0,allocations:Array(12).fill(0),eligibleExpense:0,eligibleReserve:0,avgBudget:0,months:null};}
 const finish=r=>{r.avgBudget=r.allocations.reduce((a,b)=>a+b,0)/12;r.months=r.eligibleExpense>0?r.eligibleReserve/r.eligibleExpense:null;return r;};
 const add=(a,b)=>{a.dec+=b.dec;a.expense+=b.expense;a.eligibleExpense+=b.eligibleExpense;a.eligibleReserve+=b.eligibleReserve;b.allocations.forEach((v,i)=>a.allocations[i]+=v);};
 const val=(m,id,field)=>Number(maps.get(m)?.get(id)?.[field]||0);
 for(const c of categories){
  if(c.deleted||c.income||c.optional||["Category/__ImmediateIncome__","Category/__DeferredIncome__","Category/__Split__"].includes(c.id)||/^MasterCategory\/__Internal__$/i.test(c.groupId)||/^__internal__$/i.test(c.name)||/^__internal__$/i.test(c.group))continue;
  const gid=c.logicalGroup||c.groupId||"other",cid=c.logicalCategory||String(c.id),id=String(c.id);
  let g=groups.get(gid);if(!g){g=make("group:"+gid,c.group||"Other categories","group");g.children=new Map();groups.set(gid,g);}
  let r=g.children.get(cid);if(!r){r=make("category:"+JSON.stringify([gid,cid]),c.name,"category");g.children.set(cid,r);}
  r.dec+=val(budgetMonths[11],id,"ending");
  r.expense+=-historyMonths.reduce((n,m)=>n+val(m,id,"activity"),0)/historyMonths.length;
  budgetMonths.forEach((m,i)=>r.allocations[i]+=val(m,id,"budgeted"));
 }
 for(const g of groups.values()){
  g.children=[...g.children.values()].filter(r=>r.expense>0||r.allocations.some(v=>v!==0));
  for(const r of g.children){if(r.expense>0){r.eligibleExpense=r.expense;r.eligibleReserve=r.dec;}finish(r);add(g,r);add(total,r);}finish(g);
 }
 return {groups:[...groups.values()].filter(g=>g.children.length),total:finish(total)};
}
function menu(host,open){
 const b=button("",open);b.className="mfp-import-source-card";
 const icon=el("span");icon.className="mfp-import-source-icon";icon.innerHTML='<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M7 2v4M17 2v4M7 13h3M14 13h3M7 17h3M14 17h3"/></svg>';
 const title=el("span","Annual Budget Worksheet"),detail=el("span","Prior-year allocations, expenses and reserves for next year's budget");title.className="mfp-import-source-name";detail.className="mfp-import-source-detail";b.append(icon,title,detail);host.append(b);
}
function render(host){
 const root=el("section",null,"display:flex;flex-direction:column;min-width:0;gap:4px"),toolbar=el("div",null,"display:flex;align-items:center;gap:6px;flex-wrap:wrap"),status=el("div","Loading worksheet…","font-size:12px"),grid=el("div",null,"width:100%;min-height:140px"),footer=el("small",null,"white-space:pre-line;flex:none");
 root.className="mfp-annual-budget-worksheet";grid.className="ag-theme-quartz mfp-report-grid";status.setAttribute("role","status");root.append(toolbar,status,grid,footer);host.append(root);
 const now=new Date(),defaultYear=now.getFullYear()+1;let year=defaultYear,count=12,model=null,api=null,serial=0,collapsed=new Set(),available=new Set(),budgetMonths=[],historyMonths=[];
 const viewKey="mfp-annual-budget-worksheet-view",columnKey="mfp-annual-budget-worksheet-columns";
 try{const s=JSON.parse(localStorage.getItem(viewKey)||"{}");if(Number.isInteger(s.year))year=s.year;if([3,6,12,24,36].includes(s.count))count=s.count;if(Array.isArray(s.collapsed))collapsed=new Set(s.collapsed);}catch{}
 const save=()=>{try{localStorage.setItem(viewKey,JSON.stringify({year,count,collapsed:[...collapsed]}));}catch{}};
 const yearSelect=el("select"),historySelect=el("select");yearSelect.setAttribute("aria-label","Planning year");historySelect.setAttribute("aria-label","Expense history");yearSelect.disabled=true;
 for(const n of [3,6,12,24,36]){const o=el("option",n+" months");o.value=n;historySelect.append(o);}historySelect.value=count;
 yearSelect.onchange=()=>{year=Number(yearSelect.value);save();void load();};historySelect.onchange=()=>{count=Number(historySelect.value);save();void load();};
 const expand=button("Expand all",()=>{collapsed.clear();refresh();}),collapse=button("Collapse all",()=>{if(model)collapsed=new Set(model.groups.map(g=>g.id));refresh();}),print=button("Print",printReport);reportIcon(expand,"Expand all","m7 9 5-5 5 5M7 15l5 5 5-5");reportIcon(collapse,"Collapse all","m7 4 5 5 5-5M7 20l5-5 5 5");reportIcon(print,"Print report","M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6zM18 12h.01");print.disabled=true;toolbar.append(el("span","Budget year:"),yearSelect,el("span","Expense history:"),historySelect,expand,collapse,print);
 const rows=()=>model?model.groups.flatMap(g=>[g,...(collapsed.has(g.id)?[]:g.children)]):[];
 function refresh(id,col="name"){if(!api||!model)return;api.setGridOption("rowData",rows());api.refreshCells({force:true});save();if(id){const n=api.getRowNode(id);if(n?.rowIndex!=null){api.ensureIndexVisible(n.rowIndex);api.setFocusedCell(n.rowIndex,col);}}}
 function resize(){if(!root.isConnected)return;const bottom=Math.min(window.innerHeight,document.querySelector("main")?.getBoundingClientRect().bottom||window.innerHeight);grid.style.height=Math.max(140,bottom-grid.getBoundingClientRect().top-footer.getBoundingClientRect().height-12)+"px";}
 function setGroup(row,expand,col="name"){if(row?.kind!=="group")return;const next=expand??collapsed.has(row.id);if(next)collapsed.delete(row.id);else collapsed.add(row.id);refresh(row.id,col);}
 function toggle(p){if(p.column.getColId()==="name"&&p.data?.kind==="group")setGroup(p.data);}
 grid.addEventListener("keydown",e=>{const keypad=window.MFPTreeKey?.(e);if(keypad==null||!api||e.target?.closest?.(".ag-header"))return;const f=api.getFocusedCell(),r=f&&!f.rowPinned&&api.getDisplayedRowAtIndex(f.rowIndex)?.data;if(r?.kind!=="group")return;e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)setGroup(r,keypad,f.column.getColId());},true);
 function draw(){
  if(api){api.destroy();api=null;}let ready=false;
  const persist=()=>{if(ready&&api&&!api.isDestroyed?.())try{localStorage.setItem(columnKey,JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width}))));}catch{}};
  const amount=(colId,headerName,get,width=96)=>({colId,headerName,width,minWidth:58,valueGetter:p=>get(p.data),valueFormatter:p=>money(p.value),cellStyle:p=>({textAlign:"right",fontVariantNumeric:"tabular-nums",color:p.value<0?"#b91c1c":undefined})});
  const defs=[{field:"name",headerName:"Category",width:190,minWidth:85,cellRenderer:p=>el("span",(p.data.kind==="group"?(collapsed.has(p.data.id)?"▸ ":"▾ "):"")+p.data.name,"display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-left:"+(p.data.kind==="category"?12:0)+"px")},
   amount("dec","Dec "+(year-1)+" Bal.",r=>available.has(budgetMonths[11])?r.dec:null,125),
   {field:"months",headerName:"Months",width:82,minWidth:60,valueFormatter:p=>months(available.has(budgetMonths[11])?p.value:null),cellStyle:p=>({textAlign:"right",color:color(available.has(budgetMonths[11])?p.value:null),fontWeight:p.value>12?"700":undefined})},
   amount("expense","Avg. Exp.",r=>r.expense,104),
   ...monthNames.map((m,i)=>amount("month"+i,m,r=>available.has(budgetMonths[i])?r.allocations[i]:null)),
   amount("avgBudget","Avg. Budget",r=>budgetMonths.every(m=>available.has(m))?r.avgBudget:null,116),
   {colId:"next",headerName:year+" Monthly",width:130,minWidth:90,valueGetter:()=>"",cellStyle:{backgroundColor:"rgba(128,128,128,.07)"},headerTooltip:"Blank space for your proposed monthly budget"}];
  api=window.MFPGridResize.createGrid(grid,{theme:"legacy",rowData:rows(),pinnedBottomRowData:[model.total],columnDefs:defs,getRowId:p=>p.data.id,rowHeight:27,headerHeight:30,animateRows:false,suppressDragLeaveHidesColumns:true,defaultColDef:{resizable:true,sortable:false},getRowStyle:p=>p.data?.kind!=="category"?{backgroundColor:"#dce8f2",fontWeight:"700"}:{backgroundColor:p.node.rowIndex%2?"#e8eff5":"#ffffff"},onCellClicked:toggle,onCellKeyDown:p=>{const e=p.event;if((e.key==="Enter"||e.key===" ")&&!e.repeat&&!e.isComposing&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!e.metaKey&&p.column.getColId()==="name"&&p.data?.kind==="group"){e.preventDefault();toggle(p);}},onColumnMoved:p=>{if(p.finished!==false)persist();},onColumnResized:p=>{if(p.finished)persist();}});
  try{const s=JSON.parse(localStorage.getItem(columnKey)||"null");if(Array.isArray(s))api.applyColumnState({state:s.filter(c=>api.getColumn(c.colId)&&Number.isFinite(c.width)&&c.width>0),applyOrder:true});}catch{}ready=true;resize();
 }
 async function load(){
  const ticket=++serial;model=null;print.disabled=expand.disabled=collapse.disabled=yearSelect.disabled=historySelect.disabled=true;status.textContent="Calculating worksheet…";footer.textContent="";if(api){api.destroy();api=null;}
  try{
   const prior=year-1,bm=yearMonths(prior),end=bm[11],hm=Array.from({length:count},(_,i)=>shift(end,i-count)),requested=[...new Set([...bm,...hm])].sort();
   const catalog=await db().loadReportCatalog(),result=await db().loadBudgetWindow(requested);
   if(!root.isConnected||ticket!==serial)return;
   if(result.monthMaps?.length!==requested.length)throw Error("Budget data unavailable.");
   budgetMonths=bm;historyMonths=hm;available=new Set(result.summaries.keys());
   model=buildModel(catalog.categories,new Map(requested.map((m,i)=>[m,result.monthMaps[i]])),bm,hm);
   const missing=hm.filter(m=>!available.has(m)).length,missingBudget=bm.filter(m=>!available.has(m)).length;
   status.textContent=prior+" allocations · December "+prior+" recorded ending balance"+(prior===now.getFullYear()?" (may change before year-end)":"")+(model.groups.length?"":" · No categories with positive net expenses or nonzero prior-year budget allocations.");
   footer.textContent="Expense history: "+hm[0]+" through "+hm.at(-1)+" ("+count+" complete months)."+(missing?" "+missing+" missing history month(s) counted as zero.":"")+(missingBudget?" "+missingBudget+" unavailable budget month(s) shown as —; annual average unavailable.":"")+"\nIncludes categories with positive net expenses in the selected history or a nonzero allocation in any prior-year budget month. N/A = no positive net expense. Group and grand totals include displayed categories; reserve coverage uses only categories with positive net expenses. Blank "+year+" column is for handwritten monthly allocations.";
   draw();print.disabled=expand.disabled=collapse.disabled=false;
  }catch(e){if(root.isConnected&&ticket===serial)status.textContent="Worksheet failed: "+e.message;}
  finally{if(root.isConnected&&ticket===serial){yearSelect.disabled=false;historySelect.disabled=false;if(document.activeElement===document.body)yearSelect.focus({preventScroll:true});}}
 }
 function printReport(){
  if(!model)return;document.getElementById("mfp-report-print")?.remove();document.getElementById("mfp-report-print-style")?.remove();
  const p=el("section"),style=el("style");p.id="mfp-report-print";style.id="mfp-report-print-style";
  style.textContent="#mfp-report-print{display:none!important}@media print{@page{size:landscape;margin:7mm}html,body:has(>#mfp-report-print){display:block!important;height:auto!important;max-height:none!important;overflow:visible!important;margin:0!important;background:white!important}body:has(>#mfp-report-print)>:not(#mfp-report-print){display:none!important}body>#mfp-report-print{display:block!important;color:#172b3c;font:8pt Arial;print-color-adjust:exact;-webkit-print-color-adjust:exact}#mfp-report-print h1{font-size:15pt;margin:0 0 3mm}#mfp-report-print p{margin:2mm 0}#mfp-report-print table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:7.5pt}#mfp-report-print th,#mfp-report-print td{padding:2.5px 2px;border-bottom:1px solid #b7c1cc;text-align:right;white-space:nowrap;line-height:1.2}#mfp-report-print th{white-space:normal;vertical-align:bottom}#mfp-report-print th:first-child,#mfp-report-print td:first-child{text-align:left;white-space:normal;overflow-wrap:anywhere}#mfp-report-print thead{display:table-header-group}#mfp-report-print tr{break-inside:avoid}#mfp-report-print tbody tr:nth-child(even){background:#e8eff5}#mfp-report-print tbody tr:nth-child(odd){background:#ffffff}#mfp-report-print tbody tr.group{background:#dce8f2;font-weight:bold}#mfp-report-print .write{border-left:1px solid #b7c1cc;border-bottom:1px solid #778899;height:15px}}";
  p.append(el("h1",year+" Annual Budget Worksheet"),el("p",status.textContent+" · Whole dollars"));
  const table=el("table"),cg=el("colgroup"),head=el("thead"),tr=el("tr"),body=el("tbody");
  for(const w of [17,6,4,5,...Array(12).fill(4.5),6,8]){const c=el("col");c.style.width=w+"%";cg.append(c);}table.append(cg);
  for(const label of ["Category","Dec "+(year-1)+" Bal.","Months","Avg. Exp.",...monthNames,"Avg. Budget",year+" Monthly"])tr.append(el("th",label));head.append(tr);table.append(head,body);
  for(const r of [...model.groups.flatMap(g=>[g,...g.children]),model.total]){
   const line=el("tr");if(r.kind!=="category")line.className="group";
   const vals=[r.name,whole(available.has(budgetMonths[11])?r.dec:null),months(available.has(budgetMonths[11])?r.months:null),whole(r.expense),...r.allocations.map((v,i)=>whole(available.has(budgetMonths[i])?v:null)),whole(budgetMonths.every(m=>available.has(m))?r.avgBudget:null),""];
   vals.forEach((v,i)=>{const cell=el("td",v);if(i===0&&r.kind==="category")cell.style.paddingLeft="10px";if(i===2){cell.style.color=color(available.has(budgetMonths[11])?r.months:null);if(r.months>12)cell.style.fontWeight="700";}if(i===vals.length-1)cell.className="write";line.append(cell);});body.append(line);
  }
  p.append(table,el("p",footer.textContent,"white-space:pre-line"));document.head.append(style);document.body.append(p);const clean=()=>{p.remove();style.remove();};window.addEventListener("afterprint",clean,{once:true});try{window.print();}catch(e){window.removeEventListener("afterprint",clean);clean();alert("Print failed: "+e.message);}
 }
 const observer=new MutationObserver(()=>{if(!root.isConnected){observer.disconnect();window.removeEventListener("resize",resize);api?.destroy();api=null;}});observer.observe(document.body,{childList:true,subtree:true});window.addEventListener("resize",resize);
 (async()=>{try{const summaries=await db().loadBudgetSummary();if(!root.isConnected)return;const years=[...new Set([...summaries.keys()].map(m=>Number(m.slice(0,4))+1).filter(y=>y<=defaultYear))];if(!years.includes(defaultYear))years.push(defaultYear);years.sort((a,b)=>b-a);if(!years.includes(year))year=defaultYear;for(const y of years){const o=el("option",String(y));o.value=y;yearSelect.append(o);}yearSelect.value=year;await load();}catch(e){if(root.isConnected)status.textContent="Cannot load budget years: "+e.message;}})();
}
window.MFPAnnualBudgetWorksheet=Object.freeze({menu,render,buildModel});
})();
