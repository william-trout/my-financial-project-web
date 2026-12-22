/* Shared report filter. The caller specifies defaults for each report. */
(function(){
"use strict";
const el=(tag,text,style)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(style)e.style.cssText=style;return e;};
const button=(text,action)=>{const b=el("button",text);b.type="button";b.onclick=action;return b;};
const dateText=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const defaults=(c,{onBudgetOnly=false,includeClosed=false,includeCategories=true,includeAllCategories=false}={})=>{const now=new Date();return {from:now.getFullYear()+"-01-01",to:dateText(now),accountIds:c.accounts.filter(a=>(includeClosed||!a.closed)&&(!onBudgetOnly||a.onBudget)).map(a=>String(a.id)),categoryIds:includeCategories?(c.categories||[]).filter(c=>includeAllCategories||!c.hidden&&!c.deleted).map(c=>String(c.id)):[]};};
const copy=f=>({from:f.from,to:f.to,accountIds:[...f.accountIds],categoryIds:[...f.categoryIds]});
const summarize=(f,{includeCategories=true}={})=>f.from+" – "+f.to+" · "+f.accountIds.length+" accounts"+(includeCategories?" · "+f.categoryIds.length+" categories":"");
// The report uses the same touch-safe option menus as the transaction editor.
function reportDate(label,value,catalog){
 const wrap=el("div",null,"display:flex;align-items:center;gap:2px;flex-wrap:nowrap");
 const now=new Date().getFullYear(),first=Math.min(2017,now-20,Number(catalog.first?.slice(0,4))||now,Number(value.slice(0,4))||now),last=Math.max(now+5,Number(catalog.last?.slice(0,4))||now,Number(value.slice(0,4))||now);
 const years=Array.from({length:last-first+1},(_,i)=>[String(first+i),String(first+i)]),months=Array.from({length:12},(_,i)=>[String(i+1).padStart(2,"0"),new Date(2000,i,1).toLocaleString("en-US",{month:"short"})]),days=Array.from({length:31},(_,i)=>[String(i+1).padStart(2,"0"),String(i+1)]);
 const [y,m,d]=value.split("-"),month=window.MFPDropdown.create(months,m,{label:label+" month",minWidth:110}),day=window.MFPDropdown.create(days,d,{label:label+" day",minWidth:90}),year=window.MFPDropdown.create(years,y,{label:label+" year",minWidth:110});
 for(const [b,width] of [[month,69],[day,52],[year,76]])b.style.cssText="width:"+width+"px;min-width:0;padding:4px 5px;font-size:12px;height:30px;flex:0 0 auto";
 wrap.append(month,day,year);
 function clamp(){const max=new Date(Number(year.value),Number(month.value),0).getDate();if(Number(day.value)>max)day.value=String(max).padStart(2,"0");}
 for(const b of [month,day,year])b.addEventListener("change",clamp);
 Object.defineProperty(wrap,"value",{get:()=>year.value+"-"+month.value+"-"+day.value,set:v=>{const [y,m,d]=String(v).split("-");year.value=y;month.value=m;day.value=d;clamp();}});
 return wrap;
}
function open(catalog,current,onApply,options={}){
 const initial=defaults(catalog,options),draft=copy(current||initial),d=el("dialog",null,"width:96vw;max-width:1200px;height:94dvh;max-height:94dvh;box-sizing:border-box;padding:8px;border:1px solid #9aafc0;border-radius:8px;overflow:hidden");d.className="mfp-report-filter";
 const layout=el("div",null,"height:100%;min-height:0;display:flex;flex-direction:column;gap:4px");d.append(layout);
 const style=el("style");style.textContent=".mfp-report-filter .report-filter-accordions{display:flex;flex:1 1 0;min-height:0;flex-direction:column;gap:4px}.mfp-report-filter .report-filter-accordion{position:relative;flex:0 0 34px;min-height:0;box-sizing:border-box;overflow:hidden;border:1px solid #c8d4df;border-radius:5px}.mfp-report-filter .report-filter-accordion[open]{flex:1 1 0}.mfp-report-filter .report-filter-accordion>summary{box-sizing:border-box;height:32px;padding:6px 8px;font-weight:700;cursor:pointer;background:#e6edf4;color:#19354c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mfp-report-filter .report-filter-accordion>summary:focus-visible{outline:2px solid #245d91;outline-offset:-2px}.mfp-report-filter .report-filter-picker{position:absolute;inset:32px 0 0;display:flex;flex-direction:column;min-height:0;padding:4px;box-sizing:border-box}.mfp-report-filter .report-filter-scroll{flex:1 1 0;min-height:0;overflow:auto;overscroll-behavior:contain}.mfp-report-filter .report-filter-accordion:not([open])>.report-filter-picker{display:none}";d.append(style);
 const heading=el("div",null,"display:flex;justify-content:space-between;align-items:center");heading.append(el("strong","Report Filter"),button("×",()=>d.close()));layout.append(heading);
 const dates=el("div",null,"display:flex;align-items:end;gap:6px;flex-wrap:wrap;margin:2px 0;flex:none"),from=reportDate("From",draft.from,catalog),to=reportDate("Through",draft.to,catalog);
 for(const [name,input] of [["From",from],["Through",to]]){const l=el("label",null,"display:flex;flex-direction:column;gap:2px");l.append(el("span",name),input);dates.append(l);}
 dates.append(button("This year",()=>{from.value=initial.from;to.value=initial.to;}),button("All dates",()=>{from.value="2017-01-01";to.value=dateText(new Date());}));layout.append(dates);
 const tables=el("div");tables.className="report-filter-accordions";
 function picker(title,items,selected,defaultIds,groupBy){
  const accordion=el("details"),count=el("summary",title),section=el("section"),top=el("div",null,"display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-bottom:4px;flex:none"),map=new Map(),checks=[];accordion.className="report-filter-accordion mfp-settings-accordion";section.className="report-filter-picker";accordion.append(count,section);accordion.addEventListener("toggle",()=>{if(accordion.open)for(const other of tables.children)if(other!==accordion)other.open=false;});
  const update=()=>{count.textContent=title+" ("+[...map.values()].filter(x=>x.checked).length+"/"+map.size+")";for(const [box,ids] of checks){const n=ids.filter(id=>map.get(id)?.checked).length;box.checked=n===ids.length;box.indeterminate=n>0&&n<ids.length;}};
  function select(ids){const wanted=new Set(ids.map(String));for(const [id,b] of map)b.checked=wanted.has(id);update();}
  top.append(button("All",()=>select(items.map(x=>x.id))),button("None",()=>select([])),button("Default",()=>select(defaultIds)));section.append(top);
  const scroll=el("div"),table=el("table",null,"width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed"),body=el("tbody");scroll.className="report-filter-scroll";table.setAttribute("aria-label",title+" selection");table.append(body);
  const groups=new Map();for(const item of items){const g=groupBy(item);if(!groups.has(g))groups.set(g,[]);groups.get(g).push(item);}
  for(const [group,list] of groups){
   const row=el("tr",null,"background:#e6edf4;color:#19354c;font-weight:700;"),cell=el("td",null,"width:32px;text-align:center"),name=el("td",group,"padding:5px;overflow-wrap:anywhere"),check=el("input");check.type="checkbox";check.setAttribute("aria-label","Select "+group);cell.append(check);row.append(cell,name);body.append(row);
   const ids=list.map(x=>String(x.id));checks.push([check,ids]);check.onchange=()=>{for(const id of ids)map.get(id).checked=check.checked;update();};
   for(const item of list){const id=String(item.id),tr=el("tr",null,"border-bottom:1px solid #e1e7ec"),cell=el("td",null,"text-align:center"),label=el("label",item.name+(item.deleted?" (deleted)":item.hidden?" (hidden)":""),"display:block;padding:4px 2px;cursor:pointer;overflow-wrap:anywhere"),labelCell=el("td"),b=el("input");b.type="checkbox";b.id="mfp-report-"+title+"-"+map.size;b.checked=selected.includes(id);b.setAttribute("aria-label",item.name);label.htmlFor=b.id;b.onchange=update;cell.append(b);labelCell.append(label);tr.append(cell,labelCell);body.append(tr);map.set(id,b);}
  }
  scroll.append(table);section.append(scroll);tables.append(accordion);update();
  scroll.addEventListener("keydown",e=>{if(!e.target.matches("input[type=checkbox]"))return;const boxes=[...scroll.querySelectorAll("input[type=checkbox]")],i=boxes.indexOf(e.target);if(["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();e.stopPropagation();boxes[Math.max(0,Math.min(boxes.length-1,i+(e.key==="ArrowUp"?-1:1)))]?.focus();}else if(e.key==="Enter"){e.preventDefault();e.target.click();}});
  return {select,values:()=>[...map].filter(([,b])=>b.checked).map(([id])=>id)};
 }
 const accounts=picker("Accounts",window.MFPAccountsInDisplayOrder?.(catalog.accounts)||catalog.accounts,draft.accountIds,initial.accountIds,a=>a.closed?"Closed accounts":a.onBudget?"On-budget accounts":"Off-budget accounts");
 const categories=options.includeCategories===false?null:picker("Categories",catalog.categories,draft.categoryIds,initial.categoryIds,c=>c.group||"Other categories");
 layout.append(tables);tables.firstElementChild.open=true;const error=el("div","","color:#a42222;flex:none");error.setAttribute("role","alert");layout.append(error);
 const actions=el("div",null,"display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:2px;flex:none"),apply=button("Apply",()=>{if(!from.value||!to.value||from.value>to.value){error.textContent="Enter a valid date range.";return;}const result={from:from.value,to:to.value,accountIds:accounts.values(),categoryIds:categories?.values()||[]};d.close();onApply(result);});apply.className="editor-primary";
 actions.append(button("Reset defaults",()=>{from.value=initial.from;to.value=initial.to;accounts.select(initial.accountIds);categories?.select(initial.categoryIds);error.textContent="";}),button("Cancel",()=>d.close()),apply);layout.append(actions);document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.addEventListener("keydown",e=>{if(e.ctrlKey&&e.key==="Enter"){e.preventDefault();apply.click();}});d.showModal();from.querySelector("button")?.focus();
}
window.MFPReportFilter=Object.freeze({defaults,copy,summarize,open});
})();
