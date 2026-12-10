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
 function categoryNode(c,section){const group=node(JSON.stringify([section.id,c.logicalGroup||c.groupId||c.group||"other"]),c.group||"Other",1,section),cat=node(JSON.stringify([group.id,c.logicalCategory||c.id]),c.name,2,group);cat.order=Math.min(cat.order,Number.isFinite(c.categoryOrder)?c.categoryOrder:order.get(String(c.id)));group.order=Math.min(group.order,Number.isFinite(c.groupOrder)?c.groupOrder:cat.order);return [group,cat];}
 function add(n,p,value){const key=periodOf(p.date,mode);n.values[key]=(n.values[key]||0)+value;n.total+=value;n.lines.push(p);}
 for(const id of selectedIds||[]){const c=catalog.get(String(id));if(c&&!c.optional)categoryNode(c,c.income?income:expenses);}
 for(const p of postings){const c=catalog.get(String(p.categoryId));if(!c)continue;const isIncome=!!c.income,section=isIncome?income:expenses,value=isIncome?Number(p.cents):-Number(p.cents),[group,cat]=categoryNode(c,section),payee=node(JSON.stringify([cat.id,p.payeeKey||p.displayPayee||p.payee]),p.displayPayee||p.payee||"(No payee)",3,cat);for(const n of [section,group,cat,payee])add(n,p,value);add(net,p,Number(p.cents));}
 const byOrder=(a,b)=>a.order-b.order||a.name.localeCompare(b.name);
 for(const section of [income,expenses]){section.children.sort(byOrder);for(const g of section.children){g.children.sort(byOrder);for(const c of g.children)c.children.sort((a,b)=>a.name.localeCompare(b.name));}}return {roots:[income,expenses,net],nodes};
}

