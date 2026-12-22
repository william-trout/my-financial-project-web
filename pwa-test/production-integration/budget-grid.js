/* Budget grid v270: AG Grid Community with application-owned category grouping. */
(function(){
const MONTH_KEY="mfp-integration-budget-first-month",VIEW_MONTH_KEY="mfp-integration-budget-visible-month";let visibleMonth=null,monthNavigationBusy=false,currentMonth=null,showHidden=false,collapsed=new Set(JSON.parse(localStorage.getItem("mfp-integration-budget-collapsed")||'["MasterCategory/__Hidden__"]')),api=null,serial=0,pendingMonthFocus=null,pendingHeaderMonth=null,orderTimer=null,orderPending=null,orderSaving=Promise.resolve();
let reserveBudgetTarget=null,budgetReturnView=null,copyBudgetBusy=false,activeActivityDialog=null,activityRestorer=null,pendingActivity=null;
window.MFPSetReserveBudgetTarget=(month,id)=>{window.MFPSetBudgetDashboardMonth(month);reserveBudgetTarget={month,id:String(id)};pendingMonthFocus=null;pendingHeaderMonth=null;};
window.MFPSetBudgetReturnView=view=>{budgetReturnView=view||null;};
window.MFPSetBudgetDashboardMonth=month=>{if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return;budgetReturnView=null;currentMonth=visibleMonth=month;localStorage.setItem(MONTH_KEY,month);localStorage.setItem(VIEW_MONTH_KEY,month);};
window.MFPCloseBudgetActivityDialog=()=>{if(activeActivityDialog?.open){activeActivityDialog.dataset.navigationClose="true";activeActivityDialog.close();}};
window.MFPRestoreBudgetActivity=async view=>{if(!view)return;pendingActivity=view;if(activityRestorer&&document.querySelector("#accountContent .budget-screen-grid")&&api&&!api.isDestroyed?.()){const saved=pendingActivity;pendingActivity=null;await activityRestorer(saved);}};
function resolveBudgetReturn(rows,saved,hasColumn){
 if(!rows.length)return null;
 let index=rows.findIndex(r=>r.id===saved.id);
 if(index<0&&saved.groupId)index=rows.findIndex(r=>r.id==="group:"+saved.groupId);
 if(index<0)index=Math.max(0,Math.min(rows.length-1,saved.index??0));
 return {index,col:hasColumn(saved.col)?saved.col:"category",sameRow:rows[index]?.id===saved.id&&index===saved.index};
}
function captureBudgetReturn(grid,api,month,origin){
 const focused=api?.getFocusedCell(),index=origin?.index??focused?.rowIndex??api?.getFirstDisplayedRowIndex?.()??0;
 const data=api?.getDisplayedRowAtIndex(index)?.data;
 const vertical=grid.querySelector(".ag-body-viewport");
 const horizontal=grid.querySelector(".ag-body-horizontal-scroll-viewport")||grid.querySelector(".ag-center-cols-viewport");
 return {month,id:origin?.id??data?.id,index,groupId:data?.group?.id,col:origin?.col??focused?.column?.getColId()??"category",top:vertical?.scrollTop??0,left:horizontal?.scrollLeft??0};
}
const fmt=c=>new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}).format((Number(c)||0)/100);
async function sharedActivityDialog(month,categoryIds,title,income=false,origin=null,saved=null,source='Budget',reportKind=null,reportId=null,returnState=null){
  if(activeActivityDialog?.open)return;
  const returnView=saved?.returnView||returnState;
  const view={month,categoryIds,title,income,origin,returnView,source,reportKind,reportId,selectedId:saved?.selectedId??null,popupCol:saved?.popupCol??"date",popupTop:saved?.popupTop??0};
  if(!saved&&!window.MFPBeginBudgetActivity?.(view))return;
  const dialog=document.createElement("dialog");dialog.style.cssText="width:min(96vw,750px);max-width:750px;max-height:90dvh;box-sizing:border-box;padding:12px;border:1px solid #173852;border-radius:12px;background:white;color:#173852";
  const heading=document.createElement("h3");heading.textContent=title+" · "+month;heading.style.margin="4px 0 10px";
  const status=document.createElement("div");status.textContent="Loading transactions…";status.setAttribute("role","status");
  const list=document.createElement("div");list.className="ag-theme-quartz";list.style.cssText="width:100%;height:min(60dvh,520px);min-height:110px;margin-top:8px";
  const close=document.createElement("button");close.type="button";close.textContent="Close";close.style.cssText="display:block;margin:12px 0 0 auto;padding:9px 20px;background:#173852;color:white;border:0;border-radius:8px";close.onclick=()=>dialog.close();
  const prior=document.activeElement;let popupApi=null,opening=false,navigated=false;
  function closeActivity(){if(!window.MFPCloseBudgetActivity?.())dialog.close();}
  close.onclick=closeActivity;activeActivityDialog=dialog;
  dialog.append(heading,status,list,close);dialog.onclose=()=>{popupApi?.destroy();if(activeActivityDialog===dialog)activeActivityDialog=null;dialog.remove();if(!navigated&&prior?.isConnected)prior.focus({preventScroll:true});};document.body.append(dialog);dialog.showModal();
  dialog.addEventListener("cancel",e=>{e.preventDefault();closeActivity();});
  dialog.addEventListener("keydown",e=>{if(e.key==="Escape"){e.preventDefault();e.stopImmediatePropagation();closeActivity();}},true);
  const open=async item=>{if(!item||opening)return;opening=true;const focused=popupApi?.getFocusedCell();view.selectedId=String(item.id);view.popupCol=focused?.column?.getColId()||"date";view.popupTop=list.querySelector(".ag-body-viewport")?.scrollTop||0;try{await window.MFPJumpToBudgetTransaction(item.id,()=>{if(!dialog.open)return false;if(source==='Budget')budgetReturnView=returnView;navigated=true;dialog.close();return true;},view);}catch(e){status.textContent="Could not open transaction: "+e.message;opening=false;}};
  try{
   const service=window.MFPInstalledDatabase;const entries=reportKind?(await service.loadBudgetReconciliation(month,{kind:reportKind,id:reportId})).rows:await service.loadBudgetActivityTransactions(month,categoryIds,income);if(!dialog.open)return;
   const total=entries.reduce((sum,r)=>sum+Number(r.cents||0),0);status.textContent=entries.length+" transaction lines · Total "+fmt(total);
   if(!entries.length){list.textContent="No matching transactions found.";list.style.height="auto";return;}
   if(!window.agGrid?.createGrid)throw Error("AG Grid could not load");
   const storage="mfp-shared-budget-activity-grid-v1";let ready=false;const persist=()=>{if(ready&&popupApi&&!popupApi.isDestroyed?.())try{localStorage.setItem(storage,JSON.stringify(popupApi.getColumnState().map(c=>({colId:c.colId,width:c.width,flex:c.flex??null}))));}catch{}};popupApi=window.MFPGridResize.createGrid(list,{theme:"legacy",rowData:entries,columnDefs:[
    {headerName:"Date",field:"date",width:96,minWidth:88},
    {headerName:"Transaction",field:"payee",flex:1,minWidth:120,cellRenderer:p=>{const box=document.createElement("div");box.style.cssText="line-height:16px;padding:4px 0;overflow:hidden";for(const [value,bold] of [[p.data.account,false],[p.data.payee||"(No payee)",true],[(source==="Budget Reconciliation"&&window.MFPReportCategoryLabel?window.MFPReportCategoryLabel(p.data.category):p.data.category==="Category/__ImmediateIncome__"?"Income this month":p.data.category==="Category/__DeferredIncome__"?"Income next month":p.data.category)+(income&&p.data.activity_month!==month+"-01"?" · Previous month income":""),false]]){const line=document.createElement("div");line.textContent=value;line.style.cssText="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:"+(bold?"13":"11")+"px;font-weight:"+(bold?"600":"400");box.append(line);}return box;}},
    {headerName:"Amount",field:"cents",width:105,minWidth:85,valueFormatter:p=>fmt(p.value),cellStyle:{textAlign:"right",fontVariantNumeric:"tabular-nums"}}
   ],defaultColDef:{editable:false,sortable:false,resizable:true,suppressMovable:false,suppressKeyboardEvent:p=>{if(p.event.key==="Enter"){p.event.preventDefault();if(!p.event.repeat)open(p.data);return true;}return false;}},rowHeight:57,headerHeight:28,animateRows:false,onColumnMoved:p=>{if(p.finished!==false)persist();},onColumnResized:p=>{if(p.finished)persist();},onRowClicked:p=>open(p.data),onFirstDataRendered:p=>{if(!dialog.open)return;try{const saved=JSON.parse(localStorage.getItem(storage)||'null');if(Array.isArray(saved))p.api.applyColumnState({state:saved.filter(c=>p.api.getColumn(c.colId)),applyOrder:true});}catch{}ready=true;const index=view.selectedId==null?0:Math.max(0,entries.findIndex(r=>String(r.id)===String(view.selectedId)));p.api.ensureIndexVisible(index);p.api.setFocusedCell(index,p.api.getColumn(view.popupCol)?view.popupCol:p.api.getAllDisplayedColumns()[0]);requestAnimationFrame(()=>{if(!dialog.open)return;const viewport=list.querySelector(".ag-body-viewport");if(viewport&&view.popupTop)viewport.scrollTop=view.popupTop;});}});
  }catch(error){status.textContent="Could not load transactions: "+error.message;}
 }

