document.getElementById("appBuild").textContent="JS 626";
// Shared unsaved-change decision for editors that offer Save and Abandon.
window.MFPAbandonSave=function({onAbandon,onSave,message="You have unsaved changes."}){if(document.querySelector("dialog.mfp-abandon-save[open]"))return;const d=document.createElement("dialog");d.className="mfp-abandon-save";d.setAttribute("aria-label","Unsaved Changes");d.style.cssText="box-sizing:border-box;width:min(92vw,360px);max-height:90dvh;padding:16px;border:0;border-radius:8px;background:#fff;color:#173852;box-shadow:0 6px 25px #0005";const p=document.createElement("p");p.textContent=message;p.style.margin="0 0 16px";const actions=document.createElement("div");actions.className="editor-actions";actions.style.cssText="display:flex;justify-content:flex-end;gap:8px";const make=(label,cls,fn)=>{const b=document.createElement("button");b.type="button";b.className=cls;b.textContent=label;b.style.cssText="flex:0 0 auto;width:auto;min-width:0;margin:0";b.onclick=()=>{d.close();d.remove();fn?.();};return b;};const abandon=make("Abandon","editor-secondary",onAbandon),save=make("Save","editor-primary",onSave);actions.append(abandon,save);d.append(p,actions);d.addEventListener("cancel",e=>{e.preventDefault();e.stopPropagation();d.close();});d.addEventListener("close",()=>d.remove(),{once:true});d.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();e.stopPropagation();save.click();}});document.body.append(d);d.showModal();save.focus({preventScroll:true});};
function matchesBankStatus(t,status){const reconciled=t.reconciled===true||t.reconciliation_id!=null;const cleared=t.cleared===true||reconciled;return status==="cleared-or-reconciled"?cleared:status==="uncleared"?!cleared:status==="cleared"?cleared&&!reconciled:status==="reconciled"?reconciled:false;}
function statusFilterLabel(status){return ({"invalid":"Invalid category","cleared-or-reconciled":"Cleared or reconciled","uncleared":"Uncleared","cleared":"Cleared","reconciled":"Reconciled"})[status]||status;}

const accountOrderKey="mfp-account-display-order-v1";
// Use the same account ordering for registers, transaction editing and import mapping.
function orderedAccounts(onBudget,accounts=sampleAccounts){return accounts.filter(a=>Boolean(a.onBudget??a.on_budget)===onBudget);}
function accountDisplayGroups(accounts=sampleAccounts){return [["On-Budget Accounts",orderedAccounts(true,accounts).filter(a=>!a.closed)],["Off-Budget Accounts",orderedAccounts(false,accounts).filter(a=>!a.closed)],["Closed Accounts",accounts.filter(a=>a.closed)]];}
function accountsInDisplayOrder(accounts=sampleAccounts){return accountDisplayGroups(accounts).flatMap(([,items])=>items);}
window.MFPAccountsInDisplayOrder=accountsInDisplayOrder;
const pendingAccountOrders=[];let accountOrderError=null;
function applyAccountOrder(accounts,ids){const wanted=new Set(ids.map(String)),positions=accounts.map((a,i)=>wanted.has(String(a.id))?i:-1).filter(i=>i>=0),byId=new Map(accounts.map(a=>[String(a.id),a]));if(positions.length!==ids.length||ids.some(id=>!byId.has(String(id))))return false;positions.forEach((pos,i)=>accounts[pos]=byId.get(String(ids[i])));return true;}
function saveAccountOrder(names){
 const ids=names.map(name=>sampleAccounts.find(a=>a.name===name)?.id);if(ids.some(x=>x==null))return;
 const before=sampleAccounts.filter(a=>ids.some(id=>String(id)===String(a.id))).map(a=>String(a.id));
 if(before.every((id,i)=>id===String(ids[i])))return;
 if(!applyAccountOrder(sampleAccounts,ids))return;
 const pending={ids};pendingAccountOrders.push(pending);
 // The worker serializes each reorder, so repeated arrow presses are separate undo entries.
 window.MFPInstalledDatabase.saveAccountOrder(ids).then(result=>{if(result?.revision)for(const a of sampleAccounts)a._occ={revision:result.revision};}).catch(e=>{accountOrderError=e.message;}).finally(()=>{
  const index=pendingAccountOrders.indexOf(pending);if(index>=0)pendingAccountOrders.splice(index,1);
  if(!pendingAccountOrders.length&&accountOrderError){const message=accountOrderError;accountOrderError=null;alert("Could not save account order: "+message);loadInstalledRecords();}
 });
}
function preserveRenamedAccountOrder(){}

let liveGrids=[];
let refreshGridState=new Map(),gridFocusSerial=0;
function destroyGrids(preserve=true){if(!preserve)refreshGridState.clear();else for(const g of liveGrids){const state=g.capture?.();if(state)refreshGridState.set(state.key,state);}const count=liveGrids.length;for(const g of liveGrids)g.destroy();liveGrids=[];if(count)window.MFPMemoryDiagnostics?.record("grid cleanup",{count});}

