/* Net worth report: account-ledger balances, not budget activity. */
(function(){
"use strict";
const el=(tag,text,style)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(style)e.style.cssText=style;return e;};
const button=(text,action)=>{const b=el("button",text);b.type="button";b.onclick=action;return b;};
const money=c=>(Number(c||0)/100).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
const periodOf=(date,mode)=>date.slice(0,mode==="year"?4:7);
function periods(from,to,mode){const result=[];let y=Number(from.slice(0,4)),m=mode==="year"?1:Number(from.slice(5,7)),end=periodOf(to,mode);for(let i=0;i<12000;i++){const k=String(y).padStart(4,"0")+(mode==="year"?"":"-"+String(m).padStart(2,"0"));if(k>end)break;result.push(k);if(mode==="year")y++;else if(++m>12){m=1;y++;}}return result;}
const shortMoney=c=>{const v=c/100,a=Math.abs(v);return (v<0?"−":"")+"$"+(a>=1000000?(a/1000000).toLocaleString("en-US",{maximumFractionDigits:1})+"m":a>=1000?(a/1000).toLocaleString("en-US",{maximumFractionDigits:1})+"k":a.toLocaleString("en-US",{maximumFractionDigits:0}));};
function svgEl(tag,attrs={},text){const e=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));if(text!=null)e.textContent=text;return e;}

// Compact report toolbar icons, with accessible labels and consistent centered SVGs.
function reportIcon(button,label,paths,withText=false){
 const svg=svgEl("svg",{viewBox:"0 0 24 24",width:18,height:18,fill:"none",stroke:"currentColor","stroke-width":1.8,"stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true",focusable:"false"});
 for(const path of paths)svg.append(svgEl("path",{d:path}));
 svg.style.cssText="display:block;flex:0 0 18px;pointer-events:none";
 button.replaceChildren(svg);if(withText)button.append(el("span",label,"display:block;white-space:nowrap;flex:0 0 auto;line-height:1.15"));
 button.title=label;button.setAttribute("aria-label",label);
 button.style.cssText="display:inline-flex;flex-direction:row;flex-wrap:nowrap;align-items:center;justify-content:center;white-space:nowrap;line-height:1.15;gap:4px;flex:none;height:30px;min-width:32px;box-sizing:border-box;padding:"+(withText?"0 6px":"0")+";"+(withText?"":"width:32px;");
 return button;
}

function activateChartMark(e,origin,label,onSelect){
 e.setAttribute("aria-label",label);e.dataset.chartMark=JSON.stringify(origin);
 if(!onSelect)return;e.setAttribute("role","button");e.setAttribute("tabindex","0");e.style.cursor="pointer";
 e.addEventListener("pointerdown",()=>{e.dataset.pointerFocus="1";});e.addEventListener("blur",()=>{delete e.dataset.pointerFocus;});e.addEventListener("click",()=>onSelect({...origin,input:"pointer"}));
 e.addEventListener("keydown",ev=>{if(ev.key==="Enter"||ev.key===" "){ev.preventDefault();ev.stopPropagation();delete e.dataset.pointerFocus;onSelect({...origin,input:"keyboard"});}});
}

const PRINT_CSS="#mfp-report-print{display:none!important}@media print{@page{size:landscape;margin:9mm}html,body:has(>#mfp-report-print){display:block!important;height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important;margin:0!important;padding:0!important;background:white!important}body:has(>#mfp-report-print)>:not(#mfp-report-print){display:none!important}body>#mfp-report-print{display:block!important;width:100%!important;height:auto!important;overflow:visible!important;margin:0!important;padding:0!important;background:white!important;color:#172b3c;font:10px Arial;print-color-adjust:exact;-webkit-print-color-adjust:exact}#mfp-report-print h1{font-size:20px;margin:0 0 5px;color:#172b3c}#mfp-report-print p{margin:4px 0 8px;color:#172b3c}#mfp-report-print table{border-collapse:collapse;width:100%;font-size:9px;table-layout:auto}#mfp-report-print th,#mfp-report-print td{padding:4px 5px;border-bottom:1px solid #bdc8d2;text-align:right;white-space:nowrap}#mfp-report-print th:first-child,#mfp-report-print td:first-child{text-align:left;white-space:normal}#mfp-report-print thead{display:table-header-group}#mfp-report-print tr{break-inside:avoid}#mfp-report-print tbody tr:nth-child(even){background:#f0f4f8}#mfp-report-print tbody tr:nth-child(odd){background:#fff}#mfp-report-print tr.major{font-weight:bold;background:#dce8f2!important}#mfp-report-print tr.group{font-weight:bold}#mfp-report-print th:last-child,#mfp-report-print td:last-child{font-weight:bold;border-left:1px solid #9aafc0}}";