window.MFPOpenReportActivity=(view,saved=false)=>sharedActivityDialog(view.month,view.categoryIds,view.title,!!view.income,view.origin,saved?view:null,"Budget Reconciliation",view.reportKind??null,view.reportId??null,view.returnView);
const shift=(m,n)=>{const [y,mo]=m.split("-").map(Number);return new Date(Date.UTC(y,mo-1+n,1)).toISOString().slice(0,7);};
// Average net spending over whole months. Months without activity count as zero.
// Never include the selected budget month or the incomplete current month.
function spendingMonths(month,count,today=new Date()){
 if(!Number.isInteger(count)||count<1||count>120)throw Error("Enter a whole number of months from 1 to 120.");
 const now=today.getFullYear()+"-"+String(today.getMonth()+1).padStart(2,"0"),end=month<now?month:now;
 return Array.from({length:count},(_,i)=>shift(end,i-count));
}
function averageSpending(monthMaps,categoryId,count){
 if(!Array.isArray(monthMaps)||monthMaps.length!==count)throw Error("Could not read spending history.");
 const total=-monthMaps.reduce((sum,map)=>sum+Number(map.get(String(categoryId))?.activity||0),0);
 return {totalCents:total,averageCents:Math.sign(total)*Math.round(Math.abs(total)/count)};
}
// Plain Left at the earliest loaded month pages back, retaining the selected field.
function previousMonthEdge(months,col){return ["budgeted","activity","ending"].some(field=>col===months[0]+":"+field);}
// Ending balance is the rightmost field within each month. Advance to the same field.
function budgetMonthArrow(months,col,key){if(key==="ArrowLeft"&&previousMonthEdge(months,col))return {month:months[0],direction:-1};if(key==="ArrowRight"){const month=months.find(m=>col===m+":ending");if(month)return {month,direction:1};}return null;}
function planMonthNavigation(months,month,direction){if(!months.includes(month))return null;const target=shift(month,direction);return {target,first:months.includes(target)?months[0]:shift(months[0],direction),reload:!months.includes(target)};}
const btn=(label,title,action)=>{const b=document.createElement("button");b.type="button";b.style.cssText="border:0;background:transparent;box-shadow:none;padding:0 3px;color:inherit";b.tabIndex=-1;b.textContent=label;b.title=title;b.setAttribute("aria-label",title);b.onclick=e=>{e.stopPropagation();action();};return b;};
const budgetFields=["beginning","budgeted","activity","ending"];
function totalBudgetGroups(rows,months,target){
 for(const month of months)for(const field of budgetFields){
  const key=month+":"+field;target[key]=rows.reduce((sum,row)=>sum+((row.isInvalid||row.isGroup&&!row.nestedHiddenGroup)?Number(row[key]||0):0),0);
 }
 return target;
}
const internalGroup=g=>!!g&&(/^MasterCategory\/__Internal__$/i.test(String(g.id||""))||/^__internal__$/i.test(String(g.name||"").trim()));
const hiddenGroup=g=>!!g&&(g.hidden||g.id==="MasterCategory/__Hidden__"||/^hidden(?:\s+categories)?$/i.test(g.name||""));

const HIDDEN_ROOT="MasterCategory/__Hidden__";
const isHiddenRoot=g=>!!g&&(g.id===HIDDEN_ROOT||/^hidden(?:\s+categories)?$/i.test(String(g.name||"").trim()));
function monthHeaderValues(data){
 if(!data)return [["Unbudgeted",null],["Overspent",null],["Income",null],["Budgeted",null],["Available",null]];
 const overspent=Number(data.previous_overspending)||0;
 return [["Unbudgeted",(Number(data.carryover)||0)+overspent],["Overspent",-overspent],["Income",(Number(data.immediate)||0)+(Number(data.deferred_released)||0)],...(Object.hasOwn(data,"projected_income")?[["Projected Income",data.projected_income]]:[]),["Budgeted",Number(data.budgeted)||0],[Object.hasOwn(data,"projected_income")?"Projected Available":"Available",Number(data.available)||0]];
}
function monthTone(month,today=new Date()){
 const now=String(today.getFullYear())+"-"+String(today.getMonth()+1).padStart(2,"0");
 return month<now?"past":month===now?"current":"future";
}
function budgetHierarchy(groups,categories,collapsed){
 const root=groups.find(isHiddenRoot)||{id:HIDDEN_ROOT,name:"Hidden Categories",hidden:true};
 const groupById=new Map(groups.map(g=>[String(g.id),g])),byGroup=new Map(groups.map(g=>[String(g.id),[]]));
 for(const c of categories){const key=String(c.groupId);if(!byGroup.has(key))byGroup.set(key,[]);byGroup.get(key).push(c);}
 const hiddenGroups=groups.filter(g=>!isHiddenRoot(g)&&hiddenGroup(g));
 const activeGroups=groups.filter(g=>!isHiddenRoot(g)&&!hiddenGroup(g));
 const rows=[],hiddenMembers=[],loose=[];
 const groupRow=(g,members,extra={})=>({id:"group:"+g.id,isGroup:true,group:g,category:g.name,children:members.length,memberIds:members.map(c=>String(c.id)),...extra});
 const catRow=(c,g,extra={})=>({id:"cat:"+c.id,item:c,group:g,category:c.name,...extra});
 for(const g of activeGroups){
  const members=byGroup.get(String(g.id))||[],visible=members.filter(c=>!c.hidden);
  if(visible.length||!/^income$/i.test(String(g.name||"").trim())){
   rows.push(groupRow(g,visible));
   if(!collapsed.has(String(g.id)))for(const c of visible)rows.push(catRow(c,g));
  }
  for(const c of members)if(c.hidden){hiddenMembers.push(c);loose.push(catRow(c,g,{inHidden:true,originalGroup:g.name}));}
 }
 for(const g of hiddenGroups)hiddenMembers.push(...(byGroup.get(String(g.id))||[]));
 for(const c of categories){
  const g=groupById.get(String(c.groupId));
  if(!g||isHiddenRoot(g)){hiddenMembers.push(c);loose.push(catRow(c,g||root,{inHidden:true,originalGroup:g&&!isHiddenRoot(g)?g.name:""}));}
 }
 rows.push(groupRow({...root,name:"Hidden Categories"},hiddenMembers,{isHiddenRoot:true,inHidden:true}));
 if(!collapsed.has(String(root.id))){
  for(const g of hiddenGroups){
   const members=byGroup.get(String(g.id))||[];
   rows.push(groupRow(g,members,{nestedHiddenGroup:true,inHidden:true}));
   if(!collapsed.has(String(g.id)))for(const c of members)rows.push(catRow(c,g,{inHidden:true,nestedHiddenChild:true}));
  }
  rows.push(...loose);
 }
 return rows;
}

