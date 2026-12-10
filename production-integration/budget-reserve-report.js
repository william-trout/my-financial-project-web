/* Budget Reserve: current envelope balances divided by actual net spending. Read-only. */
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
const money=n=>(Number(n)/100).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
const monthsText=n=>n==null?"N/A":n.toLocaleString("en-US",{minimumFractionDigits:1,maximumFractionDigits:1});
const currentMonth=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");};
const shift=(m,n)=>{const [y,mo]=m.split("-").map(Number);return new Date(Date.UTC(y,mo-1+n,1)).toISOString().slice(0,7);};
function buildModel(categories,maps,count){
 const groups=new Map(),total={id:"total",name:"Total",kind:"total",spending:0,reserve:0};
 const add=(a,b)=>{a.spending+=b.spending;a.reserve+=b.reserve;};
 const finish=r=>{r.average=r.spending/count;r.months=r.average>0?r.reserve/r.average:null;return r;};
 for(const c of categories){
  if(c.deleted||c.income||c.optional||["Category/__ImmediateIncome__","Category/__DeferredIncome__","Category/__Split__"].includes(c.id)||/^MasterCategory\/__Internal__$/i.test(c.groupId)||/^__internal__$/i.test(c.name)||/^__internal__$/i.test(c.group))continue;
  const gid=c.logicalGroup||c.groupId||"other",cid=c.logicalCategory||String(c.id);
  let g=groups.get(gid);if(!g){g={id:"group:"+gid,name:c.group||"Other categories",kind:"group",children:new Map(),spending:0,reserve:0};groups.set(gid,g);}
  let row=g.children.get(cid);if(!row){row={id:"category:"+JSON.stringify([gid,cid]),name:c.name,kind:"category",parentId:g.id,spending:0,reserve:0};g.children.set(cid,row);}
  const id=String(c.id),spending=-maps.slice(0,count).reduce((n,m)=>n+Number(m.get(id)?.activity||0),0),reserve=Number(maps[count].get(id)?.ending||0);
  add(row,{spending,reserve});
 }
 const result=[...groups.values()].map(g=>{g.children=[...g.children.values()].map(finish).filter(r=>r.months!=null);for(const r of g.children){add(g,r);add(total,r);}return finish(g);}).filter(g=>g.children.length);return {groups:result,total:finish(total)};
}
function menu(host,open){
 const b=button("",open);b.className="mfp-import-source-card";
 const icon=el("span");icon.className="mfp-import-source-icon";icon.innerHTML='<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h18v13H3zM3 7l9 7 9-7M8 4h8"/></svg>';
 const title=el("span","Budget Reserve"),detail=el("span","Envelope balances and months of actual expenses covered");title.className="mfp-import-source-name";detail.className="mfp-import-source-detail";b.append(icon,title,detail);host.append(b);
}
function render(host){
 const root=el("section",null,"display:flex;flex-direction:column;min-width:0;gap:4px"),toolbar=el("div",null,"display:flex;align-items:center;gap:5px;flex-wrap:wrap"),summary=el("small",null,"white-space:pre-line"),status=el("div","Calculating budget reserves…","font-size:13px"),grid=el("div",null,"width:100%;min-height:140px");root.className="mfp-budget-reserve";grid.className="ag-theme-quartz mfp-report-grid";status.setAttribute("role","status");root.append(toolbar,summary,status,grid);host.append(root);
 let count=12,model=null,api=null,serial=0,range=[],collapsed=new Set(),ready=false;
 try{const saved=JSON.parse(localStorage.getItem("mfp-budget-reserve-view")||"{}");if([3,6,12,24,36].includes(saved.count))count=saved.count;if(Array.isArray(saved.collapsed))collapsed=new Set(saved.collapsed);}catch{}
 const select=el("select");select.setAttribute("aria-label","Spending history");for(const n of [3,6,12,24,36]){const o=el("option",n+" months");o.value=n;select.append(o);}select.value=count;
 const save=()=>{try{localStorage.setItem("mfp-budget-reserve-view",JSON.stringify({count,collapsed:[...collapsed]}));}catch{}};
 select.onchange=()=>{count=Number(select.value);save();void load();};
 const expand=button("Expand all",()=>{collapsed.clear();refresh();}),collapse=button("Collapse all",()=>{if(model)collapsed=new Set(model.groups.map(g=>g.id));refresh();}),print=button("Print",()=>printReport());
 reportIcon(expand,"Expand all","m7 9 5-5 5 5M7 15l5 5 5-5");reportIcon(collapse,"Collapse all","m7 4 5 5 5-5M7 20l5-5 5 5");reportIcon(print,"Print report","M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6zM18 12h.01");toolbar.append(el("span","History:"),select,expand,collapse,print);print.disabled=true;
 const legend=el("small",null,"display:flex;gap:4px 10px;flex-wrap:wrap;flex:none");for(const [label,color,bold] of [["< 2.5","#b91c1c",false],["2.5 – < 3.5","#946200",false],["3.5 – 6","#16703c",false],["> 6","#16703c",true]])legend.append(el("span",label,"color:"+color+";font-weight:"+(bold?"700":"400")));root.append(legend);
 const rows=(all=false)=>model?model.groups.flatMap(g=>[g,...(all||!collapsed.has(g.id)?g.children:[])]):[];
 function refresh(id){if(!api||!model)return;api.setGridOption("rowData",rows());api.refreshCells({force:true});save();if(id){const n=api.getRowNode(id);if(n?.rowIndex!=null){api.ensureIndexVisible(n.rowIndex);api.setFocusedCell(n.rowIndex,"name");}}}
 function toggle(row){if(row?.kind!=="group")return;collapsed.has(row.id)?collapsed.delete(row.id):collapsed.add(row.id);refresh(row.id);}
 const fmtColor=p=>p.value==null?"#68727c":p.value<2.5?"#b91c1c":p.value<3.5?"#946200":"#16703c";
 const num=(field,header,width,format)=>({field,headerName:header,width,minWidth:65,valueFormatter:p=>format(p.value),cellStyle:p=>({textAlign:"right",fontVariantNumeric:"tabular-nums",color:field==="months"?fmtColor(p):p.value<0?"#b91c1c":undefined,fontWeight:field==="months"?(p.value>6?"700":"400"):p.data?.kind!=="category"?"600":undefined})});
 function resize(){if(!root.isConnected)return;const bottom=Math.min(window.innerHeight,document.querySelector("main")?.getBoundingClientRect().bottom||window.innerHeight);grid.style.height=Math.max(140,bottom-grid.getBoundingClientRect().top-legend.getBoundingClientRect().height-12)+"px";}
 function createGrid(){
  if(api){api.destroy();api=null;}ready=false;
  const persist=()=>{if(ready&&api&&!api.isDestroyed?.())try{localStorage.setItem("mfp-budget-reserve-columns",JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width}))));}catch{}};
  const defs=[{field:"name",headerName:"Category",width:210,minWidth:95,pinned:"left",cellRenderer:p=>el("span",(p.data.kind==="group"?(collapsed.has(p.data.id)?"▸ ":"▾ "):"")+p.data.name,"display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-left:"+(p.data.kind==="category"?12:0)+"px")},num("average","Monthly Avg.",108,money),num("reserve","Reserve",108,money),num("months","Months",78,monthsText)];
  api=window.MFPGridResize.createGrid(grid,{theme:"legacy",rowData:rows(),pinnedBottomRowData:model.total.months==null?[]:[model.total],columnDefs:defs,getRowId:p=>p.data.id,rowHeight:27,headerHeight:28,animateRows:false,defaultColDef:{resizable:true,sortable:false,suppressMovable:true},getRowStyle:p=>p.data?.kind!=="category"?{fontWeight:"600",backgroundColor:"#dce8f2"}:p.node.rowIndex%2?{backgroundColor:"#eff4f8"}:undefined,onCellClicked:p=>{if(p.column.getColId()==="name")toggle(p.data);},onCellKeyDown:p=>{if(p.event.key==="Enter"&&!p.event.repeat&&p.column.getColId()==="name"){p.event.preventDefault();toggle(p.data);}},onColumnResized:p=>{if(p.finished)persist();}});
  try{const saved=JSON.parse(localStorage.getItem("mfp-budget-reserve-columns")||"null");if(Array.isArray(saved))api.applyColumnState({state:saved.filter(c=>api.getColumn(c.colId)&&Number.isFinite(c.width)&&c.width>0),applyOrder:false});}catch{}ready=true;resize();
 }
 async function load(){
  const ticket=++serial,month=currentMonth(),n=count;range=Array.from({length:n+1},(_,i)=>shift(month,i-n));status.hidden=false;status.textContent="Calculating budget reserves…";print.disabled=select.disabled=expand.disabled=collapse.disabled=true;if(api){api.destroy();api=null;}model=null;
  try{
   const catalog=await db().loadReportCatalog(),budget=await db().loadBudgetWindow(range);
   if(!root.isConnected||ticket!==serial)return;
   if(!budget.summaries?.has(month)||budget.monthMaps?.length!==n+1)throw Error("Current budget month or spending history is unavailable.");
   model=buildModel(catalog.categories,budget.monthMaps,n);
   summary.textContent="Reserve: "+month+" ending balance\nSpending: "+range[0]+" through "+range[n-1]+" ("+n+" complete months)";
   status.hidden=model.groups.length>0;if(!model.groups.length)status.textContent="No categories with positive net spending in this period.";createGrid();print.disabled=false;
  }catch(e){if(root.isConnected&&ticket===serial){status.hidden=false;status.textContent="Budget Reserve failed: "+e.message;}}
  finally{if(root.isConnected&&ticket===serial)select.disabled=expand.disabled=collapse.disabled=false;}
 }
 function printReport(){
  if(!model)return;
  document.getElementById("mfp-report-print")?.remove();document.getElementById("mfp-report-print-style")?.remove();
  const p=el("section"),style=el("style");p.id="mfp-report-print";style.id="mfp-report-print-style";
  style.textContent="#mfp-report-print{display:none!important}@media print{@page{margin:10mm}html,body:has(>#mfp-report-print){display:block!important;height:auto!important;max-height:none!important;overflow:visible!important;margin:0!important;background:white!important}body:has(>#mfp-report-print)>:not(#mfp-report-print){display:none!important}body>#mfp-report-print{display:block!important;color:#172b3c;font:12px Arial}#mfp-report-print table{width:100%;border-collapse:collapse}#mfp-report-print th,#mfp-report-print td{padding:4px 6px;border-bottom:1px solid #bbb;text-align:right}#mfp-report-print th:first-child,#mfp-report-print td:first-child{text-align:left}#mfp-report-print thead{display:table-header-group}#mfp-report-print tr{break-inside:avoid}}";
  p.append(el("h1","My Financial Project — Budget Reserve"),el("p",summary.textContent),el("p","Months: red < 2.5 · amber 2.5 to < 3.5 · green 3.5 to 6 · bold green > 6"));const table=el("table"),head=el("thead"),tr=el("tr"),body=el("tbody");for(const label of ["Category","Monthly Avg.","Reserve","Months"])tr.append(el("th",label));head.append(tr);table.append(head,body);
  for(const r of [...rows(true),...(model.total.months==null?[]:[model.total])]){const line=el("tr",null,r.kind!=="category"?"font-weight:bold":"");for(const [i,v] of [r.name,money(r.average),money(r.reserve),monthsText(r.months)].entries()){const td=el("td",v);if(!i&&r.kind==="category")td.style.paddingLeft="18px";line.append(td);}body.append(line);}p.append(table,el("p","Net spending includes refunds. Months with no spending count as zero. Current non-deleted categories with positive net spending (including hidden categories) are included; income, internal and N/A categories are excluded. Group and total coverage use combined reserve divided by combined monthly spending of displayed categories."));document.head.append(style);document.body.append(p);const clean=()=>{p.remove();style.remove();};window.addEventListener("afterprint",clean,{once:true});try{window.print();}catch(e){window.removeEventListener("afterprint",clean);clean();alert("Print failed: "+e.message);}
 }
 const observer=new MutationObserver(()=>{if(!root.isConnected){observer.disconnect();window.removeEventListener("resize",resize);api?.destroy();api=null;}});observer.observe(document.body,{childList:true,subtree:true});window.addEventListener("resize",resize);void load();
}
window.MFPBudgetReserveReport=Object.freeze({menu,render,buildModel});
})();