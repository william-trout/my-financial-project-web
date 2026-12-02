/* Budget grid v200: AG Grid Community with application-owned category grouping. */
(function(){
let currentMonth=null,showHidden=false,collapsed=new Set(JSON.parse(localStorage.getItem("mfp-budget-collapsed")||"[]")),api=null,serial=0;
const fmt=c=>new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}).format((Number(c)||0)/100);
const shift=(m,n)=>{const [y,mo]=m.split("-").map(Number);return new Date(Date.UTC(y,mo-1+n,1)).toISOString().slice(0,7);};
const btn=(label,title,action)=>{const b=document.createElement("button");b.type="button";b.style.cssText="border:0;background:transparent;box-shadow:none;padding:0 3px;color:inherit";b.tabIndex=-1;b.textContent=label;b.title=title;b.setAttribute("aria-label",title);b.onclick=e=>{e.stopPropagation();action();};return b;};
function makeHeader(parent){
 const header=document.createElement("div");header.className="budget-controls";header.style.cssText="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px";parent.append(header);return header;
}
window.MFPRenderBudget=async function(){
 currentMonth ||= shift(new Date().toISOString().slice(0,7),-1);
 const run=++serial,host=document.getElementById("accountContent");host.replaceChildren();if(api){api.destroy();api=null;}
 const go=m=>{currentMonth=m;window.MFPRenderBudget();};
 const action=async(kind,item)=>{let v={id:item?.id,name:item?.name,groupId:item?.groupId};if(["addGroup","addCategory","renameGroup","renameCategory"].includes(kind)){v.name=prompt(kind.startsWith("add")?"Name:":"New name:",item?.name||"");if(!v.name?.trim())return;}
 if(kind==="addCategory"&&item?.groupId){v.groupId=item.groupId;}else if(["addCategory","moveCategory"].includes(kind)){const groups=(window._budgetCategoryGroups||[]).filter(g=>!g.hidden);const response=prompt("Select group number:\n"+groups.map((g,i)=>(i+1)+". "+g.name).join("\n"));if(response===null)return;const group=groups[Number(response)-1];if(!group){alert("Invalid group");return;}v.groupId=group.id;}
 if(kind.startsWith("hide"))v.hidden=!item.hidden;
 if(kind.startsWith("delete")&&!confirm("Delete "+item.name+"? Only unused categories can be deleted."))return;
 try{await window.MFPInstalledDatabase.saveBudgetCategory(kind,v);window.MFPRenderBudget();}catch(e){alert(e.message);}};
 const summary=document.createElement("div");summary.style.cssText="padding:8px 2px;font-size:13px";host.append(summary);summary.hidden=true;const loadingTimer=setTimeout(()=>{if(run===serial){summary.hidden=false;summary.textContent="Loading budget…";}},750);summary.setAttribute("role","status");
 const grid=document.createElement("div");grid.className="ag-theme-quartz financial-grid budget-screen-grid";grid.style.cssText="width:100%;height:calc(100dvh - 6px);min-height:120px;margin:0";host.append(grid);
 try{
 
 const db=window.MFPInstalledDatabase;if(!db){clearTimeout(loadingTimer);summary.hidden=false;summary.textContent="Load a budget in Settings first.";return;}
 const catalog=await db.loadCategoryCatalog();if(!catalog||run!==serial)return;
 window._budgetCategoryGroups=catalog.groups;
 const width=host.clientWidth;const categoryWidth=width<500?Math.max(90,Math.floor(width*.27)):125;const monthCount=3;const amountWidth=Math.max(62,Math.min(76,Math.floor((width-categoryWidth-5)/(monthCount*3))));const months=Array.from({length:monthCount},(_,i)=>shift(currentMonth,i));
 let {monthMaps,summaries}=await db.loadBudgetWindow(months);

 if(run!==serial)return;
 const groups=catalog.groups,byGroup=new Map(groups.map(g=>[String(g.id),[]]));
 for(const c of catalog.categories){const id=String(c.groupId);if(!byGroup.has(id))byGroup.set(id,[]);byGroup.get(id).push(c);}
 const rows=[],visibleCategories=catalog.categories.filter(c=>showHidden||!c.hidden);
 for(const group of groups){
  const children=(byGroup.get(String(group.id))||[]).filter(c=>showHidden||!c.hidden);
  if(!showHidden&&(group.hidden||!children.length))continue;
  const totals=months.map((m,j)=>children.reduce((a,c)=>{const v=monthMaps[j]?.get(String(c.id));for(const f of ["beginning","budgeted","activity","ending"])a[f]+=Number(v?.[f]||0);return a;},{beginning:0,budgeted:0,activity:0,ending:0}));
  const base={id:"group:"+group.id,isGroup:true,group,category:group.name+(group.hidden?" (hidden)":""),children:children.length};
  months.forEach((m,j)=>{for(const f of ["beginning","budgeted","activity","ending"])base[m+":"+f]=totals[j][f];});
  rows.push(base);
  if(!collapsed.has(String(group.id)))for(const c of children){
   const row={id:"cat:"+c.id,category:"    "+c.name+(c.hidden?" (hidden)":""),item:c,group};
   months.forEach((m,j)=>{const v=monthMaps[j]?.get(String(c.id));for(const f of ["beginning","budgeted","activity","ending"])row[m+":"+f]=Number(v?.[f]||0);});
   rows.push(row);
  }
 }
 const moneyCell=p=>{const el=document.createElement("span");el.textContent=fmt(p.value);if(Number(p.value)<0)el.style.color="#b91c1c";return el;};
 const cols=[{headerName:"Categories",headerComponent:class{init(){this.e=document.createElement("div");this.e.style.cssText="display:flex;align-items:center;gap:4px;width:100%;font-size:11px";const title=document.createElement("strong");title.textContent="Budget";this.e.append(title,btn("↶","Undo and redo history",()=>document.getElementById("undoMenuButton").click()),btn("☰","Navigation menu",()=>document.getElementById("navigationMenuButton").click()));}getGui(){return this.e;}},field:"category",cellClass:"budget-category-cell",pinned:"left",width:categoryWidth,minWidth:90,cellRenderer:p=>{
  const wrap=document.createElement("div");wrap.style.cssText="display:flex;align-items:center;gap:3px;min-width:0;height:100%";
  const d=p.data;if(!d)return wrap;
  if(d.isGroup){wrap.style.fontWeight="700";wrap.append(btn(collapsed.has(String(d.group.id))?"▸":"▾","Expand or collapse group",()=>{const id=String(d.group.id);collapsed.has(id)?collapsed.delete(id):collapsed.add(id);localStorage.setItem("mfp-budget-collapsed",JSON.stringify([...collapsed]));window.MFPRenderBudget();}));}
  else wrap.style.paddingLeft="17px";
  const name=document.createElement("span");name.textContent=d.isGroup?d.group.name:d.item.name;name.style.cssText="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1";wrap.append(name);
  name.onclick=e=>{e.stopPropagation();action(d.isGroup?"renameGroup":"renameCategory",d.isGroup?d.group:d.item);};
  wrap.append(btn("+","Add category",()=>action("addCategory",{groupId:d.group.id})));return wrap;
 }}];
 for(const m of months){const children=[];for(const [field,title] of [["budgeted","Budgeted"],["activity","Activity"],["ending","Ending"]]){
 const col={headerName:title,cellClass:field==="budgeted"?"budget-editable":"budget-readonly",field:m+":"+field,width:amountWidth,minWidth:55,cellRenderer:moneyCell,cellStyle:{textAlign:"right",fontVariantNumeric:"tabular-nums"},editable:field==="budgeted"&&m===currentMonth&&false};
 if(field==="budgeted"){col.width=Math.max(83,amountWidth);col.suppressKeyboardEvent=p=>p.event.target.tagName==="INPUT";col.cellRenderer=p=>{if(p.data?.isGroup||!p.data)return moneyCell(p);const wrap=document.createElement("div");wrap.style.cssText="display:flex;align-items:center;gap:2px;width:100%;height:100%";const input=document.createElement("input");input.type="text";input.tabIndex=0;input.inputMode="decimal";input.value=fmt(p.value);input.setAttribute("aria-label","Budget "+p.data.item.name+" "+m);input.style.cssText="width:0;flex:1;min-width:0;text-align:right;font:inherit;border:1px solid #b9cbd8;border-radius:3px;padding:1px;background:white;color:#183247";let original=Number(p.value)||0,busy=false;const save=async()=>{if(busy)return;const raw=input.value.replace(/[$,]/g,"").trim(),n=Number(raw);if(!raw||!Number.isFinite(n)){input.value=fmt(original);return;}if(Math.round(n*100)===original){input.value=fmt(original);return;}busy=true;try{const result=await db.saveBudgetAssignment(m,p.data.item.id,n,months);original=Math.round(n*100);if(result){monthMaps=result.monthMaps;summaries=result.summaries;for(const row of rows){months.forEach((mo,j)=>{for(const f of ["beginning","budgeted","activity","ending"]){row[mo+":"+f]=row.isGroup?(byGroup.get(String(row.group.id))||[]).filter(c=>showHidden||!c.hidden).reduce((sum,c)=>sum+Number(monthMaps[j]?.get(String(c.id))?.[f]||0),0):Number(monthMaps[j]?.get(String(row.item.id))?.[f]||0);}});}api.refreshCells({force:true});api.refreshHeader();}input.blur();}catch(err){input.value=fmt(original);alert(err.message);}finally{busy=false;}};input.addEventListener("change",save);input.addEventListener("keydown",e=>{if(["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();e.stopPropagation();const cols=api.getAllDisplayedColumns(),index=cols.findIndex(c=>c.getColId()===p.column.getColId()),nextIndex=(e.key==="ArrowLeft"||e.key==="ArrowRight")?cols.findIndex((c,i)=>(e.key==="ArrowLeft"?i<index:i>index)&&c.getColId().endsWith(":budgeted")&&(e.key==="ArrowRight"||!cols.slice(i+1,index).some(x=>x.getColId().endsWith(":budgeted")))) :index,nextRow=p.node.rowIndex+(e.key==="ArrowUp"?-1:e.key==="ArrowDown"?1:0);if(nextIndex>=0&&nextIndex<cols.length&&nextRow>=0&&nextRow<api.getDisplayedRowCount()){api.setFocusedCell(nextRow,cols[nextIndex].getColId());}return;}if(e.key==="Enter"){e.preventDefault();e.stopPropagation();save();}else if(e.key==="Escape"){e.preventDefault();e.stopPropagation();input.value=fmt(original);input.blur();api.setFocusedCell(p.node.rowIndex,p.column.getColId());}});input.addEventListener("focus",()=>input.select());const calc=btn("▦","Calculator",()=>window.TransactionEditor.openAmountCalculator(input,{allowNegative:true}));wrap.append(input,calc);return wrap;};}
 children.push(col);}
 cols.push({headerName:new Date(m+"-01T12:00:00").toLocaleDateString("en-US",{month:"short",year:"numeric"}),headerGroupComponent:class{init(){this.e=document.createElement("div");this.e.style.cssText="display:flex;align-items:center;justify-content:center;width:100%;min-width:0;gap:1px;font-size:10px";const top=document.createElement("div");top.style.cssText="display:flex;align-items:center;justify-content:space-between;font-weight:700";const t=document.createElement("span");t.textContent=new Date(m+"-01T12:00:00").toLocaleDateString("en-US",{month:"long",year:"numeric"});const panel=document.createElement("div");panel.className="budget-month-panel";top.style.justifyContent="center";top.append(t);panel.append(top);this.e.append(btn("‹","Previous month",()=>go(shift(currentMonth,-1))),panel,btn("›","Next month",()=>go(shift(currentMonth,1))));const data=summaries?.get(m);for(const [label,value] of [["Carryover",data?.carryover],["Income",data?(Number(data.immediate)||0)+(Number(data.deferred_released)||0):null],["Budgeted",data?.budgeted],["Available to Budget",data?.available]]){const row=document.createElement("div");row.style.cssText="display:flex;justify-content:space-between;gap:3px;line-height:12px;white-space:nowrap";const l=document.createElement("span"),v=document.createElement("span");l.textContent=label;v.textContent=value==null?"—":fmt(value);v.style.fontVariantNumeric="tabular-nums";if(label==="Available to Budget"){row.style.fontWeight="700";row.style.borderTop="1px solid #b8bec5";v.style.color=Number(value)<0?"#b91c1c":"#16703c";}else if(Number(value)<0)v.style.color="#b91c1c";row.append(l,v);panel.append(row);}}getGui(){return this.e;}},children});}
 if(!window.agGrid?.createGrid){clearTimeout(loadingTimer);summary.hidden=false;summary.textContent="AG Grid could not load";return;}
 clearTimeout(loadingTimer);summary.hidden=true;
 grid.addEventListener("keydown",e=>{if(e.ctrlKey&&["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();e.stopPropagation();go(shift(currentMonth,e.key==="ArrowLeft"?-1:1));}},true);
 api=window.agGrid.createGrid(grid,{rowData:rows,columnDefs:cols,defaultColDef:{resizable:true,sortable:false,suppressMovable:false},headerHeight:24,groupHeaderHeight:78,rowHeight:27,getRowClass:p=>p.data?.isGroup?"budget-group-row":"",animateRows:false,getRowId:p=>p.data.id,onCellFocused:p=>{if(p.rowIndex==null||!p.column)return;const colId=p.column.getColId();if(!colId.endsWith(":budgeted"))return;requestAnimationFrame(()=>{const cell=grid.querySelector(`.ag-row[row-index="${p.rowIndex}"] .ag-cell[col-id="${colId}"]`);const input=cell?.querySelector("input");if(input&&document.activeElement!==input)input.focus({preventScroll:true});});},onFirstDataRendered:p=>{if(rows.length){p.api.ensureIndexVisible(0);p.api.setFocusedCell(0,"category");}},suppressRowClickSelection:true,onCellKeyDown:p=>{const e=p.event;if(p.column.getColId()==="category"){if(e.key==="Enter")action(p.data.isGroup?"renameGroup":"renameCategory",p.data.isGroup?p.data.group:p.data.item);if(e.key==="Insert"){e.preventDefault();action("addCategory",{groupId:p.data.group.id});}}else if(e.key==="Enter"&&p.column.getColId().endsWith(":budgeted")){p.event.target.closest(".ag-cell")?.querySelector("input")?.focus();}}});
 }catch(e){clearTimeout(loadingTimer);summary.hidden=false;summary.textContent="Budget screen error: "+e.message;console.error(e);}
};
})();
