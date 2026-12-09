/* Shared report filter. The caller specifies defaults for each report. */
(function(){
"use strict";
const el=(tag,text,style)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(style)e.style.cssText=style;return e;};
const button=(text,action)=>{const b=el("button",text);b.type="button";b.onclick=action;return b;};
const dateText=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const defaults=(c,{onBudgetOnly=false}={})=>{const now=new Date();return {from:now.getFullYear()+"-01-01",to:dateText(now),accountIds:c.accounts.filter(a=>!a.closed&&(!onBudgetOnly||a.onBudget)).map(a=>String(a.id)),categoryIds:c.categories.filter(c=>!c.hidden&&!c.deleted).map(c=>String(c.id))};};
const copy=f=>({from:f.from,to:f.to,accountIds:[...f.accountIds],categoryIds:[...f.categoryIds]});
const summarize=f=>f.from+" – "+f.to+" · "+f.accountIds.length+" accounts · "+f.categoryIds.length+" categories";
function open(catalog,current,onApply,options={}){
 const initial=defaults(catalog,options),draft=copy(current||initial),d=el("dialog",null,"width:min(94vw,850px);max-height:90dvh;box-sizing:border-box;padding:12px;border:1px solid #9aafc0;border-radius:8px;overflow:auto");d.className="mfp-report-filter";
 const heading=el("div",null,"display:flex;justify-content:space-between;align-items:center");heading.append(el("strong","Report Filter"),button("×",()=>d.close()));d.append(heading);
 const dates=el("div",null,"display:flex;align-items:end;gap:8px;flex-wrap:wrap;margin:8px 0"),from=el("input"),to=el("input");from.type=to.type="date";from.value=draft.from;to.value=draft.to;
 for(const [name,input] of [["From",from],["Through",to]]){const l=el("label",null,"display:flex;flex-direction:column;gap:2px");l.append(el("span",name),input);dates.append(l);}
 dates.append(button("This year",()=>{from.value=initial.from;to.value=initial.to;}),button("All dates",()=>{from.value=catalog.first?.slice(0,10)||initial.from;to.value=catalog.last?.slice(0,10)||initial.to;}));d.append(dates);
 const tables=el("div",null,"display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr));gap:10px");
 function picker(title,items,selected,defaultIds,groupBy){
  const section=el("section",null,"min-width:0;border:1px solid #c8d4df;border-radius:5px;padding:6px"),top=el("div",null,"display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-bottom:4px"),count=el("strong",title),map=new Map(),checks=[];
  const update=()=>{count.textContent=title+" ("+[...map.values()].filter(x=>x.checked).length+"/"+map.size+")";for(const [box,ids] of checks){const n=ids.filter(id=>map.get(id)?.checked).length;box.checked=n===ids.length;box.indeterminate=n>0&&n<ids.length;}};
  function select(ids){const wanted=new Set(ids.map(String));for(const [id,b] of map)b.checked=wanted.has(id);update();}
  top.append(count,button("All",()=>select(items.map(x=>x.id))),button("None",()=>select([])),button("Default",()=>select(defaultIds)));section.append(top);
  const scroll=el("div",null,"max-height:43dvh;min-height:110px;overflow:auto;overscroll-behavior:contain"),table=el("table",null,"width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed"),body=el("tbody");table.setAttribute("aria-label",title+" selection");table.append(body);
  const groups=new Map();for(const item of items){const g=groupBy(item);if(!groups.has(g))groups.set(g,[]);groups.get(g).push(item);}
  for(const [group,list] of groups){
   const row=el("tr",null,"background:#e6edf4;color:#19354c;font-weight:700;"),cell=el("td",null,"width:32px;text-align:center"),name=el("td",group,"padding:5px;overflow-wrap:anywhere"),check=el("input");check.type="checkbox";check.setAttribute("aria-label","Select "+group);cell.append(check);row.append(cell,name);body.append(row);
   const ids=list.map(x=>String(x.id));checks.push([check,ids]);check.onchange=()=>{for(const id of ids)map.get(id).checked=check.checked;update();};
   for(const item of list){const id=String(item.id),tr=el("tr",null,"border-bottom:1px solid #e1e7ec"),cell=el("td",null,"text-align:center"),label=el("label",item.name+(item.deleted?" (deleted)":item.hidden?" (hidden)":""),"display:block;padding:4px 2px;cursor:pointer;overflow-wrap:anywhere"),labelCell=el("td"),b=el("input");b.type="checkbox";b.id="mfp-report-"+title+"-"+map.size;b.checked=selected.includes(id);b.setAttribute("aria-label",item.name);label.htmlFor=b.id;b.onchange=update;cell.append(b);labelCell.append(label);tr.append(cell,labelCell);body.append(tr);map.set(id,b);}
  }
  scroll.append(table);section.append(scroll);tables.append(section);update();
  scroll.addEventListener("keydown",e=>{if(!e.target.matches("input[type=checkbox]"))return;const boxes=[...scroll.querySelectorAll("input[type=checkbox]")],i=boxes.indexOf(e.target);if(["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();e.stopPropagation();boxes[Math.max(0,Math.min(boxes.length-1,i+(e.key==="ArrowUp"?-1:1)))]?.focus();}else if(e.key==="Enter"){e.preventDefault();e.target.click();}});
  return {select,values:()=>[...map].filter(([,b])=>b.checked).map(([id])=>id)};
 }
 const accounts=picker("Accounts",window.MFPAccountsInDisplayOrder?.(catalog.accounts)||catalog.accounts,draft.accountIds,initial.accountIds,a=>a.closed?"Closed accounts":a.onBudget?"On-budget accounts":"Off-budget accounts");
 const categories=picker("Categories",catalog.categories,draft.categoryIds,initial.categoryIds,c=>c.group||"Other categories");
 d.append(tables);const error=el("div","","color:#a42222;margin:4px 0");error.setAttribute("role","alert");d.append(error);
 const actions=el("div",null,"display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:8px"),apply=button("Apply",()=>{if(!from.value||!to.value||from.value>to.value){error.textContent="Enter a valid date range.";return;}const result={from:from.value,to:to.value,accountIds:accounts.values(),categoryIds:categories.values()};d.close();onApply(result);});apply.className="editor-primary";
 actions.append(button("Reset defaults",()=>{from.value=initial.from;to.value=initial.to;accounts.select(initial.accountIds);categories.select(initial.categoryIds);error.textContent="";}),button("Cancel",()=>d.close()),apply);d.append(actions);document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.addEventListener("keydown",e=>{if(e.ctrlKey&&e.key==="Enter"){e.preventDefault();apply.click();}});d.showModal();from.focus();
}
window.MFPReportFilter=Object.freeze({defaults,copy,summarize,open});
})();