const chartColors=["#3269a8","#e38c37","#488b66","#9467bd","#ce5777","#168e9e","#9c803d","#7181b9","#a65d3d","#5a9e9c","#b26b9f","#687a48","#416e84","#cb8068","#7a78a6","#858585"];
const shortMoney=c=>{const v=c/100,a=Math.abs(v);return (v<0?"−":"")+"$"+(a>=1000000?(a/1000000).toLocaleString("en-US",{maximumFractionDigits:1})+"m":a>=1000?(a/1000).toLocaleString("en-US",{maximumFractionDigits:1})+"k":a.toLocaleString("en-US",{maximumFractionDigits:0}));};
function chartData(model,keys){
 const net=model.nodes.get("net"),expenses=model.nodes.get("expenses"),cash=keys.map(key=>({key,cents:Number(net.values[key]||0),count:net.lines.filter(p=>p.date.startsWith(key)).length}));
 const groups=expenses.children.filter(n=>n.total!==0||n.lines.length).map((n,i)=>({id:n.id,name:n.name,cents:n.total,count:n.lines.length,color:chartColors[i%chartColors.length]}));
 return {cash,groups,positive:groups.reduce((s,g)=>s+Math.max(0,g.cents),0),netExpenses:expenses.total};
}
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
function chartView(model,keys,kind,onSelect=null,printing=false){
 const data=chartData(model,keys),host=el("div",null,"min-width:0;color:#173a59;background:#fff;box-sizing:border-box");
 const title=kind==="cash"?"Cash Flow":"Category Expenses";
 host.append(el("strong",title,"display:block;font-size:17px;padding:4px 6px"));
 if(kind==="cash"){
  const W=Math.max(560,data.cash.length*52+94),H=252,L=69,R=16,T=20,B=40,iw=W-L-R,ih=H-T-B;
  const maxAbs=Math.max(100,...data.cash.map(p=>Math.abs(p.cents))),rough=maxAbs/3,pow=10**Math.floor(Math.log10(rough)),step=[1,2,2.5,5,10].map(x=>x*pow).find(x=>x>=rough)||10*pow,limit=Math.ceil(maxAbs/step)*step;
  const y=v=>T+(limit-v)/(2*limit)*ih,zero=y(0),slot=iw/Math.max(1,data.cash.length);
  const svg=svgEl("svg",{viewBox:"0 0 "+W+" "+H,width:"100%",role:"group","aria-label":"Cash Flow by period"});svg.style.cssText="display:block;max-width:100%;"+(printing?"":"min-width:"+W+"px;");
  svg.append(svgEl("rect",{x:L,y:T,width:iw,height:zero-T,fill:"#eef8f1"}),svgEl("rect",{x:L,y:zero,width:iw,height:T+ih-zero,fill:"#fff1f1"}));
  for(let v=-limit;v<=limit+step/100;v+=step){const yy=y(v);svg.append(svgEl("line",{x1:L,x2:W-R,y1:yy,y2:yy,stroke:v===0?"#173a59":"#d4dce3","stroke-width":v===0?2:1}),svgEl("text",{x:L-7,y:yy+4,"text-anchor":"end","font-size":11,fill:"#40566a"},shortMoney(v)));}
  for(const [i,p] of data.cash.entries()){
   const x=L+i*slot+slot/2,barWidth=Math.min(36,slot*.64),yy=y(p.cents),h=Math.max(2,Math.abs(yy-zero)),color=p.cents>0?"#237e50":p.cents<0?"#c74444":"#728394";
   const g=svgEl("g");const bar=svgEl("rect",{x:x-barWidth/2,y:p.cents===0?zero-1:Math.min(yy,zero),width:barWidth,height:h,rx:1,fill:color});
   g.append(svgEl("title",{},p.key+": $"+money(p.cents)+" · "+p.count+" postings"),bar);
   if(onSelect&&p.count){g.insertBefore(svgEl("rect",{x:x-slot/2,y:T,width:slot,height:ih,fill:"transparent"}),bar);activateChartMark(g,{chart:"cash",id:"net",period:p.key},p.key+": $"+money(p.cents)+", view "+p.count+" postings",onSelect);}
   svg.append(g,svgEl("text",{x,y:H-20,"text-anchor":"middle","font-size":10,fill:"#40566a"},p.key.length===7?p.key.slice(2):p.key));
  }
  const scroll=el("div",null,"overflow-x:auto;max-width:100%");scroll.append(svg);host.append(scroll);
  const legend=el("div",null,"display:flex;gap:12px;flex-wrap:wrap;padding:4px 6px;font-size:12px");for(const [color,label] of [["#237e50","Positive cash flow"],["#c74444","Negative cash flow"]]){const item=el("span");const sw=el("span",null,"display:inline-block;width:12px;height:12px;margin-right:5px;vertical-align:-1px;background:"+color);item.append(sw,document.createTextNode(label));legend.append(item);}host.append(legend,el("div","Total cash flow: $"+money(model.nodes.get("net").total),"font-weight:700;padding:3px 6px"));
  if(onSelect)host.append(el("small","Select a period to see all income and expense postings that produced its cash flow.","display:block;padding:3px 6px"));
 }else{
  const body=el("div",null,"display:flex;align-items:flex-start;justify-content:center;gap:12px;flex-wrap:wrap;padding:6px;min-width:0");
  const svg=svgEl("svg",{viewBox:"0 0 260 260",width:"250",height:"250",role:"group","aria-label":"Positive net expenses by category group"});svg.style.cssText="display:block;max-width:100%;height:auto;flex:0 1 250px";
  const center=130,r=101,inner=58,point=(radius,angle)=>[center+radius*Math.cos(angle),center+radius*Math.sin(angle)],positive=data.groups.filter(g=>g.cents>0);let angle=-Math.PI/2;
  for(const g of positive){const fraction=g.cents/data.positive,end=angle+fraction*Math.PI*2;let shape;
   if(positive.length===1){shape=svgEl("circle",{cx:center,cy:center,r:(r+inner)/2,fill:"none",stroke:g.color,"stroke-width":r-inner});}
   else{const [ax,ay]=point(r,angle),[bx,by]=point(r,end),[cx,cy]=point(inner,end),[dx,dy]=point(inner,angle),large=fraction>.5?1:0;shape=svgEl("path",{d:"M"+ax+","+ay+" A"+r+","+r+" 0 "+large+" 1 "+bx+","+by+" L"+cx+","+cy+" A"+inner+","+inner+" 0 "+large+" 0 "+dx+","+dy+" Z",fill:g.color,stroke:"#fff","stroke-width":.8});}
   shape.append(svgEl("title",{},g.name+": $"+money(g.cents)));if(onSelect)activateChartMark(shape,{chart:"categories",id:g.id,period:null},g.name+": $"+money(g.cents)+", view transactions",onSelect);svg.append(shape);angle=end;
  }
  if(!positive.length)svg.append(svgEl("circle",{cx:center,cy:center,r:(r+inner)/2,fill:"none",stroke:"#e3e8ec","stroke-width":r-inner}));
  svg.append(svgEl("text",{x:center,y:center-6,"text-anchor":"middle","font-size":12,fill:"#40566a","pointer-events":"none"},"Net expenses"),svgEl("text",{x:center,y:center+15,"text-anchor":"middle","font-size":17,"font-weight":"bold",fill:"#173a59","pointer-events":"none"},shortMoney(data.netExpenses)));
  body.append(svg);
  const legend=el("div",null,"flex:1 1 250px;min-width:0;max-width:530px");
  for(const g of data.groups){const line=el(onSelect?"button":"div",null,"display:flex;align-items:center;width:100%;gap:7px;padding:5px 4px;text-align:left;box-sizing:border-box;border:0;border-bottom:1px solid #dde5eb;background:transparent;color:#173a59;font-size:12px;break-inside:avoid");if(onSelect){line.type="button";activateChartMark(line,{chart:"categories",id:g.id,period:null},g.name+", $"+money(g.cents)+", view transactions",onSelect);}
   const sw=el("span",null,"width:13px;height:13px;flex:0 0 13px;background:"+(g.cents>0?g.color:"transparent")+";border:1px solid "+g.color);line.append(sw,el("span",g.name,"flex:1;min-width:0;overflow-wrap:anywhere"),el("span","$"+money(g.cents),"white-space:nowrap;font-variant-numeric:tabular-nums;font-weight:600"));if(g.cents>0)line.append(el("small",(g.cents/data.positive*100).toFixed(1)+"%","width:43px;text-align:right;flex:none"));else line.append(el("small",g.cents<0?"Credit":"Net zero","width:43px;text-align:right;flex:none"));legend.append(line);}
  if(!data.groups.length)legend.append(el("p","No expense postings for the selected filters."));
  body.append(legend);host.append(body,el("small","Slices represent positive net category-group expenses. Refund-only and net-zero groups appear in the legend, and all groups are included in the net total.","display:block;padding:4px 6px"));
  if(onSelect)host.append(el("small","Select a slice or category group to see its contributing transactions.","display:block;padding:3px 6px"));
 }
 return host;
}