window.MFPEditBudgetCategory=function(action,item={},groups=[],refresh=()=>{},baseline=null,options=null){
 item=item||{};const creating=action.startsWith("add"),isGroup=action.endsWith("Group"),prior=document.activeElement;
 const dialog=document.createElement("dialog");dialog.style.cssText="width:min(92vw,460px);box-sizing:border-box;border:1px solid #173852;border-radius:12px;padding:16px";
 const title=document.createElement("h3");title.textContent=(creating?"Add ":"Edit ")+(isGroup?"category group":"subcategory");
 const form=document.createElement("form");form.style.cssText="display:grid;gap:12px";
 const label=document.createElement("label");label.textContent="Name";const name=document.createElement("input");name.required=true;name.value=options?.displayName??item.name??"";name.style.cssText="display:block;width:100%;box-sizing:border-box";label.append(name);form.append(label);
 const hidden=document.createElement("input");hidden.type="checkbox";hidden.checked=!!(isGroup?item.hidden:(item.ownHidden??item.hidden));
 const hideLabel=document.createElement("label");hideLabel.append(hidden,document.createTextNode(" Hidden"));
 let destination=null;
 if(!isGroup){
  const groupLabel=document.createElement("label");groupLabel.textContent=creating?"Category group":"Move to category group";
  destination=document.createElement("select");destination.required=true;destination.style.cssText="display:block;width:100%";
  destination.add(new Option("Select a category group",""));
  for(const g of groups)if(!isHiddenRoot(g)||String(g.id)===String(item.groupId))destination.add(new Option(g.name+(hiddenGroup(g)?" (hidden)":""),g.id));
  destination.value=item.groupId||"";if(!destination.value&&creating)destination.value=groups.find(g=>!hiddenGroup(g))?.id||"";
  groupLabel.append(destination);form.append(groupLabel);
  if(creating)hidden.checked=false;
  const legacyRoot=isHiddenRoot(groups.find(g=>g.id===item.groupId));
  destination.onchange=()=>{if(legacyRoot&&!isHiddenRoot(groups.find(g=>g.id===destination.value)))hidden.checked=false;};
  hidden.onchange=()=>{if(!hidden.checked&&isHiddenRoot(groups.find(g=>g.id===destination.value)))destination.value="";};
 }
 const classLabel=document.createElement("label");classLabel.textContent="Classification";const planningClass=document.createElement("select");planningClass.style.cssText="display:block;width:100%";for(const v of ["","Living","Medical","Medicare Withholding","Donations","Income Taxes","Employer Matching Contribution","W2 Wages","Self-Employment","Social Security","Pension","Interest","Dividends","Capital Gains","Other Taxable","Non-Taxable","Excluded"])planningClass.add(new Option(v||(isGroup?"Default (Living)":"Inherit from group"),v));planningClass.value=item.planningClass??"";classLabel.append(planningClass);form.append(classLabel);
 form.append(hideLabel);
 const status=document.createElement("div");status.setAttribute("role","alert");status.style.color="#b91c1c";form.append(status);
 const buttons=document.createElement("div");buttons.style.cssText="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap";
 const button=(text,type="button")=>{const b=document.createElement("button");b.type=type;b.textContent=text;buttons.append(b);return b;};
 const remove=!creating?button("Delete"):null,cancel=button("Cancel"),save=button("Save","submit");save.className="editor-primary";cancel.className="editor-secondary";if(remove)remove.className="editor-secondary";
 cancel.onclick=()=>dialog.close();let busy=false;
 const commit=async(kind,values)=>{if(busy)return;busy=true;for(const b of buttons.children)b.disabled=true;try{await window.MFPInstalledDatabase.saveBudgetCategory(kind,values,baseline);dialog.close();await refresh(kind==="editCategory"?values:null);}catch(e){if(e.code==="MFP_OCC"){alert(e.message);dialog.close();await refresh();const latest=await window.MFPInstalledDatabase.loadCategoryCatalog();const current=creating?item:(isGroup?latest.groups:latest.categories).find(x=>String(x.id)===String(item.id));if(current)window.MFPEditBudgetCategory(action,current,latest.groups,refresh,latest._occ,options);else alert("This category no longer exists.");return;}status.textContent=e.message;busy=false;for(const b of buttons.children)b.disabled=false;}};
 if(remove)remove.onclick=()=>{if(confirm("Delete "+(options?.displayName??item.name)+"? Only unused categories can be deleted."))commit(isGroup?"deleteGroup":"deleteCategory",{id:item.id,name:item.name});};
 form.onsubmit=e=>{e.preventDefault();if(!name.value.trim()){status.textContent="Name is required";return;}if(!isGroup&&isHiddenRoot(groups.find(g=>g.id===destination.value))&&!hidden.checked){status.textContent="Choose the group to restore this subcategory to.";return;}commit(creating?action:isGroup?"editGroup":"editCategory",{id:item.id,name:options?.encodeName?options.encodeName(name.value.trim(),destination?.value):name.value.trim(),groupId:destination?.value,hidden:hidden.checked,planningClass:planningClass.value||null});};
 form.append(buttons);dialog.append(title,form);dialog.onclose=()=>{dialog.remove();if(prior?.isConnected)prior.focus({preventScroll:true});};dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});document.body.append(dialog);dialog.showModal();name.focus();name.select();
};
function makeHeader(parent){
 const header=document.createElement("div");header.className="budget-controls";header.style.cssText="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px";parent.append(header);return header;
}
window.MFPRenderBudget=async function(){
 if(budgetReturnView)currentMonth=budgetReturnView.month;
 if(!currentMonth){const saved=localStorage.getItem(MONTH_KEY);currentMonth=/^\d{4}-(0[1-9]|1[0-2])$/.test(saved||"")?saved:shift(new Date().toISOString().slice(0,7),-1);}localStorage.setItem(MONTH_KEY,currentMonth);if(!visibleMonth){const saved=localStorage.getItem(VIEW_MONTH_KEY);visibleMonth=/^\d{4}-\d{2}$/.test(saved||"")?saved:currentMonth;}
 const run=++serial,host=document.getElementById("accountContent");const reuse=!!(api&&host.querySelector(".budget-screen-grid"));if(!reuse){activityRestorer=null;host.replaceChildren();if(api){api.destroy();api=null;}}
 const go=(m,target=m)=>{currentMonth=m;visibleMonth=target;localStorage.setItem(MONTH_KEY,m);localStorage.setItem(VIEW_MONTH_KEY,target);monthNavigationBusy=true;return window.MFPRenderBudget().finally(()=>{monthNavigationBusy=false;});};
 const summary=reuse?host.querySelector("[data-budget-status]"):document.createElement("div");if(!reuse){summary.dataset.budgetStatus="true";summary.style.cssText="padding:8px 2px;font-size:13px";host.append(summary);}summary.hidden=true;const loadingTimer=setTimeout(()=>{if(run===serial&&!reuse){summary.hidden=false;summary.textContent="Loading budget…";}},750);summary.setAttribute("role","status");
 const styleId="mfp-budget-input-edge-style";if(!document.getElementById(styleId)){const st=document.createElement("style");st.id=styleId;st.textContent=".budget-screen-grid .ag-cell.budget-editable{padding-left:0!important;padding-right:0!important}.budget-screen-grid .ag-cell.budget-editable .ag-cell-wrapper,.budget-screen-grid .ag-cell.budget-editable .ag-cell-value{padding:0!important;width:100%;height:100%}.budget-screen-grid .ag-cell.budget-editable input{box-sizing:border-box;height:100%;margin:0;border-radius:0}";document.head.append(st);}const grid=reuse?host.querySelector(".budget-screen-grid"):document.createElement("div");if(!reuse){grid.className="ag-theme-quartz financial-grid budget-screen-grid";grid.style.cssText="width:100%;height:100%;min-height:120px;margin:0";host.append(grid);}
 try{
 
 const includeProjected=localStorage.getItem("mfp-budget-scheduled-income")!=="false";
 const setProjectionDisabled=disabled=>{for(const input of grid.querySelectorAll("[data-budget-projection] input"))input.disabled=disabled;};
 setProjectionDisabled(true);
 const db=window.MFPInstalledDatabase;if(!db){clearTimeout(loadingTimer);summary.hidden=false;summary.textContent="Load a budget in Settings first.";return;}
 const catalog=await db.loadCategoryCatalog();if(run!==serial)return;if(!catalog){clearTimeout(loadingTimer);summary.hidden=false;summary.textContent="Load a budget in Settings first.";return;}
 window._budgetCategoryGroups=catalog.groups.filter(g=>!internalGroup(g));
 let openingCategory=false;
 const action=async(kind,item)=>{
  if(openingCategory||document.querySelector("dialog[open]"))return;
  openingCategory=true;
  try{
   // Finish a queued arrow reorder before reading the editor's current catalog.
   if(orderPending){clearTimeout(orderTimer);const snapshot=orderPending;orderPending=null;orderSaving=orderSaving.catch(()=>{}).then(()=>db.saveBudgetOrder(snapshot.groups,snapshot.categories,snapshot.baseline));}
   await orderSaving;
   const latest=await db.loadCategoryCatalog();if(run!==serial||!grid.isConnected||!latest)return;
   const isGroup=kind.endsWith("Group"),creating=kind.startsWith("add"),current=creating?item:(isGroup?latest.groups:latest.categories).find(x=>String(x.id)===String(item.id));
   if(!current)throw Error("This category no longer exists.");
   const focused=api?.getFocusedCell();
   const origin={id:(isGroup?"group:":"cat:")+current.id,index:focused?.rowIndex??0,col:"category",groupId:current.groupId,restoreDOMFocus:true,viewMonth:visibleMonth};
   window.MFPEditBudgetCategory(kind,current,latest.groups.filter(g=>!internalGroup(g)),async(values)=>{
    if(values&&kind==="editCategory"&&!values.hidden){
     const dest=latest.groups.find(g=>String(g.id)===String(values.groupId));
     if(dest&&!hiddenGroup(dest)){collapsed.delete(String(dest.id));localStorage.setItem("mfp-integration-budget-collapsed",JSON.stringify([...collapsed]));origin.groupId=dest.id;}
    }
    pendingMonthFocus=origin;await window.MFPRenderBudget();
   },latest._occ);
  }catch(e){alert("Could not open category editor: "+e.message);await window.MFPRenderBudget();}
  finally{openingCategory=false;}
 };
 const monthCount=3;function budgetWidths(width){const portrait=width<600;const usable=Math.max(0,width-(portrait?18:8));const categoryWidth=portrait?Math.max(90,Math.min(Math.round(usable*.36),usable-165)):Math.max(135,Math.round(width*.18));const monthSpace=Math.max(0,usable-categoryWidth)/(portrait?1:3);const amountWidth=Math.max(55,Math.floor((monthSpace-(portrait?8:0))/3));const budgetedWidth=Math.max(55,Math.floor(monthSpace-2*amountWidth));return {portrait,categoryWidth,amountWidth,budgetedWidth};}let layoutWidth=host.clientWidth;const {categoryWidth,amountWidth,budgetedWidth}=budgetWidths(layoutWidth);const months=Array.from({length:monthCount},(_,i)=>shift(currentMonth,i));
 let {monthMaps,summaries,invalidActivity=new Map(),_occ:budgetBaseline}=await db.loadBudgetWindow(months,includeProjected);
 let pendingCellSaves=0,cellSaveFailed=false;setProjectionDisabled(false);

 if(run!==serial)return;
 const groups=catalog.groups.filter(g=>!internalGroup(g));
 const internalIds=new Set(catalog.groups.filter(internalGroup).map(g=>String(g.id)));
 const isIncomeBucket=c=>/^income\s+(?:available\s+)?(?:this|next)\s+month$/i.test(String(c.name||"").trim())||["Category/__ImmediateIncome__","Category/__DeferredIncome__","Category/__Split__"].includes(c.id);
 const categories=catalog.categories.filter(c=>!isIncomeBucket(c)&&!internalIds.has(String(c.groupId))&&!/^__internal__$/i.test(String(c.name||"").trim()));
 const reserveTarget=reserveBudgetTarget;reserveBudgetTarget=null;if(reserveTarget){const c=categories.find(c=>String(c.id)===reserveTarget.id);if(c){const g=groups.find(g=>String(g.id)===String(c.groupId)),root=groups.find(isHiddenRoot);collapsed.delete(String(c.groupId));if(c.hidden||!g||hiddenGroup(g))collapsed.delete(String(root?.id||HIDDEN_ROOT));localStorage.setItem("mfp-integration-budget-collapsed",JSON.stringify([...collapsed]));}}
 const rows=budgetHierarchy(groups,categories,collapsed);rows.unshift({id:'invalid-categories',category:'Invalid Categories',isInvalid:true});if(reserveTarget){const index=rows.findIndex(r=>r.id==="cat:"+reserveTarget.id);if(index>=0)budgetReturnView={month:reserveTarget.month,id:"cat:"+reserveTarget.id,index,col:reserveTarget.month+":budgeted",top:null,left:0};else alert("This reserve category is no longer available in the Budget.");}
 const rowValue=(row,j,field)=>row.isInvalid?Number(invalidActivity.get(months[j])?.[field]||0):row.isGroup?row.memberIds.reduce((sum,id)=>sum+Number(monthMaps[j]?.get(id)?.[field]||0),0):Number(monthMaps[j]?.get(String(row.item.id))?.[field]||0);
 for(const row of rows)months.forEach((m,j)=>{for(const f of budgetFields)row[m+":"+f]=rowValue(row,j,f);if(row.item)row[m+":handling"]=monthMaps[j]?.get(String(row.item.id))?.handling||"AffectsBuffer";});
 const totalRow=totalBudgetGroups(rows,months,{id:"add-category-row",isAddRow:true,category:"Add new category"});rows.push(totalRow);
 const updateVisible=(row,col,value)=>{const node=api?.getRowNode(row.id);if(!node)return;const index=node.rowIndex;if(index==null)return;const cell=grid.querySelector(`.ag-row[row-index="${index}"] .ag-cell[col-id="${col}"]`);const span=cell?.querySelector("span");if(span){span.textContent=fmt(value);span.style.color=!row.isAddRow&&col.endsWith(":ending")&&Number(value)<0?"#b91c1c":"";}};
 const refreshTotals=()=>{totalBudgetGroups(rows,months,totalRow);for(const month of months)for(const field of ["budgeted","activity","ending"])updateVisible(totalRow,month+":"+field,totalRow[month+":"+field]);};
 const updateMonthPanel=month=>{const data=summaries?.get(month);if(!data)return;for(const [label,value] of monthHeaderValues(data)){const el=grid.querySelector('[data-budget-month="'+month+'"][data-budget-label="'+label+'"]');if(el){el.textContent=fmt(value);if((label==="Available"||label==="Projected Available"))el.style.fontWeight="700";el.style.color=value<0?"#b91c1c":(label==="Available"||label==="Projected Available")?"#16703c":"";}}};const reorder=(data,dir)=>{const from=rows.findIndex(r=>r.id===data.id);if(from<0||data.inHidden||data.isInvalid)return;const oldGroupId=data.group?.id;let to=-1;
 if(data.isGroup){const hiddenAt=rows.findIndex(r=>r.isHiddenRoot);const hiddenTail=rows.slice(hiddenAt);const blocks=[];for(let i=1;i<hiddenAt;){let end=i+1;while(end<hiddenAt&&!rows[end].isGroup&&!rows[end].isAddRow)end++;blocks.push(rows.slice(i,end));i=end;}const index=blocks.findIndex(block=>block[0].id===data.id);if(index<0||index+dir<0||index+dir>=blocks.length)return;[blocks[index],blocks[index+dir]]=[blocks[index+dir],blocks[index]];rows.splice(1,rows.length-1,...blocks.flat(),...hiddenTail);to=rows.findIndex(r=>r.id===data.id);}
 else{to=from+dir;if(to<0||to>=rows.length)return;const target=rows[to];
 if(target.isAddRow||target.inHidden||target.isInvalid)return;
  if(target.isGroup){const group=dir<0?rows.slice(0,to).reverse().find(r=>r.isGroup)?.group:target.group;if(!group||String(group.id)===String(data.group.id))return;data.group=group;data.item.groupId=group.id;to=dir<0?to:to;}
 else if(String(target.group.id)!==String(data.group.id)){data.group=target.group;data.item.groupId=target.group.id;}
 rows.splice(from,1);rows.splice(to,0,data);to=rows.findIndex(r=>r.id===data.id);
 }
 const allGroups=rows.filter(r=>r.isGroup&&!r.inHidden),allCats=rows.filter(r=>r.item&&!r.inHidden);
 if(!data.isGroup&&String(oldGroupId)!==String(data.group.id)){data.item.hidden=hiddenGroup(data.group);for(const groupRow of allGroups){const sign=String(groupRow.group.id)===String(oldGroupId)?-1:String(groupRow.group.id)===String(data.group.id)?1:0;if(!sign)continue;if(sign<0)groupRow.memberIds=groupRow.memberIds.filter(id=>id!==String(data.item.id));else groupRow.memberIds.push(String(data.item.id));for(const m of months){for(const field of ["beginning","budgeted","activity","ending"]){groupRow[m+":"+field]+=sign*Number(data[m+":"+field]||0);}}}}
 refreshTotals();api.setGridOption("rowData",rows.slice());api.refreshCells({force:true});api.ensureIndexVisible(Math.min(to,rows.length-1));api.setFocusedCell(Math.min(to,rows.length-1),"category");
 orderPending={baseline:catalog._occ,groups:allGroups.map(r=>({id:r.group.id})),categories:allCats.map(r=>({id:r.item.id,groupId:r.group.id}))};
 clearTimeout(orderTimer);orderTimer=setTimeout(()=>{const snapshot=orderPending;orderPending=null;orderSaving=orderSaving.catch(()=>{}).then(()=>db.saveBudgetOrder(snapshot.groups,snapshot.categories,snapshot.baseline)).then(async()=>{catalog._occ=(await db.loadCategoryCatalog())._occ;}).catch(async e=>{alert("Could not save category order: "+e.message);await window.MFPRenderBudget();});},2500);
}; const toggleGroup=(groupId,expand)=>{const id=String(groupId);if(expand)collapsed.delete(id);else collapsed.add(id);localStorage.setItem("mfp-integration-budget-collapsed",JSON.stringify([...collapsed]));window.MFPRenderBudget();};
 let lastFocusedMonth=null;
 const rememberMonth=m=>{visibleMonth=m;localStorage.setItem(VIEW_MONTH_KEY,m);};
 const scrollMonth=m=>{if(!months.includes(m)||!api||!grid.isConnected)return;rememberMonth(m);lastFocusedMonth=m;api.ensureColumnVisible(m+":budgeted","start");};
 const restoreReturnView=gridApi=>{
  const saved=budgetReturnView;if(!saved)return false;
  const target=resolveBudgetReturn(rows,saved,col=>!!gridApi.getColumn(col));if(!target){budgetReturnView=null;return false;}
  const valid=()=>run===serial&&grid.isConnected&&!gridApi.isDestroyed?.();
  requestAnimationFrame(()=>{
   if(!valid())return;
   gridApi.ensureIndexVisible(target.index);
   if(target.col!=="category")gridApi.ensureColumnVisible(target.col);
   gridApi.setFocusedCell(target.index,target.col);
   requestAnimationFrame(()=>{
    if(!valid())return;
    const cell=grid.querySelector(`.ag-row[row-index="${target.index}"] .ag-cell[col-id="${target.col}"]`);
    const focus=cell?.querySelector("input")||cell;focus?.focus({preventScroll:true});
    const vertical=grid.querySelector(".ag-body-viewport");
    const horizontal=grid.querySelector(".ag-body-horizontal-scroll-viewport");
    const center=grid.querySelector(".ag-center-cols-viewport");
    if(target.sameRow&&vertical&&saved.top!=null)vertical.scrollTop=saved.top;
    if(horizontal)horizontal.scrollLeft=saved.left;
    if(center)center.scrollLeft=saved.left;
    const match=/^(\d{4}-\d{2}):/.exec(target.col);lastFocusedMonth=match?.[1]||null;
    if(budgetReturnView===saved)budgetReturnView=null;
   });
  });return true;
 };
 const revealMonth=(colId,force=false)=>{const match=/^(\d{4}-\d{2}):/.exec(colId||"");if(!match||!api)return;const month=match[1];if(!force&&lastFocusedMonth===month)return;lastFocusedMonth=month;rememberMonth(month);const show=()=>{if(run!==serial||!api||!grid.isConnected||visibleMonth!==month)return;api.ensureColumnVisible(month+":budgeted","start");};requestAnimationFrame(()=>requestAnimationFrame(show));};
 const editableColumns=()=>["category",...api.getAllDisplayedColumns().map(c=>c.getColId()).filter(id=>id.endsWith(":budgeted"))];
 const nextCategoryRow=(start,step,col="category")=>{for(let i=start+step;i>=0&&i<api.getDisplayedRowCount();i+=step){const data=api.getDisplayedRowAtIndex(i)?.data;if(data&&(col==="category"||(!data.isGroup&&!data.isAddRow&&!data.isInvalid)))return i;}return -1;};
 const navigateBudget=(row,col,key)=>{const ids=editableColumns(),at=ids.indexOf(col);if(at<0)return;let nextRow=row,nextCol=col;if(key==="ArrowUp"||key==="ArrowDown"){nextRow=nextCategoryRow(row,key==="ArrowUp"?-1:1,col);}else{const next=at+(key==="ArrowLeft"?-1:1);if(next<0)return;if(next>=ids.length){if(key==="ArrowRight"&&col===months[2]+":budgeted")navigateMonth(months[2],1,false);return;}nextCol=ids[next];}if(nextRow>=0&&nextRow<api.getDisplayedRowCount()){api.ensureIndexVisible(nextRow);api.setFocusedCell(nextRow,nextCol);revealMonth(nextCol);}};
 const focusTarget=(target,viewMonth=null)=>{
  const gridApi=api,valid=()=>run===serial&&grid.isConnected&&gridApi&&!gridApi.isDestroyed?.();
  if(!valid()||!rows.length)return;
  const resolved=resolveBudgetReturn(rows,target,col=>!!gridApi.getColumn(col));if(!resolved)return;
  const {index,col}=resolved;const m=viewMonth||(/^\d{4}-\d{2}:/.test(col)?col.slice(0,7):null);
  if(m&&gridApi.getColumn(m+":budgeted")){lastFocusedMonth=m;rememberMonth(m);gridApi.ensureColumnVisible(m+":budgeted","start");}
  gridApi.ensureIndexVisible(index);
  if(col!=="category")gridApi.ensureColumnVisible(col);
  gridApi.setFocusedCell(index,col);
  const place=(attempt=0)=>{
   if(!valid())return;
   const cell=grid.querySelector('.ag-row[row-index="'+index+'"] .ag-cell[col-id="'+col+'"]');
   if(!cell){if(attempt<5)requestAnimationFrame(()=>place(attempt+1));return;}
   const input=cell.querySelector("input");const el=input||cell;
   if(!input)cell.setAttribute("tabindex","-1");
   el.focus({preventScroll:true});
   if(col==="category"&&m){scrollMonth(m);requestAnimationFrame(()=>{if(valid()&&visibleMonth===m)scrollMonth(m);});}
  };
  requestAnimationFrame(()=>place());
 };
 const monthTarget=(targetMonth,origin=null)=>{
  const f=api?.getFocusedCell(),index=origin?.rowIndex??f?.rowIndex??0,row=api?.getDisplayedRowAtIndex(index)?.data;
  const old=origin?.col??f?.column.getColId()??"category",match=/^\d{4}-\d{2}:(.*)$/.exec(old);
  return {id:row?.id,index,groupId:row?.group?.id,col:match?targetMonth+":"+match[1]:"category",viewMonth:targetMonth,restoreDOMFocus:true};
 };
 const copyNextMonth=async(month,button)=>{
  if(copyBudgetBusy)return;
  copyBudgetBusy=true;button.disabled=true;
  const saved=monthTarget(month);
  try{
   summary.hidden=false;summary.textContent="Copying budget to "+shift(month,1)+"…";
   const result=await db.copyBudgetForward(month,budgetBaseline);
   if(run!==serial||!grid.isConnected)return;
   if(result.copied){pendingMonthFocus=saved;await window.MFPRenderBudget();}
   const status=host.querySelector("[data-budget-status]");
   if(status&&grid.isConnected){status.hidden=false;status.textContent=result.copied+" categories copied to "+result.target+"; "+result.skipped+" existing amounts preserved.";}
  }catch(e){if(grid.isConnected){summary.hidden=false;summary.textContent="Could not copy budget: "+e.message;if(e.code==="MFP_OCC"){alert(e.message);await window.MFPRenderBudget();}}}
  finally{copyBudgetBusy=false;button.disabled=false;}
 };
 const navigateMonth=(month,direction,scrollOnly=false,origin=null)=>{
   if(run!==serial||monthNavigationBusy)return;
   const plan=planMonthNavigation(months,month,direction);if(!plan)return;
   const saved=monthTarget(plan.target,origin);saved.scrollOnly=scrollOnly;
   if(!plan.reload){if(scrollOnly){api.clearFocusedCell?.();scrollMonth(plan.target);}else if(saved.col==="category"){scrollMonth(plan.target);}else focusTarget(saved,plan.target);return;}
   pendingMonthFocus=saved;pendingHeaderMonth=null;go(plan.first,plan.target);
 };
 const showHeaderMonth=(month,direction)=>navigateMonth(month,direction,true);
 const activityDialog=(month,categoryIds,title,income=false,origin=null,saved=null)=>sharedActivityDialog(month,categoryIds,title,income,origin,saved,"Budget",null,null,saved?.returnView||captureBudgetReturn(grid,api,currentMonth,origin));
 activityRestorer=view=>activityDialog(view.month,view.categoryIds,view.title,view.income,view.origin,view);
const overspendingDialog=(p,month)=>{
  const row=p.data;if(!row?.item||!(Number(p.value)<0))return;
  const dialog=document.createElement("dialog");dialog.style.cssText="width:min(92vw,470px);box-sizing:border-box;border:1px solid #173852;border-radius:12px;padding:18px;background:white;color:#173852";
  const heading=document.createElement("h3");heading.textContent="Negative ending balance";
  const description=document.createElement("p");description.textContent=row.item.name+" · "+month+" · "+fmt(p.value);
  const explanation=document.createElement("p");explanation.textContent="How should this overspending affect the following month?";
  const choices=document.createElement("div");choices.style.cssText="display:grid;gap:12px;margin:16px 0";
  const group="mfp-overspend-"+Date.now(),current=row[month+":handling"]||"AffectsBuffer";
  for(const [value,label,detail] of [["AffectsBuffer","↑ Carry over to next month's Available to Budget","Reduce next month's available funds; reset this category's negative balance."],["Carryover","→ Subtract from next month's category balance","Keep the negative amount in this category next month."]]){
   const choice=document.createElement("label");choice.style.cssText="display:flex;gap:9px;align-items:flex-start;cursor:pointer";
   const radio=document.createElement("input");radio.type="radio";radio.name=group;radio.value=value;radio.checked=value===current;
   const words=document.createElement("span");const strong=document.createElement("strong");strong.textContent=label;const small=document.createElement("div");small.textContent=detail;small.style.cssText="font-size:12px";words.append(strong,small);choice.append(radio,words);choices.append(choice);
  }
  const status=document.createElement("p");status.setAttribute("role","alert");status.style.color="#b91c1c";
  const actions=document.createElement("div");actions.style.cssText="display:flex;justify-content:flex-end;gap:10px";
  const cancel=document.createElement("button");cancel.textContent="Cancel";cancel.onclick=()=>dialog.close();
  const save=document.createElement("button");save.textContent="Save choice";save.style.cssText="background:#173852;color:white;border-radius:8px;padding:9px 14px";
  save.onclick=async()=>{save.disabled=true;try{await db.saveOverspendingHandling(month,row.item.id,dialog.querySelector("input:checked").value,budgetBaseline,Number(row[month+":budgeted"])||0,current);dialog.close();await window.MFPRenderBudget();}catch(err){if(err.code==="MFP_OCC"){alert(err.message);dialog.close();await window.MFPRenderBudget();return;}status.textContent="Could not save choice: "+err.message;save.disabled=false;}};
  actions.append(cancel,save);dialog.append(heading,description,explanation,choices,status,actions);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
 };
 const moneyCell=p=>{const el=document.createElement("span");el.textContent=fmt(p.value);if(p.data?.isInvalid){const col=p.column?.getColId()||"",m=col.slice(0,7),count=invalidActivity.get(m)?.count||0;if(col.endsWith(":budgeted"))el.textContent="—";else if(col.endsWith(":activity")){el.style.cursor="pointer";el.style.textDecoration="underline";el.title=count+" transaction(s) with invalid categories in "+m;el.onclick=e=>{e.stopPropagation();window.MFPShowInvalidCategories(m);};}if(Number(p.value)<0||count&&col.endsWith(":activity"))el.style.color="#b91c1c";return el;}if(p.data?.isAddRow)return el;const col=p.column?.getColId()||"";if(col.endsWith(":activity")&&p.data&&!p.data.isAddRow){const month=col.slice(0,7),ids=p.data.isGroup?p.data.memberIds:[p.data.item.id];el.style.cursor="pointer";el.style.textDecoration="underline";el.title="Show transactions for this activity";el.onclick=event=>{event.stopPropagation();activityDialog(month,ids,p.data.isGroup?p.data.group.name:p.data.item.name,false,{id:p.data.id,index:p.node.rowIndex,col});};}if(col.endsWith(":ending")&&Number(p.value)<0){el.style.color="#b91c1c";if(p.data?.item){const month=col.slice(0,7),handling=p.data[month+":handling"]||"AffectsBuffer";el.textContent+=" "+(handling==="AffectsBuffer"?"↑":"→");el.style.cssText+=";cursor:pointer;font-weight:600";el.title="Choose how negative balance carries forward";el.onclick=event=>{event.stopPropagation();overspendingDialog(p,month);};}}return el;};
 const cols=[{headerName:"Categories",headerComponent:class{init(){this.e=document.createElement("div");this.e.style.cssText="display:flex;flex-direction:column;justify-content:flex-start;gap:0;width:100%;height:100%;font-size:11px";const upper=document.createElement("div");upper.style.cssText="display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:8px;width:100%;height:100%;min-width:0";const left=document.createElement("span");left.style.cssText="display:flex;align-items:center;gap:3px;max-width:100%;min-width:0";const back=btn("←","Back to Home",()=>window.MFPBudgetHome?.());back.style.cssText="display:inline-flex;align-items:center;justify-content:center;font-size:22px;font-weight:600;line-height:1;min-width:28px;height:28px;padding:0;border:0;background:transparent;color:inherit";left.append(back);const year=document.createElement("select");year.setAttribute("aria-label","Budget year");year.title="Budget year";year.style.cssText="position:relative;font-size:12px;max-width:78px;min-width:0;width:100%;padding:0 2px;height:23px;border:1px solid #aab3bf;border-radius:4px;background:var(--ag-background-color,#fff);color:inherit";const currentYear=Number(currentMonth.slice(0,4)),maxYear=Math.max(new Date().getFullYear()+5,currentYear+2);for(let y=maxYear;y>=2000;y--){const option=document.createElement("option");option.value=String(y);option.textContent=String(y);year.append(option);}year.value=String(currentYear);year.onchange=()=>{const y=year.value;go(y+currentMonth.slice(4));};left.append(year);upper.append(left);const projection=document.createElement("label");projection.dataset.budgetProjection="true";projection.style.cssText="display:flex;align-items:flex-start;gap:4px;max-width:100%;min-width:0;white-space:normal;line-height:13px;font-size:11px;cursor:pointer";projection.title="Include Future Scheduled Income";const check=document.createElement("input");check.type="checkbox";check.checked=includeProjected;check.disabled=pendingCellSaves>0;check.setAttribute("aria-label","Include Future Scheduled Income");check.style.cssText="width:15px;height:15px;flex:0 0 15px;margin:0;cursor:pointer";const words=document.createElement("span");words.textContent="Include Future Scheduled Income";words.style.cssText="min-width:0;overflow-wrap:normal";projection.append(check,words);projection.addEventListener("pointerdown",e=>e.stopPropagation());projection.addEventListener("click",e=>e.stopPropagation());check.addEventListener("keydown",e=>{if(e.key===" "||e.key==="Enter")e.stopPropagation();});check.onchange=()=>{if(run!==serial)return;setProjectionDisabled(true);localStorage.setItem("mfp-budget-scheduled-income",String(check.checked));window.MFPRenderBudget();};upper.append(projection);this.e.append(upper);}getGui(){return this.e;}},field:"category",cellClass:"budget-category-cell",pinned:"left",width:categoryWidth,minWidth:90,cellRenderer:p=>{
  const wrap=document.createElement("div");wrap.style.cssText="display:flex;align-items:center;gap:3px;min-width:0;height:100%";
  const d=p.data;if(!d)return wrap;if(d.isInvalid){const link=btn("Invalid Categories","Show all transactions with missing or invalid categories",()=>window.MFPShowInvalidCategories());link.style.cssText="font-weight:700;color:#b91c1c;text-align:left;padding:0 3px;text-decoration:underline";wrap.append(link);return wrap;}if(d.isAddRow){const add=btn("+ Add new category","Create a new category group",()=>action("addGroup",{}));add.style.cssText="font-weight:600;font-size:13px;padding:0 5px;color:#1769aa";wrap.append(add);return wrap;}
  if(d.isGroup){wrap.style.fontWeight="700";if(d.nestedHiddenGroup)wrap.style.paddingLeft="14px";const toggle=btn(collapsed.has(String(d.group.id))?"▸":"▾","Expand or collapse group (Ctrl+Down / Ctrl+Up or keypad + / −)",()=>{const id=String(d.group.id);collapsed.has(id)?collapsed.delete(id):collapsed.add(id);localStorage.setItem("mfp-integration-budget-collapsed",JSON.stringify([...collapsed]));pendingMonthFocus={id:d.id,index:p.node.rowIndex,col:"category",restoreDOMFocus:true};window.MFPRenderBudget();});toggle.onpointerdown=e=>e.preventDefault();toggle.style.cssText="display:inline-flex;align-items:center;justify-content:center;flex:0 0 28px;width:28px;height:27px;padding:0;font-size:20px;line-height:1;border:0;background:transparent;color:inherit;touch-action:manipulation";wrap.append(toggle);}
  else wrap.style.paddingLeft=d.nestedHiddenChild?"37px":d.inHidden?"24px":"19px";
  const name=document.createElement("span");name.textContent=d.isGroup?d.group.name:d.item.name+(d.originalGroup?" ("+d.originalGroup+")":"");name.title=name.textContent;name.style.cssText="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;align-self:stretch;display:flex;align-items:center;cursor:pointer;touch-action:manipulation";wrap.append(name);
  wrap.onclick=e=>{e.stopPropagation();if(!d.isHiddenRoot)action(d.isGroup?"editGroup":"editCategory",d.isGroup?d.group:d.item);};
  if(!d.inHidden){const handle=btn("⠿","Reorder with Shift+Up / Shift+Down",()=>{});handle.className="budget-move-handle";handle.style.cssText="font-size:16px;padding:0 2px;cursor:default;color:#64748b";handle.onclick=e=>{e.stopPropagation();api.setFocusedCell(p.node.rowIndex,"category");};wrap.insertBefore(handle,wrap.firstChild);}if(d.isGroup&&!d.isHiddenRoot&&!hiddenGroup(d.group))wrap.append(btn("+","Add subcategory to this category",()=>action("addCategory",{groupId:d.group.id})));return wrap;
 }}];
 for(const m of months){const children=[];for(const [field,title] of [["budgeted","Budgeted"],["activity","Activity"],["ending","Ending"]]){
 const tone=monthTone(m),boundary=field==="ending"?" budget-month-boundary":"";const col={headerName:title,headerClass:"budget-month-"+tone+boundary,cellClass:p=>(p.data?.isAddRow?"budget-total-cell":(field==="budgeted"&&!p.data?.isInvalid?"budget-editable":"budget-readonly")+" budget-month-"+tone)+boundary,field:m+":"+field,width:amountWidth,minWidth:55,cellRenderer:moneyCell,cellStyle:p=>p.data?.isAddRow?{textAlign:"right",fontVariantNumeric:"tabular-nums",backgroundColor:"#58616d",color:"#fff",fontWeight:"700",padding:"0 3px"}:{textAlign:"right",fontVariantNumeric:"tabular-nums"},editable:field==="budgeted"&&m===currentMonth&&false};
 if(field==="budgeted"){col.width=budgetedWidth;col.minWidth=55;col.suppressKeyboardEvent=p=>p.event.target.tagName==="INPUT";col.cellRenderer=p=>{if(p.data?.isGroup||p.data?.isAddRow||p.data?.isInvalid||!p.data)return moneyCell(p);const wrap=document.createElement("div");wrap.style.cssText="display:flex;align-items:center;gap:0;width:100%;height:100%";const input=document.createElement("input");input.type="text";input.tabIndex=0;input.inputMode="decimal";input.value=fmt(p.value);input.setAttribute("aria-label","Budget "+p.data.item.name+" "+m);input.style.cssText="width:0;flex:1;min-width:0;text-align:right;font:inherit;border:1px solid #b9cbd8;border-radius:0;padding:0 1px;background:white;color:#183247";let original=Number(p.value)||0,busy=false;const save=async()=>{if(busy)return;const raw=input.value.replace(/[$,]/g,"").trim(),n=Number(raw);if(!Number.isFinite(n)){input.value=fmt(original);return;}if(Math.round(n*100)===original){input.value=fmt(original);return;}busy=true;pendingCellSaves++;setProjectionDisabled(true);const next=Math.round(n*100),previous=original,delta=next-previous;const summaryRow=summaries?.get(m);if(summaryRow){summaryRow.budgeted=Number(summaryRow.budgeted||0)+delta;summaryRow.available=Number(summaryRow.available||0)-delta;}original=next;if(!raw)input.value=fmt(next);p.data[m+":budgeted"]=next;p.data[m+":ending"]=(Number(p.data[m+":ending"])||0)+delta;input.style.background="#fff4d6";input.title="Saving…";const groupRows=rows.filter(r=>r.isGroup&&r.memberIds.includes(String(p.data.item.id)));for(const groupRow of groupRows){groupRow[m+":budgeted"]=(Number(groupRow[m+":budgeted"])||0)+delta;groupRow[m+":ending"]=(Number(groupRow[m+":ending"])||0)+delta;}updateVisible(p.data,m+":ending",p.data[m+":ending"]);for(const groupRow of groupRows){updateVisible(groupRow,m+":budgeted",groupRow[m+":budgeted"]);updateVisible(groupRow,m+":ending",groupRow[m+":ending"]);}refreshTotals();updateMonthPanel(m);try{const result=await db.saveBudgetAssignment(m,p.data.item.id,n,months,budgetBaseline,previous,p.data[m+":handling"]||"AffectsBuffer",includeProjected);input.style.background="white";input.title="Saved";if(result?._occ)budgetBaseline=result._occ;if(run!==serial||!grid.isConnected)return;if(pendingCellSaves===1&&result){monthMaps=result.monthMaps;summaries=result.summaries;invalidActivity=result.invalidActivity??invalidActivity;for(const row of rows){months.forEach((mo,j)=>{for(const f of ["beginning","budgeted","activity","ending"]){if(row.isAddRow)continue;row[mo+":"+f]=rowValue(row,j,f);}});}for(const row of rows)for(const mo of months){updateVisible(row,mo+":activity",row[mo+":activity"]);updateVisible(row,mo+":ending",row[mo+":ending"]);if(row.isGroup)updateVisible(row,mo+":budgeted",row[mo+":budgeted"]);}refreshTotals();for(const mo of months)updateMonthPanel(mo);}}catch(err){cellSaveFailed=true;if(run!==serial||!grid.isConnected){alert(err.message);return;}if(summaryRow){summaryRow.budgeted-=delta;summaryRow.available+=delta;}updateMonthPanel(m);original=previous;p.data[m+":budgeted"]=previous;p.data[m+":ending"]=(Number(p.data[m+":ending"])||0)-delta;for(const groupRow of groupRows){groupRow[m+":budgeted"]-=delta;groupRow[m+":ending"]-=delta;}input.value=fmt(previous);input.style.background="#fee2e2";input.title="Save failed";updateVisible(p.data,m+":ending",p.data[m+":ending"]);for(const groupRow of groupRows){updateVisible(groupRow,m+":budgeted",groupRow[m+":budgeted"]);updateVisible(groupRow,m+":ending",groupRow[m+":ending"]);}refreshTotals();alert(err.message);}finally{busy=false;pendingCellSaves--;if(run===serial&&grid.isConnected&&pendingCellSaves===0)setProjectionDisabled(false);if(run===serial&&grid.isConnected&&pendingCellSaves===0&&cellSaveFailed){cellSaveFailed=false;const focus=api?.getFocusedCell(),data=focus&&api.getDisplayedRowAtIndex(focus.rowIndex)?.data;if(focus)pendingMonthFocus={id:data?.id,index:focus.rowIndex,col:focus.column.getColId(),viewMonth:visibleMonth,restoreDOMFocus:true};await window.MFPRenderBudget();}else if(run===serial&&grid.isConnected&&input.isConnected&&Number(input.value.replace(/[$,]/g,"").trim())!==original/100){void save();}}};input.addEventListener("blur",()=>{const raw=input.value.replace(/[$,]/g,"").trim();if(!raw||Number(raw)!==original/100)save();});input.addEventListener("keydown",e=>{if(e.key==="Tab"){e.preventDefault();e.stopPropagation();const editable=api.getAllDisplayedColumns().filter(c=>c.getColId().endsWith(":budgeted"));const index=editable.findIndex(c=>c.getColId()===p.column.getColId());const step=e.shiftKey?-1:1;let row=p.node.rowIndex,position=index+step;if(position>=editable.length){position=0;row++;}else if(position<0){position=editable.length-1;row--;}if(row>=0&&row<api.getDisplayedRowCount()){if(api.getDisplayedRowAtIndex(row)?.data?.isGroup||api.getDisplayedRowAtIndex(row)?.data?.isAddRow||api.getDisplayedRowAtIndex(row)?.data?.isInvalid)row=nextCategoryRow(row,step,"budgeted");if(row>=0&&row<api.getDisplayedRowCount()){api.setFocusedCell(row,editable[position].getColId());revealMonth(editable[position].getColId());}}save();return;}if(["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();e.stopPropagation();navigateBudget(p.node.rowIndex,p.column.getColId(),e.key);return;}if(e.key==="Enter"){e.preventDefault();e.stopPropagation();save();}else if(e.key==="Escape"){e.preventDefault();e.stopPropagation();const unchanged=input.value.trim()!==""&&Number(input.value.replace(/[$,]/g,"").trim())===original/100;input.value=fmt(original);input.blur();if(unchanged&&history.state?.reserveTarget){window.MFPBudgetHome?.();return;}api.setFocusedCell(p.node.rowIndex,p.column.getColId());}});input.addEventListener("focus",()=>input.select());const calculatorOptions={allowNegative:true,averageSpending:async count=>{
 const history=spendingMonths(m,count),result=await db.loadBudgetWindow(history);
 if(run!==serial||!input.isConnected)throw Error("The budget cell is no longer open.");
 if(!result?._occ||result._occ.checkoutId!==budgetBaseline?.checkoutId)throw Error("The active budget changed. Reopen the calculator.");
 return {...averageSpending(result.monthMaps,p.data.item.id,count),from:history[0],to:history.at(-1)};
 }};input._mfpCalculatorOptions=calculatorOptions;
 const calc=btn("▦","Calculator",()=>window.TransactionEditor.openAmountCalculator(input,calculatorOptions));window.TransactionEditor.bindAmountCalculator(input,calculatorOptions);wrap.append(input,calc);return wrap;};}
 children.push(col);}
 cols.push({headerClass:"budget-month-"+monthTone(m)+" budget-month-boundary",headerName:new Date(m+"-01T12:00:00").toLocaleDateString("en-US",{month:"short",year:"numeric"}),headerGroupComponent:class{init(){this.e=document.createElement("div");this.e.style.cssText="display:flex;align-items:center;justify-content:center;width:100%;min-width:0;gap:2px;font-size:13px";const top=document.createElement("div");top.style.cssText="display:flex;align-items:center;justify-content:space-between;font-weight:700";const t=document.createElement("span");t.textContent=new Date(m+"-01T12:00:00").toLocaleDateString("en-US",{month:"long",year:"numeric"});const panel=document.createElement("div");panel.className="budget-month-panel budget-month-"+monthTone(m);panel.style.cssText+=";flex:1;min-width:0;overflow:hidden";t.style.cssText="font-size:13px;font-weight:700";top.style.justifyContent="center";top.append(t);panel.append(top);const prev=btn("‹","Previous month",()=>showHeaderMonth(m,-1)),next=btn("›","Next month",()=>showHeaderMonth(m,1));for(const arrow of [prev,next]){arrow.style.cssText="flex:0 0 27px;width:27px;min-width:27px;height:32px;display:flex;align-items:center;justify-content:center;font-size:27px;font-weight:700;line-height:1;padding:0;border:0;background:transparent;color:inherit;touch-action:manipulation;cursor:pointer;position:relative;z-index:3";arrow.onpointerdown=e=>e.stopPropagation();}this.e.style.position="relative";this.e.append(prev,panel,next);const copy=btn("»","Copy budget amounts to next month without replacing existing nonzero amounts",()=>copyNextMonth(m,copy));copy.style.cssText="position:absolute;right:0;bottom:0;z-index:5;min-width:27px;height:20px;font-size:18px;font-weight:700;line-height:18px;color:#173852;touch-action:manipulation";copy.tabIndex=0;copy.classList.add("budget-copy-forward");this.e.append(copy);const data=summaries?.get(m);for(const [label,value] of monthHeaderValues(data)){const row=document.createElement("div");row.style.cssText="display:flex;justify-content:space-between;gap:2px;line-height:14px;white-space:nowrap;font-size:12px;font-weight:400";const l=document.createElement("span"),v=document.createElement("span");l.textContent=label==="Projected Income"?"Proj. Income":label==="Projected Available"?"Proj. Available":label;l.title=label;l.style.cssText="flex:0 1 auto;min-width:0";v.textContent=value==null?"—":fmt(value);v.dataset.budgetMonth=m;v.dataset.budgetLabel=label;v.style.cssText="font-variant-numeric:tabular-nums;font-size:12px;font-weight:400;letter-spacing:-0.2px";if((label==="Available"||label==="Projected Available")){v.style.fontWeight="700";row.style.borderTop="1px solid #b8bec5";v.style.color=Number(value)<0?"#b91c1c":"#16703c";}else if(Number(value)<0)v.style.color="#b91c1c";if(label==="Projected Income"){v.style.cursor="pointer";v.style.textDecoration="underline";row.title="Show projected scheduled income";row.onclick=event=>{event.stopPropagation();const d=document.createElement("dialog");d.style.cssText="width:min(92vw,500px);max-height:80vh;overflow:auto;border:1px solid #91a8bd;border-radius:8px;padding:16px";const h=document.createElement("h3");h.textContent="Projected Income – "+m;d.append(h);const entries=summaries.get(m)?.projected_details||[];for(const entry of entries){const line=document.createElement("p");line.textContent=entry.date+" · "+entry.payee+" · "+fmt(entry.cents)+(entry.deferred?" (Income Next Month)":"");d.append(line);}if(!entries.length)d.append(document.createTextNode("No projected scheduled income."));const close=btn("Close","Close",()=>d.close());d.append(close);d.addEventListener("close",()=>d.remove(),{once:true});document.body.append(d);d.showModal();};}if(label==="Income"){v.style.cursor="pointer";v.style.textDecoration="underline";row.title="Show income transactions";row.onclick=event=>{event.stopPropagation();activityDialog(m,null,"Income",true);};}row.append(l,v);panel.append(row);}}getGui(){return this.e;}},children});}
 if(!window.agGrid?.createGrid){clearTimeout(loadingTimer);summary.hidden=false;summary.textContent="AG Grid could not load";return;}
 clearTimeout(loadingTimer);summary.hidden=true;
 grid._budgetKeyDown=e=>{
  if(["ArrowLeft","ArrowRight"].includes(e.key)&&!e.ctrlKey&&!e.shiftKey&&!e.altKey&&!e.metaKey&&!e.isComposing){
   const cell=e.target?.closest?.(".ag-cell[col-id]"),col=cell?.getAttribute("col-id"),move=budgetMonthArrow(months,col,e.key);
   if(move){
    const rowAttr=cell.closest(".ag-row")?.getAttribute("row-index"),rowIndex=rowAttr==null?api?.getFocusedCell()?.rowIndex:Number(rowAttr);
    if(Number.isInteger(rowIndex)){
     e.preventDefault();e.stopImmediatePropagation();
     if(run!==serial||monthNavigationBusy)return;
     // Flush an edited amount through its existing blur-save handler before reading the new month.
     if(e.target?.matches?.("input"))e.target.blur();
     navigateMonth(move.month,move.direction,false,{rowIndex,col});return;
    }
   }
  }
  if(e.key==="Enter"&&!e.ctrlKey&&!e.shiftKey&&!e.altKey&&!e.metaKey&&!e.isComposing){const f=api?.getFocusedCell(),cell=e.target?.closest?.(".ag-cell");if(cell?.getAttribute("col-id")==="category"&&f?.column.getColId()==="category"){const d=api.getDisplayedRowAtIndex(f.rowIndex)?.data;e.preventDefault();e.stopImmediatePropagation();if(!e.repeat&&d){if(d.isInvalid)window.MFPShowInvalidCategories();else if(d.isAddRow)action("addGroup",{});else if(!d.isHiddenRoot)action(d.isGroup?"editGroup":"editCategory",d.isGroup?d.group:d.item);}return;}}
  const operator=window.TransactionEditor.amountOperator(e);
  if(operator){
   const cell=e.target?.closest?.(".ag-cell");
   if(cell){
    const input=cell.querySelector("input");
    if(input&&!input.disabled&&!input.readOnly){
     if(e.target===input)return; // The input's own capture listener opens the calculator.
     e.preventDefault();e.stopImmediatePropagation();
     if(!e.repeat)window.TransactionEditor.openAmountCalculator(input,{...input._mfpCalculatorOptions,allowNegative:true,initialOperator:operator});
     return;
    }
    const f=api?.getFocusedCell(),data=f&&api.getDisplayedRowAtIndex(f.rowIndex)?.data;
    const keypad=window.MFPTreeKey(e);
    if(keypad!==null&&data?.group){
     e.preventDefault();e.stopImmediatePropagation();
     const id=String(data.group.id),expand=keypad;
     if(!e.repeat&&collapsed.has(id)===expand){
      const groupRow=rows.findIndex(r=>r.id==="group:"+id);
      pendingMonthFocus={id:"group:"+id,index:groupRow>=0?groupRow:f.rowIndex,col:"category",restoreDOMFocus:true};
      toggleGroup(id,expand);
     }
     return;
    }
   }
  }
  if(e.ctrlKey!==e.shiftKey&&!e.altKey&&!e.metaKey&&["ArrowUp","ArrowDown"].includes(e.key)){
   const focused=api?.getFocusedCell(),data=focused&&api.getDisplayedRowAtIndex(focused.rowIndex)?.data;
   if(data?.group){e.preventDefault();e.stopImmediatePropagation();if(e.ctrlKey){pendingMonthFocus={id:data.id,index:focused.rowIndex,col:focused.column.getColId(),restoreDOMFocus:true};toggleGroup(data.group.id,e.key==="ArrowDown");}else reorder(data,e.key==="ArrowUp"?-1:1);}return;
  }
  if(e.ctrlKey&&e.shiftKey&&!e.altKey&&!e.metaKey&&["ArrowLeft","ArrowRight"].includes(e.key)){
   e.preventDefault();e.stopImmediatePropagation();
   const f=api?.getFocusedCell(),col=f?.column.getColId()||"category",match=/^(\d{4}-\d{2}):/.exec(col),direction=e.key==="ArrowLeft"?-1:1;
   navigateMonth(match?.[1]|| (months.includes(visibleMonth)?visibleMonth:currentMonth),direction,false);
  }
 };
 if(!reuse)grid.addEventListener("keydown",e=>grid._budgetKeyDown?.(e),true);
 grid._budgetCellFocused=p=>{if(p.rowIndex==null||!p.column)return;const colId=p.column.getColId();if(colId!=="category"&&!budgetReturnView)revealMonth(colId);if(colId!=="category"&&!colId.endsWith(":budgeted"))return;requestAnimationFrame(()=>{const cell=grid.querySelector(`.ag-row[row-index="${p.rowIndex}"] .ag-cell[col-id="${colId}"]`);const input=cell?.querySelector("input");if(input&&document.activeElement!==input)input.focus({preventScroll:true});});};
 grid._budgetCellKeyDown=p=>{const e=p.event;if(e.key==="Enter"&&p.data?.isInvalid&&p.column.getColId().endsWith(":activity")){e.preventDefault();e.stopPropagation();window.MFPShowInvalidCategories(p.column.getColId().slice(0,7));return;}if(p.column.getColId()==="category"){if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();e.stopPropagation();navigateBudget(p.node.rowIndex,"category",e.key);return;}if(e.key==="Enter"&&p.data){e.preventDefault();if(p.data.isInvalid)window.MFPShowInvalidCategories();else if(p.data.isAddRow)action("addGroup",{});else if(!p.data.isHiddenRoot)action(p.data.isGroup?"editGroup":"editCategory",p.data.isGroup?p.data.group:p.data.item);}if(e.key==="Insert"&&p.data?.group&&!p.data.inHidden&&!hiddenGroup(p.data.group)){e.preventDefault();action("addCategory",{groupId:p.data.group.id});}}else if(e.key==="Enter"&&p.column.getColId().endsWith(":budgeted")){p.event.target.closest(".ag-cell")?.querySelector("input")?.focus();}};
 grid._budgetGridSizeChanged=p=>{const w=host.clientWidth;if(!w||w===layoutWidth)return;const wasPortrait=layoutWidth<600;layoutWidth=w;const next=budgetWidths(w);if(!wasPortrait&&!next.portrait)return;const widths=[{key:"category",newWidth:next.categoryWidth},...months.flatMap(m=>["budgeted","activity","ending"].map(f=>({key:m+":"+f,newWidth:f==="budgeted"?next.budgetedWidth:next.amountWidth})))];p.api.setColumnWidths(widths,true);const m=visibleMonth;requestAnimationFrame(()=>{if(run===serial&&grid.isConnected)scrollMonth(m);});};
 if(reuse){api.setGridOption("groupHeaderHeight",includeProjected?116:100);api.setGridOption("columnDefs",cols);api.setGridOption("rowData",rows);api.refreshCells({columns:["category"],force:true});if(restoreReturnView(api)){pendingMonthFocus=null;pendingHeaderMonth=null;return;}if(pendingMonthFocus){const f=pendingMonthFocus;pendingMonthFocus=null;pendingHeaderMonth=null;requestAnimationFrame(()=>{if(run!==serial)return;if(f.scrollOnly){api.clearFocusedCell?.();scrollMonth(f.viewMonth);}else focusTarget(f,f.viewMonth);});}else if(pendingHeaderMonth){const month=pendingHeaderMonth;pendingHeaderMonth=null;requestAnimationFrame(()=>focusTarget(monthTarget(month),month));}else if(months.includes(visibleMonth)){const m=visibleMonth;requestAnimationFrame(()=>{if(run===serial)scrollMonth(m);});}return;}
 api=window.MFPGridResize.createGrid(grid,{rowData:rows,columnDefs:cols,defaultColDef:{resizable:true,sortable:false,suppressMovable:false},headerHeight:24,groupHeaderHeight:includeProjected?116:100,rowHeight:27,getRowClass:p=>p.data?.isGroup?"budget-group-row":"",animateRows:false,getRowId:p=>p.data.id,onGridSizeChanged:p=>grid._budgetGridSizeChanged?.(p),onCellFocused:p=>grid._budgetCellFocused?.(p),onFirstDataRendered:p=>{if(pendingActivity){const saved=pendingActivity;pendingActivity=null;requestAnimationFrame(()=>{if(run===serial&&grid.isConnected)activityRestorer?.(saved);});}if(!restoreReturnView(p.api)&&rows.length){p.api.ensureIndexVisible(0);p.api.setFocusedCell(0,"category");const m=months.includes(visibleMonth)?visibleMonth:months[0];requestAnimationFrame(()=>{if(run===serial)scrollMonth(m);});}},suppressRowClickSelection:true,onCellKeyDown:p=>grid._budgetCellKeyDown?.(p)});
 }catch(e){clearTimeout(loadingTimer);summary.hidden=false;summary.textContent="Budget screen error: "+e.message;console.error(e);}
};
})();
