/* Home dashboard, read-only. Uses the same financial calculations as the reports. */
(function(){
"use strict";
let serial=0,backupNode=null;
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
const button=(text,action,cls)=>{const n=el("button",text,cls);n.type="button";n.onclick=action;return n;};
const money=c=>Number.isFinite(c)?(c/100).toLocaleString("en-US",{style:"currency",currency:"USD"}):"—";
const short=c=>{const n=c/100,a=Math.abs(n);return (n<0?"−":"")+"$"+(a>=1e6?(a/1e6).toFixed(2)+"M":a>=1000?(a/1000).toFixed(1)+"k":a.toFixed(0));};
const dateText=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const svg=(tag,attrs,text)=>{const n=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(text!=null)n.textContent=text;return n;};
function periods(now){const month=dateText(now).slice(0,7),from=dateText(new Date(now.getFullYear(),now.getMonth()-11,1)),to=dateText(now),previousEnd=dateText(new Date(now.getFullYear(),now.getMonth(),0));return {month,from,to,previousEnd,monthFrom:month+"-01"};}
function tile(label,go){const b=button(null,go,"mfp-dashboard-tile");b.append(el("span",label+"  ›","mfp-dashboard-label"),el("strong","—","mfp-dashboard-value"),el("small","Loading…","mfp-dashboard-detail"));return {b,update(value,detail,positive=null){b.querySelector("strong").textContent=value;b.querySelector("small").textContent=detail;b.dataset.sign=positive==null?"":positive?"positive":"negative";}};}
function trend(container,model,open,range){
 const keys=model.keys,values=keys.map(k=>Number(model.net.values[k])||0);if(!keys.length){container.textContent="No balance history.";return;}
 const lo=Math.min(...values),hi=Math.max(...values),padding=Math.max((hi-lo)*.10,Math.abs(hi)*.005,100),min=lo-padding,max=hi+padding;
 const w=620,h=150,x0=82,x1=603,y0=12,y1=118,x=i=>x0+(x1-x0)*i/Math.max(1,keys.length-1),y=v=>y1-(v-min)/(max-min)*(y1-y0);
 const chart=svg("svg",{viewBox:"0 0 "+w+" "+h,role:"group","aria-label":"Monthly net worth trend, last twelve months"});
 for(let i=0;i<4;i++){const v=max-(max-min)*i/3,yy=y(v);chart.append(svg("line",{x1:x0,x2:x1,y1:yy,y2:yy,stroke:"#d3dce5"}),svg("text",{x:x0-7,y:yy+4,"text-anchor":"end","font-size":11,fill:"#526777"},short(v)));}
 const line=values.map((v,i)=>(i?"L":"M")+x(i)+" "+y(v)).join(" ");
 chart.append(svg("path",{d:line+" L"+x(keys.length-1)+" "+y1+" L"+x(0)+" "+y1+" Z",fill:"#e5eef6"}),svg("path",{d:line,fill:"none",stroke:"#3269a8","stroke-width":2.5}));
 keys.forEach((key,i)=>{const date=new Date(Number(key.slice(0,4)),Number(key.slice(5,7))-1,1),label=date.toLocaleDateString("en-US",{month:"short",year:"numeric"}),end=dateText(new Date(date.getFullYear(),date.getMonth()+1,0)),to=end<range.to?end:range.to;
 const g=svg("g",{role:"button",tabindex:0,"aria-label":label+": "+money(values[i])+"; open net worth report"});
 g.append(svg("title",{},label+": "+money(values[i])),svg("circle",{cx:x(i),cy:y(values[i]),r:4,fill:"#3269a8"}),svg("circle",{cx:x(i),cy:y(values[i]),r:11,fill:"transparent"}));g.style.cursor="pointer";const go=()=>open("Net Worth",{from:key+"-01",to,includeClosed:true,viewMode:"grid"});g.addEventListener("click",go);g.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();go();}});chart.append(g);
 if(i%2===0||i===keys.length-1)chart.append(svg("text",{x:x(i),y:138,"text-anchor":"middle","font-size":11,fill:"#526777"},date.toLocaleDateString("en-US",{month:"short"})));
 });
 container.replaceChildren(chart);
}
function backupStatus(){if(!backupNode?.isConnected)return;const status=window.MFPInstalledDatabase?.dashboardBackupStatus?.();backupNode.textContent=status||"Backup status not yet available — open Settings";}
window.addEventListener("mfp-backup-status",backupStatus);
function render(host,open,accounts=[]){
 const ticket=++serial,now=new Date(),range=periods(now),label=now.toLocaleDateString("en-US",{month:"long",year:"numeric"});
 host.replaceChildren();backupNode=null;
 if(!window.MFPRealData){host.append(el("p","Load a budget in Settings to see your financial dashboard."));return;}
 const header=el("div",null,"mfp-dashboard-heading");header.append(el("h2","Financial Summary"),el("span",label+" · through "+range.to));host.append(header);
 const tiles=el("div",null,"mfp-dashboard-tiles"),net=tile("Net Worth",()=>open("Net Worth",{from:range.from,to:range.to,includeClosed:true,viewMode:"grid"})),available=tile("Available to Budget",()=>open("Budget",{month:range.month})),income=tile("Monthly Income",()=>open("Income and Expense",{from:range.monthFrom,to:range.to,includeClosed:true,viewMode:"grid"})),expenses=tile("Monthly Expenses",()=>open("Income and Expense",{from:range.monthFrom,to:range.to,includeClosed:true,viewMode:"chart",chartKind:"categories"}));
 tiles.append(net.b,available.b,income.b,expenses.b);host.append(tiles);
 const chartPanel=el("section",null,"mfp-dashboard-panel"),chart=el("div","Loading net worth…","mfp-dashboard-chart");chartPanel.append(button("Net Worth Trend  ›",()=>open("Net Worth",{from:range.from,to:range.to,includeClosed:true,viewMode:"chart"}),"mfp-dashboard-panel-link"),chart);host.append(chartPanel);
 const attention=el("section",null,"mfp-dashboard-panel");attention.append(el("h3","Items Needing Attention"));
 const old=accounts.filter(a=>!a.closed&&(!a.lastReconciled||String(a.lastReconciled).slice(0,10)<range.previousEnd));
 const reconciliation=button(null,()=>open("Accounts"),"mfp-dashboard-attention");reconciliation.append(el("span",old.length?"⚠":"✓"),el("span",old.length?old.length+" active account"+(old.length===1?"":"s")+" without a recorded reconciliation through "+range.previousEnd:"All active accounts have a recorded reconciliation through "+range.previousEnd),el("span","›"));attention.append(reconciliation);
 const backup=button(null,()=>open("Settings",{section:"backup"}),"mfp-dashboard-attention");backupNode=el("span","Checking backup status…");backup.append(el("span","▣"),backupNode,el("span","›"));attention.append(backup);host.append(attention);backupStatus();
 const current=()=>ticket===serial&&host.isConnected&&!host.closest("[hidden]");
 const fail=(t,e)=>{if(current())t.update("—","Unavailable: "+e.message);};
 const db=window.MFPInstalledDatabase;
 const reminder=button(null,()=>open("Scheduled Transactions"),"mfp-dashboard-attention"),reminderText=el("span","Checking scheduled transactions…");reminder.append(el("span","◷"),reminderText,el("span","›"));attention.insertBefore(reminder,backup);
 db.loadScheduledTransactions().then(result=>{if(!current())return;const today=window.MFPScheduleCore.today(),due=result.rows.filter(r=>!r.paused&&r.reminder_days>=0&&r.txn_date<=window.MFPScheduleCore.addDays(today,r.reminder_days)),overdue=due.filter(r=>r.txn_date<today).length;reminderText.textContent=overdue+" overdue · "+(due.length-overdue)+" upcoming scheduled reminders";}).catch(e=>{if(current())reminderText.textContent="Scheduled reminders unavailable: "+e.message;});
 Promise.resolve().then(()=>db.loadBudgetSummary([range.month])).then(result=>{if(!current())return;const row=result?.get(range.month);if(!row||!Number.isFinite(Number(row.available)))available.update("—","No current-month budget summary");else available.update(money(Number(row.available)),"Current month · Budget",Number(row.available)>=0);}).catch(e=>fail(available,e));
 Promise.resolve().then(()=>db.loadReportCatalog()).then(catalog=>{
  if(!current())return;
  const all=catalog.accounts.map(a=>String(a.id)),budget=catalog.accounts.filter(a=>a.onBudget).map(a=>String(a.id)),categoryIds=catalog.categories.map(c=>String(c.id));
  const worthFilter={from:range.from,to:range.to,accountIds:all,categoryIds:[]};
  db.loadNetWorth(worthFilter).then(raw=>{if(!current())return;const model=window.MFPNetWorthReport.buildNetWorth(catalog.accounts,worthFilter,raw,"month"),v=model.net.total,prior=model.net.values[model.keys.at(-2)],delta=v-prior;const change=Number.isFinite(prior)?(delta>=0?"+":"")+money(delta)+(prior!==0?" ("+(delta>=0?"+":"")+(delta/Math.abs(prior)*100).toFixed(1)+"%)":"")+" this month":"All accounts";net.update(money(v),change,v>=0);trend(chart,model,open,range);}).catch(e=>{fail(net,e);if(current())chart.textContent="Net worth trend unavailable: "+e.message;});
  db.loadReportPostings({from:range.monthFrom,to:range.to,accountIds:budget,categoryIds}).then(postings=>{if(!current())return;const report=window.MFPIncomeExpenseReport.buildReport(postings,catalog.categories,"month",categoryIds);income.update(money(report.nodes.get("income").total),"On-budget · month to date",report.nodes.get("income").total>=0);expenses.update(money(report.nodes.get("expenses").total),"On-budget · month to date");}).catch(e=>{fail(income,e);fail(expenses,e);});
 }).catch(e=>{fail(net,e);fail(income,e);fail(expenses,e);if(current())chart.textContent="Trend unavailable: "+e.message;});
}
window.MFPDashboard=Object.freeze({render,periods});
})();