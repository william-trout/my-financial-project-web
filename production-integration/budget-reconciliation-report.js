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
function render(host){
 const root=el("section");host.append(root);let history=[],revision=null,selected=null,detailSerial=0,loadSerial=0;
 const active=()=>root.isConnected;
 const status=el("p","Calculating reconciliation…","margin:4px 0;font-size:13px");status.setAttribute("role","status");
 const controls=el("div",null,"display:flex;gap:6px;align-items:end;flex-wrap:wrap;margin:4px 0");
 const start=el("input"),end=el("input");start.type=end.type="month";
 function label(text,input){const l=el("label",text,"display:grid;gap:2px;font-size:12px");l.append(input);return l;}
 const only=el("input");only.type="checkbox";only.checked=!!view.only;
 const onlyLabel=el("label",null,"display:flex;align-items:center;gap:4px;font-size:12px");onlyLabel.append(only,document.createTextNode("Differences only"));
 const all=button("All history",()=>{start.value=history[0]?.month||currentMonth();end.value=currentMonth();filter();});
 const reload=button("Refresh",load);controls.append(label("From month",start),label("Through month",end),onlyLabel,all,reload);
 const overview=el("div"),summary=el("div"),detail=el("div"),hist=el("div");root.append(controls,status,overview,summary,detail,hist);
 const num=n=>money(n);
 function dataGrid(parent,kind,columns,rows,action){
  const wrap=el("div",null,"width:100%;min-width:0;margin:5px 0");
  const search=el("input");search.type="search";search.placeholder="Filter rows";search.setAttribute("aria-label","Filter "+kind);search.style.cssText="width:min(240px,100%);margin:4px 0";
  const gridHost=el("div",null,"width:100%;height:"+Math.min(420,Math.max(100,34+rows.length*31))+"px");gridHost.className="ag-theme-quartz mfp-report-grid";wrap.append(search,gridHost);parent.append(wrap);
  if(!window.MFPGridResize||!window.agGrid?.createGrid){gridHost.textContent="Grid unavailable. Refresh the app.";return;}
  const storage="mfp-report-grid-v1:"+kind;let api,ready=false;
  const persist=()=>{if(ready&&api&&!api.isDestroyed?.())try{localStorage.setItem(storage,JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width,flex:null}))));}catch{}};
  const defs=columns.map(([field,headerName,width,format])=>({field,headerName,width,minWidth:45,resizable:true,sortable:true,...(format?{valueFormatter:p=>money(p.value),cellStyle:{textAlign:"right",fontVariantNumeric:"tabular-nums"}}:{})}));
  api=window.MFPGridResize.createGrid(gridHost,{theme:"legacy",rowData:rows,columnDefs:defs,rowHeight:31,headerHeight:30,animateRows:false,defaultColDef:{resizable:true,sortable:true,filter:true},onColumnMoved:p=>{if(p.finished!==false)persist();},onColumnResized:p=>{if(p.finished)persist();},onRowClicked:p=>{if(action&&p.data)action(p.data);},onCellKeyDown:p=>{if(action&&p.event.key==="Enter"&&p.data){p.event.preventDefault();action(p.data);}}});
  try{const saved=JSON.parse(localStorage.getItem(storage)||"null");if(Array.isArray(saved))api.applyColumnState({state:saved.filter(c=>api.getColumn(c.colId)&&Number.isFinite(c.width)&&c.width>0),applyOrder:true});}catch{}ready=true;
  search.oninput=()=>api.setGridOption("quickFilterText",search.value);
  const observer=new MutationObserver(()=>{if(!gridHost.isConnected){observer.disconnect();api.destroy();}});observer.observe(document.body,{childList:true,subtree:true});
 }
 const flagged=r=>r.difference!==0||r.cacheMismatch||!r.complete;
 function filter(){if(!history.length)return;view.start=start.value;view.end=end.value;view.only=only.checked;save();drawHistory();}
 start.onchange=end.onchange=only.onchange=filter;
 function drawHistory(){
  hist.replaceChildren();if(!start.value||!end.value||start.value>end.value){hist.append(el("p","Choose a valid month range."));return;}
  const ranged=history.filter(r=>r.month>=start.value&&r.month<=end.value),bad=ranged.filter(flagged),rows=only.checked?bad:ranged;
  overview.replaceChildren();
  const first=history.find(r=>r.month<=currentMonth()&&flagged(r));
  overview.append(el("p",ranged.length+" months in range · "+bad.length+" with a difference or cache warning.","margin:4px 0;font-size:13px"));
  if(first)overview.append(button("First discrepancy: "+first.month,()=>{start.value=first.month;end.value=currentMonth();only.checked=false;filter();selectMonth(first);}));
  else overview.append(el("p","No unexplained differences or cache warnings through the current month.","color:#16703c;margin:4px 0;font-weight:600"));
  hist.append(el("h3","Monthly history"),el("p","Select a month to investigate. Change is measured against the preceding month, even outside the selected range.","font-size:12px;margin:3px 0"));
  dataGrid(hist,"history",[["month","Month",100],["account","Accounts",125,true],["bucket","Categories",125,true],["available","Available",115,true],["deferred","Next month",110,true],["difference","Difference",115,true],["change","Change",105,true],["check","Check",125]],rows.map(r=>({...r,check:!r.complete?"Missing totals":r.cacheMismatch?"Cache mismatch":r.difference?"Difference":"Balanced"})),selectMonth);
  if(rows.length&&!rows.some(r=>r.month===selected?.month))void selectMonth(rows.at(-1));
 }
 function summaryLine(parent,label,value,action){const row=el("div",null,"display:flex;justify-content:space-between;align-items:center;gap:8px;padding:3px 0;border-bottom:1px solid #e4ebf0;font-size:13px");row.append(el("span",label));const n=action?button(num(value),action):el("strong",num(value));n.style.fontVariantNumeric="tabular-nums";if(action)n.style.cssText="border:0;background:transparent;color:#245d91;font-weight:600;text-decoration:underline;padding:3px";row.append(n);parent.append(row);return n;}
 let detailData=null;
 async function selectMonth(r){
  selected=r;view.month=r.month;save();const ticket=++detailSerial;detailData=null;summary.replaceChildren();detail.replaceChildren(el("p","Loading month detail…"));
  const nav=el("div",null,"display:flex;align-items:center;justify-content:space-between;gap:6px");const idx=history.findIndex(x=>x.month===r.month),prev=button("‹",()=>selectMonth(history[idx-1])),next=button("›",()=>selectMonth(history[idx+1]));prev.disabled=idx<=0;next.disabled=idx>=history.length-1;nav.append(prev,el("strong",r.month),next);summary.append(nav);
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
  try{const d=await db().loadBudgetReconciliation(r.month);if(!active()||ticket!==detailSerial)return;if(d.revision!==revision){detail.replaceChildren(el("p","Database changed during this report. Press Refresh."));return;}detailData=d;showDetail("issues");}catch(e){if(active()&&ticket===detailSerial)detail.replaceChildren(el("p",e.message));}
 }
 function txGrid(rows,title){detail.append(el("h4",title),el("p",rows.length+" rows · signed total "+money(rows.reduce((s,r)=>s+Number(r.cents||0),0)),"font-size:12px"));dataGrid(detail,"transactions",[["date","Date",106],["account","Account",145],["payee","Payee",165],["category","Category",170],["cents","Amount",110,true]],rows);}
 let drillSerial=0;
 async function drill(kind,id,title,back){
  const ticket=++drillSerial,month=selected?.month;detail.replaceChildren(button("‹ Back to detail",()=>showDetail(back)),el("p","Loading transactions…"));
  try{const d=await db().loadBudgetReconciliation(month,{kind,id});if(!active()||ticket!==drillSerial||selected?.month!==month)return;detail.replaceChildren(button("‹ Back to detail",()=>showDetail(back)));if(d.revision!==revision){detail.append(el("p","Database changed. Press Refresh."));return;}txGrid(d.rows,title);}catch(e){if(active()&&ticket===drillSerial)detail.append(el("p",e.message));}
 }
 function showDetail(kind){
  drillSerial++;if(!detailData||!selected)return;
  const d=detailData,r=selected;detail.replaceChildren();
  if(kind==="accounts"){detail.append(el("h3","On-budget account balances"),el("p","Select an account to see its ledger through month end. Closed historical accounts are included if still on-budget.","font-size:12px"));dataGrid(detail,"accounts",[["name","Account",210],["cents","Balance",125,true]],d.accounts,a=>drill("account",a.id,a.name+" through "+r.month,"accounts"));return;}
  if(kind==="categories"){detail.append(el("h3","Category ending balances"),el("p","Includes hidden and deleted categories represented in the calculation. Select a category to see this month's activity.","font-size:12px"));dataGrid(detail,"categories",[["name","Category",230],["beginning","Beginning",110,true],["budgeted","Budgeted",110,true],["activity","Activity",110,true],["cents","Ending",110,true],["status","Status",90]],d.categories.map(c=>({...c,status:c.deleted?"Deleted":c.hidden?"Hidden":""})),c=>drill("category",c.id,c.name+" activity","categories"));return;}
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
  try{const d=await db().loadBudgetReconciliation();if(!active()||ticket!==loadSerial)return;history=d.history;revision=d.revision;if(!history.length){status.textContent="No budget history available.";return;}const now=currentMonth(),first=history[0].month,last=history.at(-1).month;start.min=end.min=first;start.max=end.max=last;start.value=view.start&&view.start>=first&&view.start<=last?view.start:String(Math.max(0,Number(now.slice(0,4))-1)).padStart(4,"0")+now.slice(4);if(!start.value||start.value<first)start.value=first;end.value=view.end&&view.end>=first&&view.end<=last?view.end:(now<last?now:last);if(start.value>end.value)start.value=first;
  status.textContent="Month-end ledger balances · all on-budget accounts and all categories · all transaction statuses"+(d.undated?" · Undated ledger activity: "+money(d.undated):"")+". Historical balances use current on-budget account classification.";
  const remembered=view.month;selected=null;drawHistory();const target=history.find(r=>r.month===remembered&&r.month>=start.value&&r.month<=end.value);if(target&&target.month!==selected?.month)void selectMonth(target);
  }catch(e){if(active()&&ticket===loadSerial)status.textContent="Could not calculate report: "+e.message;}finally{if(active()&&ticket===loadSerial)reload.disabled=false;}
 }
 void load();
}
window.MFPBudgetReconciliationReport=Object.freeze({menu,render});
})();