function gridButton(title,fn){const b=document.createElement("button");b.type="button";b.textContent=title;if(title==="Columns"||title==="Edit"){b.classList.add("grid-icon-button");b.title=title;b.setAttribute("aria-label",title);b.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(title==="Columns"?'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>':'<path d="M12 20H4v-8M15 5l4 4M8 16l1-4L19 2l4 4-10 10-5 1z"/>')+'</svg>';}b.onclick=fn;return b;}
// Fit transaction grids to the actual scrollable main pane, not a fraction of the screen.
let activeTransactionFit=null;
function installTransactionFit(host,toolbar,restoreOuterScroll){
 const main=document.querySelector("main"),detail=document.getElementById("detail");
 if(!main||!detail)return ()=>{};
 activeTransactionFit?.dispose();
 let frame=0,disposed=false,anchor=null,first=true;
 host.style.marginBottom="0";
 const fit=(align=false)=>{
  if(disposed||!host.isConnected||detail.hidden||!toolbar.getClientRects().length)return;
  const mr=main.getBoundingClientRect(),tr=toolbar.getBoundingClientRect(),hr=host.getBoundingClientRect(),style=getComputedStyle(main);
  if(main.clientHeight<=0||hr.width<=0)return;
  const topPad=parseFloat(style.paddingTop)||0,bottomPad=parseFloat(style.paddingBottom)||0;
  // Preserve deliberate outer scrolling to notes, filters or bulk-selection controls.
  const wasAligned=anchor!==null&&Math.abs(main.scrollTop-anchor)<=2;
  const height=Math.max(140,Math.floor(main.clientHeight-topPad-bottomPad-(hr.top-tr.top)));
  anchor=Math.max(0,Math.round(main.scrollTop+tr.top-mr.top-topPad-main.clientTop));
  if(host.style.height!==height+"px")host.style.height=height+"px";
  if(align||(!first&&wasAligned))main.scrollTop=Math.min(anchor,Math.max(0,main.scrollHeight-main.clientHeight));
  first=false;
 };
 const schedule=()=>{if(disposed||frame)return;frame=requestAnimationFrame(()=>{frame=0;if(!host.isConnected){dispose();return;}fit(false);});};
 const observer=typeof ResizeObserver==="function"?new ResizeObserver(schedule):null;
 const dispose=()=>{if(disposed)return;disposed=true;observer?.disconnect();window.removeEventListener("resize",schedule);if(frame)cancelAnimationFrame(frame);if(activeTransactionFit?.host===host)activeTransactionFit=null;delete host._fitPage;};
 activeTransactionFit={host,dispose};
 host._fitPage=fit;
 observer?.observe(main);observer?.observe(toolbar);
 if(host.parentElement?.previousElementSibling)observer?.observe(host.parentElement.previousElementSibling);
 window.addEventListener("resize",schedule);
 fit(!restoreOuterScroll);
 return dispose;
}
function makeGrid(parent,key,data,columns,sorter,searchButton,sortSelect,sqliteConfig=null,accountVariant="",editFocus=null){
 const toolbar=addText(parent,"div","grid-toolbar","");if(searchButton){toolbar.classList.add("transaction-grid-toolbar");toolbar.append(searchButton);const add=document.createElement("button");add.type="button";add.className="filter-toggle grid-add-button";add.title="Add Transaction";add.setAttribute("aria-label",add.title);add.innerHTML='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';add.onclick=()=>editTransaction(null,key==="register"?activeAccount?.name:null);if(sortSelect)toolbar.append(sortSelect);toolbar.append(add);const searchPanel=parent.closest("#accountContent")?.querySelector(".register-filter-panel");if(searchPanel){toolbar.after(searchPanel);searchPanel.setAttribute("role","dialog");searchPanel.setAttribute("aria-modal","false");requestAnimationFrame(positionSearchPopup);}}
 if(key==="accounts"){const heading=parent.querySelector("h3");if(heading){const header=document.createElement("div");header.className="account-grid-header";heading.before(header);header.append(heading,toolbar);}}
 const dialog=document.createElement("dialog");dialog.className="grid-columns-dialog";parent.append(dialog);
 const storageKey="financial-ag-grid-v3-"+key+(accountVariant?"-"+accountVariant:"")+(key==="accounts"?"":"-compact");let saved=null;
 const accountLayoutKey=key==="accounts"?storageKey+"-"+(accountVariant||parent.dataset.accountGroup||"active")+"-layout":null;
 if(accountLayoutKey){try{const raw=JSON.parse(localStorage.getItem(accountLayoutKey)||"null");if(Array.isArray(raw))saved=raw.filter(c=>c&&typeof c.colId==="string"&&Number.isFinite(c.width)&&c.width>0);}catch{}}
 let ready=false,resetting=false;

 const host=addText(parent,"div","financial-grid ag-theme-quartz","");
 host.style.height=key==="accounts"?Math.min(340,85+data.length*45)+"px":"min(55vh, calc(100dvh - 170px))";
 let api=null,cancelled=false,sqlTotal=null,editFocusDone=false,editViewportPlaced=false,editRenderRetries=0,disposeFit=()=>{};
 function restoreEditorRow(){
  if(!editFocus||editFocusDone||cancelled||!host.isConnected||!api||sqlTotal===null)return;
  if(document.querySelector(".editor-overlay")){requestAnimationFrame(restoreEditorRow);return;}
  const viewport=host.querySelector(".ag-body-viewport"),main=document.querySelector("main");
  if(!viewport){if(++editRenderRetries<60)requestAnimationFrame(restoreEditorRow);return;}
  const restorePage=()=>{if(main&&Number.isFinite(editFocus.mainScrollTop))main.scrollTop=editFocus.mainScrollTop;if(Number.isFinite(editFocus.windowScrollY))window.scrollTo(0,editFocus.windowScrollY);};
  if(sqlTotal===0){editFocusDone=true;api.clearFocusedCell();toolbar.querySelector(".grid-add-button")?.focus({preventScroll:true});restorePage();host._refreshPosition?.();return;}
  const rowHeight=key==="all-transactions"?88:64;
  const desiredTop=Number.isFinite(editFocus.scrollTop)?Math.max(0,editFocus.scrollTop):Math.max(0,editFocus.rowIndex)*rowHeight;
  const topIndex=Math.min(sqlTotal-1,Math.floor(desiredTop/rowHeight));
  const restoreViewport=()=>{viewport.scrollTop=Math.min(desiredTop,Math.max(0,viewport.scrollHeight-viewport.clientHeight));restorePage();};
  // Position by the original FIRST row, never by the edited row.
  // Wait for the real SQL total before scrolling past the initial placeholder block.
  if(!editViewportPlaced){editViewportPlaced=true;api.ensureIndexVisible(topIndex,"top");restoreViewport();}
  else restoreViewport();
  const index=Math.max(0,Math.min(editFocus.rowIndex,sqlTotal-1));
  const column=api.getAllDisplayedColumns().find(c=>c.getColId()===editFocus.column)||api.getAllDisplayedColumns()[0];
  if(!column)return;
  if(!api.getDisplayedRowAtIndex(index)?.data)return; // next SQL block callback retries
  if(!host.querySelector('.ag-row[row-index="'+index+'"]')&&editRenderRetries++<30){requestAnimationFrame(restoreEditorRow);return;}
  editFocusDone=true;api.setFocusedCell(index,column);
  // DOM focus can itself scroll a cell into view; undo that without moving the selected row.
  restoreViewport();host._refreshPosition?.();
  requestAnimationFrame(()=>{if(!cancelled&&host.isConnected&&host.contains(document.activeElement)&&api.getFocusedCell()?.rowIndex===index){restoreViewport();host._refreshPosition?.();}});
 }
 const expandedNotes=new Set();
 const stateKey=key==="accounts"?key+":"+(accountVariant||parent.dataset.accountGroup||parent.querySelector("h3")?.textContent||"active"):key==="register"?key+":"+(activeAccount?.id??activeAccount?.name):key;
 const restoreState=refreshGridState.get(stateKey);refreshGridState.delete(stateKey);
 let focusSerial=0;
 host.addEventListener("focusin",()=>{focusSerial=++gridFocusSerial;});
 liveGrids.push({capture:()=>{if(!api)return null;const cell=api.getFocusedCell(),row=cell&&api.getDisplayedRowAtIndex(cell.rowIndex)?.data;return {key:stateKey,id:row?.id??row?.name,index:cell?.rowIndex,column:cell?.column?.getColId(),top:host.querySelector(".ag-body-viewport")?.scrollTop||0,left:host.querySelector(".ag-center-cols-viewport")?.scrollLeft||0,pageY:document.getElementById('transactionContext')?.hidden===false?document.querySelector('main').scrollTop:window.scrollY,focused:!!cell&&focusSerial===gridFocusSerial&&focusSerial>0&&(host.contains(document.activeElement)||document.activeElement===document.body||!!document.activeElement?.closest(".editor-overlay,dialog")),serial:focusSerial};},destroy:()=>{cancelled=true;disposeFit();if(api)api.destroy();dialog.remove();}});
 requestAnimationFrame(()=>{
 if(cancelled||!host.isConnected)return;
 try{
 if(!window.agGrid||typeof window.agGrid.createGrid!=="function")throw new Error("AG Grid library did not load");
 const defs=columns.filter(c=>!c.locked||key==="accounts"||c.field==="selected"||c.field==="edit"||c.field==="schedule").map(c=>({field:c.field,headerName:c.locked?"":c.title,hide:!!c.hide,flex:key!=="accounts"&&!c.locked?1:undefined,width:c.width,minWidth:c.locked?c.width:40,cellStyle:{textAlign:c.hozAlign==="right"?"right":"left"},headerClass:c.hozAlign==="right"?"financial-right-header":"financial-left-header",maxWidth:c.locked?c.width:undefined,resizable:!c.locked,sortable:key==="accounts"&&c.field==="lastReconciled",lockPosition:c.locked?"left":undefined,suppressMovable:!!c.locked,lockVisible:!!c.locked,suppressSizeToFit:!!c.locked,suppressAutoSize:!!c.locked,sort:sorter?.column===c.field?sorter.dir:undefined,rowDrag:key==="accounts"&&!accountVariant&&c.field==="order",cellRenderer:key==="accounts"&&c.field==="reconcile"?p=>{const a=sampleAccounts.find(a=>String(a.id)===String(p.data?.id));return a&&!a.closed?reconciliationButton(a):"";}:key==="accounts"&&c.field==="edit"?p=>{const b=gridButton("Edit",()=>{const account=sampleAccounts.find(a=>a.name===p.data.name);if(account)editAccountSetup(account,"Accounts",{host,rowIndex:p.node.rowIndex});});b.addEventListener("click",e=>e.stopPropagation());return b;}:c.field==="edit"?p=>{if(!p.data)return "";const b=c.formatter({getRow:()=>({getData:()=>p.data})});b.onclick=()=>editTransaction({id:p.data.id},null,{rowIndex:p.node.rowIndex,column:"edit"});b.addEventListener("click",e=>e.stopPropagation());return b;}:c.field==="schedule"?p=>{if(!p.data)return "";const memor=gridButton("Memorize",()=>window.MFPScheduled.memorize(p.data.id));memor.className="grid-icon-button mfp-schedule-icon";memor.title="Memorize as scheduled transaction";memor.setAttribute("aria-label",memor.title);memor.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 2v6m10-6v6M3 10h18m-9 3v6m-3-3h6"/></svg>';memor.tabIndex=-1;memor.addEventListener("click",e=>e.stopPropagation());return memor;}:c.field==="selected"?p=>{if(!p.data)return "";const input=c.formatter({getRow:()=>({getData:()=>p.data})});input.addEventListener("click",e=>e.stopPropagation());return input;}:c.multiline?p=>{if(!p.data)return "";const box=document.createElement("div");box.className="compact-transaction-cell";if(c.field==="payee"&&key!=="accounts"){box.classList.add("transaction-combined");const details=document.createElement("div");details.className="transaction-combined-details";const amounts=document.createElement("div");amounts.className="transaction-combined-amounts";for(const [value,cls,flag] of c.multiline(p.data)){if(!value)continue;const line=document.createElement("div");line.className=cls;if(flag&&flag.kind!=="reconcile"){const mark=document.createElement("span");mark.className="tx-status-icon "+(flag.ok?"tx-status-ok":"tx-status-pending");mark.textContent=flag.ok?"✓":"○";mark.title=flag.label;mark.setAttribute("aria-label",flag.label);line.append(mark);}if(p.data.transferId&&cls.startsWith("tx-secondary")&&value.includes("Transfer : ")){const b=document.createElement("button");b.type="button";b.title="Go to linked transfer";b.setAttribute("aria-label",b.title);b.style.cssText="border:0;background:transparent;padding:0 4px 0 0;color:#2563eb;font-size:14px;line-height:1;box-shadow:none";b.textContent="⇄";b.onclick=e=>{e.stopPropagation();jumpToTransfer(p.data.transferId);};line.append(b);}line.append(document.createTextNode(value));if(flag?.kind==="reconcile"&&String(p.data.notes||"").trim()){const noteButton=document.createElement("button");noteButton.type="button";noteButton.title="Show transaction notes";noteButton.setAttribute("aria-label","Show transaction notes");noteButton.setAttribute("aria-expanded",String(expandedNotes.has(String(p.data.id))));noteButton.innerHTML='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h6"/></svg>';noteButton.style.cssText="display:inline-flex;vertical-align:middle;margin-left:5px;padding:1px;border:0;background:transparent;color:inherit;cursor:pointer";noteButton.onpointerdown=e=>e.stopPropagation();noteButton.onclick=e=>{e.preventDefault();e.stopPropagation();
 const dialog=document.createElement("dialog");
 dialog.style.cssText="width:min(92vw,520px);max-height:80dvh;box-sizing:border-box;border:1px solid #173852;border-radius:12px;padding:18px;color:#173852;background:white;box-shadow:0 12px 36px #0004";
 const title=document.createElement("h3");title.textContent="Transaction note";title.style.cssText="margin:0 0 12px";
 const content=document.createElement("div");content.textContent=String(p.data.notes||"");content.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;max-height:55dvh;overflow-y:auto;line-height:1.5;margin-bottom:16px";
 const close=document.createElement("button");close.type="button";close.textContent="Close";close.style.cssText="display:block;margin-left:auto;min-height:44px;padding:9px 22px;border:0;border-radius:8px;background:#173852;color:white;font-weight:600";
 close.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();
 dialog.append(title,content,close);document.body.append(dialog);dialog.showModal();close.focus();
 };line.append(noteButton);}details.append(line);}if(expandedNotes.has(String(p.data.id))&&String(p.data.notes||"").trim()){const noteBox=document.createElement("div");noteBox.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;line-height:1.35;padding:5px 0";const rule=document.createElement("hr");rule.style.cssText="border:0;border-top:1px solid #aab3bf;margin:5px 0";noteBox.append(rule,document.createTextNode(p.data.notes));details.append(noteBox);}if(p.data.splitLines?.length){for(const split of p.data.splitLines){const line=document.createElement("div");line.className="tx-secondary";line.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:8px";const label=document.createElement("span");label.style.cssText="min-width:0;overflow-wrap:anywhere";if(split.counterpartId){const b=document.createElement("button");b.type="button";b.title="Go to linked transfer";b.setAttribute("aria-label",b.title);b.style.cssText="border:0;background:transparent;padding:0 4px 0 0;color:#2563eb;font-size:14px;box-shadow:none";b.textContent="⇄";b.onclick=e=>{e.stopPropagation();jumpToTransfer(split.counterpartId);};label.append(b);}label.append(document.createTextNode(split.label));const value=document.createElement("span");value.style.cssText="white-space:nowrap;font-variant-numeric:tabular-nums";value.textContent=money(split.amount);line.append(label,value);details.append(line);}}for(const [value,cls] of [[money(p.data.amount),"tx-primary"],[key==="all-transactions"?"Account: "+(p.data.account||"Unknown"):"","tx-secondary"],[p.data.balance===undefined?"":"Balance","tx-secondary"],[p.data.balance===undefined?"":money(p.data.balance),"tx-secondary"]]){if(!value)continue;const line=document.createElement("div");line.className=cls;line.textContent=value;amounts.append(line);}const reconciliation=document.createElement("span");reconciliation.className="tx-reconciliation "+(p.data.cleared?"tx-status-ok":"tx-status-pending");reconciliation.textContent=p.data.cleared?"✓":"";if(p.data.reconciled)reconciliation.classList.add("tx-reconciled");reconciliation.title=p.data.reconciled?"Reconciled":p.data.cleared?"Cleared by bank":"Not cleared by bank";reconciliation.setAttribute("aria-label",reconciliation.title);box.append(reconciliation,details,amounts);return box;}for(const [value,cls] of c.multiline(p.data)){if(value===undefined||value===null||value==="")continue;const line=document.createElement("div");line.className=cls;line.textContent=value;box.append(line);}return box;}:undefined,valueFormatter:key==="accounts"&&c.field==="balance"?p=>money(p.value):undefined}));

 window.MFPMemoryDiagnostics?.record("grid creation",{rows:data.length,kind:key});api=window.MFPGridResize.createGrid(host,{theme:"legacy",suppressDragLeaveHidesColumns:true,autoSizePadding:2,suppressColumnVirtualisation:true,columnDefs:defs,...(key==="accounts"?{rowData:data}:{rowModelType:"infinite",cacheBlockSize:100,maxBlocksInCache:3,maxConcurrentDatasourceRequests:1,infiniteInitialRowCount:sqliteConfig?.direct?100:Math.max(1,data.length),getRowId:p=>String(p.data.id),datasource:{getRows:p=>{if(cancelled)return;const fallback=()=>{if(cancelled)return;const rows=data.slice(p.startRow,p.endRow);p.successCallback(rows,data.length);window.MFPMemoryDiagnostics?.record("grid block",{kind:key,offset:p.startRow,rows:rows.length,total:data.length,source:"memory"});};if(sqliteConfig?.direct){window.MFPInstalledDatabase.queryGridBlock({...sqliteConfig,offset:p.startRow,limit:p.endRow-p.startRow}).then(result=>{if(cancelled)return;const rows=result.rows.map(t=>sqlGridRow(t,key));sqlTotal=result.total;p.successCallback(rows,result.total);requestAnimationFrame(restoreEditorRow);requestAnimationFrame(()=>{host._refreshPosition?.();requestAnimationFrame(()=>host._refreshPosition?.());});}).catch(e=>{console.error("SQLite block failed",e);p.failCallback?.();});return;}if(!sqliteConfig){fallback();return;}window.MFPInstalledDatabase.queryTransactionBlock({accountId:sqliteConfig.accountId,sort:sqliteConfig.sort,offset:p.startRow,limit:p.endRow-p.startRow}).then(result=>{if(cancelled)return;if(result.total!==data.length||result.rows.some(r=>!sqliteConfig.rowById.has(String(r.id)))){fallback();return;}const rows=result.rows.map(r=>sqliteConfig.rowById.get(String(r.id)));p.successCallback(rows,result.total);window.MFPMemoryDiagnostics?.record("grid block",{kind:key,offset:p.startRow,rows:rows.length,total:result.total,source:"SQLite"});}).catch(error=>{window.MFPMemoryDiagnostics?.record("SQLite grid fallback",{error:String(error)});fallback();});}}}),getRowStyle:p=>p.data?.id===transferHighlight?{backgroundColor:"#fff0a8"}:undefined,pagination:false,rowDragManaged:key==="accounts"&&!accountVariant,suppressMoveWhenRowDragging:false,animateRows:key==="accounts",onRowDragEnd:e=>{if(key!=="accounts"||accountVariant||!e.overNode||e.api.getColumnState().some(c=>c.sort))return;const names=[];e.api.forEachNodeAfterFilterAndSort(n=>{if(n.data?.name)names.push(n.data.name);});if(names.length)saveAccountOrder(names);},rowHeight:key==="accounts"?44:key==="all-transactions"?88:64,getRowHeight:p=>key==="accounts"?44:key==="all-transactions"?88:64,headerHeight:key==="accounts"?40:0,suppressHeaderFocus:key!=="accounts",onRowClicked:e=>{if(!e.data||e.event?.target?.closest?.("button,input,select,textarea,a,.ag-row-drag"))return;if(key==="accounts"){const account=sampleAccounts.find(a=>a.name===e.data.name);if(account)showRegister(account);}else if(e.data.id!=null)editTransaction(e.data,null,{rowIndex:e.rowIndex,column:e.api.getFocusedCell()?.column?.getColId()||"payee"});},defaultColDef:{sortable:key!=="accounts",resizable:false,suppressKeyboardEvent:p=>{const e=p.event;if(key==="accounts"&&p.column.getColId()==="order"&&e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();if(p.api.getColumnState().some(c=>c.sort))return true;const rows=[];p.api.forEachNodeAfterFilterAndSort(n=>rows.push(n.data));const i=rows.findIndex(a=>a.name===p.data?.name),j=i+(e.key==="ArrowUp"?-1:1);if(i>=0&&j>=0&&j<rows.length){[rows[i],rows[j]]=[rows[j],rows[i]];p.api.setGridOption("rowData",rows);p.api.ensureIndexVisible(j);p.api.setFocusedCell(j,"order");saveAccountOrder(rows.map(a=>a.name));}return true;}if(key!=="accounts"&&p.column.getColId()==="edit"&&e.shiftKey&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&e.key==="Enter"&&p.data){e.preventDefault();if(!e.repeat)window.MFPScheduled.memorize(p.data.id);return true;}if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.isComposing)return false;if(key!=="accounts"&&["Delete","Del"].includes(e.key)&&p.data?.id){e.preventDefault();if(!e.repeat&&confirm("Delete this transaction? You can undo the deletion.")){Promise.resolve(window.MFPRealData?window.MFPInstalledDatabase.deleteSelectedTransactions([p.data.id],p.data._occ):(sampleTransactions.splice(sampleTransactions.findIndex(t=>t.id===p.data.id),1),renderRegister())).catch(err=>alert("Delete failed: "+err.message));}return true;}if(e.key!=="Enter"&&e.key!==" ")return false;if(key!=="accounts"&&p.column.getColId()==="schedule"&&p.data?.id!=null){e.preventDefault();if(!e.repeat)window.MFPScheduled.memorize(p.data.id);return true;}const cell=e.target.closest?.(".ag-cell");if(!cell)return false;const control=e.target.closest?.("button:not(:disabled),input[type=checkbox]:not(:disabled)")||cell.querySelector("button:not(:disabled),input[type=checkbox]:not(:disabled)");if(control&&(!(key!=="accounts"&&e.key==="Enter"&&p.column.getColId()!=="selected")||e.target.closest?.("button"))){e.preventDefault();if(!e.repeat)control.click();return true;}if((e.key==="Enter"||e.key===" ")&&key==="accounts"&&p.data&&(e.key==="Enter"||p.column.getColId()!=="order")){e.preventDefault();const account=sampleAccounts.find(a=>a.name===p.data.name);if(account&&!e.repeat)showRegister(account);return true;}if(e.key==="Enter"&&key!=="accounts"&&p.data&&p.column.getColId()!=="selected"){e.preventDefault();if(!e.repeat)editTransaction(p.data,null,{rowIndex:p.node.rowIndex,column:p.column.getColId()});return true;}return false;}},onFirstDataRendered:e=>{if(saved)e.api.applyColumnState({state:[...e.api.getColumnState().filter(c=>columns.some(d=>d.locked&&d.field===c.colId)),...saved.filter(c=>!columns.some(d=>d.locked&&d.field===c.colId)).map(c=>key==="accounts"&&c.colId!=="lastReconciled"?{...c,sort:null,sortIndex:null}:c)],applyOrder:true});if(key==="accounts"){const flexible=columns.filter(c=>!c.locked&&!saved?.some(s=>s.colId===c.field)).map(c=>c.field);if(flexible.length)e.api.autoSizeColumns(flexible,true);}ready=true;if(key==="register"&&transferHighlight&&!editFocus){const targetIndex=sqliteConfig?.direct&&transferHighlightIndex!=null?transferHighlightIndex:data.findIndex(n=>String(n.id)===String(transferHighlight));if(targetIndex>=0)requestAnimationFrame(()=>{if(cancelled||!host.isConnected)return;api.ensureIndexVisible(targetIndex,"middle");const first=api.getAllDisplayedColumns()[0];if(first)api.setFocusedCell(targetIndex,first);requestAnimationFrame(()=>host._refreshPosition?.());});}},onColumnResized:e=>{if(e.finished)save();},onColumnMoved:e=>{if(e.finished)save();},onColumnVisible:save,onSortChanged:save});
 if(!api)throw new Error("createGrid returned no API");
 host._gridApi=api;host.dataset.gridStateKey=stateKey;host._restoreSqlFocus=focus=>{const restore=()=>{if(cancelled||!host.isConnected)return;const count=api.getDisplayedRowCount(),index=Math.min(Math.max(0,focus.rowIndex),count-1);if(count){api.ensureIndexVisible(index);api.setFocusedCell(index,focus.column);host._refreshPosition?.();}else requestAnimationFrame(restore);};requestAnimationFrame(restore);};host._restoreSearchFocus=()=>{const cell=api.getFocusedCell();if(cell&&cell.rowIndex<api.getDisplayedRowCount())api.setFocusedCell(cell.rowIndex,cell.column);else host._focusVisibleRow?.();};
 if(restoreState&&!editFocus){requestAnimationFrame(()=>{if(cancelled||!host.isConnected)return;const viewport=host.querySelector(".ag-body-viewport");if(viewport)viewport.scrollTop=restoreState.top;if(!editFocus&&restoreState.focused&&api.getDisplayedRowCount()){let index=-1;if(key==="accounts")api.forEachNodeAfterFilterAndSort(n=>{if((n.data?.id??n.data?.name)===restoreState.id)index=n.rowIndex;});else index=data.findIndex(n=>n.id===restoreState.id);if(index<0)index=Math.max(0,Math.min(api.getDisplayedRowCount()-1,restoreState.index??0));const col=api.getAllDisplayedColumns().find(c=>c.getColId()===restoreState.column)||api.getAllDisplayedColumns()[0];if(col){api.ensureIndexVisible(index);api.setFocusedCell(index,col);}if(key==="accounts"){if(viewport)viewport.scrollTop=restoreState.top;const horizontal=host.querySelector(".ag-center-cols-viewport");if(horizontal)horizontal.scrollLeft=restoreState.left||0;}if(key==="register"||key==="all-transactions")host._fitPage?.(true);else if(document.getElementById('transactionContext')?.hidden===false)document.querySelector('main').scrollTop=restoreState.pageY;else window.scrollTo(0,restoreState.pageY);host._refreshPosition?.();}});}

 {
 const viewport=()=>host.querySelector(".ag-body-viewport"),rowHeight=key==="accounts"?44:64;
 const positionLabel=document.createElement("div");positionLabel.style.cssText="font-size:11px;text-align:right;padding:2px 0;opacity:.8;font-variant-numeric:tabular-nums";if(key!=="accounts"){const positionRow=document.createElement("div");positionRow.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:8px";const totalLabel=document.createElement("span");totalLabel.className="transaction-account-total";totalLabel.textContent="";positionRow.append(totalLabel,positionLabel);host.before(positionRow);}
 if(key==="register"||key==="all-transactions")disposeFit=installTransactionFit(host,toolbar,!!editFocus);
 const updatePosition=()=>{if(cancelled||!host.isConnected)return;const count=api.getDisplayedRowCount(),v=viewport(),range=api.getVerticalPixelRange?.(),top=v?.scrollTop??range?.top??0,height=v?.clientHeight??((range?.bottom??top+rowHeight)-top);let first=Math.max(1,Math.min(count,Math.ceil(top/rowHeight-0.4)+1)),last=Math.max(first,Math.min(count,Math.floor((top+height)/rowHeight-0.6)+1));if(v&&count){const vr=v.getBoundingClientRect(),rows=[...v.querySelectorAll(".ag-row[row-index]")].filter(el=>{const r=el.getBoundingClientRect();const overlap=Math.max(0,Math.min(r.bottom,vr.bottom)-Math.max(r.top,vr.top));return r.height>0&&overlap>=r.height*0.6;}).map(el=>Number(el.getAttribute("row-index"))).filter(i=>Number.isInteger(i)&&i>=0&&i<count).sort((a,b)=>a-b);if(rows.length){first=rows[0]+1;last=rows.at(-1)+1;}}positionLabel.textContent=count?"Rows "+first.toLocaleString()+"–"+last.toLocaleString()+" of "+count.toLocaleString():"0 rows";};
 host._refreshPosition=updatePosition;let observedViewport=null;const schedulePosition=()=>{requestAnimationFrame(()=>{updatePosition();requestAnimationFrame(updatePosition);});};const observeViewport=()=>{const v=viewport();if(v&&v!==observedViewport){observedViewport?.removeEventListener("scroll",schedulePosition);observedViewport=v;v.addEventListener("scroll",schedulePosition,{passive:true});}};for(const event of ["bodyScroll","bodyScrollEnd","modelUpdated","gridSizeChanged","firstDataRendered"])api.addEventListener(event,()=>{observeViewport();schedulePosition();});observeViewport();schedulePosition();
 }
 host.addEventListener("keydown",e=>{if(e.key!=="Tab"||e.altKey||e.ctrlKey||e.metaKey)return;const backwards=e.shiftKey;const focusables=[...document.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(el=>!el.disabled&&el.tabIndex>=0&&el.getClientRects().length&&!el.closest('[hidden],.financial-grid')&&!host.contains(el));const targets=focusables.filter(el=>{const relation=host.compareDocumentPosition(el);return Boolean(relation&(backwards?Node.DOCUMENT_POSITION_PRECEDING:Node.DOCUMENT_POSITION_FOLLOWING));});const target=backwards?targets.at(-1):targets[0];e.preventDefault();e.stopImmediatePropagation();api.clearFocusedCell();if(target)target.focus();},true);
 if(key==="accounts"){host._focusVisibleRow=()=>{const count=api.getDisplayedRowCount(),col=api.getAllDisplayedColumns()[0],top=api.getVerticalPixelRange?.()?.top||0;if(count&&col)api.setFocusedCell(Math.min(count-1,Math.ceil(top/44)),col);};}
 if(key!=="accounts"){
 const viewport=()=>host.querySelector(".ag-body-viewport");
 const visibleRange=()=>{const v=viewport(),range=api.getVerticalPixelRange?.(),top=v?.scrollTop??range?.top??0,bottom=top+(v?.clientHeight??((range?.bottom??top+64)-top));const count=api.getDisplayedRowCount();const fallbackFirst=Math.max(0,Math.min(count-1,Math.ceil(top/64-0.4)));const fallbackLast=Math.max(fallbackFirst,Math.min(count-1,Math.floor(bottom/64-0.6)));if(!v||!count)return [fallbackFirst,fallbackLast];const viewportRect=v.getBoundingClientRect();const fullyVisible=[...v.querySelectorAll(".ag-row[row-index]")].filter(row=>{const rect=row.getBoundingClientRect();const overlap=Math.max(0,Math.min(rect.bottom,viewportRect.bottom)-Math.max(rect.top,viewportRect.top));return rect.height>0&&overlap>=rect.height*0.6;}).map(row=>Number(row.getAttribute("row-index"))).filter(index=>Number.isInteger(index)&&index>=0&&index<count).sort((a,b)=>a-b);return fullyVisible.length?[fullyVisible[0],fullyVisible.at(-1)]:[fallbackFirst,fallbackLast];};
 const focusRow=(index,position)=>{const count=api.getDisplayedRowCount(),col=api.getAllDisplayedColumns()[0];if(!count||!col)return;index=Math.max(0,Math.min(count-1,index));if(position)api.ensureIndexVisible(index,position);api.setFocusedCell(index,col);};
 let entryRow=null,redirecting=false;
 const rememberEntry=e=>{if(e.key==="Tab"&&!host.contains(document.activeElement)&&host.isConnected)entryRow=visibleRange()[0];};
 document.addEventListener("keydown",rememberEntry,true);
 liveGrids.push({destroy:()=>document.removeEventListener("keydown",rememberEntry,true)});
 host._focusVisibleRow=()=>{entryRow=null;focusRow(visibleRange()[0]);};
 host.addEventListener("focusin",e=>{if(redirecting||entryRow===null)return;const row=entryRow;entryRow=null;if(host.contains(e.relatedTarget))return;redirecting=true;requestAnimationFrame(()=>{if(!cancelled&&host.contains(document.activeElement)){focusRow(row);}redirecting=false;});});
 host.addEventListener("keydown",e=>{const focused=api.getFocusedCell();if(!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&focused&&["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();const count=api.getDisplayedRowCount();if(!count)return;const target=Math.max(0,Math.min(count-1,focused.rowIndex+(e.key==="ArrowUp"?-1:1)));api.ensureIndexVisible(target);api.setFocusedCell(target,focused.column);return;}if(e.altKey||e.metaKey||e.shiftKey||!["Home","End"].includes(e.key))return;e.preventDefault();e.stopImmediatePropagation();const count=api.getDisplayedRowCount();if(!count)return;const [first,last]=visibleRange();focusRow(e.ctrlKey?(e.key==="Home"?0:count-1):(e.key==="Home"?first:last),e.ctrlKey?(e.key==="Home"?"top":"bottom"):undefined);},true);

 }


 function save(){if(!ready||resetting||!api)return;try{if(accountLayoutKey)localStorage.setItem(accountLayoutKey,JSON.stringify(api.getColumnState().map(c=>({...c,flex:null}))));else localStorage.setItem(storageKey,JSON.stringify(api.getColumnState().map(({width,flex,...state})=>state)));}catch(e){}}
 function panel(){dialog.replaceChildren();const heading=addText(dialog,"div","grid-columns-heading","");addText(heading,"h3","","Configure columns");const close=gridButton("×",()=>dialog.close());close.classList.add("grid-columns-close");close.setAttribute("aria-label","Close columns");close.title="Close columns";heading.append(close);const list=addText(dialog,"div","grid-column-list","");const state=api.getColumnState().filter(c=>!columns.some(d=>d.locked&&d.field===c.colId));state.forEach((c,i)=>{const row=addText(list,"div","grid-column-option","");const label=addText(row,"label","","");const check=document.createElement("input");check.type="checkbox";check.checked=!c.hide;check.onchange=()=>{api.setColumnsVisible([c.colId],check.checked);save();};label.append(check,document.createTextNode(" "+defs.find(d=>d.field===c.colId).headerName));function move(j){const s=api.getColumnState();const x=s.findIndex(v=>v.colId===state[i].colId),y=s.findIndex(v=>v.colId===state[j].colId);[s[x],s[y]]=[s[y],s[x]];api.applyColumnState({state:s,applyOrder:true});save();panel();}const up=gridButton("↑",()=>move(i-1));up.disabled=i===0;const down=gridButton("↓",()=>move(i+1));down.disabled=i===state.length-1;row.append(up,down);});dialog.append(gridButton("Reset defaults",()=>{resetting=true;api.resetColumnState();api.autoSizeAllColumns(key==="accounts");if(data.length)api.ensureIndexVisible(0,"top");try{localStorage.removeItem(accountLayoutKey||storageKey);}catch(e){}resetting=false;panel();}));}
 

 }catch(error){const status=addText(parent,"div","grid-error","");status.textContent="AG Grid error: "+error.message+" ("+data.length+" input records)";console.error(error);}
 });
 return null;
}
let transferHighlight=null,transferHighlightIndex=null,budgetRegisterReturnAccount=null;
let budgetDrill=null,budgetBackPending=false;
let importDuplicateVisit=null,importDuplicateBackPending=false;
const budgetState=()=>history.state?.screen;
const isReportPage=page=>["Budget Reconciliation","Budget Reserve","Annual Budget Worksheet","Income and Expense","Net Worth","Payee Spending","Payees"].includes(page);
const reportBackDestination=(page,state)=>isReportPage(page)&&state?.reportFromDashboard===true?null:"Reports";
function budgetBack(){if(budgetBackPending)return;budgetBackPending=true;history.back();}
window.MFPBeginBudgetActivity=(view)=>{const source=view.source||"Budget";const visible=document.getElementById("pageTitle")?.textContent===source&&!document.getElementById("detail")?.hidden;if(!visible||modalClosePending||document.querySelector(".editor-overlay,dialog[open]"))return false;const reportFromDashboard=isReportPage(source)&&history.state?.reportFromDashboard===true;if(budgetState()!==source)history.replaceState({screen:source,...(reportFromDashboard?{reportFromDashboard:true}:{})},"","#"+encodeURIComponent(source));budgetDrill=null;budgetBackPending=false;budgetRegisterReturnAccount=null;budgetDrill={...view,token:crypto.randomUUID()};history.pushState({screen:"budget-activity",token:budgetDrill.token,view,...(reportFromDashboard?{reportFromDashboard:true}:{})},"","#"+encodeURIComponent(source));return true;};
// A report popup may drill into its own transaction list while keeping Back navigation intact.
window.MFPDrillBudgetActivity=(view)=>{const state=history.state;if(budgetBackPending||state?.screen!=="budget-activity"||!budgetDrill||state.view?.source!==view.source)return false;budgetDrill={...view,token:crypto.randomUUID()};history.pushState({...state,token:budgetDrill.token,view},"",location.href);return true;};
window.MFPCloseBudgetActivity=()=>{if(budgetState()==="budget-activity"&&budgetDrill){budgetBack();return true;}return false;};
window.MFPJumpToReserveBudget=(month,id,view)=>{if(budgetState()!=="Budget Reserve"||document.getElementById("pageTitle")?.textContent!=="Budget Reserve")return;history.replaceState({...history.state,reserveReturn:view},"",location.href);const reserveTarget={month,id};history.pushState({screen:"Budget",reserveTarget},"","#Budget");window.MFPSetReserveBudgetTarget?.(month,id);show("Budget",true);};
window.MFPBudgetHome=()=>{if(budgetState()==="Budget"&&(history.state?.fromHome||history.state?.reserveTarget)){budgetBack();}else show(null,true),history.replaceState({screen:"home"},"",location.pathname+location.search);};
function setRegisterBack(account){if(importDuplicateVisit&&String(account.id)===importDuplicateVisit.account){setBackButton("Transaction Import");document.getElementById("back").onclick=returnToImportDuplicate;return;}const fromBudget=budgetRegisterReturnAccount!==null&&String(account.id)===budgetRegisterReturnAccount;const destination=fromBudget?(["Income and Expense","Net Worth","Payee Spending"].includes(budgetDrill?.source)?"Report transactions":"Budget transactions"):"Accounts";setBackButton(destination);document.getElementById("back").onclick=()=>{if(modalClosePending)return;if(fromBudget&&budgetState()==="budget-register"&&budgetDrill)budgetBack();else show(fromBudget?(budgetDrill?.source||"Budget"):"Accounts");};}

function returnToImportDuplicate(){
 if(!importDuplicateVisit||importDuplicateBackPending)return;
 if(history.state?.screen==="modal")return;
 if(history.state?.screen==="register"&&history.state.importDuplicate){importDuplicateBackPending=true;history.back();return;}
 importDuplicateVisit=null;transferHighlight=null;transferHighlightIndex=null;activeAccount=null;currentTransactionViewKey=null;show("Import");
}
window.MFPJumpToImportDuplicate=async function(id){
 if(importDuplicateVisit||document.getElementById("pageTitle")?.textContent!=="Transaction Import")return;
 const located=await window.MFPInstalledDatabase.locateTransaction(id,{sort:"date-asc",month:"all"});
 const account=located&&sampleAccounts.find(a=>String(a.id)===String(located.account_id));
 if(!account)throw Error("Transaction or account is no longer available.");
 if(document.getElementById("pageTitle")?.textContent!=="Transaction Import")return;
 window.MFPEmpowerImport?.flushDraft?.();
 rememberTransactionView();currentTransactionViewKey=null;activeAccount=null;
 importDuplicateVisit={account:String(account.id),id:String(located.id)};
 history.pushState({screen:"register",account:account.name,importDuplicate:true,id:String(located.id)},"","#account="+encodeURIComponent(account.name));
 transferHighlight=String(located.id);transferHighlightIndex=located.index;
 transactionViewStates.set(transactionViewKey(account),{month:"all",search:"",sort:"date-asc",category:"all",status:"all",panelOpen:false,selected:[]});
 showRegister(account,true);
};
async function jumpToTransfer(id){
 try{
 const located=window.MFPRealData?await window.MFPInstalledDatabase.locateTransaction(id,{sort:registerSort,month:"all"}):null;
 const t=located||sampleTransactions.find(t=>t.id===id);
 const a=t&&sampleAccounts.find(a=>a.id===t.account_id||a.name===t.account);
 if(!a){alert("Linked transaction is not available in a visible account.");return;}
 show("Accounts");showRegister(a);transferHighlightIndex=located?.index??null;selectedMonth="all";registerSearch="";registerCategory="all";registerStatus="all";registerValidity="all";transferHighlight=id;renderRegister();
 }catch(error){alert("Could not open linked transfer: "+error.message);}
}
window.MFPJumpToBudgetTransaction=async function(id,closeDialog,activityView){
 const located=await window.MFPInstalledDatabase.locateTransaction(id,{sort:"date-asc",month:"all"});
 const account=located&&sampleAccounts.find(a=>String(a.id)===String(located.account_id));
 if(!account)throw Error("Transaction or account is no longer available");
 if(budgetState()!=="budget-activity"||!budgetDrill)return;if(closeDialog?.()===false)return;
 transferHighlight=String(located.id);transferHighlightIndex=located.index;
 transactionViewStates.set(transactionViewKey(account),{month:"all",search:"",sort:"date-asc",category:"all",status:"all",panelOpen:false,selected:[]});
 budgetRegisterReturnAccount=String(account.id);
 if(budgetDrill&&budgetState()==="budget-activity"){budgetDrill={...budgetDrill,...activityView};const origin=history.state?.reportFromDashboard===true?{reportFromDashboard:true}:{};history.replaceState({screen:"budget-activity",token:budgetDrill.token,view:activityView,...origin},"","#"+encodeURIComponent(activityView.source||"Budget"));history.pushState({screen:"budget-register",token:budgetDrill.token,account:account.name,id:String(located.id),view:activityView,...origin},"","#account="+encodeURIComponent(account.name));showRegister(account,true);}else showRegister(account);
};
window.MFPShowInvalidCategories=function(month="all"){
 if(month!=="all"&&!/^\d{4}-\d{2}$/.test(month))throw Error("Invalid month");
 allMonth=month;
 const names=sampleAccounts.map(a=>a.name);
 allSearch="";allCategory="__invalid_categories__";allStatus="all";allValidity="all";allAccountFilter=names;allFilterOpen=false;
 selectedTransactionIds.clear();
 transactionViewStates.set(transactionViewKey(null),{month:allMonth,search:"",category:allCategory,status:"all",sort:allSort,accounts:names,panelOpen:false,selected:[]});
 show("Transactions");
};
function sqlGridRow(t,key){
 const account=sampleAccounts.find(a=>a.name===t.account);
 const invalid=t.category?.startsWith("Invalid category")?t.category:"";
 return {_occ:t._occ,id:t.id,transferId:t.transferId||t.splitParentId,date:t.date,notes:t.notes||"",payee:t.displayPayee??t.payee,account:t.account,cleared:!!t.cleared,reconciled:!!t.reconciled,invalidAccount:!account,invalidCategory:invalid,category:t.type==="transfer"?"Transfer : "+t.transferTo:(t.category|| (account?.onBudget&&t.amount>0?"Income Available This Month":"")),amount:t.amount,status:[invalid||""].filter(Boolean).join(" · "),splitLines:(t.splits||[]).map(x=>({label:x.type==="transfer"?"Transfer : "+x.transferTo:x.category,amount:x.amount,counterpartId:x.counterpartId||null})),balance:undefined};
}
function transactionGrid(parent,key,items,options={}){
 const rows=items.map(t=>({id:t.id,transferId:t.transferId||t.splitParentId,date:t.date,notes:t.notes||"",payee:t.displayPayee??t.payee,account:t.account,cleared:t.cleared===true||t.reconciled===true||t.reconciliation_id!=null,reconciled:t.reconciled===true||t.reconciliation_id!=null,invalidAccount:!sampleAccounts.some(a=>a.name===t.account),invalidCategory:TransactionLookups.categoryProblem(t,sampleAccounts),category:t.splitParentId?"Transfer : "+(sampleTransactions.find(p=>p.id===t.splitParentId)?.account||"Original account"):t.type==="transfer"?"Transfer : "+t.transferTo:(t.category?categoryLabel(t.category):sampleAccounts.find(a=>a.name===t.account)?.onBudget&&Number(t.amount)>0?"Income Available This Month":""),amount:t.amount,status:[TransactionLookups.categoryProblem(t,sampleAccounts)||""].filter(Boolean).join(" · "),splitLines:(t.splits||[]).map(s=>({label:s.type==="transfer"?"Transfer : "+s.transferTo:categoryLabel(s.category),amount:s.amount,counterpartId:s.counterpartId||null})),splits:(t.splits||[]).map(s=>(s.type==="transfer"?"Transfer : "+s.transferTo:categoryLabel(s.category))+": "+money(s.amount)).join(" | "),balance:options.balances?.get(t.id)}));
 const lookup=id=>items.find(t=>t.id===id)||{id};
 const columns=[];
 if(options.refresh)columns.push({title:"",field:"selected",locked:true,width:28,headerSort:false,frozen:true,formatter:cell=>{const input=document.createElement("input");input.type="checkbox";input.dataset.transactionId=cell.getRow().getData().id;input.checked=selectedTransactionIds.has(input.dataset.transactionId);input.setAttribute("aria-label","Select transaction");input.onchange=()=>{input.checked?selectedTransactionIds.add(input.dataset.transactionId):selectedTransactionIds.delete(input.dataset.transactionId);options.refresh();};return input;}});
 columns.unshift({title:"Edit",field:"edit",locked:true,width:30,headerSort:false,formatter:cell=>gridButton("Edit",()=>editTransaction(lookup(cell.getRow().getData().id)))},{title:"Schedule",field:"schedule",locked:true,width:30,headerSort:false});columns.push({title:"Date",field:"date",width:110},{title:"Payee",field:"payee",width:180});
 
 columns.push({title:"Category",field:"category",width:150},{title:"Amount",field:"amount",width:115,hozAlign:"right",formatter:c=>money(c.getValue())});
 if(options.balances)columns.push({title:"Balance",field:"balance",width:120,hozAlign:"right",formatter:c=>money(c.getValue())});
 columns.push({title:"Status",field:"status",width:150},{title:"Splits",field:"splits",width:220});
 const compact=columns.filter(c=>c.locked);compact.push({title:"Transaction",field:"payee",width:180,multiline:r=>[[r.date,"tx-secondary",{kind:"reconcile",ok:r.cleared,label:r.cleared?"Cleared by bank":"Not cleared by bank"}],...(key==="all-transactions"?[[(r.invalidAccount?"Invalid account: ":"Account: ")+(r.account||"Unknown"),"tx-secondary",null]]:[]),[r.payee,"tx-primary",null],[r.splitLines?.length?"":r.category||r.invalidCategory,"tx-secondary"+(r.invalidCategory?" tx-invalid":""),null]]});const [field,dir]=(options.sort||"date-desc").split("-");rows.sort((a,b)=>{const x=a[field],y=b[field];const cmp=typeof x==="number"&&typeof y==="number"?x-y:String(x??"").localeCompare(String(y??""));return dir==="desc"?-cmp:cmp;});return makeGrid(parent,key,rows,compact,null,options.searchButton,options.sortSelect,options.sqliteConfig?.direct?options.sqliteConfig:options.sqliteConfig?{...options.sqliteConfig,rowById:new Map(rows.map(r=>[String(r.id),r]))}:null,"",options.editFocus||null);
}
const sampleAccounts=[];
const MFP_ACCOUNT_TYPES=Object.freeze([["checking","Bank Account"],["creditcard","Revolving Credit"],["investmentaccount","Investment"],["otherasset","Other Asset"],["otherliability","Liability"]]);
function mfpAccountClass(type){const k=String(type??"").toLowerCase().replace(/[\s_\-/&]+/g,"");if(["checking","savings","cash","paypal","merchantaccount","bank","bankaccount","cashbanking","moneymarket","moneymarketaccount"].includes(k))return "checking";if(["credit","creditcard","lineofcredit","revolvingcredit","heloc"].includes(k))return "creditcard";if(["investment","investmentaccount"].includes(k))return "investmentaccount";if(["otherasset","asset"].includes(k))return "otherasset";if(["mortgage","otherliability","liability","loan","installmentloan"].includes(k))return "otherliability";return null;}
function mfpAccountTypeLabel(type){return MFP_ACCOUNT_TYPES.find(([key])=>key===mfpAccountClass(type))?.[1]||"Unclassified";}
function mfpAccountTypeForSave(existing,selected){return existing!=null&&mfpAccountClass(existing)===selected?existing:selected;}
window.MFPAccountType=Object.freeze({classify:mfpAccountClass,label:mfpAccountTypeLabel,isRevolving:type=>mfpAccountClass(type)==="creditcard"});

window.MFPEditReportAccount=id=>{const a=sampleAccounts.find(x=>String(x.id)===String(id));if(a&&!document.querySelector(".editor-overlay,dialog[open]"))return editAccountSetup(a,"Budget Reconciliation");};
async function editAccountSetup(a=null,returnPage="Accounts",origin=null){if(!window.MFPRealData){alert("Open a budget in Settings first.");return;}const creating=!a,priorFocus=document.activeElement,accountPage=returnPage==="Accounts"&&document.getElementById("pageTitle")?.textContent==="Accounts";
 const grids=accountPage?[...document.querySelectorAll("#accountContent .financial-grid")].filter(h=>h._gridApi):[],source=origin?.host||priorFocus?.closest?.(".financial-grid"),main=document.querySelector("main");
 const position=accountPage?{mainTop:main?.scrollTop??0,mainLeft:main?.scrollLeft??0,windowY:window.scrollY,windowX:window.scrollX,sections:{...accountSectionsOpen},grids:grids.map(h=>{const api=h._gridApi,c=api.getFocusedCell(),index=h===source&&Number.isInteger(origin?.rowIndex)?origin.rowIndex:c?.rowIndex,row=index==null?null:api.getDisplayedRowAtIndex(index)?.data;return {key:h.dataset.gridStateKey,id:row?.id,index,column:c?.column?.getColId()??"edit",focused:h===source,top:h.querySelector(".ag-body-viewport")?.scrollTop??0,left:h.querySelector(".ag-body-horizontal-scroll-viewport")?.scrollLeft??h.querySelector(".ag-center-cols-viewport")?.scrollLeft??0};})}:null;
 function restoreAccountPosition(){if(!position){if(priorFocus?.isConnected)priorFocus.focus({preventScroll:true});return;}requestAnimationFrame(()=>{requestAnimationFrame(()=>{if(document.getElementById("pageTitle")?.textContent!=="Accounts"||document.querySelector(".editor-overlay[data-modal-open=true],dialog[open]"))return;const hosts=[...document.querySelectorAll("#accountContent .financial-grid")];for(const saved of position.grids){const h=hosts.find(x=>x.dataset.gridStateKey===saved.key),api=h?._gridApi;if(!api)continue;if(saved.focused&&api.getDisplayedRowCount()){let index=-1;api.forEachNodeAfterFilterAndSort(n=>{if(String(n.data?.id)===String(saved.id))index=n.rowIndex;});if(index<0)index=Math.min(Math.max(0,saved.index??0),api.getDisplayedRowCount()-1);const col=api.getAllDisplayedColumns().find(c=>c.getColId()===saved.column)||api.getAllDisplayedColumns()[0];if(col)api.setFocusedCell(index,col);}const v=h.querySelector(".ag-body-viewport"),hv=h.querySelector(".ag-body-horizontal-scroll-viewport"),cv=h.querySelector(".ag-center-cols-viewport");if(v)v.scrollTop=saved.top;if(hv)hv.scrollLeft=saved.left;if(cv)cv.scrollLeft=saved.left;h._refreshPosition?.();}const m=document.querySelector("main");if(m){m.scrollTop=position.mainTop;m.scrollLeft=position.mainLeft;}window.scrollTo(position.windowX,position.windowY);});});}
 const occ=window.MFPRealData?await window.MFPInstalledDatabase.captureConcurrency():null;
const overlay=document.createElement("div");overlay.className="editor-overlay";const dialog=document.createElement("section");dialog.className="editor-dialog";dialog.setAttribute("role","dialog");dialog.setAttribute("aria-modal","true");
const heading=document.createElement("h3");heading.textContent=creating?"Add Account":"Account Setup — "+a.name;dialog.append(heading);const form=document.createElement("form");form.className="transaction-form";const nameLabel=document.createElement("label");nameLabel.textContent="Account Name";const nameInput=document.createElement("input");nameInput.type="text";nameInput.required=true;nameInput.value=a?.name||"";nameLabel.append(nameInput);form.append(nameLabel);const noteLabel=document.createElement("label");noteLabel.textContent="Account Note";const noteInput=document.createElement("textarea");noteInput.rows=3;noteInput.value=a?.note||"";noteLabel.append(noteInput);form.append(noteLabel);const label=document.createElement("label");label.textContent="Account Type";const select=document.createElement("select");for(const [value,name] of MFP_ACCOUNT_TYPES){const option=document.createElement("option");option.value=value;option.textContent=name;select.append(option);}const initialClass=a?mfpAccountClass(a.type):"checking";if(a&&!initialClass){const o=document.createElement("option");o.value="__unchanged__";o.textContent="Unclassified";select.append(o);}select.value=initialClass||"__unchanged__";const savedAccountType=()=>select.value==="__unchanged__"?a.type:mfpAccountTypeForSave(a?.type,select.value);const hasTransactions=!!a&&sampleTransactions.some(t=>t.account===a.name||t.transferTo===a.name);select.disabled=hasTransactions;label.append(select);form.append(label);const classLabel=document.createElement("label");classLabel.textContent="Classification";const planningClass=document.createElement("select");for(const v of ["","Taxable","Traditional","Roth","Other Asset","Liability","Excluded"])planningClass.add(new Option(v||"Automatic / unclassified",v));planningClass.value=a?.planningClass??"";classLabel.append(planningClass);form.append(classLabel);const retirementBox=document.createElement("div");retirementBox.style.cssText="display:grid;gap:5px;min-width:0";const ownerLabel=document.createElement("label");ownerLabel.textContent="Owner";const owner=window.MFPDropdown.create([["Self","Self"],["Spouse","Spouse"]],a?.retirementOwner??"Self",{label:"Owner"});ownerLabel.append(owner);const retirementLabel=document.createElement("label");retirementLabel.textContent="Retirement Account Type";const retirementType=window.MFPDropdown.create([["Unspecified","Select Type"],["IRA","IRA"],["Employer Plan","Employer Plan (401(k), etc.)"]],a?.retirementType??"Unspecified",{label:"Retirement Account Type"});retirementLabel.append(retirementType);retirementBox.append(ownerLabel,retirementLabel);form.append(retirementBox);function updateRetirement(){const show=["Traditional","Roth"].includes(planningClass.value);retirementBox.hidden=!show;retirementBox.style.display=show?"grid":"none";owner.disabled=retirementType.disabled=!show;}planningClass.addEventListener("change",updateRetirement);updateRetirement();const loanBox=document.createElement("div");loanBox.style.cssText="display:grid;gap:5px;min-width:0";const loanLabel=document.createElement("label");loanLabel.textContent="Repayment Method";const loanMethod=window.MFPDropdown.create([["monthly","Pay in Full Monthly"],["amortized","Amortized Loan"],["carry","No Repayment Scheduled"]],a?.repaymentMode??(a?.loanTerms?"amortized":select.value==="creditcard"?"monthly":"carry"),{label:"Repayment Method",minWidth:210});loanLabel.append(loanMethod);loanBox.append(loanLabel);const paymentLabel=document.createElement("label");paymentLabel.textContent="Payment Account";const payAccounts=accountsInDisplayOrder().filter(x=>!x.closed&&String(x.id)!==String(a?.id)&&mfpAccountClass(x.type)==="checking"&&x.effectivePlanningClass==="Taxable");const payChoices=[["","Spendable Assets"],...window.MFPDropdown.accountItems(payAccounts)];if(a?.paymentAccountId&&!payChoices.some(([id])=>id===String(a.paymentAccountId)))payChoices.push([String(a.paymentAccountId),"Unavailable — choose a payment account"]);const paymentAccount=window.MFPDropdown.create(payChoices,a?.paymentAccountId??"",{label:"Payment Account",minWidth:220});paymentLabel.append(paymentAccount);loanBox.append(paymentLabel);const termRow=document.createElement("div");termRow.style.cssText="display:flex;gap:8px;flex-wrap:wrap";function loanField(title,initial,min,max,step){const l=document.createElement("label");l.textContent=title;l.style.cssText="display:grid;gap:4px;flex:0 1 10em;font-size:.9rem";const input=document.createElement("input");input.type="number";input.min=min;input.max=max;input.step=step;input.value=initial??"";l.append(input);termRow.append(l);return input;}const apr=loanField("Annual Interest Rate (%)",a?.loanTerms==null?"":a.loanTerms.annualRate*100,0,100,.001),months=loanField("Remaining Term (Months)",a?.loanTerms?.termMonths,1,600,1);loanBox.append(termRow);const loanNote=document.createElement("small");loanBox.append(loanNote);form.append(loanBox);function updateLoan(){const show=["creditcard","otherliability"].includes(select.value),amortized=show&&loanMethod.value==="amortized",monthly=show&&loanMethod.value==="monthly";loanBox.hidden=!show;loanBox.style.display=show?"grid":"none";termRow.style.display=amortized?"flex":"none";paymentLabel.style.display=monthly?"block":"none";paymentAccount.disabled=!monthly;apr.disabled=months.disabled=!amortized;apr.required=months.required=amortized;loanNote.textContent=monthly?"Pay off opening balance once; no future card interest or duplicate living expenses.":amortized?"Fixed payoff projection; exclude the same payments from expense scenarios.":"Keep the current debt until a scenario pays it off.";}select.addEventListener("change",()=>{loanMethod.value=select.value==="creditcard"?"monthly":"carry";updateLoan();});loanMethod.addEventListener("change",updateLoan);updateLoan();const budgetLabel=document.createElement("label");budgetLabel.textContent="Budget Status";const budgetSelect=document.createElement("select");for(const [value,title] of [["yes","On-Budget"],["no","Off-Budget"]]){const option=document.createElement("option");option.value=value;option.textContent=title;budgetSelect.append(option);}budgetSelect.value=a?.onBudget===false?"no":"yes";budgetSelect.disabled=hasTransactions;budgetLabel.append(budgetSelect);form.append(budgetLabel);if(hasTransactions){const note=document.createElement("p");note.textContent="Account type and budget status cannot be changed once an account contains transactions.";form.append(note);}const balanceLabel=document.createElement("label");balanceLabel.textContent=creating?(window.MFPRealData?"Beginning Balance (zero for now)":"Beginning Balance"):"Current Balance (display only)";const balanceInput=document.createElement("input");balanceInput.type="number";balanceInput.step="0.01";balanceInput.value=creating?"0.00":String(a.balance);balanceInput.readOnly=!creating||!!window.MFPRealData;if(creating){balanceLabel.append(balanceInput);form.append(balanceLabel);window.TransactionEditor.attachAmountCalculator(balanceInput);}const closedLabel=document.createElement("label");closedLabel.className="editor-check";const closedInput=document.createElement("input");closedInput.type="checkbox";closedInput.checked=!!a?.closed;closedInput.disabled=creating;closedLabel.append(closedInput,document.createTextNode(" Closed account"));form.append(closedLabel);const actions=document.createElement("div");actions.className="editor-actions";const cancel=document.createElement("button");cancel.type="button";cancel.className="editor-secondary";cancel.textContent="Cancel";cancel.onclick=()=>window.closePrototypeModal(overlay);const save=document.createElement("button");save.type="submit";save.className="editor-primary";save.textContent=creating?"Add Account":"Save Account";actions.append(cancel,save);form.append(actions);form.onsubmit=async e=>{e.preventDefault();const newName=nameInput.value.trim();if(!newName)return;if(sampleAccounts.some(other=>other!==a&&other.name.toLowerCase()===newName.toLowerCase())){alert("Another account already has that name.");return;}if(window.MFPRealData){save.disabled=cancel.disabled=true;try{await window.MFPInstalledDatabase.saveAccount(a,{name:newName,note:noteInput.value,type:savedAccountType(),planningClass:planningClass.value||null,retirementOwner:retirementBox.hidden?null:owner.value,retirementType:retirementBox.hidden?null:retirementType.value,repaymentMode:loanBox.hidden?null:loanMethod.value,paymentAccountId:!loanBox.hidden&&loanMethod.value==="monthly"?paymentAccount.value||null:null,loanTerms:!loanBox.hidden&&loanMethod.value==="amortized"?{annualRate:Number(apr.value)/100,termMonths:Number(months.value)}:null,onBudget:budgetSelect.value==="yes",closed:closedInput.checked,balance:Number(balanceInput.value)},occ,{refresh:false});if(a)preserveRenamedAccountOrder(a.name,newName);overlay.dataset.modalOpen="";overlay.remove();history.replaceState({screen:returnPage},"","#"+encodeURIComponent(returnPage));if(position){Object.assign(accountSectionsOpen,position.sections);accountEditRestoring=true;}try{await loadInstalledRecords();}finally{accountEditRestoring=false;restoreAccountPosition();}}catch(error){if(error.code==="MFP_OCC"){alert(error.message);window.closePrototypeModal(overlay);await loadInstalledRecords();const fresh=a&&sampleAccounts.find(x=>String(x.id)===String(a.id));if(!a||fresh)editAccountSetup(fresh||null,returnPage);else alert("This account no longer exists.");}else alert("Could not save account: "+error.message);}finally{save.disabled=cancel.disabled=false;}return;}if(!creating&&closedInput.checked&&Math.round(Number(a.balance)*100)!==0){alert("Account balance must be $0.00 before closing.");return;}if(creating){const balance=Number(balanceInput.value);if(!Number.isFinite(balance)){alert("Enter a valid beginning balance.");return;}sampleAccounts.push({name:newName,note:noteInput.value,type:savedAccountType(),balance,onBudget:budgetSelect.value==="yes",closed:false});window.closePrototypeModal(overlay);renderAccounts();return;}const oldName=a.name;for(const t of sampleTransactions){if(t.account===oldName)t.account=newName;if(t.transferTo===oldName)t.transferTo=newName;for(const split of t.splits||[]){if(split.transferTo===oldName)split.transferTo=newName;if(split.type==="transfer"&&split.payee===oldName)split.payee=newName;}}preserveRenamedAccountOrder(oldName,newName);a.name=newName;a.note=noteInput.value;a.type=savedAccountType();a.onBudget=budgetSelect.value==="yes";window.closePrototypeModal(overlay);renderAccounts();};dialog.append(form);overlay.append(dialog);document.body.append(overlay);window.openPrototypeModal(overlay,restoreAccountPosition);overlay.addEventListener("keydown",e=>{if(e.defaultPrevented||e.isComposing)return;if(e.key==="Escape"){e.preventDefault();e.stopPropagation();if(!cancel.disabled)cancel.click();}else if((e.ctrlKey||e.metaKey)&&(e.key.toLowerCase()==="s"||e.key==="Enter")){e.preventDefault();if(!save.disabled&&!e.repeat)form.requestSubmit(save);}else if(e.key==="Tab"){const items=[...form.querySelectorAll("input,textarea,select,button")].filter(x=>!x.disabled&&x.tabIndex>=0&&x.getClientRects().length&&!x.closest("[hidden]"));if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0]?.focus();}}});cancel.addEventListener("click",restoreAccountPosition);requestAnimationFrame(()=>{if(overlay.isConnected)nameInput.focus({preventScroll:true});});
}
const categoryLabel=name=>{const c=window.TransactionLookups.findCategory(name||"");return c?c.key:(name||"");};
const money=n=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(Math.abs(Number(n))<0.005?0:n);
function setBackButton(destination){const button=document.getElementById("back");button.title="Back to "+destination;button.setAttribute("aria-label","Back to "+destination);}
const accountSectionsOpen={budget:true,offbudget:false,closed:false};
let reconciliationReturn=null,reconciliationBackPending=false;
function reconciliationButton(account){const b=gridButton("Reconcile",()=>openAccountReconciliation(account));b.classList.add("grid-icon-button","account-reconcile-icon");b.title="Reconcile "+account.name;b.setAttribute("aria-label",b.title);b.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="4" width="14" height="18" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1" fill="white"/><path d="m8 14 3 3 5-6"/></svg>';b.addEventListener("click",e=>e.stopPropagation());return b;}

function openAccountReconciliation(account,fromHistory=false){
 if(!account||account.closed||!window.MFPRealData)return;
 if(window.MFPReconciliation?.isActive()&&!window.MFPReconciliation.leave())return;
 const fromAccounts=document.getElementById("pageTitle")?.textContent==="Accounts";
 if(fromAccounts){destroyGrids(true);reconciliationReturn=new Map(refreshGridState);}
 else destroyGrids(false);
 if(!fromHistory)history.pushState({screen:"account-reconciliation",accountId:String(account.id)},"","#reconcile="+encodeURIComponent(account.id));
 activeAccount=null;currentTransactionViewKey=null;transferHighlight=null;transferHighlightIndex=null;
 document.getElementById("home").hidden=true;document.getElementById("detail").hidden=false;
 const title=document.getElementById("pageTitle");title.classList.remove("account-register-title");title.textContent="Bank Reconciliation";
 const text=document.getElementById("pageText");text.hidden=true;text.style.display="none";
 setBackButton("Accounts");document.getElementById("back").onclick=()=>window.MFPReconciliation.back();
 void window.MFPReconciliation.render(document.getElementById("accountContent"),{account,edit:(id,name,date)=>editTransaction(id==null?null:{id},name,null,null,date),editButton:action=>gridButton("Edit",action),bulkEdit:(ids,hooks)=>runSequentialBulkEdit(ids,"reconciliation",hooks),onBack:()=>{
  if(reconciliationBackPending)return;
  if(history.state?.screen==="account-reconciliation"&&reconciliationReturn){reconciliationBackPending=true;history.back();}
  else {history.replaceState({screen:"Accounts"},"","#Accounts");show("Accounts",true);}
 }});
}

let accountEditRestoring=false;
function renderAccounts(){
 destroyGrids();if(!accountEditRestoring)accountSectionsOpen.closed=false;
const container=document.getElementById("accountContent");container.replaceChildren();const addAccount=document.createElement("button");addAccount.type="button";addAccount.className="add-transaction";addAccount.textContent="+ Add Account";addAccount.onclick=()=>editAccountSetup();
for(const [title,onBudget] of [["On-Budget Accounts",true],["Off-Budget Accounts",false]]){
const accounts=orderedAccounts(onBudget).filter(a=>!a.closed);
const section=document.createElement("section");section.className="account-group";
const key=onBudget?"budget":"offbudget";const heading=document.createElement("button");heading.type="button";heading.className="account-closed-toggle";heading.dataset.mfpTreeToggle="1";heading.setAttribute("aria-expanded",String(accountSectionsOpen[key]));heading.textContent=(accountSectionsOpen[key]?"▾ ":"▸ ")+title+" ("+accounts.length+")";const sectionContent=document.createElement("div");sectionContent.dataset.accountGroup=key;sectionContent.hidden=!accountSectionsOpen[key];heading.onclick=()=>{accountSectionsOpen[key]=!accountSectionsOpen[key];sectionContent.hidden=!accountSectionsOpen[key];heading.setAttribute("aria-expanded",String(accountSectionsOpen[key]));heading.textContent=(accountSectionsOpen[key]?"▾ ":"▸ ")+title+" ("+accounts.length+")";if(accountSectionsOpen[key])requestAnimationFrame(initAccountGrid);};section.append(heading,sectionContent);
let accountGridInitialized=false;function initAccountGrid(){if(accountGridInitialized||!sectionContent.isConnected||sectionContent.hidden)return;accountGridInitialized=true;makeGrid(sectionContent,"accounts",accounts.map(a=>({id:a.id,name:a.name,type:mfpAccountTypeLabel(a.type),planningClass:a.effectivePlanningClass||"Unclassified",balance:a.balance,lastReconciled:a.lastReconciled||""})),[{title:"Order",field:"order",locked:true,width:25},{title:"Reconcile",field:"reconcile",locked:true,width:32,headerSort:false},{title:"Edit",field:"edit",locked:true,width:30,headerSort:false,formatter:c=>gridButton("Edit",()=>editAccountSetup(accounts.find(a=>a.name===c.getRow().getData().name)))},{title:"Balance",field:"balance",width:130,hozAlign:"right",formatter:c=>money(c.getValue())},{title:"Account",field:"name",width:180,formatter:c=>gridButton(c.getValue(),()=>showRegister(accounts.find(a=>a.name===c.getValue())))},{title:"Last Reconciled",field:"lastReconciled",width:125},{title:"Type",field:"type",width:120,hide:true},{title:"Class",field:"planningClass",width:110}]);sectionContent.append(subtotal);}
const subtotal=document.createElement("div");subtotal.className="subtotal";
const label=document.createElement("span");label.textContent="Subtotal";
const amount=document.createElement("span");amount.className="amount";amount.textContent=money(accounts.reduce((sum,a)=>sum+a.balance,0));
subtotal.append(label,amount);sectionContent.append(subtotal);container.append(section);if(accountSectionsOpen[key])requestAnimationFrame(initAccountGrid);
}
const closedAccounts=sampleAccounts.filter(a=>a.closed);
{const closedSection=document.createElement("section");closedSection.className="account-group";
const closedToggle=document.createElement("button");closedToggle.type="button";closedToggle.className="account-closed-toggle";closedToggle.dataset.mfpTreeToggle="1";
const closedList=document.createElement("div");closedList.hidden=!accountSectionsOpen.closed;
const updateClosedLabel=()=>{closedToggle.setAttribute("aria-expanded",String(accountSectionsOpen.closed));closedToggle.textContent=(accountSectionsOpen.closed?"▾ ":"▸ ")+"Closed Accounts ("+closedAccounts.length+")";};
updateClosedLabel();let closedGridInitialized=false;
function initClosedGrid(){if(closedGridInitialized||closedList.hidden||!closedList.isConnected)return;closedGridInitialized=true;
makeGrid(closedList,"accounts",closedAccounts.map(a=>({id:a.id,name:a.name,type:mfpAccountTypeLabel(a.type),planningClass:a.effectivePlanningClass||"Unclassified",balance:a.balance,lastReconciled:a.lastReconciled||""})),[
{title:"Edit",field:"edit",locked:true,width:30,headerSort:false,formatter:c=>gridButton("Edit",()=>editAccountSetup(closedAccounts.find(a=>a.name===c.getRow().getData().name)))},
{title:"Account",field:"name",width:200,formatter:c=>gridButton(c.getValue(),()=>showRegister(closedAccounts.find(a=>a.name===c.getValue())))},
{title:"Balance",field:"balance",width:130,hozAlign:"right",formatter:c=>money(c.getValue()),hide:true},
{title:"Last Reconciled",field:"lastReconciled",width:125},{title:"Type",field:"type",width:120,hide:true},{title:"Class",field:"planningClass",width:110}
],null,null,null,null,"closed");}
closedToggle.onclick=()=>{accountSectionsOpen.closed=!accountSectionsOpen.closed;closedList.hidden=!accountSectionsOpen.closed;updateClosedLabel();if(accountSectionsOpen.closed)requestAnimationFrame(initClosedGrid);};
closedSection.append(closedToggle,closedList);container.append(closedSection);
if(accountSectionsOpen.closed)requestAnimationFrame(initClosedGrid);
}
const total=document.createElement("div");total.className="overall";
const label=document.createElement("span");label.textContent="All Accounts Total";
const amount=document.createElement("span");amount.className="amount";amount.textContent=money(sampleAccounts.reduce((sum,a)=>sum+a.balance,0));
total.append(label,amount);container.append(total);
const accountActions=document.createElement("div");accountActions.className="account-page-actions";accountActions.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;box-sizing:border-box";
const allTransactions=document.createElement("button");allTransactions.type="button";allTransactions.className="add-transaction";allTransactions.textContent="All Transactions";allTransactions.style.marginLeft="auto";allTransactions.onclick=()=>show("Transactions");
accountActions.append(addAccount,allTransactions);container.append(accountActions);

}
const sampleTransactions=[];
const selectedTransactionIds=new Set();
function applyTransactionBalance(t,multiplier){
 const source=sampleAccounts.find(a=>a.name===t.account);
 if(source)source.balance+=multiplier*t.amount;
 if(t.type==="transfer"&&t.transferTo){const dest=sampleAccounts.find(a=>a.name===t.transferTo);if(dest)dest.balance-=multiplier*t.amount;}
 for(const s of t.splits||[]){if(s.type==="transfer"&&s.transferTo){const dest=sampleAccounts.find(a=>a.name===s.transferTo);if(dest)dest.balance-=multiplier*s.amount;}}
}
async function saveTransaction(next,old,baseline){if(window.MFPRealData){if(!old){const candidates=await window.MFPInstalledDatabase.matchScheduledTransaction(next);if(candidates.length===1&&confirm("Fulfill scheduled transaction "+candidates[0].payee+" due "+candidates[0].date+" with this posting?"))next={...next,scheduleLink:{id:candidates[0].id,date:candidates[0].date}};}await window.MFPInstalledDatabase.ordinaryTransaction(next,old,false,baseline);return;}
 if(old){applyTransactionBalance(old,-1);delete old.type;delete old.transferTo;delete old.splits;Object.assign(old,next);applyTransactionBalance(old,1);}
 else{sampleTransactions.push(next);applyTransactionBalance(next,1);}
 selectedTransactionIds.clear();
 if(activeAccount){renderRegister();}
 else renderAllTransactions();
}
let editorRefreshFocus=null,bulkEditRunning=false,databaseRefreshPromise=Promise.resolve();
async function editTransaction(t=null,defaultAccount=null,origin=null,bulkEdit=null,defaultDate=null){const viewKey=currentTransactionViewKey;const grid=document.querySelector("#accountContent .financial-grid");const focused=grid?._gridApi?.getFocusedCell();const position=t&&viewKey&&(origin||(focused?{rowIndex:focused.rowIndex,column:focused.column.getColId()}:null));const editPosition=position&&Number.isInteger(position.rowIndex)&&position.rowIndex>=0?{...position,viewKey,scrollTop:grid?.querySelector(".ag-body-viewport")?.scrollTop??grid?._gridApi?.getVerticalPixelRange?.()?.top??0,mainScrollTop:document.querySelector("main")?.scrollTop??0,windowScrollY:window.scrollY}:null;async function withEditFocus(action){editorRefreshFocus=editPosition;try{const result=await action();await databaseRefreshPromise;return result;}finally{editorRefreshFocus=null;}}if(!window.MFPRealData){alert("Open a budget in Settings first.");return;}if(window.MFPRealData&&t?.id){try{t=await window.MFPInstalledDatabase.getTransactionForEdit(t.id);defaultAccount=t.account;}catch(e){alert("Cannot edit transaction: "+e.message);return;}}if(window.MFPRealData&&t?.splitCounterpart){const parent=sampleTransactions.find(x=>x.id===t.splitParentId);if(!parent){alert("Original split transaction is unavailable.");return;}t=parent;defaultAccount=parent.account;}
 const baseline=window.MFPRealData?(t?._occ||await window.MFPInstalledDatabase.captureConcurrency()):null;
 TransactionEditor.open({transaction:t,accounts:accountsInDisplayOrder(),transactions:window.MFPRealData?(t?[t]:[]):sampleTransactions,defaultAccount:defaultAccount||activeAccount?.name,defaultDate,onSave:(next,old)=>withEditFocus(()=>saveTransaction(next,old,baseline)),onDelete:window.MFPRealData?t=>withEditFocus(()=>window.MFPInstalledDatabase.deleteSelectedTransactions([t.id],t._occ||baseline)):null,onConflict:window.MFPRealData?async()=>{if(bulkEdit)return;await new Promise(resolve=>setTimeout(resolve,120));await loadInstalledRecords();return editTransaction(t?{id:t.id}:null,defaultAccount,null,null,defaultDate);}:null,bulkEdit,onFinish:bulkEdit?.onFinish||((importDuplicateVisit&&String(t?.id)===importDuplicateVisit.id)?reason=>{if(reason!=="cancelled")return;if(modalClosePending)window.addEventListener("popstate",()=>returnToImportDuplicate(),{once:true});else queueMicrotask(returnToImportDuplicate);}:null)});return true;
}
async function runSequentialBulkEdit(ids,viewKey,hooks=null){
 if(bulkEditRunning||!ids.length)return;
 bulkEditRunning=true;
 const container=document.getElementById("accountContent");
 const active=hooks?.active||(()=>currentTransactionViewKey===viewKey&&!document.getElementById("detail").hidden&&(viewKey==="all-transactions"?document.getElementById("pageTitle").textContent==="Transactions":document.getElementById("pageTitle").classList.contains("account-register-title")));
 const completed=new Set();
 function markComplete(id){completed.add(id);if(hooks)hooks.onComplete?.(id);else{selectedTransactionIds.delete(id);container._refreshTransactionSelection?.();}}
 try{
  for(let i=0;i<ids.length&&active();i++){
   let finish;
   const result=new Promise(resolve=>{finish=resolve;});
   const opened=await editTransaction({id:ids[i]},null,null,{index:i+1,total:ids.length,onFinish:finish});
   if(!opened){markComplete(ids[i]);continue;}
   const outcome=await result;
   // Do not push a new modal history entry until the previous history.back() settles.
   if(modalClosePending)await new Promise(resolve=>window.addEventListener("popstate",resolve,{once:true}));
   await databaseRefreshPromise;
   if(outcome==="abort"||outcome==="conflict"||!active())break;
   markComplete(ids[i]);
  }
 }catch(e){alert("Bulk edit stopped: "+e.message);}
 finally{
  bulkEditRunning=false;
  if(active()&&!hooks){for(const id of completed)selectedTransactionIds.delete(id);container._refreshTransactionSelection?.();persistSelectedIds();}
 }
}
const baseDate="2026-10-01";
let activeAccount=null,selectedMonth="all",allMonth="all";
try{for(const id of JSON.parse(sessionStorage.getItem("mfp-selected-ids")||"[]"))selectedTransactionIds.add(String(id));}catch(e){}
function persistSelectedIds(){try{sessionStorage.setItem("mfp-selected-ids",JSON.stringify([...selectedTransactionIds]));}catch(e){}}
let registerValidity="all",allValidity="all";
let registerSearch="",registerSort="date-asc",registerCategory="all",registerStatus="all",allStatus="all",registerFilterOpen=false,searchClosePending=false,allSearch="",allCategory="all",allSort=localStorage.getItem("mfp-integration-all-transactions-sort-v1")||"date-asc",allFilterOpen=false,allAccountFilter=null;
function defaultActiveAccounts(){return sampleAccounts.filter(a=>!a.closed).map(a=>a.name);}
function selectedAllAccounts(){return allAccountFilter??defaultActiveAccounts();}
function customAccountFilter(){const defaults=defaultActiveAccounts(),chosen=selectedAllAccounts();return chosen.length!==defaults.length||defaults.some(n=>!chosen.includes(n));}
function monthShift(month,delta){const [y,m]=month.split("-").map(Number);const d=new Date(Date.UTC(y,m-1+delta,1));return d.toISOString().slice(0,7);}
function labelMonth(month){const [y,m]=month.split("-").map(Number);return new Date(Date.UTC(y,m-1,1)).toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});}
// Period tokens preserve existing YYYY-MM drilldowns and saved view state.
const transactionMonthNames=Array.from({length:12},(_,i)=>new Date(Date.UTC(2000,i,1)).toLocaleDateString("en-US",{month:"long",timeZone:"UTC"}));
function transactionPeriodParts(period){const v=String(period||"all");return {year:/^\d{4}(?:-\d{2})?$/.test(v)?v.slice(0,4):"all",month:/^\d{4}-\d{2}$/.test(v)?v.slice(5):/^\d{2}$/.test(v)?v:"all"};}
function transactionPeriod(year,month){return year==="all"?month:month==="all"?year:year+"-"+month;}
function matchesTransactionPeriod(date,period){const p=transactionPeriodParts(period);return (p.year==="all"||date.slice(0,4)===p.year)&&(p.month==="all"||date.slice(5,7)===p.month);}
function transactionPeriodCriteria(criteria,period){const p=transactionPeriodParts(period);if(p.month!=="all")criteria.push("Month: "+transactionMonthNames[Number(p.month)-1]);if(p.year!=="all")criteria.push("Year: "+p.year);}
function setTransactionYears(select,years,selected=select.value||"all"){const current=String(new Date().getFullYear());const values=[...new Set([current,...years,selected].map(String).filter(v=>/^\d{4}$/.test(v)))].sort().reverse();select.replaceChildren(new Option("All years","all"),...values.map(v=>new Option(v,v)));select.value=selected;}
function transactionPeriodFields(field,period,years=[]){const p=transactionPeriodParts(period),month=document.createElement("select"),year=document.createElement("select");month.setAttribute("aria-label","Filter by month");year.setAttribute("aria-label","Filter by year");month.add(new Option("All months","all"));transactionMonthNames.forEach((name,i)=>month.add(new Option(name,String(i+1).padStart(2,"0"))));month.value=p.month;setTransactionYears(year,years,p.year);field("Month",month);field("Year",year);return {month,year,value:()=>transactionPeriod(year.value,month.value)};}
function addText(parent,tag,cls,value){const el=document.createElement(tag);if(cls)el.className=cls;el.textContent=value;parent.append(el);return el;}
function updateTransactionPosition(){const root=document.getElementById("accountContent");const indicator=root?.querySelector(".transaction-position");if(!indicator)return;const rows=[...root.querySelectorAll("article.transaction")];const total=Number(indicator.dataset.total)||0;if(!rows.length){indicator.textContent="Viewing 0 of "+total+" transactions";return;}let first=-1,last=-1;for(let i=0;i<rows.length;i++){const rect=rows[i].getBoundingClientRect();if(rect.bottom>0&&rect.top<window.innerHeight){if(first<0)first=i;last=i;}}indicator.textContent=first<0?"Loaded "+rows.length+" of "+total+" transactions":"Viewing "+(first+1)+"–"+(last+1)+" of "+total+" transactions";}
window.addEventListener("scroll",updateTransactionPosition,{passive:true});
window.addEventListener("resize",updateTransactionPosition);
function filterDescription(parent,matched,total,criteria,onClear){const active=criteria.length>0;if(!active)return null;const bar=addText(parent,"div","filter-summary"+(active?" is-filtered":""),"");const description=addText(bar,"span","",active?"Filtered: "+matched+" of "+total+" transactions — "+criteria.join(" · "):total+" transactions");if(active){const clear=addText(bar,"button","filter-clear","Clear filters");clear.type="button";clear.onclick=onClear;}return bar;}
function updateFilterToggle(button,active){button.classList.toggle("has-active-filters",active);button.setAttribute("aria-label",active?"Search filters active":"Search filters");}
function customCategoryPicker(select){return select;}

function clearableInput(input){if(input.dataset.clearable==="true")return;input.dataset.clearable="true";const wrap=document.createElement("span");wrap.className="clearable-input";input.parentNode.insertBefore(wrap,input);wrap.append(input);const clear=document.createElement("button");clear.type="button";clear.className="clear-input-button";clear.tabIndex=-1;clear.addEventListener("pointerdown",e=>e.preventDefault());clear.textContent="×";clear.setAttribute("aria-label","Clear "+(input.getAttribute("aria-label")||input.placeholder||"field"));clear.onclick=()=>{input.value="";input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));input.focus();};wrap.append(clear);const update=()=>{clear.hidden=!input.value;};input.addEventListener("input",update);input.addEventListener("change",update);update();}
function bulkStatusControls(bar,refresh){
 const controls=[];
 for(const [field,label,choices] of [["bank","Bank Status…",[["uncleared","Uncleared"],["cleared","Cleared"],["reconciled","Reconciled"]]]]){
 const select=document.createElement("select");select.setAttribute("aria-label",label);select.add(new Option(label,""));for(const [value,title] of choices)select.add(new Option(title,value));bar.append(select);controls.push(select);
 select.onchange=async()=>{const value=select.value;if(!value)return;const targets=window.MFPRealData?[...selectedTransactionIds].map(id=>({id})):sampleTransactions.filter(t=>selectedTransactionIds.has(t.id));if(!targets.length){select.value="";return;}for(const c of controls)c.disabled=true;try{if(window.MFPRealData){await window.MFPInstalledDatabase.setSelectedTransactionStatus(targets.map(t=>t.id),field,value,await window.MFPInstalledDatabase.captureConcurrency());}else{for(const t of targets){t.cleared=value!=="uncleared";t.reconciled=value==="reconciled";if(!t.reconciled)delete t.reconciliation_id;}}selectedTransactionIds.clear();refresh();}catch(e){alert("Status update failed: "+e.message);}finally{select.value="";for(const c of controls)c.disabled=false;}};
 }return controls;
}
function statusFilters(add,bank,validity,change){
 for(const [label,value,choices,key] of [["Bank Status",bank,[["all","All"],["uncleared","Uncleared"],["cleared","Cleared"],["reconciled","Reconciled"],["cleared-or-reconciled","Cleared or Reconciled"]],"bank"]]){
 const select=document.createElement("select");select.setAttribute("aria-label",label);for(const [v,t] of choices)select.add(new Option(t,v));select.value=value;add(label,select);select.closest(".filter-field")?.classList.add("search-status-field");select.onchange=()=>change(key,select.value);
 }
}
function matchesStatusFilters(t,bank,validity){return bank==="all"||matchesBankStatus(t,bank);}
function appendStatusCriteria(criteria,bank,validity){if(bank!=="all")criteria.push("Bank Status: "+statusFilterLabel(bank));}
let searchReturnGrid=false;
function positionSearchPopup(){const panel=document.querySelector(".register-filter-panel:not([hidden])"),trigger=document.querySelector("#accountContent .filter-toggle:not(.grid-add-button)");if(!panel||!trigger)return;const vv=window.visualViewport,w=vv?.width||window.innerWidth,height=vv?.height||window.innerHeight,x=vv?.offsetLeft||0,y=vv?.offsetTop||0,r=trigger.getBoundingClientRect();const width=Math.min(420,w-16);panel.style.width=width+"px";panel.style.left=Math.max(x+8,Math.min(r.left,x+w-width-8))+"px";const top=Math.max(y+8,Math.min(r.bottom+6,y+height- Math.min(panel.scrollHeight+16,height-16)-8));panel.style.top=top+"px";panel.style.maxHeight=Math.max(80,y+height-top-8)+"px";}
function openSearchPopup(panel){panel.setAttribute("role","dialog");panel.setAttribute("aria-modal","false");positionSearchPopup();panel.querySelector('input[type="search"]')?.focus({preventScroll:true});}
function returnSearchFocus(){requestAnimationFrame(()=>{if(document.querySelector(".register-filter-panel:not([hidden])"))return;const trigger=document.querySelector("#accountContent .filter-toggle:not(.grid-add-button)");const grid=document.querySelector("#accountContent .financial-grid");if(searchReturnGrid&&grid?._restoreSearchFocus)grid._restoreSearchFocus();else trigger?.focus({preventScroll:true});searchReturnGrid=false;});}
document.addEventListener("pointerdown",e=>{const panel=document.querySelector(".register-filter-panel:not([hidden])");if(panel&&!panel.contains(e.target)&&!e.target.closest(".filter-toggle:not(.grid-add-button),.custom-category-menu"))panel.querySelector(".search-panel-close")?.click();},true);
window.addEventListener("resize",positionSearchPopup);window.addEventListener("scroll",positionSearchPopup,{passive:true});window.visualViewport?.addEventListener("resize",positionSearchPopup);window.visualViewport?.addEventListener("scroll",positionSearchPopup);
function renderRegister(){
 if(window.MFPRealData)return renderSqlTransactions("register");
 destroyGrids();
const account=activeAccount,container=document.getElementById("accountContent");container.replaceChildren();
const title=document.getElementById("pageTitle");title.textContent=account.name;const balance=addText(title,"span","account-header-balance",money(account.balance));title.classList.add("account-register-title");const note=document.getElementById("pageText");note.textContent=(account.note||"").trim();note.hidden=!note.textContent;note.style.display=note.hidden?"none":"";
const tx=sampleTransactions.filter(t=>t.account===account.name).sort((a,b)=>a.date.localeCompare(b.date));
const tools=addText(container,"div","register-tools","");
function toolControl(className,title,control){const wrap=addText(tools,"label",className,"");addText(wrap,"span","",title);wrap.append(control);return control;}
const search=document.createElement("input");search.type="search";search.placeholder="Payee, category, amount…";search.value=registerSearch;search.setAttribute("aria-label","Search transactions");
const sort=document.createElement("select");sort.setAttribute("aria-label","Sort transactions");
for(const [value,title] of [["date-asc","Date: oldest first"],["date-desc","Date: newest first"],["amount-asc","Amount: low to high"],["amount-desc","Amount: high to low"],["payee-asc","Payee: A to Z"],["payee-desc","Payee: Z to A"],["category-asc","Category: A to Z"],["category-desc","Category: Z to A"],["balance-asc","Balance: low to high"],["balance-desc","Balance: high to low"]]){const o=document.createElement("option");o.value=value;o.textContent=title;sort.append(o);}sort.value=registerSort;const filterButton=document.createElement("button");filterButton.type="button";filterButton.className="filter-toggle";filterButton.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg>';filterButton.setAttribute("aria-label","Search filters");filterButton.setAttribute("aria-expanded",String(registerFilterOpen));tools.append(filterButton);const filterPanel=document.createElement("section");filterPanel.className="register-filter-panel";filterPanel.setAttribute("aria-label","Search");filterPanel.hidden=!registerFilterOpen;tools.after(filterPanel);const panelHeader=document.createElement("div");panelHeader.className="search-panel-header";const panelTitle=document.createElement("strong");panelTitle.textContent="Search";const panelClose=document.createElement("button");panelClose.type="button";panelClose.className="search-panel-close";panelClose.textContent="×";panelClose.setAttribute("aria-label","Close Search panel");panelHeader.append(panelTitle,panelClose);filterPanel.append(panelHeader);function closeSearchPanel(){if(!registerFilterOpen)return;registerFilterOpen=false;filterPanel.hidden=true;returnSearchFocus();filterButton.setAttribute("aria-expanded","false");if(history.state?.screen==="register-search"){searchClosePending=true;history.back();}}filterButton.onclick=()=>{if(registerFilterOpen){closeSearchPanel();return;}registerFilterOpen=true;filterPanel.hidden=false;openSearchPopup(filterPanel);filterButton.setAttribute("aria-expanded","true");if(history.state?.screen!=="register-search")history.pushState({screen:"register-search",account:account.name},"",location.href);};panelClose.onclick=closeSearchPanel;function filterControl(title,control){const wrap=document.createElement("label");wrap.className="filter-field";const caption=document.createElement("span");caption.textContent=title;wrap.append(caption,control);filterPanel.append(wrap);}filterControl("Search transactions",search);clearableInput(search);
const period=transactionPeriodFields(filterControl,selectedMonth,tx.map(t=>t.date.slice(0,4)));period.month.onchange=period.year.onchange=()=>{selectedMonth=period.value();renderRegister();};
const category=document.createElement("select");category.setAttribute("aria-label","Filter by category");
const categories=account.onBudget?[...new Set(tx.flatMap(t=>t.splits?t.splits.filter(s=>s.type!=="transfer").map(s=>s.category):[t.type==="transfer"?"":t.category]).filter(c=>c&&TransactionLookups.isVisibleCategory(c)))].sort():[];
for(const value of ["all","__all_income__","__invalid_categories__",...categories]){const o=document.createElement("option");o.value=value;o.textContent=value==="all"?"All categories":value==="__all_income__"?"Income (this or next month)":value==="__invalid_categories__"?"All Invalid Categories":categoryLabel(value);category.append(o);}category.value=registerCategory;category.hidden=!account.onBudget;if(account.onBudget){filterControl("Category",category);customCategoryPicker(category);}
search.addEventListener("input",()=>{registerSearch=search.value;renderRegister();const input=document.querySelector(".register-filter-panel input[type=search]");if(input){input.focus();input.setSelectionRange(registerSearch.length,registerSearch.length);}});
sort.onchange=()=>{registerSort=sort.value;renderRegister();};
category.onchange=()=>{registerCategory=category.value;renderRegister();};
statusFilters(filterControl,registerStatus,registerValidity,(key,value)=>{if(key==="bank")registerStatus=value;else registerValidity=value;renderRegister();});
const baseline=account.balance-tx.reduce((s,t)=>s+t.amount,0);
const periodTx=tx.filter(t=>matchesTransactionPeriod(t.date,selectedMonth));
const query=registerSearch.trim().toLowerCase();
const visible=periodTx.filter(t=>matchesStatusFilters(t,registerStatus,registerValidity)&&(!account.onBudget||registerCategory==="all"||(registerCategory==="__all_income__"?!!(TransactionLookups.incomeCode(t.category)||(t.splits||[]).some(s=>TransactionLookups.incomeCode(s.category))):registerCategory==="__invalid_categories__"?!!TransactionLookups.categoryProblem(t,sampleAccounts):(t.splits?t.splits.some(s=>s.category===registerCategory):t.category===registerCategory)))&&(!query||[t.payee,t.category||"",t.date,String(t.amount),money(t.amount),...(t.splits||[]).map(s=>s.category||s.transferTo||"")].some(v=>v.toLowerCase().includes(query))));
const comparators={"date-asc":(a,b)=>a.date.localeCompare(b.date),"date-desc":(a,b)=>b.date.localeCompare(a.date),"amount-asc":(a,b)=>a.amount-b.amount,"amount-desc":(a,b)=>b.amount-a.amount,"payee-asc":(a,b)=>a.payee.localeCompare(b.payee),"payee-desc":(a,b)=>b.payee.localeCompare(a.payee)};
if(comparators[registerSort])visible.sort(comparators[registerSort]);
const registerCriteria=[];transactionPeriodCriteria(registerCriteria,selectedMonth);if(registerSearch.trim())registerCriteria.push('Text: "'+registerSearch.trim()+'"');if(account.onBudget&&registerCategory!=="all")registerCriteria.push("Category: "+(registerCategory==="__all_income__"?"Income (this or next month)":registerCategory==="__invalid_categories__"?"All Invalid Categories":categoryLabel(registerCategory)));appendStatusCriteria(registerCriteria,registerStatus,registerValidity);updateFilterToggle(filterButton,registerCriteria.length>0);
const beginning=baseline;

const actionPanel=document.createElement("div");actionPanel.className="selection-panel";container.append(actionPanel);
const selectionHeader=addText(actionPanel,"div","selection-header","");
const count=addText(selectionHeader,"strong","selection-count","0 selected");
const selectVisible=addText(selectionHeader,"button","action-secondary","Select all shown");
selectVisible.type="button";
const actionBar=addText(actionPanel,"div","selection-bar","");
actionBar.hidden=true;
const clearSelection=addText(actionBar,"button","action-secondary","Clear");
clearSelection.type="button";
const categoryAction=document.createElement("select");categoryAction.setAttribute("aria-label","Change category for selected transactions");
const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent="Change Category…";categoryAction.append(placeholder);
for(const name of categories){const option=document.createElement("option");option.value=name;option.textContent=name;categoryAction.append(option);}
actionBar.append(categoryAction);
const moveAccount=document.createElement("select");moveAccount.setAttribute("aria-label","Move selected transactions to account");
const movePrompt=document.createElement("option");movePrompt.value="";movePrompt.textContent="Move to Account…";moveAccount.append(movePrompt);
for(const a of sampleAccounts){const opt=document.createElement("option");opt.value=a.name;opt.textContent=a.name;moveAccount.append(opt);}
actionBar.append(moveAccount);
const statusControls=bulkStatusControls(actionBar,renderRegister);
const deleteAction=addText(actionBar,"button","action-danger","Delete Selected");deleteAction.type="button";
const selectionStatus=addText(container,"p","selection-status","");
function refreshSelection(){
const n=selectedTransactionIds.size;
actionBar.hidden=n===0;
count.textContent=n+" selected";
for(const c of statusControls)c.disabled=!n;categoryAction.disabled=!n;moveAccount.disabled=!n;clearSelection.disabled=!n;deleteAction.disabled=!n;
for(const input of container.querySelectorAll("input[data-transaction-id]"))input.checked=selectedTransactionIds.has(input.dataset.transactionId);
}
selectVisible.onclick=()=>{for(const t of visible)selectedTransactionIds.add(t.id);refreshSelection();};
clearSelection.onclick=()=>{selectedTransactionIds.clear();refreshSelection();};
categoryAction.onchange=()=>{
const chosen=categoryAction.value;if(!chosen)return;
if(window.MFPRealData){alert("Database records are currently read-only.");return;}
const targets=sampleTransactions.filter(t=>selectedTransactionIds.has(t.id));
if(targets.some(t=>t.splits)&&!confirm("This will replace the category splits on selected split transactions with one category. Continue?")){categoryAction.value="";return;}
for(const t of targets){t.category=chosen;delete t.splits;}
selectionStatus.textContent="Updated category for "+targets.length+" sample transaction(s).";
selectedTransactionIds.clear();registerCategory="all";renderRegister();
};
moveAccount.onchange=()=>{
 const destination=moveAccount.value;if(!destination)return;
 const targets=sampleTransactions.filter(t=>selectedTransactionIds.has(t.id)&&t.account!==destination);
 if(!targets.length){moveAccount.value="";return;}
 if(!confirm("Move "+targets.length+" selected transaction(s) to "+destination+"? Account balances will be updated.")){moveAccount.value="";return;}
 const dest=sampleAccounts.find(a=>a.name===destination);
 if(!dest){moveAccount.value="";return;}
 for(const t of targets){
   const source=sampleAccounts.find(a=>a.name===t.account);
   if(source)source.balance-=t.amount;
   dest.balance+=t.amount;t.account=destination;
 }
 selectedTransactionIds.clear();renderRegister();
};

deleteAction.onclick=async()=>{
const targets=sampleTransactions.filter(t=>selectedTransactionIds.has(t.id));
if(!targets.length)return;
if(window.MFPRealData){if(!confirm("Delete "+targets.length+" selected transaction(s), including any linked transfers? You can Undo this operation."))return;deleteAction.disabled=true;try{await window.MFPInstalledDatabase.deleteSelectedTransactions(targets.map(t=>t.id),await window.MFPInstalledDatabase.captureConcurrency());selectedTransactionIds.clear();}catch(e){alert("Delete failed: "+e.message);deleteAction.disabled=false;}return;}
const total=targets.reduce((sum,t)=>sum+t.amount,0);
if(!confirm("Delete "+targets.length+" selected sample transaction(s)? This will change their account balances by "+money(-total)+". This action cannot be undone in this session."))return;
for(const t of targets){const i=sampleTransactions.indexOf(t);if(i!==-1)sampleTransactions.splice(i,1);const account=sampleAccounts.find(a=>a.name===t.account);if(account)account.balance-=t.amount;}
selectedTransactionIds.clear();renderRegister();
};
filterDescription(container,visible.length,tx.length,registerCriteria,()=>{selectedMonth="all";registerSearch="";registerCategory="all";registerStatus="all";registerValidity="all";renderRegister();});

if(!visible.length)addText(container,"p","note","No matching sample transactions.");
let running=beginning;const balances=new Map();for(const t of tx){running+=t.amount;balances.set(t.id,running);}const sqliteEligible=false;
transactionGrid(container,"register",visible,{refresh:refreshSelection,balances,sort:registerSort,searchButton:filterButton,sortSelect:sort,sqliteConfig:sqliteEligible?{accountId:account.id,sort:registerSort}:null});
refreshSelection();
const addButton=addText(container,"button","add-transaction register-add-bottom","+ Add Transaction");addButton.type="button";addButton.onclick=()=>editTransaction(null,account.name);
if(!window.MFPRealData)addText(container,"p","note","Demo only: changes reset when the page reloads.");
}
// In-memory per-account transaction view state; intentionally not persisted across reloads.
const transactionViewStates=new Map();
let currentTransactionViewKey=null;
function transactionViewKey(account){return account?"account:"+account.id:"all-transactions";}
function rememberTransactionView(){
 if(!currentTransactionViewKey||!(document.getElementById("pageTitle")?.classList.contains("account-register-title")||document.getElementById("pageTitle")?.textContent==="Transactions"))return;
 const state=transactionViewStates.get(currentTransactionViewKey)||{};
 const root=document.getElementById("accountContent");
 const grid=root?.querySelector(".financial-grid"),api=grid?._gridApi,cell=api?.getFocusedCell();
 if(cell)state.cell={rowIndex:cell.rowIndex,column:cell.column.getColId()};
 const viewport=grid?.querySelector(".ag-body-viewport");
 if(viewport)state.scrollTop=viewport.scrollTop;
 const active=document.activeElement;
 if(root?.contains(active)){
  if(active.closest(".financial-grid"))state.focus={kind:"grid"};
  else if(active===root.querySelector(".register-filter-panel input[type=search]"))state.focus={kind:"search"};
  else if(active===root.querySelector(".register-tools select"))state.focus={kind:"sort"};
  else if(active.closest(".register-filter-panel")){const fields=[...root.querySelectorAll(".register-filter-panel input,.register-filter-panel select,.register-filter-panel button")];state.focus={kind:"filter",index:fields.indexOf(active)};}
  else if(active.matches("button"))state.focus={kind:"button",label:active.getAttribute("aria-label")||active.title||active.textContent};
 }
 state.selected=[...selectedTransactionIds];
 state.panelOpen=!!root?.querySelector(".register-filter-panel:not([hidden])");
 transactionViewStates.set(currentTransactionViewKey,state);
}
function showRegister(account,fromHistory=false){rememberTransactionView();const same=activeAccount?.name===account.name&&document.getElementById("pageTitle").classList.contains("account-register-title");if(!same)destroyGrids(false);if(!fromHistory)history.pushState({screen:"register",account:account.name},"","#account="+encodeURIComponent(account.name));
activeAccount=account;const view=transactionViewStates.get(transactionViewKey(account));selectedMonth=view?.month??"all";registerSearch=view?.search??"";registerSort=view?.sort??"date-asc";registerCategory=view?.category??"all";registerStatus=view?.status??"all";registerValidity="all";registerFilterOpen=!!view?.panelOpen;selectedTransactionIds.clear();for(const id of view?.selected||[])selectedTransactionIds.add(String(id));currentTransactionViewKey=transactionViewKey(account);
setRegisterBack(account);
renderRegister();
if(!same&&!transferHighlight)focusPageFirst();
}


// Original AG Grid and multiline renderer, now backed directly by 100-row SQL blocks.
// The installed database never materializes its full transaction list.
function renderSqlTransactions(key,editFocus=null){
 if(currentTransactionViewKey!==transactionViewKey(key==="register"?activeAccount:null))rememberTransactionView();
 destroyGrids();
 const register=key==="register",account=register?activeAccount:null;
 const viewKey=transactionViewKey(account),savedView=transactionViewStates.get(viewKey);
 if(currentTransactionViewKey!==viewKey){selectedTransactionIds.clear();for(const id of savedView?.selected||[])selectedTransactionIds.add(String(id));currentTransactionViewKey=viewKey;}
 if(register&&savedView){selectedMonth=savedView.month??selectedMonth;registerSearch=savedView.search??registerSearch;registerSort=savedView.sort??registerSort;registerCategory=savedView.category??registerCategory;registerStatus=savedView.status??registerStatus;}
 if(!register&&savedView){allMonth=savedView.month??"all";allSearch=savedView.search??allSearch;allSort=savedView.sort??allSort;allCategory=savedView.category??allCategory;allStatus=savedView.status??allStatus;allAccountFilter=savedView.accounts??allAccountFilter;}
 if(!register)activeAccount=null;
 const container=document.getElementById("accountContent");container.replaceChildren();
 const title=document.getElementById("pageTitle");title.textContent=register?account.name:"Transactions";title.classList.toggle("account-register-title",register);if(register)addText(title,"span","account-header-balance",money(account.balance));
 const pageNote=document.getElementById("pageText");pageNote.textContent=register?(account.note||"").trim():"";pageNote.hidden=!pageNote.textContent;pageNote.style.display=pageNote.hidden?"none":"";
 const controls=addText(container,"div","register-tools","");
 const filterButton=addText(controls,"button","filter-toggle","");filterButton.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg>';filterButton.type="button";filterButton.title="Search filters";filterButton.setAttribute("aria-label","Search filters");
 const sort=document.createElement("select");sort.setAttribute("aria-label","Sort transactions");
 for(const [v,label] of [["date-asc","Date: oldest first"],["date-desc","Date: newest first"],["amount-asc","Amount: low to high"],["amount-desc","Amount: high to low"],["payee-asc","Payee: A to Z"],["payee-desc","Payee: Z to A"]])sort.add(new Option(label,v));
 if(!register)allSort=localStorage.getItem("mfp-integration-all-transactions-sort-v1")||allSort;sort.value=register?registerSort:allSort;sort.style.maxWidth="170px";controls.append(sort);
 const filterPanel=document.createElement("section");filterPanel.className="register-filter-panel";filterPanel.setAttribute("aria-label","Search");filterPanel.hidden=!savedView?.panelOpen;controls.after(filterPanel);
 const header=addText(filterPanel,"div","search-panel-header","");addText(header,"strong","","Search");const close=addText(header,"button","search-panel-close","×");
 const filters={search:register?registerSearch:allSearch,month:register?selectedMonth:allMonth,category:register?registerCategory:allCategory,status:register?registerStatus:allStatus,accountIds:null};
 function field(label,control){const wrap=addText(filterPanel,"label","filter-field","");addText(wrap,"span","",label);wrap.append(control);return control;}
 const search=document.createElement("input");search.type="search";search.value=filters.search;search.placeholder="Payee, account, category…";field("Search transactions",search);
 const period=transactionPeriodFields(field,filters.month,Array.from({length:30},(_,i)=>String(new Date().getFullYear()-i)));const {month,year}=period;
 window.MFPInstalledDatabase.queryGridBlock({yearsOnly:true,accountId:register?account.id:undefined}).then(result=>{if(year.isConnected&&Array.isArray(result.years))setTransactionYears(year,result.years,year.value);}).catch(err=>console.warn("Transaction years unavailable",err));
 const category=document.createElement("select");category.add(new Option("All categories","all"));category.add(new Option("Income (this or next month)","__all_income__"));category.add(new Option("Invalid Categories","__invalid_categories__"));for(const c of TransactionLookups.categoryMatches(""))category.add(new Option(c.name,c.key));category.value=filters.category;field("Category",category);
 const bank=document.createElement("select");for(const [v,t] of [["all","All bank statuses"],["uncleared","Uncleared"],["cleared","Cleared"],["reconciled","Reconciled"],["cleared-or-reconciled","Cleared or reconciled"]])bank.add(new Option(t,v));bank.value=filters.status;field("Bank status",bank);

 const accounts=document.createElement("div");let refreshAccountPicker=()=>{};let closeAccountPicker=()=>{};
 if(!register){
  const wrap=addText(filterPanel,"div","filter-field","");addText(wrap,"span","","Accounts");accounts.className="custom-category-picker";wrap.append(accounts);
  const trigger=addText(accounts,"button","custom-category-trigger","");trigger.type="button";trigger.setAttribute("aria-label","Filter accounts");trigger.setAttribute("aria-expanded","false");
  const menu=addText(accounts,"div","custom-category-menu","");menu.hidden=true;
  const checks=[],initial=new Set(selectedAllAccounts()),groups=accountDisplayGroups();
  const reset=addText(menu,"button","custom-category-option","Select all active");reset.type="button";
  const clear=addText(menu,"button","custom-category-option","Clear");clear.type="button";
  let closedItems=null,closedHeading=null;
  refreshAccountPicker=()=>{const selected=checks.filter(([,b])=>b.checked).map(([a])=>a),active=groups.slice(0,2).flatMap(([,items])=>items);trigger.textContent=selected.length===active.length&&selected.every(a=>!a.closed)?"All active accounts":selected.length===1?selected[0].name:selected.length+" accounts selected";};
  function collapseClosed(){if(!closedItems)return;closedItems.hidden=true;closedHeading.setAttribute("aria-expanded","false");closedHeading.textContent="▸ Closed Accounts ("+groups[2][1].length+")";}
  function changed(){refreshAccountPicker();apply();refreshFloatingActions();}
  for(const [title,items] of groups){
   const group=addText(menu,"div","account-filter-group","");
   let parent=group;
   if(title==="Closed Accounts"){
    closedHeading=addText(group,"button","custom-category-option","");closedHeading.type="button";closedHeading.dataset.mfpTreeToggle="1";closedHeading.style.cssText="display:block;width:100%;text-align:left;font-weight:700;background:#e8eff5;padding:8px";
    closedItems=addText(group,"div","","");parent=closedItems;collapseClosed();
    closedHeading.onclick=()=>{if(!closedItems.hidden)collapseClosed();else{closedItems.hidden=false;closedHeading.setAttribute("aria-expanded","true");closedHeading.textContent="▾ Closed Accounts ("+items.length+")";}refreshFloatingActions();};
   }else{const heading=addText(group,"div","custom-category-option",title);heading.style.cssText="font-weight:700;background:#e8eff5;padding:8px";}
   for(const a of items){const label=addText(parent,"label","custom-category-option account-filter-item","");label.style.cssText="display:flex;white-space:normal;box-sizing:border-box";const box=document.createElement("input");box.type="checkbox";box.checked=initial.has(a.name);label.append(box,document.createTextNode(" "+a.name));checks.push([a,box]);box.onchange=changed;}
  }
  filters.accountIds=()=>checks.filter(([,b])=>b.checked).map(([a])=>a.id);
  reset.onclick=()=>{for(const [a,b] of checks)b.checked=!a.closed;changed();};clear.onclick=()=>{for(const [,b] of checks)b.checked=false;changed();};
  closeAccountPicker=()=>{if(floatingSelect?.menu===menu)closeFloatingSelect(false,false);collapseClosed();};
  trigger.onclick=()=>{if(floatingSelect?.menu===menu){closeAccountPicker();trigger.focus({preventScroll:true});return;}collapseClosed();menu.scrollTop=0;openFloatingActions(trigger,menu);};
  menu.addEventListener("toggle",e=>{if(e.newState==="closed")collapseClosed();});
  refreshAccountPicker();
 }
 let priorGridFocus=null,lastGridFocus=savedView?.cell?{...savedView.cell}:null;
 function open(){const grid=container.querySelector(".financial-grid");const api=grid?._gridApi;const cell=api?.getFocusedCell();priorGridFocus=cell?{rowIndex:cell.rowIndex,column:cell.column.getColId()}:lastGridFocus?{...lastGridFocus}:null;searchReturnGrid=!!priorGridFocus;filterPanel.hidden=false;filterButton.setAttribute("aria-expanded","true");openSearchPopup(filterPanel);}
 function shut(){closeAccountPicker();filterPanel.hidden=true;filterButton.setAttribute("aria-expanded","false");if(priorGridFocus){const focus={...priorGridFocus};lastGridFocus=focus;const restore=()=>{const grid=container.querySelector(".financial-grid");if(grid?._restoreSqlFocus)grid._restoreSqlFocus(focus);else requestAnimationFrame(restore);};requestAnimationFrame(restore);}else filterButton.focus({preventScroll:true});}
 filterButton.setAttribute("aria-expanded",String(!filterPanel.hidden));filterButton.onclick=()=>filterPanel.hidden?open():shut();close.onclick=shut;filterPanel.addEventListener("keydown",e=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();shut();}});
 const panel=addText(container,"div","selection-panel","");
 const headerSel=addText(panel,"div","selection-header","");const selectedCount=addText(headerSel,"strong","selection-count","0 selected");
 const selectShown=addText(headerSel,"button","action-secondary","Select All");selectShown.type="button";
 const actions=addText(panel,"div","selection-bar","");actions.hidden=true;
 const clear=addText(actions,"button","action-secondary","Clear selection");clear.onclick=()=>{selectedTransactionIds.clear();refreshSelection();};
 const editSelected=addText(actions,"button","action-secondary","Bulk Edit");editSelected.type="button";editSelected.title="Edit selected transactions one at a time";
 const bulkCategory=document.createElement("select");bulkCategory.add(new Option("Change Category…",""));for(const c of TransactionLookups.categoryMatches(""))bulkCategory.add(new Option(c.name,c.key));actions.append(bulkCategory);const bulkIncome=document.createElement("select");bulkIncome.add(new Option("Choose Income Type",""));for(const t of ["Ignore","Social Security","Self-Employment","W2 Wages","Pension","Interest","Dividends","Capital Gains","Other Taxable","Non-Taxable","Traditional Distribution","Roth Conversion"])bulkIncome.add(new Option(t==="Ignore"?"Budget Only (Not Income)":t==="Non-Taxable"?"Non-Taxable Income":t,t));bulkIncome.hidden=true;bulkIncome.style.display="none";actions.append(bulkIncome);
 const move=document.createElement("select");move.add(new Option("Move to Account…",""));for(const [title,items] of accountDisplayGroups().slice(0,2)){const group=document.createElement("optgroup");group.label=title;for(const a of items)group.append(new Option(a.name,a.name));move.append(group);}actions.append(move);
 const bulkBank=document.createElement("select");for(const [v,t] of [["","Bank status…"],["uncleared","Uncleared"],["cleared","Cleared"],["reconciled","Reconciled"]])bulkBank.add(new Option(t,v));actions.append(bulkBank);

 const remove=addText(actions,"button","action-danger","Delete Selected");
 const summary=addText(container,"div","filter-summary","");summary.hidden=true;
 const status=addText(container,"p","note","");status.hidden=true;
 let summaryGeneration=0,gridBaseline=null;
 function updateSqlSummary(){
  const generation=++summaryGeneration,opts=options(),criteria=[];
  if(filters.search)criteria.push('Search: '+filters.search);
  transactionPeriodCriteria(criteria,filters.month);
  if(filters.category!=="all")criteria.push('Category: '+(filters.category==='__invalid_categories__'?'Invalid Categories':filters.category==='__all_income__'?'Income (this or next month)':filters.category));
  if(filters.status!=="all")criteria.push('Bank: '+filters.status);

  if(!register&&allAccountFilter!==null)criteria.push('Accounts: '+(filters.accountIds?.().length||0)+' selected');
  const active=criteria.length>0;
  updateFilterToggle(filterButton,active);
  Promise.all([
   window.MFPInstalledDatabase.queryGridBlock({...opts,limit:1}),
   window.MFPInstalledDatabase.queryGridBlock({accountId:register?account.id:undefined,accountIds:register?undefined:sampleAccounts.filter(a=>!a.closed).map(a=>a.id),limit:1})
  ]).then(([matched,all])=>{
   if(generation!==summaryGeneration||!container.isConnected)return;
   gridBaseline=matched._occ;
   const total=all.total,filtered=matched.total;
   const label=container.querySelector(".transaction-account-total");
   if(label)label.textContent="Total: "+total.toLocaleString()+" transactions"+(active?" · Filtered: "+filtered.toLocaleString():"");
   summary.replaceChildren();summary.hidden=!active;
   if(active){addText(summary,"span","","Filtered: "+filtered.toLocaleString()+" of "+total.toLocaleString()+" transactions — "+criteria.join(" · "));const clear=addText(summary,"button","filter-clear","Clear filters");clear.type="button";clear.onclick=()=>{
    search.value="";month.value="all";year.value="all";category.value="all";bank.value="all";
    if(!register){allAccountFilter=null;for(const checkbox of accounts.querySelectorAll("input[type=checkbox]"))checkbox.checked=!!sampleAccounts.find(a=>a.name===checkbox.closest("label")?.textContent?.trim()&&!a.closed);refreshAccountPicker();}
    apply();
   };}
  }).catch(err=>console.warn("Transaction filter summary unavailable",err));
 }
 function refreshSelection(){const state=transactionViewStates.get(viewKey)||{};state.selected=[...selectedTransactionIds];transactionViewStates.set(viewKey,state);selectedCount.textContent=selectedTransactionIds.size+" selected";actions.hidden=!selectedTransactionIds.size;persistSelectedIds();for(const x of container.querySelectorAll("input[data-transaction-id]"))x.checked=selectedTransactionIds.has(String(x.dataset.transactionId));}
 container._refreshTransactionSelection=refreshSelection;
 const gridHolder=addText(container,"div","sql-transaction-grid","");
 let gridApi=null;
 function options(){return {direct:true,sort:sort.value,search:filters.search,month:filters.month,category:filters.category,status:filters.status,accountId:register?account.id:undefined,accountIds:register?undefined:filters.accountIds?.()};}
 function draw(editFocus=null){status.hidden=true;gridBaseline=null;updateSqlSummary();const oldGrid=gridHolder.querySelector(".financial-grid"),oldCell=oldGrid?._gridApi?.getFocusedCell();if(oldCell){lastGridFocus={rowIndex:oldCell.rowIndex,column:oldCell.column.getColId()};if(!filterPanel.hidden&&!priorGridFocus)priorGridFocus={...lastGridFocus};}controls.append(filterButton,sort);controls.after(filterPanel);gridHolder.replaceChildren();const opts=options();if(!register&&opts.accountIds?.length===0){status.textContent="No accounts selected";status.hidden=false;return;}controls.after(filterPanel);gridApi=transactionGrid(gridHolder,key,[],{refresh:refreshSelection,sort:sort.value,sortSelect:sort,sqliteConfig:opts,searchButton:filterButton,editFocus});controls.after(filterPanel);const newGrid=gridHolder.querySelector(".financial-grid");if(newGrid)newGrid.addEventListener("focusin",()=>{const c=newGrid._gridApi?.getFocusedCell();if(c)lastGridFocus={rowIndex:c.rowIndex,column:c.column.getColId()};});refreshSelection();if(!editFocus&&lastGridFocus&&filterPanel.hidden){const focus={...lastGridFocus};let attempts=0;const restore=()=>{const host=gridHolder.querySelector(".financial-grid");if(host?._restoreSqlFocus)host._restoreSqlFocus(focus);else if(++attempts<30)requestAnimationFrame(restore);};requestAnimationFrame(restore);}}
 function apply(){filters.search=search.value;filters.month=period.value();filters.category=category.value;filters.status=bank.value;if(register){registerSearch=filters.search;selectedMonth=filters.month;registerCategory=filters.category;registerStatus=filters.status;}else{allMonth=filters.month;allSearch=filters.search;allCategory=filters.category;allStatus=filters.status;const chosen=accountsInDisplayOrder().filter(a=>filters.accountIds?.().includes(a.id));allAccountFilter=chosen.length===defaultActiveAccounts().length&&chosen.every(a=>!a.closed)?null:chosen.map(a=>a.name);}saveView();draw();}
 for(const x of [search,month,year,category,bank])x.addEventListener("change",apply);search.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.isComposing){e.preventDefault();search.blur();}});
 const saveView=()=>{const state=transactionViewStates.get(viewKey)||{};Object.assign(state,{search:filters.search,month:filters.month,category:filters.category,status:filters.status,sort:sort.value,accounts:!register?selectedAllAccounts():undefined,selected:[...selectedTransactionIds]});transactionViewStates.set(viewKey,state);};
 for(const el of [search,month,year,category,bank,sort,accounts])el.addEventListener("change",saveView);
 container.addEventListener("focusin",()=>{if(currentTransactionViewKey===viewKey)rememberTransactionView();});
 container.addEventListener("focusout",()=>{if(currentTransactionViewKey===viewKey)rememberTransactionView();});
 container.addEventListener("scroll",()=>{if(currentTransactionViewKey===viewKey)rememberTransactionView();},true);
 sort.onchange=()=>{if(register)registerSort=sort.value;else {allSort=sort.value;localStorage.setItem("mfp-integration-all-transactions-sort-v1",allSort);}saveView();draw();};
 if(savedView&&!editFocus){requestAnimationFrame(()=>{if(!container.isConnected)return;let restoreAttempts=0;const restore=()=>{if(!container.isConnected)return;const grid=container.querySelector(".financial-grid"),api=grid?._gridApi,viewport=grid?.querySelector(".ag-body-viewport");if(!api||!viewport){if(++restoreAttempts<40)requestAnimationFrame(restore);return;}if(Number.isFinite(savedView.scrollTop))viewport.scrollTop=savedView.scrollTop;const focus=savedView.focus;if(focus?.kind==="grid"&&savedView.cell)grid._restoreSqlFocus?.(savedView.cell);else if(focus?.kind==="sort")sort.focus({preventScroll:true});else if(focus?.kind==="search"||focus?.kind==="filter"){if(savedView.panelOpen){filterPanel.hidden=false;filterButton.setAttribute("aria-expanded","true");}if(focus.kind==="search")search.focus({preventScroll:true});else{const fields=[...filterPanel.querySelectorAll("input,select,button")];fields[focus.index]?.focus({preventScroll:true});}}else if(focus?.kind==="button"){const buttons=[...container.querySelectorAll("button")];buttons.find(b=>(b.getAttribute("aria-label")||b.title||b.textContent)===focus.label)?.focus({preventScroll:true});}};restore();});}

 async function runBulk(action,control){const ids=[...selectedTransactionIds];if(!ids.length)return;control.disabled=true;try{if(!gridBaseline)throw Error("The transaction list is still loading. Retry after it is ready.");await action(ids,gridBaseline);selectedTransactionIds.clear();persistSelectedIds();if(gridHolder.isConnected)draw();}catch(e){alert("Bulk operation failed: "+e.message);if(e.code==="MFP_OCC"){selectedTransactionIds.clear();persistSelectedIds();if(gridHolder.isConnected)draw();}}finally{control.disabled=false;if(control.tagName==="SELECT")control.value="";}}
 editSelected.onclick=async()=>{if(bulkEditRunning)return;const snapshot=[...selectedTransactionIds];if(!snapshot.length)return;editSelected.disabled=true;try{const result=await window.MFPInstalledDatabase.queryGridBlock({...options(),idsOnly:true});if(currentTransactionViewKey!==viewKey||!editSelected.isConnected)return;const chosen=new Set(snapshot),ordered=(result.ids||[]).map(String).filter(id=>chosen.delete(id));await runSequentialBulkEdit([...ordered,...chosen],viewKey);}catch(e){alert("Could not start bulk edit: "+e.message);}finally{editSelected.disabled=false;}};
 bulkCategory.onchange=()=>{const isIncome=!!TransactionLookups.incomeCode(bulkCategory.value);bulkIncome.hidden=!isIncome;bulkIncome.style.display=isIncome?"":"none";bulkIncome.value="";if(isIncome){bulkIncome.focus();return;}if(bulkCategory.value)runBulk((ids,baseline)=>window.MFPInstalledDatabase.changeSelectedTransactionCategory(ids,bulkCategory.value,baseline),bulkCategory);};bulkIncome.onchange=async()=>{if(!bulkIncome.value||!TransactionLookups.incomeCode(bulkCategory.value))return;const cat=bulkCategory.value,type=bulkIncome.value;bulkIncome.disabled=true;try{await runBulk((ids,baseline)=>window.MFPInstalledDatabase.changeSelectedTransactionCategory(ids,cat,baseline,type),bulkCategory);}finally{bulkIncome.disabled=false;bulkIncome.hidden=true;bulkIncome.style.display="none";bulkIncome.value="";}};
 move.onchange=()=>{const target=move.value;if(target&&confirm("Move "+selectedTransactionIds.size+" selected transaction(s) to "+target+"?"))runBulk((ids,baseline)=>window.MFPInstalledDatabase.moveSelectedTransactions(ids,target,baseline),move);else move.value="";};
 bulkBank.onchange=()=>{if(bulkBank.value)runBulk((ids,baseline)=>window.MFPInstalledDatabase.setSelectedTransactionStatus(ids,"bank",bulkBank.value,baseline),bulkBank);};

 remove.onclick=()=>{if(confirm("Delete "+selectedTransactionIds.size+" selected transaction(s)? You can undo this."))runBulk((ids,baseline)=>window.MFPInstalledDatabase.deleteSelectedTransactions(ids,baseline),remove);};
 selectShown.onclick=async()=>{selectShown.disabled=true;try{const result=await window.MFPInstalledDatabase.queryGridBlock({...options(),idsOnly:true});gridBaseline=result._occ;for(const id of result.ids||[])selectedTransactionIds.add(String(id));refreshSelection();}catch(e){alert("Select All failed: "+e.message);}finally{selectShown.disabled=false;}};
 draw(editFocus);
 
}
function renderAllTransactions(){
 if(window.MFPRealData)return renderSqlTransactions("all-transactions");
 destroyGrids();
 activeAccount=null;selectedTransactionIds.clear();
 const container=document.getElementById("accountContent");container.replaceChildren();
 document.getElementById("pageTitle").textContent="Transactions";
 document.getElementById("pageText").textContent="All accounts · sample transactions only.";
 const tools=addText(container,"div","register-tools","");
 
 const sort=document.createElement("select");sort.setAttribute("aria-label","Sort transactions");
 for(const [value,label] of [["date-desc","Date: newest first"],["date-asc","Date: oldest first"],["amount-asc","Amount: low to high"],["amount-desc","Amount: high to low"],["payee-asc","Payee: A to Z"],["payee-desc","Payee: Z to A"]]){const o=document.createElement("option");o.value=value;o.textContent=label;sort.append(o);}sort.querySelectorAll('option[value^="balance-"]').forEach(o=>o.remove());sort.value=allSort;
 const toggle=document.createElement("button");toggle.type="button";toggle.className="filter-toggle";toggle.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg>';toggle.setAttribute("aria-expanded",String(allFilterOpen));tools.append(toggle);
 const panel=document.createElement("section");panel.className="register-filter-panel";panel.setAttribute("aria-label","Search");panel.hidden=!allFilterOpen;tools.after(panel);
 const header=addText(panel,"div","search-panel-header","");addText(header,"strong","","Search");const close=addText(header,"button","search-panel-close","×");close.type="button";close.setAttribute("aria-label","Close Search panel");
 function closePanel(){if(!allFilterOpen)return;allFilterOpen=false;panel.hidden=true;returnSearchFocus();toggle.setAttribute("aria-expanded","false");if(history.state?.screen==="transactions-search"){searchClosePending=true;history.back();}}
 toggle.onclick=()=>{if(allFilterOpen){closePanel();return;}allFilterOpen=true;panel.hidden=false;openSearchPopup(panel);toggle.setAttribute("aria-expanded","true");history.pushState({screen:"transactions-search"},"",location.href);};
 close.onclick=closePanel;
 function field(label,control){const wrap=addText(panel,"label","filter-field","");addText(wrap,"span","",label);wrap.append(control);}
 const search=document.createElement("input");search.type="search";search.value=allSearch;search.placeholder="Payee, account, category, amount…";search.setAttribute("aria-label","Search all transactions");field("Search transactions",search);clearableInput(search);
 const period=transactionPeriodFields(field,allMonth,sampleTransactions.map(t=>t.date.slice(0,4)));period.month.onchange=period.year.onchange=()=>{allMonth=period.value();populate();};
 const category=document.createElement("select");category.setAttribute("aria-label","Filter by category");
 const cats=[...new Set(sampleTransactions.flatMap(t=>t.splits?t.splits.map(s=>s.category):[t.category]).filter(c=>c&&c!=="Split"&&TransactionLookups.isVisibleCategory(c)))].sort();
 for(const value of ["all","__all_income__","__invalid_categories__",...cats]){const o=document.createElement("option");o.value=value;o.textContent=value==="all"?"All categories":value==="__all_income__"?"Income (this or next month)":value==="__invalid_categories__"?"All Invalid Categories":categoryLabel(value);category.append(o);}category.value=allCategory;field("Category",category);customCategoryPicker(category);
 statusFilters(field,allStatus,allValidity,(key,value)=>{if(key==="bank")allStatus=value;else allValidity=value;populate();});
 const accountField=addText(panel,"div","filter-field","");addText(accountField,"span","","Accounts");
 const accountWrap=addText(accountField,"div","custom-category-picker","");
 const accountTrigger=addText(accountWrap,"button","custom-category-trigger","");accountTrigger.type="button";accountTrigger.setAttribute("aria-expanded","false");
 const accountFilter=addText(accountWrap,"div","custom-category-menu","");accountFilter.hidden=true;
 const clearEvery=addText(accountFilter,"button","custom-category-option","Clear");clearEvery.type="button";
 const accountChecks=new Map();
 function refreshAccounts(){const chosen=selectedAllAccounts();accountTrigger.textContent=!customAccountFilter()?"All active accounts":chosen.length===1?chosen[0]:chosen.length+" accounts selected";}
 function closeAccounts(){if(floatingSelect?.menu===accountFilter)closeFloatingSelect(false,false);else{accountFilter.hidden=true;accountTrigger.setAttribute("aria-expanded","false");}}
 accountTrigger.onclick=()=>{if(floatingSelect?.menu===accountFilter){closeFloatingSelect();return;}openFloatingActions(accountTrigger,accountFilter);};
 document.addEventListener("pointerdown",event=>{if(accountWrap.isConnected&&!accountWrap.contains(event.target))closeAccounts();},true);
 const activeGroup=addText(accountFilter,"div","account-filter-group","");const activeHeading=addText(activeGroup,"div","custom-category-option","Active Accounts");activeHeading.style.cssText="font-weight:700;background:#e8eff5;padding:8px";
 const closedGroup=addText(accountFilter,"div","account-filter-group","");const closedHeading=document.createElement("button");closedHeading.type="button";closedHeading.className="custom-category-option";closedHeading.dataset.mfpTreeToggle="1";closedHeading.style.cssText="display:block;width:100%;text-align:left;font-weight:700;background:#e8eff5;padding:8px";const closedItems=document.createElement("div");closedItems.hidden=true;const closedCount=sampleAccounts.filter(a=>a.closed).length;closedHeading.textContent="▸ Closed Accounts ("+closedCount+")";closedHeading.setAttribute("aria-expanded","false");closedHeading.onclick=e=>{e.stopPropagation();closedItems.hidden=!closedItems.hidden;closedHeading.setAttribute("aria-expanded",String(!closedItems.hidden));closedHeading.textContent=(closedItems.hidden?"▸ ":"▾ ")+"Closed Accounts ("+closedCount+")";refreshFloatingActions();};closedGroup.append(closedHeading,closedItems);
 for(const account of accountsInDisplayOrder()){const parent=account.closed?closedItems:activeGroup;const label=addText(parent,"label","custom-category-option account-filter-item","");label.style.display="flex";label.style.whiteSpace="normal";label.style.boxSizing="border-box";const checkbox=document.createElement("input");checkbox.type="checkbox";checkbox.checked=selectedAllAccounts().includes(account.name);label.append(checkbox,document.createTextNode(" "+account.name));accountChecks.set(account.name,checkbox);checkbox.onchange=()=>{allAccountFilter=[...accountChecks].filter(([,box])=>box.checked).map(([name])=>name);refreshAccounts();populate();};}
 clearEvery.onclick=()=>{allAccountFilter=[];for(const box of accountChecks.values())box.checked=false;refreshAccounts();populate();};refreshAccounts();
 const selectionPanel=addText(container,"div","selection-panel","");
 const selectionHeader=addText(selectionPanel,"div","selection-header","");
 const selectedCount=addText(selectionHeader,"strong","selection-count","0 selected");
 const selectShown=addText(selectionHeader,"button","action-secondary","Select all shown");selectShown.type="button";
 const actionBar=addText(selectionPanel,"div","selection-bar","");actionBar.hidden=true;
 const clear=addText(actionBar,"button","action-secondary","Clear");clear.type="button";
 const changeCategory=document.createElement("select");changeCategory.setAttribute("aria-label","Change category for selected transactions");
 changeCategory.add(new Option("Change Category…",""));const availableCategories=[...new Set(sampleTransactions.flatMap(t=>t.splits?.length?t.splits.filter(part=>part.type!=="transfer").map(part=>part.category):[t.type==="transfer"?"":t.category]).filter(Boolean))].sort();for(const name of availableCategories)changeCategory.add(new Option(categoryLabel(name),name));actionBar.append(changeCategory);
 const move=document.createElement("select");move.setAttribute("aria-label","Move selected transactions to account");
 move.add(new Option("Move to Account…",""));for(const a of sampleAccounts)move.add(new Option(a.name,a.name));actionBar.append(move);
 bulkStatusControls(actionBar,()=>{if(!window.MFPRealData)populate();});
 const remove=addText(actionBar,"button","action-danger","Delete Selected");remove.type="button";
 const statusText=addText(container,"p","selection-status","");
 let shown=[];
 function refreshSelection(){const n=selectedTransactionIds.size;selectedCount.textContent=n+" selected";actionBar.hidden=!n;for(const el of container.querySelectorAll("input[data-transaction-id]"))el.checked=selectedTransactionIds.has(el.dataset.transactionId);}
 selectShown.onclick=()=>{shown.forEach(t=>selectedTransactionIds.add(t.id));refreshSelection();};
 clear.onclick=()=>{selectedTransactionIds.clear();refreshSelection();};
 function selectedRows(){return sampleTransactions.filter(t=>selectedTransactionIds.has(t.id));}
 function readOnly(){if(window.MFPRealData){alert("Installed SQLite records are read-only until persistent editing and backup are implemented.");return true;}return false;}
 changeCategory.onchange=()=>{const value=changeCategory.value;if(!value)return;if(readOnly()){changeCategory.value="";return;}const rows=selectedRows();if(rows.some(t=>t.splits?.length)&&!confirm("Replace category splits on selected transactions?")){changeCategory.value="";return;}rows.forEach(t=>{t.category=value;delete t.splits;});selectedTransactionIds.clear();populate();};
 move.onchange=()=>{const value=move.value;if(!value)return;if(readOnly()){move.value="";return;}const rows=selectedRows().filter(t=>t.account!==value);if(!rows.length||!confirm("Move "+rows.length+" transactions to "+value+"?")){move.value="";return;}const dest=sampleAccounts.find(a=>a.name===value);if(!dest)return;rows.forEach(t=>{const src=sampleAccounts.find(a=>a.name===t.account);if(src)src.balance-=t.amount;dest.balance+=t.amount;t.account=value;});selectedTransactionIds.clear();populate();};
 
 remove.onclick=()=>{if(readOnly())return;const rows=selectedRows();if(!rows.length||!confirm("Delete "+rows.length+" selected sample transactions?"))return;rows.forEach(t=>{const i=sampleTransactions.indexOf(t);if(i>=0)sampleTransactions.splice(i,1);const a=sampleAccounts.find(a=>a.name===t.account);if(a)a.balance-=t.amount;});selectedTransactionIds.clear();populate();};
 const list=addText(container,"div","all-transactions","");
 function populate(){
  destroyGrids();tools.after(panel);tools.append(toggle,sort);list.replaceChildren();const query=allSearch.trim().toLowerCase();
  const chosenAccounts=new Set(selectedAllAccounts());const tx=sampleTransactions.filter(t=>chosenAccounts.has(t.account)&&matchesTransactionPeriod(t.date,allMonth)&&matchesStatusFilters(t,allStatus,allValidity)&&(allCategory==="all"||(allCategory==="__all_income__"?!!(TransactionLookups.incomeCode(t.category)||(t.splits||[]).some(s=>TransactionLookups.incomeCode(s.category))):allCategory==="__invalid_categories__"?!!TransactionLookups.categoryProblem(t,sampleAccounts):(t.splits?t.splits.some(s=>s.category===allCategory):t.category===allCategory)))&&(!query||[t.payee,t.account,t.category||"",categoryLabel(t.category),t.date,String(t.amount),money(t.amount),...(t.splits||[]).flatMap(s=>[s.payee||"",s.category||"",categoryLabel(s.category),s.transferTo||""])].some(v=>String(v).toLowerCase().includes(query))));
  const comparators={"date-asc":(a,b)=>a.date.localeCompare(b.date),"date-desc":(a,b)=>b.date.localeCompare(a.date),"amount-asc":(a,b)=>a.amount-b.amount,"amount-desc":(a,b)=>b.amount-a.amount,"payee-asc":(a,b)=>a.payee.localeCompare(b.payee),"payee-desc":(a,b)=>b.payee.localeCompare(a.payee)};
  if(comparators[allSort])tx.sort(comparators[allSort]);
  const allCriteria=[];transactionPeriodCriteria(allCriteria,allMonth);if(customAccountFilter())allCriteria.push("Accounts: "+selectedAllAccounts().length+" selected");if(allSearch.trim())allCriteria.push('Text: "'+allSearch.trim()+'"');if(allCategory!=="all")allCriteria.push("Category: "+(allCategory==="__all_income__"?"Income (this or next month)":allCategory==="__invalid_categories__"?"All Invalid Categories":categoryLabel(allCategory)));appendStatusCriteria(allCriteria,allStatus,allValidity);updateFilterToggle(toggle,allCriteria.length>0);filterDescription(list,tx.length,sampleTransactions.length,allCriteria,()=>{allMonth="all";allSearch="";allCategory="all";allStatus="all";allValidity="all";allAccountFilter=null;renderAllTransactions();});
  shown=tx;transactionGrid(list,"all-transactions",tx,{sort:allSort,searchButton:toggle,sortSelect:sort,refresh:refreshSelection});refreshSelection();
 }
 search.oninput=()=>{allSearch=search.value;populate();};
 category.onchange=()=>{allCategory=category.value;populate();};
 
 sort.onchange=()=>{allSort=sort.value;localStorage.setItem("mfp-integration-all-transactions-sort-v1",allSort);populate();};
 populate();
 const add=addText(container,"button","add-transaction register-add-bottom","+ Add Transaction");add.type="button";add.onclick=()=>editTransaction();
 addText(container,"p","note",window.MFPRealData?"Transaction editing and bulk status changes are available. Other bulk actions may be limited.":"Prototype: changes reset when the page reloads.");
}
const descriptions={
Accounts:"Account balances and individual account transaction registers will appear here.",
Transactions:"Search, add, and manage transactions here.",
Budget:"Monthly category balances and category maintenance.",
Import:"Preview Empower transactions.",
Reports:"Financial reports and diagnostic tools.",
Settings:"Local data, encrypted backups, and preferences will appear here."
};
let pageFocusRequest=0;
function focusPageFirst(){const request=++pageFocusRequest;requestAnimationFrame(()=>{if(request!==pageFocusRequest||document.querySelector(".editor-overlay,dialog[open],.amount-calculator-overlay"))return;const detail=document.getElementById("detail");if(detail.hidden)return;const content=document.getElementById("accountContent");const page=document.getElementById("pageTitle")?.textContent;if(["Settings","Payees"].includes(page)){const heading=content.querySelector("details.mfp-settings-accordion > summary");if(heading){focusAccordionItem(heading);return;}}const first=[...content.querySelectorAll("summary,button,input,select,textarea,a[href],[tabindex],.financial-grid")].find(x=>!x.disabled&&x.getClientRects().length&&!x.closest("[hidden]")&&!x.closest("details:not([open])")?.matches("button,input,select,textarea")&&(x.matches(".financial-grid")?!!x._focusVisibleRow:x.tabIndex>=0&&!x.closest(".financial-grid")));if(first?._focusVisibleRow)first._focusVisibleRow();else first?.focus({preventScroll:true});});}
function arrangeSettingsAccordions(){
 const host=document.getElementById("accountContent");if(!host||document.getElementById("pageTitle")?.textContent!=="Settings")return;
 if(window.MFPDisplayMode&&!host.querySelector("#mfp-display-settings")){
  const section=document.createElement("section");section.id="mfp-display-settings";section.className="panel";
  const heading=document.createElement("h3");heading.textContent="Display Mode";
  const controls=document.createElement("div");controls.className="mfp-settings-actions";controls.setAttribute("role","group");controls.setAttribute("aria-label","Display mode");
  const note=document.createElement("p");note.textContent="Desktop mode uses a wide layout for a monitor. Rotate your phone to landscape when casting.";
  const buttons=[];
  for(const [mode,label] of [["mobile","Mobile"],["desktop","Desktop"]]){
   const button=document.createElement("button");button.type="button";button.className="mfp-settings-action";button.textContent=label;buttons.push([mode,button]);controls.append(button);
   button.onclick=()=>{window.MFPDisplayMode.set(mode);refresh();};
  }
  function refresh(){for(const [mode,button] of buttons){const selected=window.MFPDisplayMode.get()===mode;button.setAttribute("aria-pressed",String(selected));button.style.background=selected?"#173a59":"white";button.style.color=selected?"white":"#173a59";button.style.border="1px solid #173a59";}}
  refresh();section.append(heading,controls,note);host.prepend(section);
 }
 if(window.MFPPwa?.updateURL&&!host.querySelector("#mfp-application-updates")){
  const section=document.createElement("section");section.id="mfp-application-updates";section.className="panel";
  const title=document.createElement("h3");title.textContent="Application Updates";
  const button=document.createElement("button");button.type="button";button.className="mfp-settings-action";button.textContent="Check for Updates";button.onclick=()=>void requestUpdateMFP(false);
  section.append(title,button);host.append(section);
 }
 const configs=[["mfp-display-settings","Display Mode"],["mfp-database-storage","Database Status"],["local-database-setup","Load / Create Budget"],["ynab4-import-settings","Import YNAB4"],["backup-recovery-settings","Backup & Recovery"],["empower-import-settings","Transaction Import Configuration"],["memory-diagnostics","Memory Diagnostics"],["mfp-dashboard-plan-settings","Dashboard Plan"],["mfp-application-updates","Application Updates"]];
 for(const [id,title] of configs){const section=host.querySelector("#"+id);if(!section||section.closest("details.mfp-settings-accordion"))continue;const details=document.createElement("details");details.className="mfp-settings-accordion";details.style.cssText="border:1px solid #b9c7d5;border-radius:9px;margin:8px 0;background:var(--panel-bg,#fff);overflow:hidden";const summary=document.createElement("summary");summary.textContent=title;summary.tabIndex=0;summary.style.cssText="padding:14px 16px;font-weight:700;cursor:pointer;min-height:20px";details.append(summary);section.before(details);details.append(section);section.style.margin="0";section.querySelector("h3")?.remove();details.addEventListener("toggle",()=>{if(details.open){for(const other of host.querySelectorAll("details.mfp-settings-accordion"))if(other!==details)other.open=false;}});}
}