const SOURCE="Net Worth",options={includeClosed:true,includeCategories:false};
function accountSide(account){const type=window.MFPAccountType.classify(account.type);return ["checking","investmentaccount","otherasset"].includes(type)?"debit":["creditcard","otherliability"].includes(type)?"credit":"unclassified";}
function buildNetWorth(accounts,filter,raw,mode){
 const keys=periods(filter.from,filter.to,mode),selected=new Set(filter.accountIds.map(String)),byId=new Map(),nodes=new Map(),roots=[];
 const opening=new Map(raw.opening.map(r=>[String(r.accountId),Number(r.cents)||0]));
 const bucket=new Map();for(const r of raw.periods){const id=String(r.accountId),key=mode==="year"?r.period.slice(0,4):r.period,k=JSON.stringify([id,key]);const v=bucket.get(k)||{debits:0,credits:0};v.debits+=Number(r.debits)||0;v.credits+=Number(r.credits)||0;bucket.set(k,v);}
 const create=(id,name,kind,depth,accountIds,children=[],values={})=>{const n={id,name,kind,depth,accountIds,children,values,total:kind==="balance"?(values[keys.at(-1)]||0):keys.reduce((sum,k)=>sum+(values[k]||0),0)};nodes.set(id,n);return n;};
 const sums=(rows,kind)=>Object.fromEntries(keys.map(k=>[k,rows.reduce((n,r)=>n+(r[kind][k]||0),0)]));
 function group(id,name,rows,depth,children=[]){return create(id,name,"balance",depth,rows.map(r=>r.id),children,sums(rows,"balance"));}
 const ordered=accounts.filter(a=>selected.has(String(a.id)));
 for(const a of ordered){const id=String(a.id),r={id,account:a,debits:{},credits:{},balance:{}};let balance=opening.get(id)||0;for(const k of keys){const v=bucket.get(JSON.stringify([id,k]))||{debits:0,credits:0};r.debits[k]=v.debits;r.credits[k]=v.credits;balance+=v.credits-v.debits;r.balance[k]=balance;}byId.set(id,r);}
 const all=[...byId.values()];
 const net=group("net","Net Worth",all,0);
 const sides=[["debit","Debit accounts"],["credit","Credit accounts"],["unclassified","Unclassified accounts"]];
 for(const [id,name] of sides){const rows=all.filter(r=>accountSide(r.account)===id);if(id==="unclassified"&&!rows.length)continue;const children=rows.map(r=>group("account:"+r.id,r.account.name,[r],1));roots.push(group(id,name,rows,0,children));}
 roots.push(net);
 return {keys,roots,nodes,net,accounts:all,unclassified:all.filter(r=>accountSide(r.account)==="unclassified").length};
}
function endDate(key,to){const y=Number(key.slice(0,4)),m=key.length===4?12:Number(key.slice(5,7)),day=new Date(Date.UTC(y,m,0)).getUTCDate(),end=String(y).padStart(4,"0")+"-"+String(m).padStart(2,"0")+"-"+String(day).padStart(2,"0");return end<to?end:to;}
function activityRange(filter,key,kind){const start=key?(key.length===4?key+"-01-01":key+"-01"):filter.from;return {from:start>filter.from?start:filter.from,to:key?endDate(key,filter.to):filter.to,kind};}
function chartView(model,keys,onSelect,printing=false){
 const host=el("div",null,"background:white;color:#173a59;min-width:0;padding:5px"),W=Math.max(540,keys.length*64+90),H=270,L=74,R=12,T=20,B=38,iw=W-L-R,ih=H-T-B;
 host.append(el("strong","Net Worth","display:block;font-size:17px"));
 const series=[{id:"debit",name:"Debit accounts",color:"#237e50"},{id:"credit",name:"Credit accounts",color:"#c74444"}];if(model.unclassified)series.push({id:"unclassified",name:"Unclassified accounts",color:"#87919b"});
 const netColor="#1c426b",value=(id,k)=>model.nodes.get(id)?.values[k]||0,all=keys.flatMap(k=>[value("net",k),...series.map(z=>value(z.id,k))]),min=Math.min(0,...all),max=Math.max(0,...all),rough=Math.max(100,(max-min)/4),pow=10**Math.floor(Math.log10(rough)),step=[1,2,2.5,5,10].map(x=>x*pow).find(x=>x>=rough)||10*pow,lo=Math.floor(min/step)*step,hi=Math.max(lo+step,Math.ceil(max/step)*step),y=v=>T+(hi-v)/(hi-lo)*ih,zero=y(0),slot=iw/Math.max(1,keys.length);
 const svg=svgEl("svg",{viewBox:"0 0 "+W+" "+H,width:"100%",role:"group","aria-label":"Debit and credit account balances with net worth trend"});svg.style.cssText="display:block;"+(printing?"max-width:100%":"min-width:"+W+"px");
 for(let v=lo;v<=hi+step/100;v+=step){const yy=y(v);svg.append(svgEl("line",{x1:L,x2:W-R,y1:yy,y2:yy,stroke:v===0?"#173a59":"#d4dce3","stroke-width":v===0?2:1}),svgEl("text",{x:L-6,y:yy+4,"text-anchor":"end","font-size":11,fill:"#40566a"},shortMoney(v)));}
 const centers=[],bw=Math.min(26,slot*.8/series.length);
 for(const [i,k] of keys.entries()){const x=L+slot*(i+.5);centers.push([x,y(value("net",k))]);
  for(const [j,z] of series.entries()){const v=value(z.id,k),xx=x+(j-(series.length-1)/2)*(bw+2),yy=y(v),g=svgEl("g");g.append(svgEl("title",{},z.name+" · "+k+": $"+money(v)),svgEl("rect",{x:xx-bw/2,y:Math.min(yy,zero)-(v===0?1:0),width:bw,height:Math.max(2,Math.abs(yy-zero)),fill:z.color,rx:1}));if(onSelect){g.append(svgEl("rect",{x:xx-bw/2,y:Math.max(T,Math.min(yy,zero)-5),width:bw,height:Math.max(12,Math.abs(yy-zero)),fill:"transparent"}));activateChartMark(g,{chart:"net",id:z.id,period:k},z.name+" · "+k+": $"+money(v),onSelect);}svg.append(g);}
  svg.append(svgEl("text",{x,y:H-12,"text-anchor":"middle","font-size":10,fill:"#40566a"},k.length===7?k.slice(2):k));
 }
 svg.append(svgEl("polyline",{points:centers.map(p=>p.join(",")).join(" "),fill:"none",stroke:"#fff","stroke-width":5,"stroke-linejoin":"round","pointer-events":"none"}),svgEl("polyline",{points:centers.map(p=>p.join(",")).join(" "),fill:"none",stroke:netColor,"stroke-width":2.8,"stroke-linejoin":"round","pointer-events":"none"}));
 for(const [i,k] of keys.entries()){const [cx,cy]=centers[i],v=value("net",k),g=svgEl("g");g.append(svgEl("title",{},"Net worth · "+k+": $"+money(v)),svgEl("circle",{cx,cy,r:4,fill:netColor,stroke:"#fff","stroke-width":1.3}));if(onSelect){g.append(svgEl("circle",{cx,cy,r:9,fill:"transparent"}));activateChartMark(g,{chart:"net",id:"net",period:k},"Net worth · "+k+": $"+money(v),onSelect);}svg.append(g);}
 const scroll=el("div",null,"max-width:100%;overflow-x:auto");scroll.append(svg);host.append(scroll);
 const legend=el("div",null,"display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:12px;padding:4px");
 for(const z of [...series,{id:"net",name:"Net worth",color:netColor}]){const item=el("span"),swatch=el("span",null,"display:inline-block;width:16px;height:"+(z.id==="net"?"3px":"12px")+";background:"+z.color+";margin-right:5px;vertical-align:middle");item.append(swatch,document.createTextNode(z.name));legend.append(item);}host.append(legend,el("strong","Ending net worth: $"+money(model.net.values[keys.at(-1)]||0),"display:block;padding:4px"));
 if(onSelect)host.append(el("small","Select a bar or a net worth point to see all transactions contributing to that ending balance."));return host;
}
let saved=null,active=null,activity=null;
function menu(host,open){const b=button("",open);b.className="tile";b.style.cssText="width:100%;min-height:82px";b.append(el("span","$","font-size:26px"),el("strong",SOURCE),el("small","Debit and credit account balances with net worth trend"));host.append(b);}
function closeActivity(){if(!activity)return;const a=activity;activity=null;a.internal=true;a.api?.destroy();if(a.dialog.open)a.dialog.close();a.dialog.remove();}
function restoreActivity(view){if(active?.root.isConnected)active.restore(view);}
function refreshActivity(view){if(active?.root.isConnected)active.reload(view);}
function render(host){
 const root=el("section",null,"min-width:0;display:flex;flex-direction:column;gap:5px");root.className="mfp-net-worth";host.append(root);
 const toolbar1=el("div",null,"display:flex;align-items:center;gap:5px;flex-wrap:wrap"),toolbar2=el("div",null,"display:flex;align-items:center;gap:5px;flex-wrap:wrap"),summary=el("div","","font-size:12px;color:#40566a"),status=el("div","Loading net worth…","font-size:13px"),gh=el("div",null,"width:100%;min-height:140px"),chartHost=el("div",null,"width:100%;min-height:140px;overflow:auto");gh.className="ag-theme-quartz mfp-report-grid";status.setAttribute("role","status");
 const style=el("style");style.textContent=".mfp-net-worth [data-chart-mark]:focus{outline:none!important;box-shadow:none!important}.mfp-net-worth [data-chart-mark]:focus-visible{outline:1px dashed #507b9e!important;outline-offset:2px}.mfp-net-worth [data-chart-mark][data-pointer-focus]:focus{outline:none!important;box-shadow:none!important}";
 let catalog=null,filter=null,raw=null,model=null,mode="month",viewMode="grid",expanded=new Set(["debit","credit","unclassified"]),origin=null,signature="",api=null,serial=0,pending=null;
 const connected=()=>root.isConnected;
 const filterButton=button("",()=>{if(catalog)window.MFPReportFilter.open(catalog,filter,next=>{filter=next;origin=null;void load();},options);}),month=button("",()=>switchMode("month")),year=button("",()=>switchMode("year")),print=button("",printReport),expandAll=button("",()=>{if(!model)return;expanded=new Set([...model.nodes.values()].filter(n=>n.children.length).map(n=>n.id));refresh();}),collapse=button("",()=>{expanded.clear();refresh();}),viewGrid=button("",()=>switchView("grid")),viewChart=button("",()=>switchView("chart"));
 reportIcon(filterButton,"Filter",["M3 4h18l-7 8v6l-4 2v-8z"],true);reportIcon(month,"Monthly",["M4 5h16v16H4zM8 3v4M16 3v4M4 10h16M8 14h2M14 14h2M8 17h2"],true);reportIcon(year,"Annual",["M4 5h16v16H4zM8 3v4M16 3v4M4 10h16M8 14h2M12 14h2M16 14h1M8 17h2M12 17h2M16 17h1"],true);reportIcon(print,"Print report",["M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6zM18 12h.01"]);reportIcon(expandAll,"Expand all",["m7 9 5-5 5 5M7 15l5 5 5-5"]);reportIcon(collapse,"Collapse all",["m7 4 5 5 5-5M7 20l5-5 5 5"]);reportIcon(viewGrid,"Grid",["M3 4h18v16H3zM3 9h18M3 14h18M10 9v11M16 9v11"]);reportIcon(viewChart,"Chart",["M3 3v18h18M7 17v-5M12 17V7M17 17V4"]);
 toolbar1.append(filterButton,month,year,print,expandAll,collapse);toolbar2.append(viewGrid,viewChart);root.append(style,toolbar1,toolbar2,summary,status,gh,chartHost);filterButton.disabled=print.disabled=true;
 function save(){if(filter)saved={signature,filter:window.MFPReportFilter.copy(filter),mode,viewMode,expanded:[...expanded],origin};}
 function switchMode(v){if(!raw||v===mode)return;mode=v;origin=null;rebuild();save();}
 function switchView(v){if(!raw||v===viewMode)return;viewMode=v;origin=null;rebuild();save();}
 function controls(){for(const [b,on] of [[month,mode==="month"],[year,mode==="year"],[viewGrid,viewMode==="grid"],[viewChart,viewMode==="chart"]]){b.setAttribute("aria-pressed",String(on));b.style.fontWeight=on?"700":"400";b.style.backgroundColor=on?"#dce9f4":"#e4e7eb";b.style.color=on?"#173a59":"#68727c";}for(const b of [expandAll,collapse]){b.hidden=viewMode!=="grid";b.style.display=b.hidden?"none":"inline-flex";}gh.hidden=viewMode!=="grid";gh.style.display=gh.hidden?"none":"";chartHost.hidden=viewMode!=="chart";chartHost.style.display=chartHost.hidden?"none":"";}
 function rows(){const result=[];function walk(n){result.push(n);if(expanded.has(n.id))n.children.forEach(walk);}model.roots.forEach(walk);return result;}
 function focus(o){if(!o)return;if(o.chart){if(o.input==="keyboard"){const {input,...key}=o;[...chartHost.querySelectorAll("[data-chart-mark]")].find(x=>x.dataset.chartMark===JSON.stringify(key))?.focus({preventScroll:true});}else viewChart.focus({preventScroll:true});return;}if(api)for(let i=0;i<api.getDisplayedRowCount();i++)if(api.getDisplayedRowAtIndex(i)?.data?.id===o.id){api.ensureIndexVisible(i);api.setFocusedCell(i,api.getColumn(o.col)?o.col:"name");break;}}
 function refresh(o){if(api&&model){api.setGridOption("rowData",rows());api.refreshCells({force:true});focus(o);}save();}
 function resize(){if(!connected())return;const target=viewMode==="chart"?chartHost:gh,rect=target.getBoundingClientRect(),bottom=Math.min(window.innerHeight,document.querySelector("main")?.getBoundingClientRect().bottom||window.innerHeight);target.style.height=Math.max(140,bottom-rect.top-8)+"px";}
 function rebuild(){
  if(!connected())return;model=buildNetWorth(window.MFPAccountsInDisplayOrder?.(catalog.accounts)||catalog.accounts,filter,raw,mode);controls();summary.textContent=window.MFPReportFilter.summarize(filter,options);status.textContent="Debit = asset accounts · Credit = liability accounts · Signed ending balances"+(model.unclassified?" · "+model.unclassified+" unclassified accounts included":"");if(api){api.destroy();api=null;}
  if(viewMode==="chart")chartHost.replaceChildren(chartView(model,model.keys,o=>{origin=o;void openActivity({source:SOURCE,nodeId:o.id,period:o.period,origin:o});}));else{
   chartHost.replaceChildren();const amount=(k,label)=>({colId:k,headerName:label,width:115,minWidth:55,valueGetter:p=>k==="total"?p.data.total:p.data.values[k]||0,valueFormatter:p=>money(p.value),cellStyle:p=>({textAlign:"right",fontVariantNumeric:"tabular-nums",fontWeight:k==="total"?"bold":undefined,color:p.value<0?"#b91c1c":undefined})});
   const defs=[{field:"name",headerName:"Account",width:210,minWidth:85,pinned:"left",cellRenderer:p=>el("span",(p.data.children.length?(expanded.has(p.data.id)?"▾ ":"▸ "):"")+p.data.name,"display:inline-block;white-space:nowrap;padding-left:"+p.data.depth*13+"px")},...model.keys.map(k=>amount(k,k)),amount("total","Ending")];
   const key="mfp-net-worth-columns:"+mode;let ready=false;
   const action=p=>{const n=p.data;if(!n)return;const col=p.column.getColId();origin={id:n.id,col};if(col==="name"&&n.children.length){expanded.has(n.id)?expanded.delete(n.id):expanded.add(n.id);refresh(origin);return;}void openActivity({source:SOURCE,nodeId:n.id,period:col==="name"||col==="total"?null:col,origin});};
   api=window.MFPGridResize.createGrid(gh,{theme:"legacy",rowData:rows(),columnDefs:defs,getRowId:p=>p.data.id,rowHeight:27,headerHeight:28,animateRows:false,defaultColDef:{resizable:true,sortable:false,suppressMovable:true},getRowStyle:p=>({backgroundColor:p.data.depth===0?"#dce8f2":p.node.rowIndex%2?"#eff4f8":"#fff",fontWeight:p.data.kind==="balance"?"700":"400"}),onCellClicked:action,onCellKeyDown:p=>{if(p.event.key==="Enter"&&!p.event.repeat){p.event.preventDefault();action(p);}},onColumnResized:p=>{if(ready&&p.finished)try{localStorage.setItem(key,JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width}))));}catch{}}});
   try{const widths=JSON.parse(localStorage.getItem(key)||"null");if(Array.isArray(widths))api.applyColumnState({state:widths.filter(c=>api.getColumn(c.colId)&&Number.isFinite(c.width)&&c.width>0),applyOrder:false});}catch{}ready=true;
  }
  resize();focus(origin);print.disabled=false;save();if(pending){const v=pending;pending=null;void openActivity(v,true);}
 }
 gh.addEventListener("keydown",e=>{const direction=window.MFPTreeKey?.(e),cell=api?.getFocusedCell(),n=cell&&api.getDisplayedRowAtIndex(cell.rowIndex)?.data;if(direction==null||!n?.children.length)return;e.preventDefault();e.stopImmediatePropagation();direction?expanded.add(n.id):expanded.delete(n.id);refresh({id:n.id,col:cell.column.getColId()});},true);
 async function load(){const ticket=++serial;filterButton.disabled=print.disabled=true;status.textContent="Calculating net worth…";try{const result=await window.MFPInstalledDatabase.loadNetWorth(filter);if(!connected()||ticket!==serial)return;raw=result;rebuild();}catch(e){if(connected()&&ticket===serial)status.textContent="Net worth failed: "+e.message;}finally{if(connected()&&ticket===serial)filterButton.disabled=false;}}
 async function openActivity(view,restoring=false){
  if(!model)return;const n=model.nodes.get(view.nodeId)|| (restoring?{name:view.label||"No remaining accounts",kind:view.kind||"balance",accountIds:[]}:null);if(!n)return;
  view={...view,label:n.name,kind:n.kind};if(!restoring&&!window.MFPBeginBudgetActivity(view))return;closeActivity();origin=view.origin;save();
  const range=activityRange(filter,view.period,n.kind),d=el("dialog",null,"width:min(96vw,1000px);height:min(82dvh,620px);box-sizing:border-box;padding:8px;border:1px solid #9aafc0;border-radius:8px;overflow:hidden");d.className="mfp-net-worth-activity";
  const top=el("div",null,"display:flex;align-items:center;justify-content:space-between;gap:6px"),info=el("div","Loading transactions…","font-size:12px;margin:3px 0"),grid=el("div",null,"height:calc(100% - 65px);min-height:90px;width:100%");grid.className="ag-theme-quartz mfp-report-grid";
  top.append(el("strong",n.name+" · "+(n.kind==="balance"?"Through "+range.to:range.from+" – "+range.to)),button("Close",()=>window.MFPCloseBudgetActivity()));d.append(top,info,grid);document.body.append(d);const a={dialog:d,api:null,internal:false};activity=a;
  d.addEventListener("cancel",e=>{e.preventDefault();window.MFPCloseBudgetActivity();});d.addEventListener("close",()=>{if(!a.internal&&!window.MFPCloseBudgetActivity())closeActivity();if(connected())focus(view.origin);});d.showModal();
  try{const lines=await window.MFPInstalledDatabase.loadNetWorthActivity({...range,accountIds:n.accountIds});if(activity!==a||!d.isConnected)return;info.textContent=lines.length.toLocaleString()+" transactions · "+money(lines.reduce((sum,r)=>sum+Number(r.cents),0))+" signed total · Enter opens register";const cols=[{field:"date",headerName:"Date",width:104},{field:"account",headerName:"Account",width:150},{field:"payee",headerName:"Payee",width:175},{field:"category",headerName:"Category",width:140},{field:"cents",headerName:"Amount",width:110,valueFormatter:p=>money(p.value),cellStyle:{textAlign:"right"}}];let opening=false;const visit=async p=>{if(!p.data||opening)return;opening=true;try{await window.MFPJumpToBudgetTransaction(p.data.id,()=>{closeActivity();return true;},view);}catch(e){alert(e.message);}finally{opening=false;}};
   a.api=window.MFPGridResize.createGrid(grid,{theme:"legacy",rowData:lines,columnDefs:cols,getRowId:p=>p.data.id,rowHeight:27,headerHeight:28,defaultColDef:{resizable:true,sortable:true,filter:true},getRowStyle:p=>({backgroundColor:p.node.rowIndex%2?"#eff4f8":"#fff"}),onCellDoubleClicked:visit,onCellKeyDown:p=>{if(p.event.key==="Enter"&&!p.event.repeat){p.event.preventDefault();visit(p);}},onFirstDataRendered:p=>{if(lines.length)p.api.setFocusedCell(0,"date");}});
  }catch(e){if(activity===a)info.textContent="Could not load transactions: "+e.message;}
 }
 function printReport(){
  if(!model)return;document.getElementById("mfp-report-print")?.remove();document.getElementById("mfp-report-print-style")?.remove();const printRoot=el("section"),style=el("style");printRoot.id="mfp-report-print";style.id="mfp-report-print-style";style.textContent=PRINT_CSS;document.head.append(style);
  printRoot.append(el("h1","My Financial Project — Net Worth"),el("p",window.MFPReportFilter.summarize(filter,options)+" · "+(mode==="year"?"Annual":"Monthly")));
  const keys=model.keys,chunkSize=viewMode==="chart"?12:10;for(let i=0;i<keys.length;i+=chunkSize){const chunk=keys.slice(i,i+chunkSize);let item;if(viewMode==="chart")item=chartView(model,chunk,null,true);else{item=el("table");const head=el("thead"),tr=el("tr");for(const label of ["Account",...chunk,"Ending"])tr.append(el("th",label));head.append(tr);item.append(head);const body=el("tbody");for(const n of rows()){const tr=el("tr");tr.className=n.depth===0?"major":n.kind==="balance"?"group":"";for(const [j,v] of [n.name,...chunk.map(k=>money(n.values[k])),money(n.total)].entries()){const td=el("td",v);if(!j)td.style.paddingLeft=(5+n.depth*10)+"px";tr.append(td);}body.append(tr);}item.append(body);}if(i+chunkSize<keys.length)item.style.breakAfter="page";printRoot.append(item);}
  printRoot.append(el("p","Debit accounts are assets; credit accounts are liabilities. Balances retain their signs, and net worth is their signed sum including any unclassified accounts. Ending is the final period balance, not the sum of periods. Closed accounts included when selected."));document.body.append(printRoot);const cleanup=()=>{printRoot.remove();style.remove();};window.addEventListener("afterprint",cleanup,{once:true});try{window.print();}catch(e){window.removeEventListener("afterprint",cleanup);cleanup();alert("Print failed: "+e.message);}
 }
 const observer=new MutationObserver(()=>{if(!connected()){observer.disconnect();window.removeEventListener("resize",resize);api?.destroy();api=null;}});observer.observe(document.body,{childList:true,subtree:true});window.addEventListener("resize",resize);controls();
 active={root,restore(v){if(model)void openActivity(v,true);else pending=v;},reload(v){pending=v;closeActivity();void load();}};
 (async()=>{try{catalog=await window.MFPInstalledDatabase.loadReportCatalog();if(!connected())return;signature=JSON.stringify(catalog.accounts.map(a=>String(a.id)).sort());if(saved?.signature===signature){filter=window.MFPReportFilter.copy(saved.filter);mode=saved.mode;viewMode=saved.viewMode;expanded=new Set(saved.expanded);origin=saved.origin;}else filter=window.MFPReportFilter.defaults(catalog,options);await load();}catch(e){if(connected())status.textContent="Cannot load net worth: "+e.message;}})();
}
window.MFPNetWorthReport=Object.freeze({menu,render,closeActivity,restoreActivity,refreshActivity,buildNetWorth,activityRange});
})();