function buildSpending(postings,categories,mode,selectedIds,payeeGroups=[],ascending=false,sortKey="total"){
 const catalog=new Map(categories.map(c=>[String(c.id),c])),selected=new Set(selectedIds.map(String)),groups=new Map(payeeGroups.map(g=>[String(g.id),g])),nodes=new Map();
 function node(id,name,depth,parent=null){let n=nodes.get(id);if(!n){n={id,name,depth,children:[],values:{},total:0,lines:[]};nodes.set(id,n);if(parent)parent.children.push(n);}return n;}
 const root=node("expenses","Total Spending",0);
 function add(n,p){const value=-Number(p.cents),key=periodOf(p.date,mode);n.total+=value;n.values[key]=(n.values[key]||0)+value;n.lines.push(p);}
 for(const p of postings){const c=catalog.get(String(p.categoryId));if(!c||c.income||!selected.has(String(c.id)))continue;
  add(root,p);const chain=[],seen=new Set();let gid=p.payeeGroupId??(String(p.payeeKey||"").startsWith("group:")?String(p.payeeKey).slice(6):null);
  while(gid!=null&&groups.has(String(gid))&&!seen.has(String(gid))){gid=String(gid);seen.add(gid);const g=groups.get(gid);chain.unshift(g);gid=g.parentId;}
  if(!chain.length&&p.payeeGroupId&&p.displayPayee)chain.push({id:p.payeeGroupId,name:p.displayPayee});
  let parent=root;for(const g of chain){parent=node(JSON.stringify(["group",parent.id,String(g.id)]),g.name,parent.depth+1,parent);add(parent,p);}
  const id=p.payeeId||p.payee||"__none__",leaf=node(JSON.stringify(["payee",parent.id,String(id)]),p.payee||"(No payee)",parent.depth+1,parent);add(leaf,p);
 }
 sortSpending(root,sortKey,ascending);
 return {roots:[root],nodes};
}
function compareSpending(a,b,key,ascending){const value=n=>key==="total"?n.total:Number(n.values[key]||0);return (ascending?value(a)-value(b):value(b)-value(a))||a.name.localeCompare(b.name)||a.id.localeCompare(b.id);}
function sortSpending(n,key,ascending){n.children.sort((a,b)=>compareSpending(a,b,key,ascending));n.children.forEach(c=>sortSpending(c,key,ascending));}
function spendingChart(model,onSelect,printing=false,ascending=false){
 const host=el("div",null,"background:#fff;color:#173a59;padding:5px;min-width:0"),root=model.nodes.get("expenses"),rows=[...root.children].sort((a,b)=>compareSpending(a,b,"total",ascending)),max=Math.max(1,...rows.map(n=>Math.abs(n.total))),neg=rows.some(n=>n.total<0),zero=neg?50:0;
 host.append(el("strong","Spending by Payee","display:block;font-size:17px;padding:4px"),el("div","Total spending: $"+money(root.total),"font-weight:700;padding:4px"));
 const list=el("div",null,"display:flex;flex-direction:column;gap:2px");for(const n of rows){
  const row=el(onSelect?"button":"div",null,"display:grid;grid-template-columns:minmax(90px,30%) minmax(70px,1fr) minmax(74px,auto);align-items:center;gap:6px;padding:4px;border:0;border-bottom:1px solid #dde5eb;background:transparent;color:#173a59;text-align:left;width:100%;box-sizing:border-box;break-inside:avoid;font-size:12px");if(onSelect){row.type="button";activateChartMark(row,{chart:"spending",id:n.id,period:null},n.name+": $"+money(n.total),onSelect);}
  const track=el("div",null,"height:18px;position:relative;background:#f4f7fa"),scale=(neg?50:100)*Math.abs(n.total)/max;track.append(el("span",null,"position:absolute;top:1px;bottom:1px;left:"+(n.total<0?zero-scale:zero)+"%;width:"+scale+"%;background:"+(n.total<0?"#c74444":"#3269a8")+";border-radius:2px"));if(neg)track.append(el("span",null,"position:absolute;left:"+zero+"%;top:0;bottom:0;border-left:1px solid #536679"));
  row.append(el("span",n.name,"overflow-wrap:anywhere;min-width:0"),track,el("span","$"+money(n.total),"text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap"));list.append(row);
 }host.append(list);if(!rows.length)host.append(el("p","No spending for the selected filters."));if(onSelect)host.append(el("small","Select a bar to view its contributing transactions."));return host;
}