// Numeric keypad tree commands: never intercept arithmetic or ordinary text entry.
function mfpTreeKey(e){
 if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey)return null;
 if(e.code==="NumpadAdd"||(e.location===3&&e.key==="+"))return true;
 if(e.code==="NumpadSubtract"||(e.location===3&&(e.key==="-"||e.key==="−")))return false;
 return null;
}
function mfpTreeTarget(el){
 if(!el?.closest||el.closest("input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable]:not([contenteditable=false]),.ag-cell-inline-editing,.amount-calculator-overlay"))return null;
 // A native details node owns its descendants; nested nodes take precedence.
 const details=el.closest("details");
 if(details){const summary=details.querySelector(":scope > summary");if(summary)return {open:details.open,focus:summary,set:expand=>{details.open=expand;}};}
 const heading=el.closest("button[data-mfp-tree-toggle]");
 const group=el.closest(".account-group,.account-filter-group");
 const toggle=heading||group?.querySelector("button[data-mfp-tree-toggle]");
 if(toggle)return {open:toggle.getAttribute("aria-expanded")==="true",focus:toggle,set:expand=>{if((toggle.getAttribute("aria-expanded")==="true")!==expand)toggle.click();}};
 // Shared account dropdowns keep the closed-account list beside its heading.
 const closed=el.closest("[data-mfp-closed-account-list]");
 const preceding=closed?.previousElementSibling;
 if(preceding?.matches("button[data-mfp-tree-toggle]"))return {open:preceding.getAttribute("aria-expanded")==="true",focus:preceding,set:expand=>{if((preceding.getAttribute("aria-expanded")==="true")!==expand)preceding.click();}};
 return null;
}
window.MFPTreeKey=mfpTreeKey;
document.addEventListener("keydown",e=>{
 const expand=mfpTreeKey(e);if(expand===null)return;
 // Custom grids implement their own tree/amount-cell behavior.
 if(e.target?.closest?.(".budget-screen-grid,.mfp-report-grid"))return;
 // Floating action pickers retain focus on their trigger, not the highlighted row.
 const floating=floatingSelect?.actions?floatingSelect:null;
 const active=floating?floating.items[floating.index]:e.target;
 const tree=mfpTreeTarget(active);if(!tree)return;
 e.preventDefault();e.stopImmediatePropagation();
 if(tree.open!==expand&&!e.repeat)tree.set(expand);
 if(floating){refreshFloatingActions();const i=floating.items.indexOf(tree.focus);if(i>=0)highlightFloatingSelect(i);}
 else if(!expand||active===tree.focus)tree.focus.focus({preventScroll:true});
},true);

