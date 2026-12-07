/* Manual statement/current-bank-balance reconciliation. No automatic adjustments. */
(function(){
let host=null,options=null,state=null,grid=null,sequence=0,busy=false,layoutReady=false;
const layoutKey="mfp-reconciliation-layout-v1",focusKey=account=>"mfp-reconciliation-focus-v1:"+String(account.id);
let layoutMemory=null;const focusMemory=new Map();
function cleanLayout(value){
 if(!Array.isArray(value))return [];
 const seen=new Set();return value.filter(c=>c&&typeof c.colId==="string"&&Number.isFinite(c.width)&&c.width>0&&!seen.has(c.colId)&&seen.add(c.colId)).map(c=>({colId:c.colId,width:c.width,flex:null}));
}
function readLayout(){if(layoutMemory!==null)return layoutMemory;try{layoutMemory=cleanLayout(JSON.parse(localStorage.getItem(layoutKey)||"null"));}catch{layoutMemory=[];}return layoutMemory;}
function saveLayout(api=grid){if(!layoutReady||!api||api!==grid)return;layoutMemory=cleanLayout(api.getColumnState());try{localStorage.setItem(layoutKey,JSON.stringify(layoutMemory));}catch{}}
function readFocus(account){const key=focusKey(account);if(focusMemory.has(key))return focusMemory.get(key);try{const f=JSON.parse(localStorage.getItem(key)||"null");return f&&Number.isInteger(f.index)&&typeof f.col==="string"?f:null;}catch{return null;}}
function saveFocus(s=state){if(!s)return;const f=focusSnapshot()||s.focus;if(!f)return;s.focus=f;const key=focusKey(s.account);focusMemory.set(key,f);try{localStorage.setItem(key,JSON.stringify(f));}catch{}}

const db=()=>window.MFPInstalledDatabase;
const money=c=>Number.isFinite(c)?(c/100).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}):"—";
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
const el=(tag,text="",css="")=>{const x=document.createElement(tag);x.textContent=text;if(css)x.style.cssText=css;return x;};
const button=(text,fn)=>{const x=el("button",text);x.type="button";x.onclick=fn;return x;};
const active=()=>!!host&&host.isConnected&&document.getElementById("pageTitle")?.textContent==="Bank Reconciliation"&&!document.getElementById("detail")?.hidden;
function destroy(){sequence++;if(grid){saveLayout();saveFocus();layoutReady=false;grid.destroy();}grid=null;}
const draftKey=account=>"mfp-reconciliation-draft-v1:"+String(account.id);
function readDraft(account){try{const d=JSON.parse(localStorage.getItem(draftKey(account))||"null");return d&&typeof d.date==="string"&&typeof d.balance==="string"?d:null;}catch{return null;}}
function saveDraft(s=state){if(!s)return;try{localStorage.setItem(draftKey(s.account),JSON.stringify({date:s.date,balance:s.balance}));}catch{/* Storage may be unavailable. */}}
function clearDraft(account){try{localStorage.removeItem(draftKey(account));}catch{}}
function leave(){if(busy)return false;saveDraft();destroy();state=null;host=null;options=null;return true;}
function choose(){destroy();state=null;if(!active())return;host.replaceChildren();const h=el("h3","Choose an account");host.append(h);const accounts=options.accounts||[];for(const a of accounts){const b=button("",()=>open(a));b.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;margin:4px 0;padding:9px;text-align:left";b.append(el("span",a.name),el("strong",money(Math.round(a.balance*100)),"white-space:nowrap"));host.append(b);}if(!accounts.length)host.append(el("p","No open accounts."));host.querySelector("button")?.focus({preventScroll:true});}
function back(){if(busy)return;if(state){saveDraft();choose();}else options.home();}
async function open(account){destroy();const draft=readDraft(account);state={account,date:draft?.date||today(),balance:draft?.balance??"",data:null,selected:new Set(),focus:readFocus(account)};host.replaceChildren(el("p","Loading account…"));await refresh();}
function focusSnapshot(){if(!grid||!layoutReady)return null;const f=grid.getFocusedCell(),r=f&&grid.getDisplayedRowAtIndex(f.rowIndex),prior=state?.focus;if(!f&&!prior)return null;return {...(f?{id:r?.data?.id,index:f.rowIndex,col:f.column.getColId()}:prior),top:host.querySelector(".ag-body-viewport")?.scrollTop??0,left:host.querySelector(".ag-center-cols-viewport")?.scrollLeft??0};}
function effective(t){return !!t.cleared;}
function eligible(t){return !!state.date&&!!t.date&&t.date<=state.date;}
function amount(){const raw=state.balance.replace(/[$,]/g,"").trim();if(!raw||!/^[-+]?\d+(?:\.\d{0,2})?$/.test(raw))return null;const c=Math.round(Number(raw)*100);return Number.isSafeInteger(c)?c:null;}
async function refresh({accounts,reset=false}={}){
 if(!active())return;if(accounts)options.accounts=accounts;if(reset){choose();return;}if(!state){choose();return;}
 const s=state,ticket=++sequence,focus=focusSnapshot()||s.focus;
 try{const result=await db().loadReconciliation(s.account.id);if(!active()||state!==s||ticket!==sequence)return;
 if(s.data&&s.data._occ.checkoutId!==result._occ.checkoutId){choose();return;}
 const fresh=new Map(result.rows.map(t=>[String(t.id),t]));
 for(const id of s.selected)if(!fresh.has(id))s.selected.delete(id);
 s.data=result;s.focus=focus;draw();
 }catch(e){if(active()&&state===s){host.replaceChildren(el("p",e.message),button("Back to accounts",choose));}}
}
function draw(message=""){
 const s=state,d=s.data;if(!d||!active())return;const visibleRows=()=>d.rows.filter(eligible);for(const id of s.selected)if(!visibleRows().some(t=>String(t.id)===id))s.selected.delete(id);if(grid){saveLayout();saveFocus(s);layoutReady=false;grid.destroy();}grid=null;host.replaceChildren();
 const title=el("h3",d.account.name,"margin:4px 0");const prior=el("div","Last reconciled transaction: "+(d.lastDate||"None")+"   ·   "+money(d.previousCents),"font-size:13px;margin:4px 0");const statement=el("div","Last statement date: "+(d.lastStatementDate||"Not recorded"),"font-size:13px;margin:4px 0");host.append(title,statement,prior);
 const inputs=el("div","","display:flex;gap:8px;flex-wrap:wrap;margin:6px 0");
 const field=(label,input)=>{const wrap=el("label",label,"display:flex;flex:1 1 140px;flex-direction:column;gap:3px;font-size:12px");input.style.cssText="box-sizing:border-box;min-width:0;width:100%;font:inherit;padding:6px";wrap.append(input);inputs.append(wrap);};
 const date=el("input");date.type="date";date.value=s.date;date.min=[d.lastDate,d.lastStatementDate].filter(Boolean).sort().pop()||"";field("Reconciliation date",date);
 const balance=el("input");balance.type="text";balance.inputMode="decimal";balance.value=s.balance;balance.placeholder="Enter signed bank balance";field("Bank balance (debt is negative)",balance);host.append(inputs);
 const totals=el("div","","display:grid;grid-template-columns:1fr auto;gap:3px 12px;padding:6px;border:1px solid #aab8c5;border-radius:6px;font-size:13px");
 function total(label){const l=el("span",label),v=el("strong","—","text-align:right;font-variant-numeric:tabular-nums");totals.append(l,v);return v;}
 const previous=total("Previously reconciled"),cleared=total("Cleared activity"),calc=total("Calculated cleared balance"),difference=total("Difference (bank − calculated)");host.append(totals);
 const status=el("div",message,"font-size:12px;color:#a33;margin:4px 0");status.setAttribute("role","status");host.append(status);
 const bar=el("div","","display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin:5px 0");
 const all=el("input");all.type="checkbox";all.setAttribute("aria-label","Select all transactions for maintenance");const selection=el("span","","font-size:12px");bar.append(all,selection);
 const clear=button("Clear",()=>bulk(true)),unclear=button("Unclear",()=>bulk(false)),add=button("Add",()=>edit(null)),editOne=button("Edit",editSelected),del=button("Delete",()=>remove([...s.selected])),finish=button("Finish Reconciliation",complete);
 finish.className="editor-primary";bar.append(clear,unclear,add,editOne,del);host.append(bar);
 const gridHost=el("div","","height:clamp(180px,48dvh,540px);width:100%;min-width:0");gridHost.className="ag-theme-quartz mfp-reconcile-grid";host.append(gridHost);
 const actions=el("div","","display:flex;justify-content:space-between;gap:6px;margin:6px 0");actions.append(button("Back",back),finish);host.append(actions);
 const refreshCells=()=>grid?.refreshCells({force:true,columns:["selected","bank"]});
 function update(){let subtotal=0,n=0;for(const t of visibleRows())if(effective(t)){subtotal+=t.cents;n++;}const calculated=d.previousCents+subtotal,bank=amount(),diff=bank===null?null:bank-calculated;previous.textContent=money(d.previousCents);cleared.textContent=money(subtotal);calc.textContent=money(calculated);difference.textContent=diff===null?"—":money(diff);difference.style.color=diff===0?"#16703c":"#b91c1c";selection.textContent=s.selected.size+" selected";const count=visibleRows().length;all.checked=count>0&&s.selected.size===count;all.indeterminate=s.selected.size>0&&!all.checked;clear.disabled=unclear.disabled=del.disabled=busy||!s.selected.size;editOne.disabled=busy||!s.selected.size;add.disabled=busy||!s.date;finish.disabled=busy||diff!==0||!s.date||!!(d.lastDate&&s.date<d.lastDate)||!!(d.lastStatementDate&&s.date<d.lastStatementDate)||(!n&&!!d.lastStatementDate&&s.date<=d.lastStatementDate);date.disabled=balance.disabled=all.disabled=busy;}
 async function persistCleared(rows,value){
  if(busy||state!==s)return;
  const targets=rows.filter(t=>eligible(t)&&effective(t)!==value);
  if(!targets.length)return;
  const prior=targets.map(t=>[t,t.cleared]);const baseline=d._occ;
  s.focus=focusSnapshot()||s.focus;busy=true;
  // Paint the requested value immediately, but prevent navigation or another
  // change until the worker has committed it or reported a failure.
  for(const t of targets)t.cleared=value;
  status.textContent="Saving cleared status…";refreshCells();update();
  let reload=false,message="";
  try{
   const result=await db().setReconciliationCleared(d.account.id,s.date,targets.map(t=>String(t.id)),value,baseline);
   d._occ=result._occ;
   if(s.data!==d)reload=true;
  }catch(e){
   for(const [t,old] of prior)t.cleared=old;
   reload=e.code==="MFP_OCC"||s.data!==d;message="Cleared status not saved: "+e.message;
  }finally{
   busy=false;
   if(active()&&state===s){
    if(reload){await refresh();if(message&&active()&&state===s)draw(message);}
    else{status.textContent=message;refreshCells();update();}
   }
  }
 }
 function toggle(t){void persistCleared([t],!effective(t));}
 function bulk(value){void persistCleared(visibleRows().filter(t=>s.selected.has(String(t.id))),value);}
 function select(t,value){if(busy||!eligible(t))return;const id=String(t.id);if(value)s.selected.add(id);else s.selected.delete(id);refreshCells();update();}
 all.onchange=()=>{s.selected=new Set(all.checked?visibleRows().map(t=>String(t.id)):[]);refreshCells();update();};const changeDate=()=>{if(s.date===date.value)return;s.date=date.value;const rows=visibleRows(),ids=new Set(rows.map(t=>String(t.id)));for(const id of s.selected)if(!ids.has(id))s.selected.delete(id);grid?.setGridOption("rowData",rows);refreshCells();update();saveDraft(s);};date.oninput=changeDate;date.onchange=changeDate;balance.oninput=()=>{s.balance=balance.value;update();saveDraft(s);};
 async function edit(id){if(busy||id==null&&!s.date)return;s.focus=focusSnapshot();await options.edit(id,d.account.name,id==null?s.date:null);}
 async function editSelected(){
  if(busy||!s.selected.size)return;
  if(s.selected.size===1){await edit([...s.selected][0]);return;}
  // Follow the current displayed order, rather than the order of checkbox clicks.
  const ids=[];grid?.forEachNodeAfterFilterAndSort(node=>{if(node.data&&s.selected.has(String(node.data.id)))ids.push(String(node.data.id));});
  if(!ids.length)return;s.focus=focusSnapshot();busy=true;update();refreshCells();
  try{await options.bulkEdit(ids,{active:()=>active()&&state===s,onComplete:id=>{s.selected.delete(String(id));if(active()&&state===s)grid?.refreshCells({force:true,columns:["selected"]});}});}
  finally{busy=false;if(active()&&state===s)draw();}
 }
 async function remove(ids){if(busy||!ids.length||!confirm("Delete "+ids.length+" selected transaction(s)? Linked transfers may also be removed. This can be undone."))return;s.focus=focusSnapshot();busy=true;update();try{await db().deleteSelectedTransactions(ids,d._occ);s.selected.clear();await refresh();}catch(e){status.textContent=e.message;}finally{busy=false;if(active()&&state===s)draw(status.textContent);}}
 async function complete(){if(finish.disabled)return;const ids=visibleRows().filter(effective).map(t=>t.id);if(!confirm("Reconcile "+ids.length+" cleared transaction(s) through "+s.date+"?"))return;busy=true;update();try{const result=await db().finishReconciliation(d.account.id,s.date,amount(),ids,d._occ);clearDraft(s.account);s.date=today();s.balance="";s.selected.clear();busy=false;await refresh();if(active()&&state===s){draw(result.reconciled+" transaction(s) reconciled successfully.");}}catch(e){busy=false;status.textContent=e.message;update();if(e.code==="MFP_OCC"){await refresh();if(active()&&state===s)draw("Database changed. Review the refreshed transactions and try again.");}}}
 if(!window.agGrid?.createGrid){gridHost.textContent="AG Grid unavailable.";update();return;}
 const controlCellStyle={paddingLeft:"2px",paddingRight:"2px",display:"flex",alignItems:"center",justifyContent:"center"};
 const savedLayout=readLayout();
 const controlWidth=(id,initial)=>savedLayout.find(c=>c.colId===id)?.width??initial;
 const cellEditButton=(action,disabled=false)=>{const b=options.editButton(action);b.tabIndex=-1;b.disabled=disabled;b.style.cssText="width:28px;height:28px;max-width:100%;min-width:0;border:0;background:transparent;box-shadow:none;padding:0";const svg=b.querySelector("svg");if(svg)svg.style.cssText="width:24px;height:24px;flex:none;display:block";b.onpointerdown=e=>e.preventDefault();b.addEventListener("click",e=>e.stopPropagation());return b;};
 const sizeCheckbox=c=>{c.style.cssText="width:20px;height:20px;min-width:20px;margin:0;flex:none;vertical-align:middle";};
 grid=window.MFPGridResize.createGrid(gridHost,{theme:"legacy",rowData:visibleRows(),getRowId:p=>String(p.data.id),animateRows:false,rowHeight:31,headerHeight:26,defaultColDef:{resizable:true,sortable:true,minWidth:45},columnDefs:[
 {colId:"selected",headerName:"",width:controlWidth("selected",39),minWidth:26,sortable:false,resizable:true,cellStyle:controlCellStyle,cellRenderer:p=>{const c=el("input");c.type="checkbox";sizeCheckbox(c);c.tabIndex=-1;c.checked=s.selected.has(String(p.data.id));c.setAttribute("aria-label","Select "+p.data.payee);c.onpointerdown=e=>e.preventDefault();c.onchange=()=>select(p.data,c.checked);return c;}},
 {colId:"edit",headerName:"",width:controlWidth("edit",40),minWidth:30,sortable:false,resizable:true,cellStyle:controlCellStyle,cellRenderer:p=>cellEditButton(()=>edit(p.data.id),busy)},
 {field:"date",headerName:"Date",width:100},{field:"payee",headerName:"Payee",...(savedLayout.some(c=>c.colId==="payee")?{width:controlWidth("payee",150)}:{flex:1}),minWidth:100},{field:"category",headerName:"Category",width:150,hide:true},
 {field:"cents",headerName:"Amount",width:95,valueFormatter:p=>money(p.value),cellStyle:{textAlign:"right",fontVariantNumeric:"tabular-nums"}},
 {colId:"bank",headerName:"Cleared",width:controlWidth("bank",70),minWidth:28,sortable:false,resizable:true,cellStyle:controlCellStyle,cellRenderer:p=>{const c=el("input");c.type="checkbox";sizeCheckbox(c);c.tabIndex=-1;c.checked=effective(p.data);c.disabled=busy||!eligible(p.data);c.setAttribute("aria-label","Cleared by bank: "+p.data.payee);c.title=!eligible(p.data)?"After reconciliation date":c.checked?"Cleared by bank":"Uncleared";c.onpointerdown=e=>e.preventDefault();c.onclick=e=>e.stopPropagation();c.ondblclick=e=>e.stopPropagation();c.onchange=()=>{void persistCleared([p.data],c.checked);};return c;}}
 ],onCellKeyDown:p=>{const e=p.event;if(e.key==="Escape"||busy)return;if(e.key==="Enter"){e.preventDefault();e.stopPropagation();if(p.column.getColId()==="bank")toggle(p.data);else if(p.column.getColId()==="selected")select(p.data,!s.selected.has(String(p.data.id)));else edit(p.data.id);}else if(e.key===" "){e.preventDefault();e.stopPropagation();if(p.column.getColId()==="selected")select(p.data,!s.selected.has(String(p.data.id)));else toggle(p.data);}else if(e.key==="Insert"){e.preventDefault();e.stopPropagation();edit(null);}else if(e.key==="Delete"){e.preventDefault();e.stopPropagation();remove([p.data.id]);}},onRowDoubleClicked:p=>{if(!p.event?.target?.closest?.("input,button"))edit(p.data.id);},onColumnMoved:p=>{if(p.finished!==false)saveLayout(p.api);},onColumnResized:p=>{if(p.finished)saveLayout(p.api);},onFirstDataRendered:p=>{
  const api=p.api,f=s.focus;
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
   if(grid!==api||state!==s||!active())return;
   if(f&&!document.querySelector(".editor-overlay,dialog[open]")){
    const node=api.getRowNode(String(f.id)),count=api.getDisplayedRowCount(),i=node?.rowIndex??Math.max(0,Math.min(f.index,count-1));
    if(count&&i>=0){
     const column=api.getColumn(f.col),col=column?.isVisible()?column.getColId():api.getAllDisplayedColumns()[0]?.getColId();
     if(col){api.ensureIndexVisible(i);api.ensureColumnVisible(col);api.setFocusedCell(i,col);}
     const v=gridHost.querySelector(".ag-body-viewport"),h=gridHost.querySelector(".ag-center-cols-viewport");
     if(v&&Number.isFinite(f.top)&&node?.rowIndex===f.index)v.scrollTop=f.top;
     if(h&&Number.isFinite(f.left))h.scrollLeft=f.left;
    }
   }
   layoutReady=true;
  }));
 }});
 if(savedLayout.length){const available=new Set(grid.getColumnState().map(c=>c.colId));grid.applyColumnState({state:savedLayout.filter(c=>available.has(c.colId)),applyOrder:true});}
 // Column state is applied before events can overwrite the saved layout.
 layoutReady=true;
 update();
}
function render(container,settings){destroy();host=container;options=settings;state=null;busy=false;choose();}
window.MFPReconciliation=Object.freeze({render,refresh,back,leave,isActive:active});
})();
