/* Initial Planning navigation; no personal inputs transmitted or written. */
(function(){
 "use strict";
 const pages={
  "Planning":{parent:null,children:["General Settings","Scenarios"]},
  "General Settings":{parent:"Planning",icon:"⚙️",detail:"Household, birth dates, retirement ages, filing status and residence",note:"Personal planning settings will be entered once and saved in the current SQLite budget."},
  "Scenarios":{parent:"Planning",icon:"📋",detail:"Income, expenses, assumptions and strategies",children:["Income","Expense","Economic Assumptions","Strategies"]},
  "Income":{parent:"Scenarios",icon:"💵",detail:"Recurring income, one-time events and retirement contributions",note:"The scenario income grid will support multiple sources, monthly or annual amounts and one-time events, using Retirement income classifications."},
  "Expense":{parent:"Scenarios",icon:"🧾",detail:"Budget or historical averages and expense events",note:"The scenario expense grid will derive recurring expenses from a budget month or historical averages, classify medical and other expenses, and include future events."},
  "Economic Assumptions":{parent:"Scenarios",icon:"📊",detail:"Troutfin defaults and optional scenario overrides",note:"Economic assumptions will use downloaded Troutfin defaults, with optional local overrides. Government policy tables will remain read-only."},
  "Strategies":{parent:"Scenarios",icon:"🎯",detail:"Roth conversions and other retirement strategies",note:"Strategy options will be based on the existing Retirement engine."}
 };
 function isPage(page){return Object.prototype.hasOwnProperty.call(pages,page);}
 function parent(page){return isPage(page)?pages[page].parent:null;}
 function el(tag,text,cls){const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;}
 function render(host,page,open){
  if(!isPage(page))return;
  const data=pages[page],root=el("section",null,"mfp-planning");
  if(data.children){
   const menu=el("div",null,"mfp-import-source-grid mfp-report-menu");
   for(const name of data.children){const item=pages[name],b=el("button",null,"mfp-import-source-card");b.type="button";b.append(el("span",item.icon,"mfp-import-source-icon"),el("span",name,"mfp-import-source-name"),el("span",item.detail,"mfp-import-source-detail"));b.addEventListener("click",()=>open(name));menu.append(b);}
   root.append(menu);
   if(page==="Scenarios")root.append(el("p","Scenario creation and storage will be added in the next development step."));
  }else{root.append(el("p",data.note),el("p","Configuration is not yet available in this navigation preview."));}
  host.append(root);
 }
 window.MFPPlanning=Object.freeze({isPage,parent,render});
})();