// One keyboard navigation model for Settings and Payees.
function focusAccordionItem(el){
 if(!el)return;el.focus({preventScroll:true});el.scrollIntoView?.({block:"nearest",inline:"nearest"});
}
function accordionVisible(el){
 if(el.disabled||el.tabIndex<0||!el.getClientRects().length||el.closest("[hidden],[inert]"))return false;
 for(let node=el.closest("details");node;node=node.parentElement?.closest("details")){
  if(!node.open&&!node.querySelector(":scope > summary")?.contains(el))return false;
 }
 return true;
}
function accordionItems(host){
 return [...host.querySelectorAll("summary,button,input:not([type=hidden]),select,textarea,a[href],[tabindex]")].filter(accordionVisible);
}
function handleAccordionKey(e,host,active){
 const key=e.key,vertical=key==="ArrowUp"||key==="ArrowDown",tab=key==="Tab";
 if(e.defaultPrevented||e.isComposing||e.altKey||e.metaKey)return false;
 const inside=active&&host.contains(active);
 const node=inside?active.closest("details"):null;
 const summary=node?.querySelector(":scope > summary");
 const focusedHeading=inside&&active.matches("summary");
 const ctrlArrow=e.ctrlKey&&!e.shiftKey&&vertical;
 if(key==="Escape"&&!e.ctrlKey&&!e.shiftKey){
  if(e.repeat)return false;
  let open=node;
  while(open&&!open.open)open=open.parentElement?.closest("details");
  if(!open)open=host.querySelector("details.mfp-settings-accordion[open]");
  if(!open)return false;
  open.open=false;focusAccordionItem(open.querySelector(":scope > summary"));return true;
 }
 if(!inside)return false;
 if(ctrlArrow&&node){
  if(!e.repeat){node.open=key==="ArrowDown";focusAccordionItem(summary);}
  return true;
 }
 if(e.ctrlKey)return false;
 if(focusedHeading&&!e.shiftKey&&["Enter","ArrowLeft","ArrowRight"].includes(key)){
  if(!e.repeat){node.open=key==="Enter"?!node.open:key==="ArrowRight";focusAccordionItem(active);}
  return true;
 }
 // Do not interfere with multiline editing, caret movement, or native open select controls.
 if(!tab&&(!vertical||e.shiftKey||active.matches("textarea")||active.getAttribute("aria-expanded")==="true"&&active.matches("input,select")))return false;
 const items=accordionItems(host),index=items.indexOf(active);
 if(index<0||!items.length)return false;
 const delta=key==="ArrowUp"||(tab&&e.shiftKey)?-1:1,next=index+delta;
 // Allow Tab to leave the screen at its boundaries, just as other app screens do.
 if(tab&&(next<0||next>=items.length))return false;
 focusAccordionItem(items[Math.max(0,Math.min(items.length-1,next))]);return true;
}
document.addEventListener("keydown",e=>{
 const page=document.getElementById("pageTitle")?.textContent;
 if(!["Settings","Payees","Base Household Settings","Base Household","General Settings"].includes(page)||document.getElementById("detail")?.hidden||document.querySelector(".editor-overlay,dialog[open],.amount-calculator-overlay")||floatingSelect)return;
 const host=document.getElementById("accountContent");
 if(handleAccordionKey(e,host,document.activeElement)){e.preventDefault();e.stopImmediatePropagation();}
},true);
const settingsAccordionObserver=new MutationObserver(()=>{arrangeSettingsAccordions();if(document.getElementById("pageTitle")?.textContent==="Settings"&&!document.getElementById("detail")?.hidden&&(!document.activeElement||document.activeElement===document.body||document.activeElement===document.getElementById("back")))focusPageFirst();});
settingsAccordionObserver.observe(document.getElementById("accountContent"),{childList:true,subtree:false});
async function renderBudget(){
 if(window.MFPRenderBudget)return window.MFPRenderBudget();
 addText(document.getElementById("accountContent"),"p","grid-error","Budget screen could not load. Refresh the application.");
}
function show(page,fromHistory=false,preset=null){if(!fromHistory&&window.MFPPlanning?.canLeave?.(()=>show(page,false,preset))===false)return;if(fromHistory&&window.MFPPlanning?.hasUnsavedChanges?.()&&page===document.getElementById("pageTitle")?.textContent)return;const fromScheduled=page==="Transactions"&&(fromHistory?history.state?.fromScheduled===true:!!preset?.fromScheduled);if(document.getElementById("pageTitle")?.textContent==="Scheduled Transactions")window.MFPScheduled?.rememberView();const reportFromDashboard=isReportPage(page)&&(fromHistory?history.state?.reportFromDashboard===true:!!preset?.fromDashboard);if(importDuplicateVisit&&!fromHistory){importDuplicateVisit=null;importDuplicateBackPending=false;}if(page==="Bank Reconciliation"||page==="account-reconciliation")page="Accounts";if(window.MFPReconciliation?.isActive()){const id=window.MFPReconciliation.accountId();if(!window.MFPReconciliation.leave()){if(fromHistory)history.pushState({screen:"account-reconciliation",accountId:String(id)},"","#reconcile="+encodeURIComponent(id));return;}}reconciliationBackPending=false;window.MFPEmpowerImport?.flushDraft?.();if(!fromHistory&&budgetDrill){window.MFPCloseBudgetActivityDialog?.();window.MFPIncomeExpenseReport?.closeActivity();window.MFPNetWorthReport?.closeActivity();window.MFPPayeeSpendingReport?.closeActivity();budgetDrill=null;budgetBackPending=false;}if(page&&page!=="Settings"&&!window.MFPRealData)page="Settings";if(budgetRegisterReturnAccount!==null){budgetRegisterReturnAccount=null;transferHighlight=null;transferHighlightIndex=null;}if(page==="Categories"){page="Budget";if(fromHistory)history.replaceState({screen:"Budget"},"","#Budget");}if(document.getElementById("pageTitle")?.classList.contains("account-register-title")||document.getElementById("pageTitle")?.textContent==="Transactions")rememberTransactionView();const same=!!page&&!document.getElementById("detail").hidden&&document.getElementById("pageTitle").textContent===(page==="Import"?"Transaction Import":page);destroyGrids(same);if(page==="Accounts"&&reconciliationReturn){for(const [k,v] of reconciliationReturn)refreshGridState.set(k,v);reconciliationReturn=null;}else if(page!=="Accounts")reconciliationReturn=null;if(!fromHistory)history.pushState({screen:page||"home",...(page==="Budget"?{fromHome:budgetState()==="home"}:{}),...(reportFromDashboard?{reportFromDashboard:true}:{}),...(fromScheduled?{fromScheduled:true}:{}),...(preset?.planningParent?{planningParent:preset.planningParent}:{}),...(preset?.planningScenario?{planningScenario:preset.planningScenario}:{}),...(preset?.planningPlan?{planningPlan:preset.planningPlan}:{})},"",page?"#"+encodeURIComponent(page):location.pathname+location.search);
const home=!page;
document.getElementById("home").hidden=!home;
document.getElementById("detail").hidden=home;
if(home){activeAccount=null;currentTransactionViewKey=null;window.MFPDashboard.render(document.getElementById("mfp-dashboard"),(page,preset)=>show(page,false,{...preset,fromDashboard:true}),sampleAccounts);requestAnimationFrame(()=>{if(!document.getElementById("home").hidden)window.focusMainMenuFirst?.();});}
if(!home){document.getElementById("pageTitle").classList.remove("account-register-title");document.getElementById("pageText").hidden=false;document.getElementById("pageTitle").textContent=page==="Import"?"Transaction Import":page;document.getElementById("pageText").textContent=page==="Accounts"?"On-budget and off-budget accounts, together on one screen.":page==="Transactions"?"":descriptions[page]||"";document.getElementById("pageText").hidden=!document.getElementById("pageText").textContent.trim();document.getElementById("pageText").style.display=document.getElementById("pageText").hidden?"none":"";document.getElementById("accountContent").replaceChildren();if(window.MFPPlanning?.isPage(page)){activeAccount=null;currentTransactionViewKey=null;window.MFPPlanning.render(document.getElementById("accountContent"),page,(next,planningPreset={})=>show(next,false,{planningParent:page,...planningPreset}),{fromHistory,planningScenario:history.state?.planningScenario,planningPlan:history.state?.planningPlan,returnToList:()=>{const destination=window.MFPPlanning.parent(page);if(history.state?.planningParent===destination)history.back();else if(destination){history.replaceState({screen:destination},"","#"+encodeURIComponent(destination));show(destination,true);}}});}if(page==="Accounts")renderAccounts();if(page==="Scheduled Transactions"){activeAccount=null;currentTransactionViewKey=null;window.MFPScheduled.render(document.getElementById("accountContent"),()=>show("Transactions",false,{fromScheduled:true}));}if(page==="Payees"){activeAccount=null;currentTransactionViewKey=null;window.MFPPayees.render(document.getElementById("accountContent"));}if(page==="Transactions")renderAllTransactions();if(page==="Budget"){if(preset?.month)window.MFPSetBudgetDashboardMonth?.(preset.month);renderBudget();}if(page==="Reports"){activeAccount=null;currentTransactionViewKey=null;const menu=document.createElement("div");menu.className="mfp-import-source-grid mfp-report-menu";document.getElementById("accountContent").append(menu);window.MFPIncomeExpenseReport.menu(menu,()=>show("Income and Expense"));window.MFPNetWorthReport.menu(menu,()=>show("Net Worth"));window.MFPPayeeSpendingReport.menu(menu,()=>show("Payee Spending"));window.MFPBudgetReserveReport.menu(menu,()=>show("Budget Reserve"));window.MFPAnnualBudgetWorksheet.menu(menu,()=>show("Annual Budget Worksheet"));window.MFPBudgetReconciliationReport.menu(menu,()=>show("Budget Reconciliation"));const payees=document.createElement("button");payees.type="button";payees.className="mfp-import-source-card";for(const [cls,label] of [["mfp-import-source-icon","👥"],["mfp-import-source-name","Payees"],["mfp-import-source-detail","Maintain Payee Groups"]]){const span=document.createElement("span");span.className=cls;span.textContent=label;payees.append(span);}payees.onclick=()=>show("Payees");menu.append(payees);}if(page==="Payee Spending"){activeAccount=null;currentTransactionViewKey=null;window.MFPPayeeSpendingReport.render(document.getElementById("accountContent"));}if(page==="Net Worth"){activeAccount=null;currentTransactionViewKey=null;window.MFPNetWorthReport.render(document.getElementById("accountContent"),preset);}if(page==="Income and Expense"){activeAccount=null;currentTransactionViewKey=null;window.MFPIncomeExpenseReport.render(document.getElementById("accountContent"),preset);}if(page==="Budget Reserve"){activeAccount=null;currentTransactionViewKey=null;window.MFPBudgetReserveReport.render(document.getElementById("accountContent"),fromHistory?history.state?.reserveReturn:null);}if(page==="Annual Budget Worksheet"){activeAccount=null;currentTransactionViewKey=null;window.MFPAnnualBudgetWorksheet.render(document.getElementById("accountContent"));}if(page==="Budget Reconciliation"){activeAccount=null;currentTransactionViewKey=null;window.MFPBudgetReconciliationReport.render(document.getElementById("accountContent"));}if(page==="Import"){activeAccount=null;currentTransactionViewKey=null;const host=document.getElementById("accountContent");if(window.MFPEmpowerImport)window.MFPEmpowerImport.render(host);else host.textContent="Transaction import module could not load. Refresh the application.";}if(page==="Settings"){window.MFPEmpowerImport?.settings(document.getElementById("accountContent"));window.MFPEnsureSettingsPanel?.();requestAnimationFrame(()=>{window.MFPEnsureSettingsPanel?.();window.MFPDashboard?.settings(document.getElementById("accountContent"));arrangeSettingsAccordions();if(preset?.section==="backup"){const section=document.getElementById("backup-recovery-settings");const details=section?.closest("details");if(details)details.open=true;section?.scrollIntoView({block:"start"});}});}setBackButton(page==="Budget"&&history.state?.reserveTarget?"Budget Reserve":"Dashboard");document.getElementById("back").onclick=()=>page==="Budget"?window.MFPBudgetHome():show(null);if(page==="Transactions"){setBackButton(fromScheduled?"Scheduled Transactions":"Accounts");document.getElementById("back").onclick=()=>{if(fromScheduled&&history.state?.screen==="Transactions"&&history.state?.fromScheduled)history.back();else if(fromScheduled)show("Scheduled Transactions");else show("Accounts");};}if(window.MFPPlanning?.isPage(page)){const destination=history.state?.planningPlan?.fromDashboard?null:window.MFPPlanning.parent(page);setBackButton(destination||"Dashboard");document.getElementById("back").onclick=()=>{if(destination&&history.state?.planningParent===destination)history.back();else show(destination);};}if(isReportPage(page)){const destination=reportBackDestination(page,{reportFromDashboard});setBackButton(destination||"Dashboard");document.getElementById("back").onclick=()=>show(destination);}if(page!=="Budget"&&page!=="Scheduled Transactions"&&!refreshGridState.size)focusPageFirst();}
}
document.querySelectorAll("[data-page]").forEach(button=>button.addEventListener("click",()=>show(button.dataset.page)));

