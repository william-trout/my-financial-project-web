/* Budget grid v188: AG Grid Community with application-owned category grouping. */
(function(){
let currentMonth=new Date().toISOString().slice(0,7),showHidden=false,collapsed=new Set(JSON.parse(localStorage.getItem("mfp-budget-collapsed")||"[]")),api=null,serial=0;
const fmt=c=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format((Number(c)||0)/100);
const shift=(m,n)=>{const [y,mo]=m.split("-").map(Number);return new Date(Date.UTC(y,mo-1+n,1)).toISOString().slice(0,7);};
const btn=(label,title,action)=>{const b=document.createElement("button");b.type="button";b.textContent=label;b.title=title;b.setAttribute("aria-label",title);b.onclick=e=>{e.stopPropagation();action();};return b;};
function makeHeader(parent){
 const header=document.createElement("div");header.className="budget-controls";header.style.cssText="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px";parent.append(header);return header;
}
window.MFPRenderBudget=async function(){
 const run=++serial,host=document.getElementById("accountContent");host.replaceChildren();if(api){api.destroy();api=null;}
 const head=makeHeader(host);
 const month=document.createElement("input");month.type="month";month.value=currentMonth;month.setAttribute("aria-label","Budget month");
 const go=m=>{currentMonth=m;window.MFPRenderBudget();};
 head.append(btn("◀","Previous month",()=>go(shift(currentMonth,-1))),month,btn("▶","Next month",()=>go(shift(currentMonth,1))));
 month.onchange=()=>go(month.value);
 const action=async(kind,item)=>{let v={id:item?.id,name:item?.name,groupId:item?.groupId};if(["addGroup","addCategory","renameGroup","renameCategory"].includes(kind)){v.name=prompt(kind.startsWith("add")?"Name:":"New name:",item?.name||"");if(!v.name?.trim())return;}
 if(["addCategory","moveCategory"].includes(kind)){const groups=(window._budgetCategoryGroups||[]).filter(g=>!g.hidden);const response=prompt("Select group number:\n"+groups.map((g,i)=>(i+1)+". "+g.name).join("\n"));if(response===null)return;const group=groups[Number(response)-1];if(!group){alert("Invalid group");return;}v.groupId=group.id;}
 if(kind.startsWith("hide"))v.hidden=!item.hidden;
 if(kind.startsWith("delete")&&!confirm("Delete "+item.name+"? Only unused categories can be deleted."))return;
 try{await window.MFPInstalledDatabase.saveBudgetCategory(kind,v);window.MFPRenderBudget();}catch(e){alert(e.message);}};
 head.append(btn("+ Group","Add category group",()=>action("addGroup")),btn("+ Subcategory","Add subcategory",()=>action("addCategory")),btn("▾","Expand all",()=>{collapsed.clear();localStorage.setItem("mfp-budget-collapsed","[]");window.MFPRenderBudget();}),btn("▸","Collapse all",()=>{collapsed=new Set((window._budgetCategoryGroups||[]).map(x=>String(x.id)));localStorage.setItem("mfp-budget-collapsed",JSON.stringify([...collapsed]));window.MFPRenderBudget();}),btn(showHidden?"Hide hidden":"Show hidden","Toggle hidden categories",()=>{showHidden=!showHidden;window.MFPRenderBudget();}));
 const overview=document.createElement("div");overview.className="budget-month-overview";overview.style.cssText="display:flex;gap:8px;overflow-x:auto;margin:8px 0 12px";host.append(overview);
 const summary=document.createElement("div");summary.style.cssText="padding:8px 2px;font-size:13px";host.append(summary);
 const grid=document.createElement("div");grid.className="ag-theme-quartz financial-grid";grid.style.cssText="width:100%;height:min(66vh,650px);min-height:240px";host.append(grid);
 const note=document.createElement("p");note.className="note";note.textContent="Tap a Budgeted amount to edit. Group rows summarize their subcategories. Changes are saved to your local SQLite budget and can be undone.";host.append(note);
 try{
 const db=window.MFPInstalledDatabase;if(!db){summary.textContent="Load a budget in Settings first.";return;}
 const catalog=await db.loadCategoryCatalog();if(!catalog||run!==serial)return;
 window._budgetCategoryGroups=catalog.groups;
 const months=[shift(currentMonth,-1),currentMonth,shift(currentMonth,1)];
 const monthMaps=await Promise.all(months.map(m=>db.loadBudgetMonth(m)));
 const summaries=await db.loadBudgetSummary(months);
 for(const m of months){
  const data=summaries?.get(m)||{},card=document.createElement("section");card.style.cssText="flex:1 0 170px;min-width:170px;border:1px solid #ccd6e0;border-radius:9px;padding:10px;background:white";
  const heading=document.createElement("strong");heading.textContent=new Date(m+"-01T12:00:00").toLocaleDateString("en-US",{month:"long",year:"numeric"});card.append(heading);
  for(const [label,value] of [["Carryover",data.carryover],["Income",(Number(data.immediate)||0)+(Number(data.deferred_released)||0)],["Budgeted",data.budgeted],["Previous overspending",data.previous_overspending],["Available to Budget",data.available]]){
   const row=document.createElement("div");row.style.cssText="display:flex;justify-content:space-between;gap:6px;margin-top:7px;font-size:12px"+(label==="Available to Budget"?";font-weight:700;border-top:1px solid #ccd6e0;padding-top:7px":"");
   const left=document.createElement("span");left.textContent=label;const right=document.createElement("span");right.textContent=fmt(value);if(Number(value)<0)right.style.color="#b91c1c";else if(label==="Available to Budget")right.style.color="#16703c";row.append(left,right);card.append(row);
  }overview.append(card);
 }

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
 const cols=[{headerName:"Categories",field:"category",pinned:"left",width:235,minWidth:150,cellRenderer:p=>{
  const wrap=document.createElement("div");wrap.style.cssText="display:flex;align-items:center;gap:3px;min-width:0;height:100%";
  const d=p.data;if(!d)return wrap;
  if(d.isGroup){wrap.style.fontWeight="700";wrap.append(btn(collapsed.has(String(d.group.id))?"▸":"▾","Expand or collapse group",()=>{const id=String(d.group.id);collapsed.has(id)?collapsed.delete(id):collapsed.add(id);localStorage.setItem("mfp-budget-collapsed",JSON.stringify([...collapsed]));window.MFPRenderBudget();}));}
  else wrap.style.paddingLeft="17px";
  const name=document.createElement("span");name.textContent=d.isGroup?d.group.name:d.item.name;name.style.cssText="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1";wrap.append(name);
  wrap.append(btn("✎","Rename",()=>action(d.isGroup?"renameGroup":"renameCategory",d.isGroup?d.group:d.item)));
  if(!d.isGroup)wrap.append(btn("⇄","Move subcategory",()=>action("moveCategory",d.item)));
  wrap.append(btn(d.isGroup?(d.group.hidden?"◉":"◌"):(d.item.hidden?"◉":"◌"),"Hide or reactivate",()=>action(d.isGroup?"hideGroup":"hideCategory",d.isGroup?d.group:d.item)));
  wrap.append(btn("×","Delete if unused",()=>action(d.isGroup?"deleteGroup":"deleteCategory",d.isGroup?d.group:d.item)));
  return wrap;
 }}];
 for(const m of months){const children=[];for(const [field,title] of [["beginning","Beginning"],["budgeted","Budgeted"],["activity","Activity"],["ending","Ending"]]){
 const col={headerName:title,field:m+":"+field,width:110,minWidth:90,cellRenderer:moneyCell,cellStyle:{textAlign:"right",fontVariantNumeric:"tabular-nums"},editable:field==="budgeted"&&m===currentMonth&&false};
 if(field==="budgeted")col.cellRenderer=p=>{const span=moneyCell(p);if(!p.data?.isGroup){span.style.cursor="pointer";span.title="Edit budget assignment";span.onclick=async e=>{e.stopPropagation();const value=prompt("Budgeted amount for "+p.data.item.name+" in "+m+":",String((Number(p.value)||0)/100));if(value===null)return;const number=Number(value.replace(/[$,]/g,""));if(!Number.isFinite(number)){alert("Invalid amount");return;}try{await db.saveBudgetAssignment(m,p.data.item.id,number);window.MFPRenderBudget();}catch(err){alert(err.message);}};}return span;};
 children.push(col);}
 cols.push({headerName:new Date(m+"-01T12:00:00").toLocaleDateString("en-US",{month:"short",year:"numeric"}),children});}
 const selected=monthMaps[1];let total=0;for(const c of visibleCategories)total+=Number(selected?.get(String(c.id))?.budgeted||0);
 summary.textContent="Budgeted this month: "+fmt(total)+"  ·  "+visibleCategories.length+" subcategories  ·  "+groups.length+" groups";
 if(!window.agGrid?.createGrid){summary.textContent="AG Grid could not load";return;}
 api=window.agGrid.createGrid(grid,{rowData:rows,columnDefs:cols,defaultColDef:{resizable:true,sortable:false,suppressMovable:false},headerHeight:32,groupHeaderHeight:32,rowHeight:39,animateRows:false,getRowId:p=>p.data.id,suppressRowClickSelection:true});
 }catch(e){summary.textContent="Budget screen error: "+e.message;console.error(e);}
};
})();
