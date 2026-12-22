/* Budget Reserve: selected month-end envelope balances divided by preceding actual net spending. Read-only. */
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
function spendingRange(month,count){const [y,m]=month.split("-").map(Number);return Array.from({length:count+1},(_,i)=>new Date(Date.UTC(y,m-1+i-count,1)).toISOString().slice(0,7));}
function buildModel(categories,maps,count){
 const groups=new Map(),total={id:"total",name:"Total",kind:"total",spending:0,reserve:0};
 const add=(a,b)=>{a.spending+=b.spending;a.reserve+=b.reserve;};
 const finish=r=>{r.average=r.spending/count;r.recommended=r.average*3;r.maximum=r.average*6;r.months=r.average>0?r.reserve/r.average:null;return r;};
 for(const c of categories){
  if(c.deleted||c.income||c.optional||["Category/__ImmediateIncome__","Category/__DeferredIncome__","Category/__Split__"].includes(c.id)||/^MasterCategory\/__Internal__$/i.test(c.groupId)||/^__internal__$/i.test(c.name)||/^__internal__$/i.test(c.group))continue;
  const gid=c.logicalGroup||c.groupId||"other",cid=c.logicalCategory||String(c.id);
  let g=groups.get(gid);if(!g){g={id:"group:"+gid,name:c.group||"Other categories",kind:"group",children:new Map(),spending:0,reserve:0};groups.set(gid,g);}
  let row=g.children.get(cid);if(!row){row={id:"category:"+JSON.stringify([gid,cid]),name:c.name,kind:"category",parentId:g.id,spending:0,reserve:0,target:null};g.children.set(cid,row);}
  const id=String(c.id);if(!row.target||(row.target.hidden&&!c.hidden))row.target={id,hidden:!!c.hidden};const spending=-maps.slice(0,count).reduce((n,m)=>n+Number(m.get(id)?.activity||0),0),reserve=Number(maps[count].get(id)?.ending||0);
  add(row,{spending,reserve});
 }
 const result=[...groups.values()].map(g=>{g.children=[...g.children.values()].map(finish).filter(r=>r.months!=null);for(const r of g.children){add(g,r);add(total,r);}return finish(g);}).filter(g=>g.children.length);return {groups:result,total:finish(total)};
}
function coverageColor(n){return n<3?"#b91c1c":n<6?"#80752a":"#16703c";}
function rankedChartRows(model){const ranked=model.groups.flatMap(g=>g.children.map(r=>({...r,groupName:g.name})));if(model.total.months!=null)ranked.push(model.total);return ranked.sort((a,b)=>b.months-a.months);}
function coverageLegend(){
 const legend=el("small",null,"display:flex;gap:4px 12px;flex-wrap:wrap;flex:none");
 for(const [label,color] of [["< 3","#b91c1c"],["3–5","#80752a"],["6+","#16703c"]]){
  const item=el("span",null,"display:inline-flex;gap:5px;align-items:center;white-space:nowrap");
  item.append(el("span",null,"display:inline-block;width:10px;height:10px;flex:none;background:"+color+";print-color-adjust:exact;-webkit-print-color-adjust:exact"),el("span",label));legend.append(item);
 }
 return legend;
}
function chartScale(rows){const values=rows.map(r=>r.months).filter(Number.isFinite),min=Math.min(0,...values),max=Math.max(6,...values);return {min,max,position:n=>(n-min)/(max-min)*100};}
function coverageBar(r,{position}){
 const zero=position(0);
  const plot=el("div",null,"position:relative;height:20px;min-width:0;background:transparent;overflow:hidden"),end=position(r.months),color=coverageColor(r.months);
  plot.setAttribute("role","img");plot.setAttribute("aria-label",r.name+": "+monthsText(r.months)+" months; monthly average $"+money(r.average)+"; reserve $"+money(r.reserve));plot.title=plot.getAttribute("aria-label");
  for(const t of [0,3,6]){const guide=el("span",null,"position:absolute;left:"+position(t)+"%;top:0;bottom:0;border-left:1px "+(t===0?"solid #64748b":"dashed #aab8c5")+";pointer-events:none");plot.append(guide);}
  const bar=el("span",null,"position:absolute;left:"+Math.min(zero,end)+"%;width:"+Math.abs(end-zero)+"%;"+(r.months===0?"min-width:2px;":"")+"top:3px;height:14px;background:"+color+";border-radius:2px;"+(r.months>12?"box-shadow:inset 0 0 0 1px #075b28;":""));plot.append(bar);
 return plot;
}
function chartView(rows,scaleRows){
 const chart=el("div",null,"min-width:0;width:100%;font-size:12px;box-sizing:border-box");
 const {min,max,position}=chartScale(scaleRows),zero=position(0),valueWidth=Math.max(64,...rows.map(r=>monthsText(r.months).length*8+12)),columns="minmax(0, min(28%, 180px)) minmax(50px,1fr) "+valueWidth+"px minmax(88px,auto) minmax(88px,auto)";
 const axis=el("div",null,"display:grid;grid-template-columns:"+columns+";gap:5px;align-items:center;margin-bottom:3px;font-weight:600"),ticks=el("div",null,"position:relative;height:20px;color:#526575;font-size:10px;font-weight:400");
 ticks.append(el("span",monthsText(min),"position:absolute;left:0;top:0"),el("span",monthsText(max),"position:absolute;right:0;top:0"));if(zero>12&&zero<88)ticks.append(el("span","0","position:absolute;left:"+zero+"%;transform:translateX(-50%);top:0"));
 axis.append(el("span","Category"),ticks,el("span","Months","text-align:right"),el("span","Recommended","text-align:right"),el("span","Maximum","text-align:right"));chart.append(axis);
 for(const r of rows){
  if(!Number.isFinite(r.months))continue;
  const line=el("div",null,"display:grid;grid-template-columns:"+columns+";gap:5px;align-items:center;min-height:26px;border-bottom:1px solid #e4ebf0;break-inside:avoid;"+(r.kind!=="category"?"background:#edf2f7;":""));
  const label=el("span",r.name);
  label.style.cssText="font:inherit;text-align:left;min-width:0;overflow-wrap:anywhere;padding:2px 0;color:#173852;"+(r.kind!=="category"?"font-weight:700;":"");
  const plot=coverageBar(r,{position}),color=coverageColor(r.months);
  const value=el("span",monthsText(r.months),"text-align:right;white-space:nowrap;min-width:0;padding-right:4px;font-variant-numeric:tabular-nums;color:"+color+";font-weight:"+(r.months>12?"700":"400"));const amountStyle="text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;"+(r.kind!=="category"?"font-weight:700;":"");line.append(label,plot,value,el("span",money(r.recommended),amountStyle),el("span",money(r.maximum),amountStyle));chart.append(line);
 }
 return chart;
}
function menu(host,open){
 const b=button("",open);b.className="mfp-import-source-card";
 const icon=el("span");icon.className="mfp-import-source-icon";icon.innerHTML='<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h18v13H3zM3 7l9 7 9-7M8 4h8"/></svg>';
 const title=el("span","Budget Reserve"),detail=el("span","Envelope balances and months of actual expenses covered");title.className="mfp-import-source-name";detail.className="mfp-import-source-detail";b.append(icon,title,detail);host.append(b);
}
function render(host,returnView=null){
 const root=el("section",null,"display:flex;flex-direction:column;min-width:0;gap:4px"),toolbar=el("div",null,"display:flex;align-items:center;gap:5px;flex-wrap:wrap"),summary=el("small",null,"white-space:pre-line"),status=el("div","Calculating budget reserves…","font-size:13px"),grid=el("div",null,"width:100%;min-height:140px"),chartHost=el("div",null,"width:100%;min-height:140px;min-width:0"),footer=el("div",null,"display:flex;flex-direction:column;gap:3px;flex:none");root.className="mfp-budget-reserve";grid.className=chartHost.className="ag-theme-quartz mfp-report-grid";status.setAttribute("role","status");root.append(toolbar,status,grid,chartHost,footer);host.append(root);
 let count=12,model=null,api=null,serial=0,range=[],collapsed=new Set(),ready=false,viewMode="grid",reserveMonth="current",availableMonths=null;
 try{const saved=JSON.parse(localStorage.getItem("mfp-budget-reserve-view")||"{}");if([3,6,12,24,36].includes(saved.count))count=saved.count;if(Array.isArray(saved.collapsed))collapsed=new Set(saved.collapsed);if(saved.viewMode==="chart")viewMode="chart";if(typeof saved.reserveMonth==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(saved.reserveMonth))reserveMonth=saved.reserveMonth;}catch{}
 if(returnView){count=returnView.count;collapsed=new Set(returnView.collapsed);viewMode=returnView.viewMode;reserveMonth=returnView.reserveMonth;}let pendingReturn=returnView;
 const monthSelect=el("select");monthSelect.setAttribute("aria-label","Reserve ending month");monthSelect.title="Select the month whose ending envelope balances are used";monthSelect.append(el("option","Loading months…"));monthSelect.disabled=true;
 const select=el("select");select.setAttribute("aria-label","Spending history");for(const n of [3,6,12,24,36]){const o=el("option",n+" months");o.value=n;select.append(o);}select.value=count;
 const save=()=>{try{localStorage.setItem("mfp-budget-reserve-view",JSON.stringify({count,collapsed:[...collapsed],viewMode,reserveMonth}));}catch{}};
 select.title="Complete months immediately before the reserve month";select.onchange=()=>{count=Number(select.value);save();void load();};monthSelect.onchange=()=>{reserveMonth=monthSelect.value;save();void load();};
 const expand=button("Expand all",()=>{collapsed.clear();refresh();}),collapse=button("Collapse all",()=>{if(model)collapsed=new Set(model.groups.map(g=>g.id));refresh();}),print=button("Print",()=>printReport());
 reportIcon(expand,"Expand all","m7 9 5-5 5 5M7 15l5 5 5-5");reportIcon(collapse,"Collapse all","m7 4 5 5 5-5M7 20l5-5 5 5");reportIcon(print,"Print report","M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6zM18 12h.01");const viewGrid=button("",()=>switchView("grid")),viewChart=button("",()=>switchView("chart"));reportIcon(viewGrid,"Grid","M3 4h18v16H3zM3 9h18M3 14h18M10 9v11M16 9v11");reportIcon(viewChart,"Chart","M3 3v18h18M7 17v-5M12 17V7M17 17V4");toolbar.append(el("span","Reserve:"),monthSelect,el("span","History:"),select,expand,collapse,print,viewGrid,viewChart);print.disabled=true;
 function controls(){for(const [b,on] of [[viewGrid,viewMode==="grid"],[viewChart,viewMode==="chart"]]){b.setAttribute("aria-pressed",String(on));b.style.backgroundColor=on?"#dce9f4":"#e4e7eb";b.style.color=on?"#173a59":"#68727c";}expand.hidden=collapse.hidden=viewMode==="chart";expand.style.display=collapse.style.display=viewMode==="chart"?"none":"inline-flex";grid.hidden=viewMode!=="grid";grid.style.display=grid.hidden?"none":"";chartHost.hidden=viewMode!=="chart";chartHost.style.display=chartHost.hidden?"none":"";}
 function switchView(mode){if(mode===viewMode)return;viewMode=mode;controls();save();if(model)draw();}
 const legend=coverageLegend();footer.append(legend,summary);
 const rows=(all=false)=>model?model.groups.flatMap(g=>[g,...(all||!collapsed.has(g.id)?g.children:[])]):[];
 function refresh(id){if(!model)return;if(viewMode==="chart")return;if(!api)return;api.setGridOption("rowData",rows());api.refreshCells({force:true});save();if(id){const n=api.getRowNode(id);if(n?.rowIndex!=null){api.ensureIndexVisible(n.rowIndex);api.setFocusedCell(n.rowIndex,"name");}}}
 function toggle(row){if(row?.kind!=="group")return;collapsed.has(row.id)?collapsed.delete(row.id):collapsed.add(row.id);refresh(row.id);}
 function drill(p){if(p.data?.kind!=="category"||!p.data.target||!api||!range.length)return;const target=viewMode==="chart"?chartHost:grid;const vertical=target.querySelector(".ag-body-viewport"),horizontal=target.querySelector(".ag-body-horizontal-scroll-viewport");const view={count,collapsed:[...collapsed],viewMode,reserveMonth,rowId:p.data.id,col:p.column.getColId(),rowIndex:p.node.rowIndex,top:vertical?.scrollTop||0,left:horizontal?.scrollLeft||0};save();window.MFPJumpToReserveBudget?.(range.at(-1),p.data.target.id,view);}
 function restoreFocus(){if(!pendingReturn||!api)return;const saved=pendingReturn,gridApi=api,target=viewMode==="chart"?chartHost:grid;pendingReturn=null;requestAnimationFrame(()=>{if(!root.isConnected||gridApi!==api||gridApi.isDestroyed?.())return;const node=gridApi.getRowNode(saved.rowId);const index=node?.rowIndex??Math.min(saved.rowIndex,gridApi.getDisplayedRowCount()-1);if(index<0)return;const col=gridApi.getColumn(saved.col)?saved.col:"name";gridApi.ensureIndexVisible(index);gridApi.ensureColumnVisible(col);gridApi.setFocusedCell(index,col);requestAnimationFrame(()=>{if(!root.isConnected||gridApi!==api)return;const v=target.querySelector(".ag-body-viewport"),h=target.querySelector(".ag-body-horizontal-scroll-viewport");if(v&&node?.rowIndex===saved.rowIndex)v.scrollTop=saved.top;if(h)h.scrollLeft=saved.left;});});}
 function activate(p){if(p.data?.kind==="category")drill(p);else if(viewMode==="grid"&&p.column.getColId()==="name")toggle(p.data);}
 function keyActivate(p){if(p.event.key==="Enter"&&!p.event.repeat){p.event.preventDefault();activate(p);}}
 const fmtColor=p=>p.value==null?"#68727c":coverageColor(p.value);
 const num=(field,header,width,format)=>({field,headerName:header,width,minWidth:65,valueFormatter:p=>format(p.value),cellStyle:p=>({textAlign:"right",fontVariantNumeric:"tabular-nums",color:field==="months"?fmtColor(p):p.value<0?"#b91c1c":undefined,fontWeight:field==="months"?(p.value>12?"700":"400"):p.data?.kind!=="category"?"600":undefined})});
 function resize(){if(!root.isConnected)return;const target=viewMode==="chart"?chartHost:grid;const bottom=Math.min(window.innerHeight,document.querySelector("main")?.getBoundingClientRect().bottom||window.innerHeight);target.style.height=Math.max(140,bottom-target.getBoundingClientRect().top-footer.getBoundingClientRect().height-12)+"px";}
 function createGrid(){
  if(api){api.destroy();api=null;}ready=false;
  const persist=()=>{if(ready&&api&&!api.isDestroyed?.())try{localStorage.setItem("mfp-budget-reserve-columns",JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width}))));}catch{}};
  const defs=[{field:"name",headerName:"Category",width:210,minWidth:95,cellRenderer:p=>el("span",(p.data.kind==="group"?(collapsed.has(p.data.id)?"▸ ":"▾ "):"")+p.data.name,"display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-left:"+(p.data.kind==="category"?12:0)+"px")},num("average","Monthly Avg.",108,money),num("reserve","Reserve",108,money),{...num("recommended","Recommended",125,money),headerTooltip:"Three months of average net expenses over the selected history period"},{...num("maximum","Maximum",108,money),headerTooltip:"Six months of average net expenses over the selected history period"},num("months","Months",78,monthsText)];
  api=window.MFPGridResize.createGrid(grid,{theme:"legacy",rowData:rows(),pinnedBottomRowData:model.total.months==null?[]:[model.total],columnDefs:defs,getRowId:p=>p.data.id,rowHeight:27,headerHeight:28,animateRows:false,suppressDragLeaveHidesColumns:true,defaultColDef:{resizable:true,sortable:false},getRowStyle:p=>p.data?.kind!=="category"?{fontWeight:"600",backgroundColor:"#dce8f2"}:p.node.rowIndex%2?{backgroundColor:"#eff4f8"}:undefined,onCellClicked:activate,onCellKeyDown:keyActivate,onColumnMoved:p=>{if(p.finished!==false)persist();},onColumnResized:p=>{if(p.finished)persist();}});
  try{const saved=JSON.parse(localStorage.getItem("mfp-budget-reserve-columns")||"null");if(Array.isArray(saved))api.applyColumnState({state:saved.filter(c=>api.getColumn(c.colId)&&Number.isFinite(c.width)&&c.width>0),applyOrder:true});}catch{}ready=true;resize();
 }
 function chartRows(){return rankedChartRows(model);}
 function renderChart(){
  if(api){api.destroy();api=null;}ready=false;
  const ranked=chartRows(),scale=chartScale(ranked),key="mfp-budget-reserve-chart-columns";
  const persist=()=>{if(ready&&api&&!api.isDestroyed?.())try{localStorage.setItem(key,JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width,flex:c.flex??null,sort:c.sort??null,sortIndex:c.sortIndex??null}))));}catch{}};
  const monthsWidth=Math.max(96,...ranked.map(r=>monthsText(r.months).length*9+36));
  const defs=[
   {field:"name",headerName:"Category",width:150,minWidth:65,cellStyle:p=>({fontWeight:p.data?.kind!=="category"?"700":"400"}),tooltipValueGetter:p=>p.data?.groupName?p.data.groupName+" · "+p.data.name:p.data?.name},
   {colId:"bar",headerName:"Coverage",valueGetter:p=>p.data?.months,headerTooltip:"Months of reserves; reference lines at 0, 3 and 6 months. Scale: "+monthsText(scale.min)+" to "+monthsText(scale.max),flex:1,minWidth:60,cellStyle:{display:"flex",alignItems:"center",paddingLeft:"4px",paddingRight:"4px"},cellRenderer:p=>{const bar=coverageBar(p.data,scale);bar.style.width="100%";bar.style.flex="1 1 auto";return bar;}},
   {...num("months","Months",monthsWidth,monthsText),sort:"desc",minWidth:60,cellStyle:p=>({textAlign:"right",whiteSpace:"nowrap",fontVariantNumeric:"tabular-nums",color:fmtColor(p),fontWeight:p.value>12?"700":"400"})},
    {...num("recommended","Recommended",125,money),headerTooltip:"Three months of average net expenses over the selected history period"},
    {...num("maximum","Maximum",108,money),headerTooltip:"Six months of average net expenses over the selected history period"}
  ];
  api=window.MFPGridResize.createGrid(chartHost,{theme:"legacy",rowData:ranked,columnDefs:defs,getRowId:p=>p.data.id,rowHeight:27,headerHeight:28,animateRows:false,suppressDragLeaveHidesColumns:true,defaultColDef:{resizable:true,sortable:true},getRowStyle:p=>p.data?.kind!=="category"?{backgroundColor:"#dce8f2",fontWeight:"700"}:p.node.rowIndex%2?{backgroundColor:"#eff4f8"}:undefined,onCellClicked:activate,onCellKeyDown:keyActivate,onSortChanged:()=>persist(),onColumnMoved:p=>{if(p.finished!==false)persist();},onColumnResized:p=>{if(p.finished)persist();}});
  try{const saved=JSON.parse(localStorage.getItem(key)||"null");if(Array.isArray(saved)){const migrate=!localStorage.getItem(key+":compact");const state=saved.filter(c=>api.getColumn(c.colId)&&Number.isFinite(c.width)&&c.width>0).map(c=>migrate&&c.colId==="name"&&c.width===210?{...c,width:150}:c);api.applyColumnState({state,applyOrder:true});if(migrate)localStorage.setItem(key,JSON.stringify(state));}localStorage.setItem(key+":compact","1");}catch{}ready=true;resize();
 }
 function draw(){if(api){api.destroy();api=null;}controls();if(viewMode==="chart")renderChart();else createGrid();restoreFocus();}
 async function load(){
  const ticket=++serial,n=count;status.hidden=false;status.textContent="Calculating budget reserves…";print.disabled=monthSelect.disabled=select.disabled=expand.disabled=collapse.disabled=viewGrid.disabled=viewChart.disabled=true;if(api){api.destroy();api=null;}chartHost.replaceChildren();summary.textContent="";model=null;
  try{
   if(!availableMonths){
    const summaries=await db().loadBudgetSummary();
    if(!root.isConnected||ticket!==serial)return;
    const now=currentMonth();availableMonths=[...summaries.keys()].filter(m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(m)&&m<=now).sort().reverse();
    if(!availableMonths.length)throw Error("No budget month history is available.");
    monthSelect.replaceChildren();if(availableMonths.includes(now)){const o=el("option",now+" (Current)");o.value="current";monthSelect.append(o);}
    for(const m of availableMonths.filter(m=>m!==now)){const o=el("option",m);o.value=m;monthSelect.append(o);}
    if(reserveMonth===now)reserveMonth="current";if(![...monthSelect.options].some(o=>o.value===reserveMonth))reserveMonth=monthSelect.options[0].value;
    monthSelect.value=reserveMonth;save();
   }
   const month=reserveMonth==="current"?currentMonth():reserveMonth;range=spendingRange(month,n);
   const catalog=await db().loadReportCatalog(),budget=await db().loadBudgetWindow(range);
   if(!root.isConnected||ticket!==serial)return;
   if(!budget.summaries?.has(month)||budget.monthMaps?.length!==n+1)throw Error("Selected budget month or spending history is unavailable.");
   model=buildModel(catalog.categories,budget.monthMaps,n);
   const missing=range.slice(0,n).filter(m=>!budget.summaries.has(m)).length;summary.textContent="Reserve: "+month+" ending balance\nSpending: "+range[0]+" through "+range[n-1]+" ("+n+" complete months)"+(missing?" · "+missing+" month"+(missing===1?"":"s")+" outside available history counted as zero":"");
   status.hidden=model.groups.length>0;if(!model.groups.length)status.textContent="No categories with positive net spending in this period.";draw();print.disabled=false;
  }catch(e){if(root.isConnected&&ticket===serial){status.hidden=false;status.textContent="Budget Reserve failed: "+e.message;}}
  finally{if(root.isConnected&&ticket===serial)monthSelect.disabled=!availableMonths?.length;select.disabled=expand.disabled=collapse.disabled=viewGrid.disabled=viewChart.disabled=false;}
 }
 function printReport(){
  if(!model)return;
  document.getElementById("mfp-report-print")?.remove();document.getElementById("mfp-report-print-style")?.remove();
  const p=el("section"),style=el("style");p.id="mfp-report-print";style.id="mfp-report-print-style";
  style.textContent="#mfp-report-print{display:none!important}@media print{@page{margin:10mm}html,body:has(>#mfp-report-print){display:block!important;height:auto!important;max-height:none!important;overflow:visible!important;margin:0!important;background:white!important}body:has(>#mfp-report-print)>:not(#mfp-report-print){display:none!important}body>#mfp-report-print{display:block!important;color:#172b3c;font:12px Arial;print-color-adjust:exact;-webkit-print-color-adjust:exact}#mfp-report-print table{width:100%;border-collapse:collapse}#mfp-report-print th,#mfp-report-print td{padding:4px 6px;border-bottom:1px solid #bbb;text-align:right}#mfp-report-print th:first-child,#mfp-report-print td:first-child{text-align:left}#mfp-report-print thead{display:table-header-group}#mfp-report-print tr{break-inside:avoid}}";
  p.append(el("h1","My Financial Project — Budget Reserve"));const table=el("table"),head=el("thead"),tr=el("tr"),body=el("tbody");for(const label of ["Category","Monthly Avg.","Reserve","Recommended","Maximum","Months"])tr.append(el("th",label));head.append(tr);table.append(head,body);
  for(const r of [...rows(true),...(model.total.months==null?[]:[model.total])]){const line=el("tr",null,r.kind!=="category"?"font-weight:bold":"");for(const [i,v] of [r.name,money(r.average),money(r.reserve),money(r.recommended),money(r.maximum),monthsText(r.months)].entries()){const td=el("td",v);if(!i&&r.kind==="category")td.style.paddingLeft="18px";if(i===5){td.style.fontWeight=r.months>12?"700":"400";td.style.color=coverageColor(r.months);}line.append(td);}body.append(line);}const printedChartRows=[];if(viewMode==="chart"&&api)api.forEachNodeAfterFilterAndSort(n=>{if(n.data)printedChartRows.push(n.data);});p.append(viewMode==="chart"?chartView(printedChartRows.length?printedChartRows:chartRows(),chartRows()):table,coverageLegend(),el("p",summary.textContent,"white-space:pre-line"),el("p","Net spending includes refunds. Months with no spending count as zero. Current non-deleted categories with positive net spending (including hidden categories) are included; income, internal and N/A categories are excluded. Recommended and Maximum are three and six times average monthly spending, respectively. Group and total coverage use combined reserve divided by combined monthly spending of displayed categories."));document.head.append(style);document.body.append(p);const clean=()=>{p.remove();style.remove();};window.addEventListener("afterprint",clean,{once:true});try{window.print();}catch(e){window.removeEventListener("afterprint",clean);clean();alert("Print failed: "+e.message);}
 }
 const observer=new MutationObserver(()=>{if(!root.isConnected){observer.disconnect();window.removeEventListener("resize",resize);api?.destroy();api=null;}});observer.observe(document.body,{childList:true,subtree:true});window.addEventListener("resize",resize);controls();void load();
}
window.MFPBudgetReserveReport=Object.freeze({menu,render,buildModel,rankedChartRows});
})();