window.openPrototypeModal=function(overlay,onCancel){overlay.dataset.modalOpen="true";overlay._onModalCancel=onCancel;overlay._mfpParentState=history.state;history.pushState({screen:"modal",parentScreen:history.state?.screen,parentToken:history.state?.token},"",location.href);};
let modalClosePending=false,modalReturnState=null;
window.closePrototypeModal=function(overlay){if(!overlay||!overlay.isConnected)return;overlay.dataset.modalOpen="";overlay.remove();if(history.state?.screen==="modal"){modalClosePending=true;modalReturnState=overlay._mfpParentState||null;history.back();}};
window.addEventListener("popstate",event=>{if(exitPending)return;const config=document.querySelector("dialog.mfp-import-config[open]");if(config){const screen=document.getElementById("pageTitle")?.textContent==="Settings"?"Settings":"Import";history.pushState({screen},"","#"+screen);const dialogs=[...document.querySelectorAll("dialog[open]")],top=dialogs.at(-1);if(top!==config){if(top.dispatchEvent(new Event("cancel",{cancelable:true}))&&top.open)top.close();return;}config._mfpRequestClose?.();return;}if(window.MFPImportProcessing){history.pushState({screen:"Import"},"","#Import");return;}budgetBackPending=false;if(modalClosePending){modalClosePending=false;const expected=modalReturnState;modalReturnState=null;if(expected&&event.state?.screen===expected.screen&&event.state?.token===expected.token)return;if(!expected&&event.state?.screen==="register")return;}const openModal=document.querySelector('.editor-overlay[data-modal-open="true"]');if(openModal){if(openModal._mfpRequestClose){history.pushState({screen:"modal",parentScreen:openModal._mfpParentState?.screen,parentToken:openModal._mfpParentState?.token},"",location.href);openModal._mfpRequestClose();return;}openModal.dataset.modalOpen="";openModal.remove();openModal._onModalCancel?.();return;}if(window.MFPBudgetPickerActive){history.pushState({screen:"Settings"},"","#Settings");if(document.getElementById("pageTitle")?.textContent!=="Settings"||document.getElementById("detail")?.hidden)show("Settings",true);return;}if(searchClosePending){searchClosePending=false;if(event.state?.screen==="register"||event.state?.screen==="Transactions")return;}if(allFilterOpen&&event.state?.screen!=="transactions-search"){allFilterOpen=false;const panel=document.querySelector(".register-filter-panel");const button=document.querySelector(".filter-toggle");if(panel){panel.hidden=true;returnSearchFocus();}if(button)button.setAttribute("aria-expanded","false");if(event.state?.screen==="Transactions")return;}if(registerFilterOpen&&event.state?.screen!=="register-search"){registerFilterOpen=false;const panel=document.querySelector(".register-filter-panel");const button=document.querySelector(".filter-toggle");if(panel)panel.hidden=true;if(button)button.setAttribute("aria-expanded","false");if(activeAccount&&event.state?.screen==="register")return;}const active=document.querySelector('.editor-overlay[data-modal-open="true"]');if(active){active.dataset.modalOpen="";active.remove();active._onModalCancel?.();return;}const state=event.state||{screen:"home"};
 const planningEdit=document.querySelector("#accountContent .mfp-planning")?._planningHistory;if(planningEdit&&window.MFPPlanning?.canLeave?.(()=>history.back())===false){history.pushState(planningEdit,"", "#"+encodeURIComponent(planningEdit.screen));return;}
 if(state.screen==="Budget Reserve"&&state.reserveReturn&&document.getElementById("pageTitle")?.textContent==="Budget"){document.activeElement?.blur?.();}
 if(state.screen==="Budget"&&state.reserveTarget){window.MFPSetReserveBudgetTarget?.(state.reserveTarget.month,state.reserveTarget.id);show("Budget",true);return;}
 if(state.screen==="account-reconciliation"){const account=sampleAccounts.find(a=>String(a.id)===String(state.accountId)&&!a.closed);if(account)openAccountReconciliation(account,true);else show("Accounts",true);return;}
 if(state.screen==="Import"&&importDuplicateVisit){importDuplicateVisit=null;importDuplicateBackPending=false;transferHighlight=null;transferHighlightIndex=null;rememberTransactionView();activeAccount=null;currentTransactionViewKey=null;show("Import",true);return;}
 if(state.screen==="register"&&state.importDuplicate){const account=sampleAccounts.find(a=>a.name===state.account);if(account){importDuplicateVisit={account:String(account.id),id:String(state.id)};transferHighlight=String(state.id);transferHighlightIndex=null;transactionViewStates.set(transactionViewKey(account),{month:"all",search:"",sort:"date-asc",category:"all",status:"all",panelOpen:false,selected:[]});showRegister(account,true);}return;}
 if(state.screen==="budget-activity"){
  window.MFPCloseBudgetActivityDialog?.();window.MFPIncomeExpenseReport?.closeActivity();window.MFPNetWorthReport?.closeActivity();window.MFPPayeeSpendingReport?.closeActivity();
  budgetDrill={...state.view,token:state.token};
  if(state.view?.source==="Payee Spending"){if(!document.querySelector("#accountContent .mfp-payee-spending"))show("Payee Spending",true);window.MFPPayeeSpendingReport.restoreActivity(state.view);return;}if(state.view?.source==="Net Worth"){if(!document.querySelector("#accountContent .mfp-net-worth"))show("Net Worth",true);window.MFPNetWorthReport.restoreActivity(state.view);return;}if(state.view?.source==="Income and Expense"){if(!document.querySelector("#accountContent .mfp-income-expense"))show("Income and Expense",true);window.MFPIncomeExpenseReport.restoreActivity(state.view);return;}if(state.view?.source==="Budget Reconciliation"){if(!document.querySelector("#accountContent .mfp-budget-reconciliation"))show("Budget Reconciliation",true);window.MFPBudgetReconciliationReport.restoreActivity(state.view);return;}if(!document.querySelector("#accountContent .budget-screen-grid")){window.MFPSetBudgetReturnView?.(state.view?.returnView);show("Budget",true);}
  void window.MFPRestoreBudgetActivity?.(state.view);return;
 }
 if(state.screen==="budget-register"){
  window.MFPCloseBudgetActivityDialog?.();window.MFPIncomeExpenseReport?.closeActivity();window.MFPNetWorthReport?.closeActivity();window.MFPPayeeSpendingReport?.closeActivity();budgetDrill={...state.view,token:state.token};
  const account=sampleAccounts.find(a=>a.name===state.account);
  if(account){budgetRegisterReturnAccount=String(account.id);transferHighlight=state.id;transactionViewStates.set(transactionViewKey(account),{month:"all",search:"",sort:"date-asc",category:"all",status:"all",panelOpen:false,selected:[]});showRegister(account,true);}else show("Budget",true);
  return;
 }
 if(budgetDrill){window.MFPCloseBudgetActivityDialog?.();window.MFPIncomeExpenseReport?.closeActivity();window.MFPNetWorthReport?.closeActivity();window.MFPPayeeSpendingReport?.closeActivity();budgetDrill=null;budgetRegisterReturnAccount=null;transferHighlight=null;transferHighlightIndex=null;if(state.screen==="Budget"&&document.querySelector("#accountContent .budget-screen-grid"))return;if(state.screen==="Budget Reconciliation"&&document.querySelector("#accountContent .mfp-budget-reconciliation"))return;if(state.screen==="Income and Expense"&&document.querySelector("#accountContent .mfp-income-expense"))return;if(state.screen==="Net Worth"&&document.querySelector("#accountContent .mfp-net-worth"))return;if(state.screen==="Payee Spending"&&document.querySelector("#accountContent .mfp-payee-spending"))return;}
 if(state.screen==="transactions-search"){allFilterOpen=true;const panel=document.querySelector(".register-filter-panel");const button=document.querySelector(".filter-toggle");if(panel){panel.hidden=false;if(button)button.setAttribute("aria-expanded","true");return;}show("Transactions",true);return;}if(state.screen==="register-search"){registerFilterOpen=true;const panel=document.querySelector(".register-filter-panel");const button=document.querySelector(".filter-toggle");if(panel){panel.hidden=false;if(button)button.setAttribute("aria-expanded","true");return;}const account=sampleAccounts.find(a=>a.name===state.account);if(account){show("Accounts",true);showRegister(account,true);registerFilterOpen=true;renderRegister();}return;}if(state.screen==="register"){const account=sampleAccounts.find(a=>a.name===state.account);show("Accounts",true);if(account)showRegister(account,true);}else show(state.screen==="home"?null:state.screen,true);});