function createReport(isSpending=false){
const SOURCE=isSpending?"Payee Spending":"Income and Expense",rootClass=isSpending?"mfp-payee-spending":"mfp-income-expense",initialExpanded=()=>new Set(isSpending?["expenses"]:["income","expenses"]);
let saved=null,active=null,activity=null;
function menu(host,open){const b=button("",open);b.className="mfp-import-source-card";const icon=el("span");icon.className="mfp-import-source-icon";icon.innerHTML="<svg viewBox=\"0 0 24 24\" width=\"28\" height=\"28\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\" style=\"display:block;margin:auto\"><path d=\"M7 17V3m-4 4 4-4 4 4\"/><path d=\"M17 7v14m-4-4 4 4 4-4\"/></svg>";if(isSpending)icon.innerHTML="<svg viewBox=\"0 0 24 24\" width=\"28\" height=\"28\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/></svg>";const label=el("span",SOURCE),detail=el("span",isSpending?"Spending by payee group and payee":"Monthly or annual budget activity with drilldown and print");label.className="mfp-import-source-name";detail.className="mfp-import-source-detail";b.append(icon,label,detail);host.append(b);}
function closeActivity(){if(!activity)return;const a=activity;activity=null;a.internal=true;a.api?.destroy();if(a.dialog.open)a.dialog.close();a.dialog.remove();}
function restoreActivity(view){if(active?.root.isConnected)active.restore(view);}
function refreshActivity(view){if(active?.root.isConnected)active.reload(view);}
function render(host,preset=null){
 const root=el("section",null,"min-width:0;display:flex;flex-direction:column;gap:5px");root.className=rootClass;host.append(root);
 const controls=el("div",null,"display:flex;flex-direction:column;gap:4px"),toolbar1=el("div",null,"display:flex;align-items:center;gap:5px;flex-wrap:wrap"),toolbar2=el("div",null,"display:flex;align-items:center;gap:5px;flex-wrap:wrap"),summary=el("div","","font-size:12px;color:#40566a"),status=el("div","Loading report filter…","font-size:13px");status.setAttribute("role","status");
 const gh=el("div",null,"width:100%;height:50vh;min-height:140px");gh.className="ag-theme-quartz mfp-report-grid";
 const chartHost=el("div",null,"width:100%;min-height:140px;overflow:auto");chartHost.hidden=true;
 let catalog=null,filter=null,model=null,postings=[],api=null,expanded=initialExpanded(),ascending=false,sortKey="total",mode="month",viewMode="grid",chartKind="cash",serial=0,signature="",pending=null,lastOrigin=null;
 const options={onBudgetOnly:true,includeAllCategories:true};
 const filterButton=button("Filter…",()=>{if(!catalog)return;window.MFPReportFilter.open(catalog,filter,next=>{filter=next;expanded=initialExpanded();lastOrigin=null;void load();},options);});filterButton.disabled=true;
 const month=button("Monthly",()=>setMode("month")),year=button("Annual",()=>setMode("year")),expandAll=button("Expand all",()=>{if(!model)return;expanded=new Set([...model.nodes.values()].filter(n=>n.children.length).map(n=>n.id));refresh();}),collapse=button("Collapse all",()=>{expanded=new Set();refresh();}),print=button("",printReport);print.disabled=true;const viewGrid=button("Grid",()=>setView("grid")),viewChart=button("Chart",()=>setView("chart")),cashChart=button("Cash Flow",()=>setChart("cash")),categoryChart=button("Category Expenses",()=>setChart("categories"));reportIcon(filterButton,"Filter",["M3 4h18l-7 8v6l-4 2v-8z"],true);
 reportIcon(month,"Monthly",["M4 5h16v16H4zM8 3v4M16 3v4M4 10h16M8 14h2M14 14h2M8 17h2"],true);
 reportIcon(year,"Annual",["M4 5h16v16H4zM8 3v4M16 3v4M4 10h16M8 14h2M12 14h2M16 14h1M8 17h2M12 17h2M16 17h1"],true);
 reportIcon(print,"Print report",["M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6zM18 12h.01"]);
 reportIcon(expandAll,"Expand all",["m7 9 5-5 5 5M7 15l5 5 5-5"]);
 reportIcon(collapse,"Collapse all",["m7 4 5 5 5-5M7 20l5-5 5 5"]);
 reportIcon(viewGrid,"Grid",["M3 4h18v16H3zM3 9h18M3 14h18M10 9v11M16 9v11"]);
 reportIcon(viewChart,"Chart",["M3 3v18h18M7 17v-5M12 17V7M17 17V4"]);
 reportIcon(cashChart,"Cash Flow",["M3 12h18M6 12V5h3v7M11 12v6h3v-6M16 12V3h3v9"],true);
 reportIcon(categoryChart,"Categories",["M11 3a9 9 0 1 0 10 10H11zM15 3v6h6a7 7 0 0 0-6-6z"],true);
 toolbar1.append(filterButton,month,year,print,expandAll,collapse);toolbar2.append(viewGrid,viewChart);if(!isSpending)toolbar2.append(cashChart,categoryChart);controls.append(toolbar1,toolbar2);const chartStyle=el("style");chartStyle.textContent=".mfp-income-expense [data-chart-mark]:focus{outline:none!important;box-shadow:none!important}.mfp-income-expense [data-chart-mark]:focus-visible{outline:1px dashed #507b9e!important;outline-offset:2px}.mfp-income-expense [data-chart-mark][data-pointer-focus]:focus{outline:none!important;box-shadow:none!important}";if(isSpending)chartStyle.textContent=chartStyle.textContent.replaceAll(".mfp-income-expense",".mfp-payee-spending");root.append(chartStyle,controls,summary,status,gh,chartHost);const gridScroll=isSpending&&window.MFPScrollbars?window.MFPScrollbars.mount(gh,{grid:true}):null,chartScroll=isSpending&&window.MFPScrollbars?window.MFPScrollbars.mount(chartHost):null;
 const connected=()=>root.isConnected;
 function save(){if(filter)saved={signature,filter:window.MFPReportFilter.copy(filter),mode,viewMode,chartKind,ascending,sortKey,expanded:[...expanded],origin:lastOrigin};}
 function toggleSort(key){if(!isSpending||!model||!key)return;if(sortKey===key)ascending=!ascending;else{sortKey=key;ascending=false;}sortSpending(model.roots[0],sortKey,ascending);refresh();api?.refreshHeader();save();}
 class SpendingHeader{init(params){this.params=params;this.key=params.column.getColId();this.gui=button("",()=>toggleSort(this.key));this.gui.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:3px;width:100%;height:100%;min-width:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;font-weight:inherit;text-align:left;cursor:pointer;white-space:nowrap";this.refresh(params);}getGui(){return this.gui;}refresh(params){this.params=params;this.gui.textContent=params.displayName+(sortKey===this.key?(ascending?" ↑":" ↓"):"");this.gui.setAttribute("aria-label",params.displayName+", "+(sortKey===this.key?(ascending?"ascending; activate to sort descending":"descending; activate to sort ascending"):"activate to sort highest first"));return true;}}
 function setMode(next){if(mode===next||!model)return;mode=next;lastOrigin=null;rebuild();save();}
 function setView(next){if(viewMode===next||!model)return;viewMode=next;lastOrigin=null;rebuild();save();}
 function setChart(next){if(chartKind===next||!model)return;chartKind=next;viewMode="chart";lastOrigin=null;rebuild();save();}
 function updateControls(){for(const [b,selected] of [[viewGrid,viewMode==="grid"],[viewChart,viewMode==="chart"],[cashChart,chartKind==="cash"],[categoryChart,chartKind==="categories"]]){b.setAttribute("aria-pressed",String(selected));b.style.fontWeight=selected?"700":"400";b.style.backgroundColor=selected?"#dce9f4":"";if(b===viewGrid||b===viewChart){b.style.backgroundColor=selected?"#dce9f4":"#e4e7eb";b.style.color=selected?"#173a59":"#68727c";b.style.borderColor=selected?"#7496b5":"#c5cbd1";}}expandAll.hidden=collapse.hidden=viewMode!=="grid";cashChart.hidden=categoryChart.hidden=viewMode!=="chart";gh.hidden=viewMode!=="grid";chartHost.hidden=viewMode!=="chart";for(const b of [expandAll,collapse,cashChart,categoryChart])b.style.display=b.hidden?"none":"inline-flex";gh.style.display=gh.hidden?"none":"";chartHost.style.display=chartHost.hidden?"none":"";if(gridScroll)gridScroll.frame.style.display=gh.hidden?"none":"grid";if(chartScroll)chartScroll.frame.style.display=chartHost.hidden?"none":"grid";}
 updateControls();
 function restoreOrigin(origin){if(!origin)return;if(origin.chart){const {input,...key}=origin;const marker=[...chartHost.querySelectorAll("[data-chart-mark]")].find(e=>e.dataset.chartMark===JSON.stringify(key));if(input==="keyboard")marker?.focus({preventScroll:true});else {if(document.activeElement?.closest?.("[data-chart-mark]"))document.activeElement.blur();viewChart.focus({preventScroll:true});}}else focus(origin.id,origin.col);}
 function flatten(){const rows=[];const walk=n=>{rows.push(n);if(expanded.has(n.id))n.children.forEach(walk);};model.roots.forEach(walk);return rows;}
 function focus(id,col="name"){if(!api||!id)return;for(let i=0;i<api.getDisplayedRowCount();i++){if(api.getDisplayedRowAtIndex(i)?.data?.id===id){api.ensureIndexVisible(i);api.setFocusedCell(i,api.getColumn(col)?col:"name");break;}}}
 function refresh(id,col="name"){if(!api||!model)return;api.setGridOption("rowData",flatten());api.refreshCells({force:true});save();if(id)focus(id,col);}
 function resize(){if(!connected())return;const main=document.querySelector("main"),target=viewMode==="chart"?(chartScroll?.frame||chartHost):(gridScroll?.frame||gh),rect=target.getBoundingClientRect(),bottom=Math.min(window.innerHeight,main?.getBoundingClientRect().bottom||window.innerHeight);target.style.height=Math.max(140,bottom-rect.top-8)+"px";gridScroll?.refresh();chartScroll?.refresh();}
 function printReport(){
  if(!model)return;document.getElementById("mfp-report-print")?.remove();document.getElementById("mfp-report-print-style")?.remove();
  const doc=document,printRoot=doc.createElement("section");printRoot.id="mfp-report-print";const style=doc.createElement("style");style.id="mfp-report-print-style";
  style.textContent="#mfp-report-print{display:none!important}@media print{@page{size:landscape;margin:9mm}html,body:has(>#mfp-report-print){display:block!important;height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important;margin:0!important;padding:0!important;background:white!important}body:has(>#mfp-report-print)>:not(#mfp-report-print){display:none!important}body>#mfp-report-print{display:block!important;width:100%!important;height:auto!important;overflow:visible!important;margin:0!important;padding:0!important;background:white!important;color:#172b3c;font:10px Arial;print-color-adjust:exact;-webkit-print-color-adjust:exact}#mfp-report-print h1{font-size:20px;margin:0 0 5px;color:#172b3c}#mfp-report-print p{margin:4px 0 8px;color:#172b3c}#mfp-report-print table{border-collapse:collapse;width:100%;font-size:9px;table-layout:auto}#mfp-report-print th,#mfp-report-print td{padding:4px 5px;border-bottom:1px solid #bdc8d2;text-align:right;white-space:nowrap}#mfp-report-print th:first-child,#mfp-report-print td:first-child{text-align:left;white-space:normal}#mfp-report-print thead{display:table-header-group}#mfp-report-print tr{break-inside:avoid}#mfp-report-print tbody tr:nth-child(even){background:#f0f4f8}#mfp-report-print tbody tr:nth-child(odd){background:#fff}#mfp-report-print tr.major{font-weight:bold;background:#dce8f2!important}#mfp-report-print tr.group{font-weight:bold}#mfp-report-print th:last-child,#mfp-report-print td:last-child{font-weight:bold;border-left:1px solid #9aafc0}}";doc.head.append(style);
  const heading=doc.createElement("h1");heading.textContent="My Financial Project — "+SOURCE;const details=doc.createElement("p");details.textContent=window.MFPReportFilter.summarize(filter)+" · "+(mode==="year"?"Annual":"Monthly");printRoot.append(heading,details);
  const keys=periods(filter.from,filter.to,mode),rows=flatten();
  if(viewMode==="chart"&&isSpending){printRoot.append(spendingChart(model,null,true,ascending));}else if(viewMode==="chart"){const parts=chartKind==="cash"?Array.from({length:Math.max(1,Math.ceil(keys.length/12))},(_,i)=>keys.slice(i*12,i*12+12)):[keys];for(const [i,part] of parts.entries()){const chart=chartView(model,part,chartKind,null,true);if(i<parts.length-1)chart.style.breakAfter="page";printRoot.append(chart);}}else{
  // Keep all dates and the overall total, with repeated headings on wide reports.
  const chunks=[];for(let i=0;i<keys.length;i+=12)chunks.push(keys.slice(i,i+12));
  for(const chunk of chunks){const table=doc.createElement("table"),thead=doc.createElement("thead"),tr=doc.createElement("tr");for(const v of [isSpending?"Payee":"Category / Payee",...chunk,"Total"]){const th=doc.createElement("th");th.textContent=v;tr.append(th);}thead.append(tr);table.append(thead);const body=doc.createElement("tbody");for(const n of rows){const tr=doc.createElement("tr");tr.className=n.depth===0?"major":n.depth===1?"group":"";for(const [i,v] of [n.name,...chunk.map(k=>money(n.values[k])),money(n.total)].entries()){const td=doc.createElement("td");td.textContent=v;if(i===0)td.style.paddingLeft=(5+n.depth*10)+"px";tr.append(td);}body.append(tr);}table.append(body);printRoot.append(table);if(chunk!==chunks.at(-1))table.style.breakAfter="page";}}
  const note=doc.createElement("p");note.textContent=isSpending?"Budget expense activity; refunds reduce spending.":"Budget activity basis; income is shown by transaction date. Expenses shown as positive outflows; refunds reduce expenses.";printRoot.append(note);doc.body.append(printRoot);const cleanup=()=>{printRoot.remove();style.remove();};window.addEventListener("afterprint",cleanup,{once:true});try{window.print();}catch(e){window.removeEventListener("afterprint",cleanup);cleanup();alert("Print failed: "+e.message);}
 }
 function rebuild(){
  if(!connected())return;if(isSpending&&sortKey!=="total"&&!periods(filter.from,filter.to,mode).includes(sortKey))sortKey="total";model=isSpending?buildSpending(postings,catalog.categories,mode,filter.categoryIds,catalog.payeeGroups,ascending,sortKey):buildReport(postings,catalog.categories,mode,filter.categoryIds);summary.textContent=window.MFPReportFilter.summarize(filter);for(const [b,m] of [[month,"month"],[year,"year"]]){b.setAttribute("aria-pressed",String(mode===m));b.style.fontWeight=mode===m?"700":"400";b.style.backgroundColor=mode===m?"#dce9f4":"";}
  updateControls();const keys=periods(filter.from,filter.to,mode),columnKey=rootClass+"-columns:"+mode;
  if(api){api.destroy();api=null;}if(viewMode==="chart"){const select=origin=>{lastOrigin=origin;openActivity({source:SOURCE,nodeId:origin.id,period:origin.period,origin});};chartHost.replaceChildren(isSpending?spendingChart(model,select,false,ascending):chartView(model,keys,chartKind,select));resize();restoreOrigin(lastOrigin);status.textContent=postings.length.toLocaleString()+" report postings · Budget activity · Refunds reduce expenses";print.disabled=false;save();if(pending){const v=pending;pending=null;openActivity(v,true);}return;}chartHost.replaceChildren();
  const amount=(key,headerName)=>({colId:key,headerName,width:110,minWidth:55,...(isSpending?{headerComponent:SpendingHeader}:{}),valueGetter:p=>key==="total"?p.data?.total:p.data?.values[key]||0,valueFormatter:p=>money(p.value),cellStyle:{textAlign:"right",fontVariantNumeric:"tabular-nums",fontWeight:key==="total"?"bold":undefined}});
  const defs=[{field:"name",headerName:isSpending?"Payee":"Category / Payee",width:200,minWidth:85,cellRenderer:p=>{const n=p.data;if(!n)return "";const marker=n.children.length?(expanded.has(n.id)?"▾ ":"▸ "):n.depth===3?"↳ ":"";const span=el("span",marker+n.name,"white-space:nowrap;display:inline-block;padding-left:"+(n.depth*13)+"px");span.title=n.name;return span;}},...keys.map(k=>amount(k,k)),amount("total","Total")];
  if(api){api.destroy();api=null;}if(!window.MFPGridResize||!window.agGrid?.createGrid){status.textContent="Report grid unavailable. Refresh MFP.";return;}
  let ready=false;const persist=()=>{if(ready&&api)try{localStorage.setItem(columnKey,JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width}))));}catch{}};
  const action=p=>{const n=p.data;if(!n)return;const col=p.column.getColId();lastOrigin={id:n.id,col};if(col==="name"&&n.children.length){expanded.has(n.id)?expanded.delete(n.id):expanded.add(n.id);refresh(n.id,col);return;}if(col!=="name"||n.lines.length){openActivity({source:SOURCE,nodeId:n.id,period:col==="name"||col==="total"?null:col,origin:lastOrigin});}};
  api=window.MFPGridResize.createGrid(gh,{theme:"legacy",rowData:flatten(),columnDefs:defs,getRowId:p=>p.data.id,rowHeight:27,headerHeight:28,animateRows:false,suppressDragLeaveHidesColumns:true,defaultColDef:{resizable:true,sortable:false},getRowStyle:p=>({backgroundColor:p.data.depth===0?"#dce8f2":p.node.rowIndex%2===0?"#ffffff":"#eff4f8",fontWeight:p.data.depth===0?"700":p.data.depth===1?"600":"400"}),onColumnMoved:p=>{if(p.finished!==false)persist();},onColumnResized:p=>{if(p.finished)persist();},onCellClicked:action,onCellKeyDown:p=>{if(p.event.key==="Enter"&&!p.event.repeat){p.event.preventDefault();action(p);}}});
  try{const widths=JSON.parse(localStorage.getItem(columnKey)||"null");if(Array.isArray(widths))api.applyColumnState({state:widths.filter(c=>api.getColumn(c.colId)&&Number.isFinite(c.width)&&c.width>0),applyOrder:true});}catch{}ready=true;resize();if(lastOrigin)focus(lastOrigin.id,lastOrigin.col);status.textContent=postings.length.toLocaleString()+" report postings · Budget activity · Refunds reduce expenses";print.disabled=false;
  if(pending){const v=pending;pending=null;openActivity(v,true);}
 }
 gh.addEventListener("keydown",e=>{const keypad=window.MFPTreeKey?.(e);if(keypad==null)return;const f=api?.getFocusedCell(),n=f&&api.getDisplayedRowAtIndex(f.rowIndex)?.data;if(!n?.children.length)return;e.preventDefault();e.stopImmediatePropagation();if(keypad)expanded.add(n.id);else expanded.delete(n.id);refresh(n.id,f.column.getColId());},true);
 async function load(){const ticket=++serial;status.textContent="Calculating report…";filterButton.disabled=true;print.disabled=true;try{const rows=await window.MFPInstalledDatabase.loadReportPostings(filter);if(!connected()||ticket!==serial)return;postings=rows;save();rebuild();}catch(e){if(connected()&&ticket===serial)status.textContent="Report failed: "+e.message;}finally{if(connected()&&ticket===serial)filterButton.disabled=false;}}
 function openActivity(view,restoring=false){
  if(!model)return;const n=model.nodes.get(view.nodeId)||(restoring?{name:view.label||"No remaining transactions",lines:[]}:null);if(!n)return;view={...view,label:view.label||n.name};const lines=n.lines.filter(p=>!view.period||periodOf(p.date,mode)===view.period);
  if(!restoring&&!window.MFPBeginBudgetActivity(view))return;closeActivity();lastOrigin=view.origin;save();
  const d=el("dialog",null,"width:min(96vw,1000px);height:min(82dvh,620px);box-sizing:border-box;padding:8px;border:1px solid #9aafc0;border-radius:8px;overflow:hidden");d.className=rootClass+"-activity";
  const top=el("div",null,"display:flex;align-items:center;justify-content:space-between;gap:6px");top.append(el("strong",n.name+" · "+(view.period||"All selected dates")),button("Close",()=>window.MFPCloseBudgetActivity()));d.append(top,el("div",lines.length+" postings · "+money(lines.reduce((s,p)=>s+Number(p.cents),0))+" signed total · Enter opens register","font-size:12px;margin:3px 0"));
  const grid=el("div",null,"height:calc(100% - 57px);min-height:90px;width:100%");grid.className="ag-theme-quartz mfp-report-grid";d.append(grid);document.body.append(d);const a={dialog:d,api:null,internal:false};activity=a;
  d.addEventListener("cancel",e=>{e.preventDefault();window.MFPCloseBudgetActivity();});d.addEventListener("close",()=>{if(!a.internal){if(!window.MFPCloseBudgetActivity())closeActivity();}if(connected()&&view.origin)restoreOrigin(view.origin);});d.showModal();
  let opening=false;const visit=async p=>{if(!p.data||opening)return;opening=true;try{await window.MFPJumpToBudgetTransaction(p.data.id,()=>{closeActivity();return true;},view);}catch(e){alert(e.message);}finally{opening=false;}};
  const categoryMap=new Map(catalog.categories.map(c=>[String(c.id),c.name])),cols=[{field:"date",headerName:"Date",width:104},{field:"account",headerName:"Account",width:150},{field:"payee",headerName:"Payee",width:175},{field:"categoryId",headerName:"Category",width:140,valueGetter:p=>categoryMap.get(String(p.data.categoryId))||p.data.categoryId},{field:"cents",headerName:"Amount",width:105,valueFormatter:p=>money(p.value),cellStyle:{textAlign:"right"}}];
  a.api=window.MFPGridResize.createReportDetailGrid(grid,rootClass+"-activity-columns",{theme:"legacy",rowData:lines,columnDefs:cols,getRowId:p=>p.data.lineId,rowHeight:27,headerHeight:28,defaultColDef:{resizable:true,sortable:true,filter:true},getRowStyle:p=>({backgroundColor:p.node.rowIndex%2===0?"#ffffff":"#eff4f8"}),onCellDoubleClicked:visit,onCellKeyDown:p=>{if(p.event.key==="Enter"){p.event.preventDefault();visit(p);}},onFirstDataRendered:p=>{if(lines.length)p.api.setFocusedCell(0,"date");}});
 }
 const observer=new MutationObserver(()=>{if(!connected()){observer.disconnect();window.removeEventListener("resize",resize);gridScroll?.dispose();chartScroll?.dispose();api?.destroy();api=null;}});observer.observe(document.body,{childList:true,subtree:true});window.addEventListener("resize",resize);
 active={root,restore(view){if(model)openActivity(view,true);else pending=view;},reload(view){pending=view;closeActivity();void load();}};
 (async()=>{try{catalog=await window.MFPInstalledDatabase.loadReportCatalog();if(!connected())return;signature=JSON.stringify(catalog.accounts.map(a=>String(a.id)).sort());const initial=window.MFPReportFilter.defaults(catalog,options);if(preset){filter={...initial,from:preset.from,to:preset.to,accountIds:catalog.accounts.filter(a=>a.onBudget&&(preset.includeClosed||!a.closed)).map(a=>String(a.id))};viewMode=preset.viewMode||"grid";chartKind=preset.chartKind||"cash";}else if(saved?.signature===signature){filter=window.MFPReportFilter.copy(saved.filter);const a=new Set(catalog.accounts.map(a=>String(a.id))),c=new Set(catalog.categories.map(c=>String(c.id)));filter.accountIds=filter.accountIds.filter(x=>a.has(x));filter.categoryIds=filter.categoryIds.filter(x=>c.has(x));mode=saved.mode;ascending=!!saved.ascending;sortKey=saved.sortKey||"total";viewMode=saved.viewMode||"grid";chartKind=saved.chartKind||"cash";expanded=new Set(saved.expanded);lastOrigin=saved.origin;}else filter=initial;await load();}catch(e){if(connected())status.textContent="Cannot load report: "+e.message;}})();
}
return Object.freeze({menu,render,closeActivity,restoreActivity,refreshActivity,buildReport,buildSpending,periods,chartData,chartView,compareSpending});
}
window.MFPIncomeExpenseReport=createReport(false);window.MFPPayeeSpendingReport=createReport(true);
})();