if(!history.state)history.replaceState({screen:"home"},"",location.pathname+location.search);if(location.hash==="#Settings"||history.state?.screen==="Settings")show("Settings",true);if(location.hash==="#Import"||history.state?.screen==="Import")show("Import",true);if(location.hash==="#Categories"||history.state?.screen==="Categories"){history.replaceState({screen:"Budget"},"","#Budget");document.addEventListener("DOMContentLoaded",()=>show("Budget",true),{once:true});}

// Use the installed device-local SQLite database when present; keep demo data only otherwise.
async function loadInstalledRecords(event){const visibleContext=event&&window.MFPCaptureUndoContext?.();if(visibleContext&&editorRefreshFocus)visibleContext.editFocus={...editorRefreshFocus};if(event?.detail?.externalStorage&&visibleContext)visibleContext.selected=[];try{const started=performance.now();const data=await window.MFPInstalledDatabase?.loadMetadata();if(!data){window.MFPRealData=false;show("Settings",true);return;}window.MFPMemoryDiagnostics?.record("database load",{rows:data.transactions.length,ms:Math.round(performance.now()-started)});sampleAccounts.splice(0,sampleAccounts.length,...data.accounts);for(const pending of pendingAccountOrders)applyAccountOrder(sampleAccounts,pending.ids);sampleTransactions.length=0;TransactionLookups.setImportedCategories(data.categoryNames,data.visibleCategoryNames);TransactionLookups.setImportedPayees(data.payeeNames||[]);window.MFPRealData=true;selectedTransactionIds.clear();if(event?.detail?.newBudget){history.replaceState({screen:"home"},"",location.pathname+location.search);show(null,true);return;}const ctx=event?.detail?.undoContext;if(ctx?.screen==="account-reconciliation"){if(window.MFPReconciliation?.isActive())await window.MFPReconciliation.refresh({accounts:sampleAccounts});else {const a=sampleAccounts.find(a=>String(a.id)===String(ctx.accountId)&&!a.closed);if(a)openAccountReconciliation(a,true);else show("Accounts",true);}return;}if(ctx){restoreUndoContext(ctx);return;}if(visibleContext?.screen==="register"||visibleContext?.screen==="Transactions"){const now=history.state,stillRegister=visibleContext.screen==="register"&&activeAccount&&String(activeAccount.id)===String(visibleContext.accountId)&&document.getElementById("pageTitle")?.classList.contains("account-register-title"),stillAll=visibleContext.screen==="Transactions"&&document.getElementById("pageTitle")?.textContent==="Transactions";if(stillRegister||stillAll){restoreUndoContext(visibleContext,true);return;}if(now?.screen==="budget-activity"&&now.view?.source==="Payee Spending"){window.MFPPayeeSpendingReport?.refreshActivity?.(now.view);return;}if(now?.screen==="budget-activity"&&now.view?.source==="Net Worth"){window.MFPNetWorthReport?.refreshActivity?.(now.view);return;}if(now?.screen==="budget-activity"&&now.view?.source==="Income and Expense"){window.MFPIncomeExpenseReport?.refreshActivity?.(now.view);return;}}if(document.getElementById("pageTitle")?.textContent==="Bank Reconciliation"&&!document.getElementById("detail").hidden){await window.MFPReconciliation?.refresh({accounts:accountsInDisplayOrder().filter(a=>!a.closed),reset:!!event?.detail?.externalStorage});return;}const screen=!document.getElementById("detail").hidden&&document.getElementById("pageTitle")?.textContent==="Settings"?"Settings":history.state?.screen;if(screen==="budget-activity"||screen==="budget-register"){const saved=history.state,source=saved.view?.source||"Budget";if(screen==="budget-activity"&&budgetDrill&&source==="Payee Spending"){window.MFPPayeeSpendingReport?.refreshActivity?.(saved.view);return;}if(screen==="budget-activity"&&budgetDrill&&source==="Net Worth"){window.MFPNetWorthReport?.refreshActivity?.(saved.view);return;}if(screen==="budget-activity"&&budgetDrill&&source==="Income and Expense"){window.MFPIncomeExpenseReport?.refreshActivity?.(saved.view);return;}if(screen==="budget-register"&&budgetDrill&&activeAccount){renderRegister();return;}window.MFPSetBudgetReturnView?.(saved.view?.returnView);budgetDrill=null;budgetRegisterReturnAccount=null;history.replaceState({screen:source,...(saved.reportFromDashboard===true?{reportFromDashboard:true}:{})},"","#"+encodeURIComponent(source));show(source,true);}else if(screen==="register"){const a=sampleAccounts.find(x=>x.name===history.state.account);show("Accounts",true);if(a)showRegister(a,true);}else if(screen==="account-reconciliation"){const a=sampleAccounts.find(a=>String(a.id)===String(history.state.accountId)&&!a.closed);if(a)openAccountReconciliation(a,true);else {history.replaceState({screen:"Accounts"},"","#Accounts");show("Accounts",true);}}else if(screen==="Bank Reconciliation"){history.replaceState({screen:"Accounts"},"","#Accounts");show("Accounts",true);}else if(window.MFPPlanning?.isPage(screen)||screen==="Accounts"||screen==="Transactions"||screen==="Budget"||screen==="Categories"||screen==="Reports"||screen==="Budget Reconciliation"||screen==="Budget Reserve"||screen==="Annual Budget Worksheet"||screen==="Income and Expense"||screen==="Net Worth"||screen==="Payee Spending"||screen==="Payees"||screen==="Scheduled Transactions")show(screen,true);else if(screen==="Import"&&!document.querySelector("#accountContent .mfp-import-preview-stage"))show("Import",true);else if(!screen||screen==="home")show(null,true);else if(!document.getElementById("home").hidden&&!document.querySelector(".editor-overlay,dialog[open]")){history.replaceState({screen:"home"},"",location.pathname+location.search);show(null,true);}console.info("Installed local SQLite data loaded:",data.accounts.length,"accounts,",data.transactions.length,"transactions");}catch(error){console.error("Could not load installed SQLite database",error);alert("Could not load the installed SQLite database: "+error.message);}}
window.addEventListener("mfp-keep-settings",()=>{if(document.getElementById("pageTitle")?.textContent!=="Settings"||document.getElementById("detail")?.hidden)show("Settings",true);history.replaceState({screen:"Settings"},"","#Settings");});
window.addEventListener("mfp-database-installed",event=>{if(!event.detail?.externalStorage){databaseRefreshPromise=loadInstalledRecords(event);return;}const release=window.MFPInstalledDatabase.holdStorageGuard();databaseRefreshPromise=loadInstalledRecords(event).finally(release);});
let startupComplete=false;
window.MFPInstalledDatabase.initializeStorage().then(()=>loadInstalledRecords()).then(async()=>{const result=await window.MFPOneDrive?.takeResume?.();if(result?.error){show("Settings",true);alert(result.error);return false;}if(result?.purpose){window.dispatchEvent(new Event("mfp-keep-settings"));await window.MFPEnsureSettingsPanel?.();window.dispatchEvent(new CustomEvent("mfp-resume-onedrive",{detail:result}));return false;}return true;}).then(safe=>{startupComplete=true;if(safe)void requestUpdateMFP(true);}).catch(e=>{startupComplete=true;console.error("Storage startup",e);show("Settings",true);});

window.MFPCaptureUndoContext=()=>({reportFromDashboard:history.state?.reportFromDashboard===true,screen:document.getElementById("detail").hidden?"home":window.MFPReconciliation?.isActive()?"account-reconciliation":activeAccount?"register":document.getElementById("pageTitle").textContent,account:activeAccount?.name,accountId:window.MFPReconciliation?.isActive()?window.MFPReconciliation.accountId():activeAccount?.id,registerFilterOpen,allFilterOpen,month:selectedMonth,allMonth,registerSearch,registerSort,registerCategory,registerStatus,allStatus,registerValidity,allValidity,allSearch,allCategory,allSort,allAccountFilter:allAccountFilter===null?null:[...allAccountFilter],selected:[...selectedTransactionIds],scroll:window.scrollY,gridScroll:document.querySelector(".ag-body-viewport")?.scrollTop||0});
function restoreUndoContext(c,preserveHistory=false){const account=sampleAccounts.find(a=>c.accountId!=null?a.id===c.accountId:a.name===c.account);const register=c.screen==="register"||c.screen==="register-search";if(preserveHistory&&c.editFocus&&c.editFocus.viewKey===currentTransactionViewKey&&((register&&account)||c.screen==="Transactions")){activeAccount=register?account:null;transferHighlight=null;transferHighlightIndex=null;selectedTransactionIds.clear();for(const id of c.selected||[])selectedTransactionIds.add(id);renderSqlTransactions(register?"register":"all-transactions",c.editFocus);return;}if(register&&account){activeAccount=account;if(!preserveHistory)history.replaceState({screen:"register",account:account.name},"","#account="+encodeURIComponent(account.name));document.getElementById("home").hidden=true;document.getElementById("detail").hidden=false;setRegisterBack(account);}else{const page=register?"Accounts":c.screen==="transactions-search"?"Transactions":c.screen==="home"||c.screen==="modal"?null:c.screen==="Categories"?"Budget":c.screen;if(!preserveHistory)history.replaceState({screen:page||"home",...(isReportPage(page)&&c.reportFromDashboard===true?{reportFromDashboard:true}:{})},"",page?"#"+encodeURIComponent(page):location.pathname+location.search);show(page,true);}
selectedMonth=c.month||selectedMonth;allMonth=c.allMonth??"all";registerSearch=c.registerSearch||"";registerSort=c.registerSort||"date-asc";registerCategory=c.registerCategory||"all";registerStatus=c.registerStatus||"all";allStatus=c.allStatus||"all";registerValidity=c.registerValidity||(registerStatus==="invalid"?"invalid":"all");allValidity=c.allValidity||(allStatus==="invalid"?"invalid":"all");if(registerValidity==="invalid"&&registerCategory==="all")registerCategory="__invalid_categories__";if(allValidity==="invalid"&&allCategory==="all")allCategory="__invalid_categories__";registerValidity=allValidity="all";if(["invalid","unapproved"].includes(registerStatus))registerStatus="all";if(["invalid","unapproved"].includes(allStatus))allStatus="all";allSearch=c.allSearch||"";allCategory=c.allCategory||"all";allSort=c.allSort||allSort;allAccountFilter=c.allAccountFilter??null;registerFilterOpen=!!c.registerFilterOpen;allFilterOpen=!!c.allFilterOpen;selectedTransactionIds.clear();for(const id of c.selected||[])selectedTransactionIds.add(id);if(register&&account)renderRegister();else if(c.screen==="Transactions"||c.screen==="transactions-search"){const key=transactionViewKey(null),saved=transactionViewStates.get(key)||{};transactionViewStates.set(key,{...saved,month:allMonth,search:allSearch,category:allCategory,status:allStatus,sort:allSort,accounts:allAccountFilter,selected:[...selectedTransactionIds],panelOpen:allFilterOpen});renderAllTransactions();}requestAnimationFrame(()=>{window.scrollTo(0,c.scroll||0);const grid=document.querySelector(".ag-body-viewport");if(grid)grid.scrollTop=c.gridScroll||0;});}
let exitPending=false,updateCheckPending=false,lastAutoUpdate=0;
function updateSafe(){return !document.hidden&&!document.querySelector(".editor-overlay,dialog[open],.amount-calculator-overlay,.ag-cell-inline-editing,.ag-popup-editor")&&!window.MFPPlanning?.hasUnsavedChanges?.()&&!window.MFPReconciliation?.isActive?.()&&!window.MFPImportProcessing&&!document.activeElement?.matches("input:not([type=button]):not([type=checkbox]),textarea,select,[contenteditable=true]");}
function appUpdateURL(){const url=new URL(window.MFPPwa.updateURL);url.searchParams.set("install","1");const version=document.querySelector(".mfp-app-version")?.textContent.match(/v(\d+)/)?.[1];if(version)url.searchParams.set("from",version);return url.href;}
async function requestUpdateMFP(automatic=false){
 if(exitPending||updateCheckPending||!window.MFPPwa?.checkForUpdate)return;
 if(automatic){
  let deferUntil=0;try{deferUntil=Number(sessionStorage.getItem("mfp-update-deferred")||0);}catch{}
  if(!startupComplete||!updateSafe()||Date.now()<deferUntil||Date.now()-lastAutoUpdate<3000)return;lastAutoUpdate=Date.now();
 }
 updateCheckPending=true;
 const notice=document.createElement("div");notice.setAttribute("role","status");notice.textContent="Checking for MFP updates…";notice.style.cssText="position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:2147483000;background:#173a59;color:white;padding:10px 16px;border-radius:8px;box-shadow:0 2px 10px #0004;max-width:90vw;text-align:center;pointer-events:none";
 if(!automatic)document.body.append(notice);
 try{
  const result=await window.MFPPwa.checkForUpdate();
  if(!result.ready){if(!automatic)alert("MFP v"+result.published+" is up to date.");return;}
  if(automatic&&!updateSafe())return; // leave the verified update waiting
  await requestExitMFP(true,automatic);
 }catch(e){if(!automatic)alert("Update check failed: "+e.message);else console.info("MFP automatic update deferred:",e.message);}
 finally{notice.remove();updateCheckPending=false;}
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden)void requestUpdateMFP(true);});
window.addEventListener("pageshow",event=>{if(event.persisted)void requestUpdateMFP(true);});
window.addEventListener("focus",()=>{if(!document.hidden)void requestUpdateMFP(true);});
async function requestExitMFP(forUpdate=false,automatic=false){
 if(exitPending||automatic&&!updateSafe())return;
 if(document.querySelector(".editor-overlay,dialog[open],.amount-calculator-overlay")){
  alert("Finish or cancel the open editor before exiting MFP.");return;
 }
 if(window.MFPPlanning?.canLeave?.(()=>requestExitMFP(forUpdate,automatic))===false)return;
 if(window.MFPReconciliation?.isActive?.()){
  alert("Return from reconciliation before exiting MFP.");return;
 }
 if(!automatic&&!confirm(forUpdate?"Install the new MFP version and reopen?\n\nSaved changes remain in your local working budget. No check-in is needed.":"Exit MFP?\n\nSaved changes remain in your local working budget. Check in first if you need to update the external budget file."))return;
 exitPending=true;
 // A normal page, not a browser dialog: Android Back must never dismiss it
 // and reveal the previous dashboard after the database has been closed.
 const closed=document.createElement("section");
 closed.id="mfp-exit-screen";closed.tabIndex=-1;closed.setAttribute("aria-label","Exiting MFP");
 closed.style.cssText="position:fixed;inset:0;z-index:2147483647;box-sizing:border-box;background:#f1f5fb;color:#173a59;padding:24px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center;";
 const title=document.createElement("h2");title.textContent=forUpdate?"Installing MFP update…":"Closing MFP…";
 const note=document.createElement("p");note.setAttribute("role","status");note.textContent="Waiting for database, backup and check-in operations to finish safely.";
 const reopen=document.createElement("button");reopen.type="button";reopen.textContent="Reopen MFP";reopen.hidden=true;reopen.style.cssText="background:#173a59;color:white;border:0;border-radius:8px;padding:12px 24px;font:inherit;font-weight:600";
 reopen.onclick=()=>location.reload();
 closed.append(title,note,reopen);document.body.append(closed);
 const style=document.createElement("style");
 style.textContent="body > :not(#mfp-exit-screen) { visibility:hidden !important; }";
 document.head.append(style);closed.focus();
 const originalState=history.state,originalURL=location.href;
 const resetHistory=()=>history.replaceState({screen:"closed"},"",location.pathname+location.search);
 const preventBack=e=>{e.stopImmediatePropagation();if(reopen.hidden)history.replaceState(originalState,"",originalURL);else resetHistory();};
 window.addEventListener("popstate",preventBack,true);
 try{
  window.MFPEmpowerImport?.flushDraft?.();
  await window.MFPInstalledDatabase.exitApplication();
 }catch(e){
  window.removeEventListener("popstate",preventBack,true);
  style.remove();closed.remove();exitPending=false;alert(e.message||"Unable to close MFP.");return;
 }
 resetHistory();
 // Hide the actual app permanently, including any stale or delayed redraws.
 style.textContent="body > :not(#mfp-exit-screen) { display:none !important; }";
 closed.setAttribute("aria-label","MFP closed");title.textContent="MFP is closed";
 note.textContent="Your database session has ended. Use Home or your app switcher to leave MFP.";
 reopen.hidden=false;reopen.focus();
 if(forUpdate){note.textContent="Database closed safely. Activating the downloaded update…";location.replace(appUpdateURL());return;}
 if(window.MFPPwa?.updateURL){const update=document.createElement("button");update.type="button";update.textContent="Check for Updates";update.onclick=()=>location.replace(appUpdateURL());closed.append(update);}
 // Works only in browsers that allow this window to be closed by script.
 try{window.close();}catch{}
}
const undoMenuButton=document.getElementById("undoMenuButton");
document.getElementById("navigationMenuButton").onclick=()=>{
 const trigger=document.getElementById("navigationMenuButton"),existing=document.querySelector("dialog.mfp-navigation-menu[open]");
 if(existing){existing.close();return;}
 const menu=document.createElement("dialog");menu.className="mfp-navigation-menu";menu.setAttribute("aria-label","Navigation menu");
 const top=Math.max(4,trigger.getBoundingClientRect().bottom+4);menu.style.top=top+"px";menu.style.maxHeight="calc(100dvh - "+(top+4)+"px)";
 const header=document.createElement("div");header.className="mfp-navigation-heading";const heading=document.createElement("strong");heading.textContent="Menu";
 const close=document.createElement("button");close.type="button";close.className="mfp-navigation-close";close.textContent="×";close.setAttribute("aria-label","Close menu");close.onclick=()=>menu.close();header.append(heading,close);menu.append(header);
 const list=document.createElement("div");list.className="mfp-navigation-items";menu.append(list);
 let navigated=false;
 function item(page,label,symbol,disabled=false){
  const b=document.createElement("button");b.type="button";b.className="mfp-navigation-item";b.disabled=disabled;
  const icon=document.createElement("span");icon.className="symbol";icon.setAttribute("aria-hidden","true");icon.textContent=symbol;
  const name=document.createElement("strong");name.textContent=label;b.append(icon,name);
  b.onclick=()=>{navigated=true;menu.close();show(page);};list.append(b);
 }
 if(window.MFPPwa?.canInstall()){
  const install=document.createElement("button");install.type="button";install.className="mfp-navigation-item";
  const installIcon=document.createElement("span");installIcon.className="symbol";installIcon.setAttribute("aria-hidden","true");
  const logo=document.createElement("img");logo.src=document.querySelector('link[rel="icon"]')?.href||new URL("icons/mfp-618-192.png",window.MFPPwa.updateURL).href;logo.alt="";logo.width=25;logo.height=25;logo.style.cssText="display:block;object-fit:contain";installIcon.append(logo);
  const installLabel=document.createElement("strong");installLabel.textContent="Install MFP";install.append(installIcon,installLabel);
  install.onclick=()=>{menu.close();window.MFPPwa.install().catch(e=>alert("Installation unavailable: "+e.message));};list.append(install);
 }
 item(null,"Dashboard","🏠");
 for(const tile of document.querySelectorAll("#home button.tile[data-page]"))item(tile.dataset.page,tile.querySelector("strong")?.textContent||tile.dataset.page,tile.querySelector(".symbol")?.textContent||"",tile.disabled);
 if(window.MFPPwa?.checkForUpdate){const update=document.createElement("button");update.type="button";update.className="mfp-navigation-item";const icon=document.createElement("span");icon.className="symbol";icon.textContent="↻";icon.setAttribute("aria-hidden","true");const name=document.createElement("strong");name.textContent="Check for Updates";update.append(icon,name);update.onclick=()=>{navigated=true;menu.close();menu.remove();void requestUpdateMFP(false);};list.append(update);}
 const exit=document.createElement("button");exit.type="button";exit.className="mfp-navigation-item";
 const exitIcon=document.createElement("span");exitIcon.className="symbol";exitIcon.setAttribute("aria-hidden","true");exitIcon.innerHTML='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false" aria-hidden="true"><path d="M3 21h18M6 21V4a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v17M7 4l8 3v14l-8 2V4z" fill="#e4edf6"/><path d="M12 13v1"/></svg>';
 const exitLabel=document.createElement("strong");exitLabel.textContent="Exit MFP";exit.append(exitIcon,exitLabel);
 exit.onclick=()=>{navigated=true;menu.close();menu.remove();void requestExitMFP();};list.append(exit);
 function outside(e){if(!menu.contains(e.target)&&!trigger.contains(e.target))menu.close();}
 menu.addEventListener("keydown",e=>{
  if(e.key==="Escape"){e.preventDefault();e.stopPropagation();menu.close();return;}
  if(!["Tab","ArrowUp","ArrowDown"].includes(e.key))return;
  const items=[...menu.querySelectorAll("button:not(:disabled)")],i=items.indexOf(document.activeElement),step=e.key==="ArrowUp"||e.shiftKey?-1:1;
  e.preventDefault();items[(i+step+items.length)%items.length]?.focus();
 });
 menu.onclose=()=>{document.removeEventListener("pointerdown",outside,true);menu.remove();trigger.setAttribute("aria-expanded","false");if(!navigated)trigger.focus({preventScroll:true});};
 document.body.append(menu);menu.show();trigger.setAttribute("aria-expanded","true");list.querySelector("button:not(:disabled)")?.focus({preventScroll:true});document.addEventListener("pointerdown",outside,true);
};
undoMenuButton.onclick=async()=>{const previousFocus=document.activeElement;const dialog=document.createElement("dialog");dialog.classList.add("undo-keyboard-popup");function menuItems(){return [...dialog.querySelectorAll("button,input,select,textarea,a[href],[tabindex]")].filter(x=>!x.disabled&&x.tabIndex>=0&&x.getClientRects().length&&!x.closest("[hidden]"));}function focusMenu(){menuItems().find(x=>x.getAttribute("aria-label")!=="Close menu")?.focus({preventScroll:true});if(!dialog.contains(document.activeElement))menuItems()[0]?.focus();}dialog.addEventListener("keydown",e=>{if(e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey||!["Tab","ArrowUp","ArrowDown"].includes(e.key))return;const items=menuItems();if(!items.length)return;const i=items.indexOf(document.activeElement),step=e.key==="ArrowUp"||(e.key==="Tab"&&e.shiftKey)?-1:1;e.preventDefault();e.stopImmediatePropagation();items[i<0?(step<0?items.length-1:0):(i+step+items.length)%items.length].focus();});dialog.style.cssText="position:fixed;inset:auto;margin:0;top:0;right:8px;width:min(300px,85vw);max-height:75dvh;overflow:auto;border:1px solid #173852;border-radius:8px;padding:8px 12px 12px;color:#173852;box-shadow:0 5px 18px #0003;z-index:2000";function closeRow(){const row=document.createElement("div");row.style.cssText="display:flex;justify-content:flex-end";const x=document.createElement("button");x.type="button";x.textContent="×";x.setAttribute("aria-label","Close menu");x.style.cssText="border:0;background:transparent;color:inherit;font-size:26px;line-height:1;padding:4px 8px";x.onclick=()=>dialog.close();row.append(x);dialog.append(row);}closeRow();const service=window.MFPInstalledDatabase;function button(label,fn,disabled=false){const b=document.createElement("button");b.type="button";b.textContent=label;b.disabled=disabled;b.style.cssText="display:block;width:100%;text-align:left;padding:12px;margin:8px 0;border:1px solid #aab8c5;border-radius:7px;background:white;color:inherit;white-space:pre-line";b.onclick=fn;dialog.append(b);return b;}let historyRevision=null;async function action(forward,count){dialog.close();try{await service[forward?"redo":"undo"](count,historyRevision);}catch(e){alert("Could not "+(forward?"redo":"undo")+": "+e.message);}}try{const h=await service.historyInfo();historyRevision=h.revision;button("↶ Undo",()=>action(false,1),!h.undo.length);button("↷ Redo",()=>action(true,1),!h.redo.length);function historyList(forward){dialog.replaceChildren();closeRow();const heading=document.createElement("h3");heading.textContent=forward?"Redo history":"Undo history";dialog.append(heading);const entries=forward?h.redo:h.undo;if(!entries.length)dialog.append("No operations yet.");entries.forEach((entry,index)=>button(entry.description+"\n"+new Date(entry.time).toLocaleString()+" · "+(forward?"Redo ":"Undo ")+(index+1),async()=>{dialog.replaceChildren();closeRow();const title=document.createElement("h3");title.textContent=entry.description;dialog.append(title);const details=document.createElement("div");details.style.whiteSpace="pre-line";details.textContent="Loading details…";dialog.append(details);button("Back to history",()=>historyList(forward));button((forward?"Redo ":"Undo ")+(index+1)+" operation(s)",()=>{if(index===0||confirm((forward?"Redo ":"Undo ")+(index+1)+" consecutive operations, including all preceding entries in this list?"))action(forward,index+1);});focusMenu();try{const result=await service.historyDetails(forward,index+1);details.textContent=result.count?result.count+" transaction(s) affected by this entry\n\n"+result.changes.join("\n\n")+(result.count>100?"\n… additional transactions omitted":""):"No transaction row changes (may be an account or other database change).";}catch(error){details.textContent="Details unavailable: "+error.message;}}));focusMenu();}button("Undo History ("+h.undo.length+")",()=>historyList(false),!h.undo.length);button("Redo History ("+h.redo.length+")",()=>historyList(true),!h.redo.length);button("Clear Undo/Redo History",async()=>{if(!confirm("Clear all Undo and Redo history? Current financial data and backups will not be affected. This cannot be undone."))return;try{await service.clearHistory(historyRevision);dialog.close();}catch(error){alert(error.message);}},!h.undo.length&&!h.redo.length);}catch(e){dialog.append("Could not read undo history: "+e.message);}dialog.onclose=()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",escape,true);dialog.remove();if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});else undoMenuButton.focus({preventScroll:true});};function outside(e){if(!dialog.contains(e.target)){dialog.close();}}function escape(e){if(e.key==="Escape"){e.preventDefault();dialog.close();}}document.body.append(dialog);dialog.style.top=(document.querySelector(".budget-screen-grid")?28:undoMenuButton.getBoundingClientRect().bottom+4)+"px";dialog.show();focusMenu();const observer=new MutationObserver(()=>{if(dialog.open&&!dialog.contains(document.activeElement))focusMenu();});observer.observe(dialog,{childList:true});dialog.addEventListener("close",()=>observer.disconnect(),{once:true});document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",escape,true);};

// Keyboard search uses the same controls and history as touch search.
document.addEventListener("keydown",e=>{if(e.defaultPrevented||e.isComposing||document.querySelector(".editor-overlay,dialog[open],.amount-calculator-overlay"))return;const panel=document.querySelector("#accountContent .register-filter-panel");const trigger=document.querySelector('#accountContent .filter-toggle:not(.grid-add-button)');if(!panel||!trigger||!trigger.getClientRects().length)return;if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.key.toLowerCase()==="f"){e.preventDefault();if(panel.hidden){searchReturnGrid=!!document.activeElement?.closest(".financial-grid");trigger.click();panel.querySelector('input[type="search"],input[type="text"]')?.focus();}else{panel.querySelector(".search-panel-close")?.click();}}else if(e.key==="Escape"&&!panel.hidden){e.preventDefault();panel.querySelector(".search-panel-close")?.click();}});

// Transaction shortcuts are handled at capture phase because AG Grid's own
// keyboard suppression does not receive every Delete key on focused cells.
document.addEventListener("keydown",e=>{
 if(e.defaultPrevented||e.repeat||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||document.getElementById("detail")?.hidden||document.querySelector(".editor-overlay,dialog[open],.amount-calculator-overlay"))return;
 const page=document.getElementById("pageTitle")?.textContent||"";
 if(page==="Bank Reconciliation"||page==="Scheduled Transactions")return;
 const grid=e.target?.closest?.(".financial-grid");
 const activeRegister=!!grid&&grid._gridApi&&grid._gridApi.getFocusedCell();
 const transactionPage=!!grid&&grid.dataset.gridKey!=="accounts"||/Transactions/.test(page)||!!activeAccount&&/^(?!Settings|Accounts)/.test(page);
 if(e.key==="Insert"&&transactionPage){
  if(e.target?.closest?.("input,textarea,select,[contenteditable=true],.register-filter-panel"))return;
  e.preventDefault();e.stopImmediatePropagation();editTransaction(null,activeAccount?.name||null);return;
 }
 if(!["Delete","Del"].includes(e.key)||!activeRegister)return;
 if(e.target?.closest?.("input,textarea,select,[contenteditable=true]"))return;
 const api=grid._gridApi,cell=api.getFocusedCell(),row=cell&&api.getDisplayedRowAtIndex(cell.rowIndex),id=row?.data?.id;
 if(id==null)return;
 e.preventDefault();e.stopImmediatePropagation();
 if(!confirm("Delete this transaction? You can undo the deletion."))return;
 Promise.resolve(window.MFPRealData?window.MFPInstalledDatabase.deleteSelectedTransactions([id],row.data._occ):(sampleTransactions.splice(sampleTransactions.findIndex(t=>String(t.id)===String(id)),1),renderRegister())).then(()=>{if(window.MFPRealData){if(activeAccount)renderRegister();else renderAllTransactions();}}).catch(err=>alert("Delete failed: "+err.message));
},true);

// Escape navigates one application level, never out of the main menu.
document.addEventListener("keydown",e=>{if(e.key!=="Escape"||e.defaultPrevented||e.isComposing||e.repeat||document.querySelector(".editor-overlay,dialog[open],.amount-calculator-overlay"))return;const panel=document.querySelector("#accountContent .register-filter-panel:not([hidden])");if(panel){e.preventDefault();panel.querySelector(".search-panel-close")?.click();return;}const detail=document.getElementById("detail");if(detail.hidden)return;e.preventDefault();const back=document.getElementById("back");back.click();},false);

 // Shared keyboard navigation for account and transaction maintenance forms.
 let floatingSelect=null;
 // Keep tab navigation within the active search popup.
 document.addEventListener("keydown",e=>{
 if(e.key!=="Tab"||e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey)return;
 const panel=document.querySelector(".register-filter-panel:not([hidden])");
 if(!panel||document.querySelector(".editor-overlay,dialog[open],.amount-calculator-overlay"))return;
 if(floatingSelect)closeFloatingSelect(false);
 const items=[...panel.querySelectorAll("button,input,select,textarea,a[href],[tabindex]")].filter(x=>!x.disabled&&x.tabIndex>=0&&x.getClientRects().length&&!x.closest("[hidden]"));
 if(!items.length)return;
 const i=items.indexOf(document.activeElement),next=i<0?(e.shiftKey?items.length-1:0):(i+(e.shiftKey?-1:1)+items.length)%items.length;
 e.preventDefault();e.stopImmediatePropagation();items[next].focus();
 },true);

 function closeFloatingSelect(commit=false,restore=true){const state=floatingSelect;if(!state)return;floatingSelect=null;const {select,menu,options,index}=state;select.removeAttribute("aria-expanded");if(menu.matches(":popover-open"))menu.hidePopover();if(state.actions)menu.hidden=true;else menu.remove();if(restore&&select.isConnected)select.focus({preventScroll:true});if(commit&&state.actions){state.items[index]?.click();return;}if(commit&&select.isConnected&&options[index]&&select.selectedIndex!==options[index].index){select.selectedIndex=options[index].index;select.dispatchEvent(new Event("change",{bubbles:true}));}}
 function openFloatingActions(select,menu){closeFloatingSelect(false,false);menu.hidden=false;menu.setAttribute("popover","manual");menu.classList.add("floating-select-menu");floatingSelect={select,menu,actions:true,options:[],items:[],index:0};select.focus({preventScroll:true});select.setAttribute("aria-expanded","true");positionFloatingSelect();menu.showPopover();refreshFloatingActions();}
 function refreshFloatingActions(){const state=floatingSelect;if(!state?.actions)return;state.items=[...state.menu.querySelectorAll("button,input[type=checkbox]")].filter(x=>!x.disabled&&!x.closest("[hidden]")&&x.getClientRects().length);state.options=state.items;highlightFloatingSelect(state.index);}
 function highlightFloatingSelect(index){const state=floatingSelect;if(!state)return;state.index=Math.max(0,Math.min(state.options.length-1,index));state.items.forEach((item,i)=>{(item.closest(".account-filter-item")||item).classList.toggle("floating-select-active",i===state.index);item.setAttribute("aria-selected",String(i===state.index));});const item=state.items[state.index];if(item){const r=item.getBoundingClientRect(),m=state.menu.getBoundingClientRect();if(r.top<m.top)state.menu.scrollTop-=m.top-r.top;else if(r.bottom>m.bottom)state.menu.scrollTop+=r.bottom-m.bottom;}}
 function positionFloatingSelect(){const state=floatingSelect;if(!state)return;const {select,menu}=state;if(!select.isConnected||!select.getClientRects().length){closeFloatingSelect(false,false);return;}const r=select.getBoundingClientRect(),vv=window.visualViewport,w=vv?.width||innerWidth,h=vv?.height||innerHeight,x=vv?.offsetLeft||0,y=vv?.offsetTop||0,width=Math.min(Math.max(r.width,180),w-16),below=y+h-r.bottom-8,above=r.top-y-8,up=below<Math.min(245,above);menu.style.width=width+"px";menu.style.left=Math.max(x+8,Math.min(r.left,x+w-width-8))+"px";menu.style.maxHeight=Math.max(48,Math.min(245,up?above:below))+"px";menu.style.top=up?"auto":r.bottom+"px";menu.style.bottom=up?(innerHeight-r.top)+"px":"auto";}
 function openFloatingSelect(select){if(select.disabled||select.multiple||select.size>1)return;if(floatingSelect?.select===select){closeFloatingSelect();return;}closeFloatingSelect(false,false);const options=[...select.options].map((o,index)=>({o,index})).filter(({o})=>!o.disabled&&!o.parentElement.disabled&&!o.hidden);if(!options.length)return;const menu=document.createElement("div");menu.className="custom-category-menu floating-select-menu";menu.setAttribute("popover","manual");menu.setAttribute("role","listbox");const items=options.map(({o},i)=>{const item=document.createElement("button");item.type="button";item.tabIndex=-1;item.className="custom-category-option";item.setAttribute("role","option");item.textContent=o.textContent;item.addEventListener("pointerdown",e=>e.preventDefault());item.onclick=()=>{highlightFloatingSelect(i);closeFloatingSelect(true);};menu.append(item);return item;});(select.closest("dialog[open]")||document.body).append(menu);menu.style.overscrollBehavior="contain";floatingSelect={select,menu,options,items,index:0};select.focus({preventScroll:true});select.setAttribute("aria-expanded","true");positionFloatingSelect();menu.showPopover();highlightFloatingSelect(Math.max(0,options.findIndex(o=>o.index===select.selectedIndex)));}
 document.addEventListener("pointerdown",e=>{const state=floatingSelect;if(state&&!state.menu.contains(e.target)&&e.target!==state.select){closeFloatingSelect(false,false);}},true);
 document.addEventListener("pointerdown",e=>{const el=e.target;if(el.matches?.("select:not([multiple])")&&el.size<=1&&!el.disabled&&e.button===0){e.preventDefault();openFloatingSelect(el);}},true);
 document.addEventListener("click",e=>{if(e.target.matches?.("select:not([multiple])")&&e.target.size<=1){e.preventDefault();}},true);
 document.addEventListener("wheel",e=>{const modal=[...document.querySelectorAll("dialog[open],.editor-overlay[data-modal-open=true]")].at(-1);const popup=floatingSelect?.menu;if(!modal&&!popup)return;const region=popup||modal;if(!region.contains(e.target)){e.preventDefault();return;}let node=e.target;while(node&&region.contains(node)){const style=getComputedStyle(node);if(/auto|scroll/.test(style.overflowY)&&node.scrollHeight>node.clientHeight+1&&((e.deltaY<0&&node.scrollTop>0)||(e.deltaY>0&&node.scrollTop+node.clientHeight<node.scrollHeight-1)))return;if(node===region)break;node=node.parentElement;}e.preventDefault();},{capture:true,passive:false});
 window.addEventListener("resize",positionFloatingSelect);window.visualViewport?.addEventListener("resize",positionFloatingSelect);window.visualViewport?.addEventListener("scroll",positionFloatingSelect);
 document.addEventListener("keydown",e=>{
 const el=e.target,form=el.closest?.(".editor-overlay .transaction-form");
 if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
 if(floatingSelect){if(e.key==="Tab"){closeFloatingSelect(false);return;}if(["Escape","Enter"," ","ArrowUp","ArrowDown","Home","End"].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();if(e.key==="Escape")closeFloatingSelect();else if(e.key==="Enter"||e.key===" "){if(floatingSelect.actions){floatingSelect.items[floatingSelect.index]?.click();refreshFloatingActions();}else closeFloatingSelect(true);}else highlightFloatingSelect(e.key==="Home"?0:e.key==="End"?floatingSelect.options.length-1:floatingSelect.index+(e.key==="ArrowUp"?-1:1));return;}}
 if(el.matches?.("select:not([multiple])")&&el.size<=1&&(e.key==="Enter"||e.key===" ")){e.preventDefault();e.stopImmediatePropagation();openFloatingSelect(el);return;}
 if(!form&&!el.closest?.(".register-filter-panel")&&!el.matches?.("select"))return;
 if(!["ArrowUp","ArrowDown"].includes(e.key)||el.matches("textarea")||el.getAttribute("aria-expanded")==="true")return;
 const scope=form||el.closest("dialog,.editor-overlay,.register-filter-panel")||document;const items=[...scope.querySelectorAll("input,select,textarea,button,a[href],.financial-grid")].filter(x=>!x.disabled&&(x._focusVisibleRow||x.tabIndex>=0)&&x.getClientRects().length&&!x.closest("[hidden]")&&(!x.closest(".financial-grid")||x._focusVisibleRow)&&!x.classList.contains("clear-input-button")&&x.getAttribute("role")!=="option");
 const i=items.indexOf(el);if(i<0)return;e.preventDefault();e.stopPropagation();const next=items[(i+(e.key==="ArrowDown"?1:-1)+items.length)%items.length];if(next?._focusVisibleRow)next._focusVisibleRow();else next?.focus();
 },true);

 // Arrow navigation on ordinary page buttons, outside grids and maintenance dialogs.
 document.addEventListener("keydown",e=>{if(e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||!["ArrowUp","ArrowDown"].includes(e.key))return;const el=e.target;if(!el.matches("button")||el.closest(".financial-grid,.editor-overlay,dialog")||document.querySelector(".editor-overlay,dialog[open]"))return;const items=[...document.querySelectorAll("button,input,select,textarea,a[href],[tabindex],.financial-grid")].filter(x=>!x.disabled&&x.getClientRects().length&&!x.closest("[hidden]")&&(x.matches(".financial-grid")?!!x._focusVisibleRow:x.tabIndex>=0&&!x.closest(".financial-grid")));const i=items.indexOf(el),next=items[i+(e.key==="ArrowDown"?1:-1)];if(i<0||!next)return;e.preventDefault();if(next._focusVisibleRow)next._focusVisibleRow();else next.focus();},true);

// Button-only popup navigation; leave specialized dialogs and input controls alone.
document.addEventListener("keydown",e=>{
 if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;
 const target=e.target,dialog=target.closest?.("dialog[open]");
 if(!dialog||!target.matches("button")||dialog.matches(".mfp-shared-dropdown-menu,.undo-keyboard-popup,.mfp-navigation-menu")||dialog.querySelector(".ag-root,input:not([type=hidden]),textarea,select,[contenteditable=true]"))return;
 const buttons=[...dialog.querySelectorAll("button:not(:disabled)")].filter(b=>b.tabIndex>=0&&b.getClientRects().length&&!b.closest("[hidden]"));
 const i=buttons.indexOf(target);if(i<0||!buttons.length)return;
 const step=e.key==="ArrowUp"||e.key==="ArrowLeft"?-1:1;
 const next=e.key==="Home"?0:e.key==="End"?buttons.length-1:(i+step+buttons.length)%buttons.length;
 e.preventDefault();e.stopPropagation();buttons[next].focus();
});

// Optional compact application chrome: restore remains reachable even with both title rows hidden.
(()=>{const collapse=document.getElementById("collapseTitleButton"),restore=document.getElementById("restoreTitleButton");
 function setCollapsed(value,focus=false){document.body.classList.toggle("mfp-title-collapsed",value);restore.hidden=!value;collapse.setAttribute("aria-expanded",String(!value));restore.setAttribute("aria-expanded",String(!value));if(focus)(value?restore:collapse).focus({preventScroll:true});window.dispatchEvent(new Event("resize"));}
 collapse.onclick=()=>setCollapsed(true,true);restore.onclick=()=>setCollapsed(false,true);
})();
 // Permanent page context outside the scrolling main area.
(()=>{const title=document.getElementById("pageTitle"),detail=document.getElementById("detail"),bar=document.getElementById("transactionContext"),back=document.getElementById("back"),main=document.querySelector("main");const heading=document.querySelector(".mfp-app-header .mfp-app-title");function goDashboard(){if(detail.hidden||modalClosePending||document.querySelector(".editor-overlay,dialog[open],.amount-calculator-overlay")||window.MFPImportProcessing||window.MFPBudgetPickerActive)return;show(null);}heading.addEventListener("click",goDashboard);heading.addEventListener("keydown",e=>{if(!e.repeat&&!e.isComposing&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&(e.key==="Enter"||e.key===" ")){e.preventDefault();e.stopPropagation();goDashboard();}});let previousScreen;function sync(){const register=title.classList.contains("account-register-title"),all=title.textContent==="Transactions",home=detail.hidden;bar.hidden=false;back.hidden=home;heading.tabIndex=home?-1:0;heading.setAttribute("aria-label",heading.textContent+" — Go to Dashboard");heading.setAttribute("aria-disabled",String(home));document.getElementById("contextAccount").textContent=home?"Dashboard":register?(activeAccount?.name||title.firstChild?.textContent||""):all?"All Accounts":title.textContent;document.getElementById("contextBalance").textContent=!home&&register?(title.querySelector(".account-header-balance")?.textContent||""):"";const screen=home?"home":register?"register:"+activeAccount?.name:title.textContent;if(previousScreen!==screen){main.scrollTop=0;previousScreen=screen;}}const observer=new MutationObserver(sync);observer.observe(title,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["class"]});observer.observe(detail,{attributes:true,attributeFilter:["hidden"]});back.addEventListener("pointerdown",e=>{if(typeof floatingSelect!=="undefined"&&floatingSelect){e.preventDefault();e.stopImmediatePropagation();closeFloatingSelect(false);back.dataset.skipClick="1";return;}const dialog=[...document.querySelectorAll("dialog[open]")].at(-1);if(dialog){e.preventDefault();e.stopImmediatePropagation();if(dialog._mfpRequestClose)dialog._mfpRequestClose();else if(dialog.dispatchEvent(new Event("cancel",{cancelable:true}))&&dialog.open)dialog.close();back.dataset.skipClick="1";return;}const panel=document.querySelector(".register-filter-panel:not([hidden])");if(panel){e.preventDefault();e.stopImmediatePropagation();panel.querySelector(".search-panel-close")?.click();back.dataset.skipClick="1";}},true);back.addEventListener("click",e=>{if(back.dataset.skipClick){delete back.dataset.skipClick;e.stopImmediatePropagation();e.preventDefault();}},true);sync();})();

// Backspace is text editing, never browser history navigation.
window.addEventListener("keydown",event=>{
 if(event.key!=="Backspace"&&event.keyCode!==8)return;
 const target=event.composedPath?.()[0]||event.target;
 const editable=target?.isContentEditable||(target?.matches?.("textarea,input:not([type]),input[type=text],input[type=search],input[type=number],input[type=password],input[type=email],input[type=tel],input[type=url]")&&!target.readOnly&&!target.disabled);
 if(!editable&&!target?.closest?.(".amount-calculator-overlay"))event.preventDefault();
},true);
