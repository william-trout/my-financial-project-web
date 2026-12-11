/* Local planning setup and read-only initial plan/scenario views. */
(function(){
 "use strict";
 const pages={"Planning":{parent:null},"General Settings":{parent:"Planning"},"Scenarios":{parent:"Planning"},"Plans":{parent:"Planning"}};
 const sections=[["General Settings","⚙️","Personal and household information"],["Scenarios","📋","Income, expenses, assumptions and strategies"],["Plans","📁","Select scenarios for a financial projection"]];
 const labels={income:"Income",expense:"Expense",assumptions:"Economic Assumptions",strategies:"Strategies",household:"Household",assets:"Assets & Liabilities"};
 function isPage(page){return Object.prototype.hasOwnProperty.call(pages,page);}
 function parent(page){return isPage(page)?pages[page].parent:null;}
 function el(tag,text,cls){const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;}
 function button(text,fn){const b=el("button",text,"mfp-settings-action");b.type="button";b.onclick=fn;return b;}
 function today(){const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
 function menu(root,data,open){
  const grid=el("div",null,"mfp-import-source-grid mfp-report-menu");
  for(const [name,icon,detail] of sections){const b=el("button",null,"mfp-import-source-card");b.type="button";b.disabled=name!=="General Settings"&&!data.general;b.append(el("span",icon,"mfp-import-source-icon"),el("span",name,"mfp-import-source-name"),el("span",detail+(b.disabled?" — complete General Settings first":""),"mfp-import-source-detail"));b.onclick=()=>open(name);grid.append(b);}
  root.append(grid);if(!data.general)root.append(el("p","Complete General Settings to create your default plan and scenarios."));
 }
 function general(root,data,open){
  const v=data.general||{},form=el("form",null,"transaction-form");form.style.cssText="display:grid;gap:10px;max-width:620px";root.append(form);
  const controls={},add=(host,key,title,type,opts={})=>{const l=el("label",title);l.style.cssText="display:grid;gap:3px";let input;
   if(type==="select"){input=el("select");input.add(new Option("Select…",""));for(const x of opts.options)input.add(new Option(Array.isArray(x)?x[1]:x,Array.isArray(x)?x[0]:x));}
   else{input=el("input");input.type=type;if(opts.min!=null)input.min=opts.min;if(opts.max!=null)input.max=opts.max;if(opts.step!=null)input.step=opts.step;}
   input.name=key;input.required=!!opts.required;if(type==="checkbox"){input.checked=v[key]===true;l.style.cssText="display:flex;align-items:center;gap:8px";l.prepend(input);}else{input.value=v[key]??opts.defaultValue??"";l.append(input);}
   host.append(l);controls[key]=input;return input;};
  function group(title){const g=el("fieldset");g.style.cssText="display:grid;gap:8px;border:1px solid #aab3bf;border-radius:6px;padding:10px;min-width:0";g.append(el("legend",title));form.append(g);return g;}
  const household=group("Household");
  add(household,"birthDate","Your birth date","date",{required:true,max:today()});
  const marital=add(household,"maritalStatus","Marital status","select",{required:true,options:["Single","Married","Divorced","Widowed"]});
  add(household,"filingStatus","Tax filing status","select",{required:true,options:["Single","Married Filing Jointly","Married Filing Separately","Head of Household","Qualifying Surviving Spouse"]});
  const states="AL:Alabama|AK:Alaska|AZ:Arizona|AR:Arkansas|CA:California|CO:Colorado|CT:Connecticut|DE:Delaware|DC:District of Columbia|FL:Florida|GA:Georgia|HI:Hawaii|ID:Idaho|IL:Illinois|IN:Indiana|IA:Iowa|KS:Kansas|KY:Kentucky|LA:Louisiana|ME:Maine|MD:Maryland|MA:Massachusetts|MI:Michigan|MN:Minnesota|MS:Mississippi|MO:Missouri|MT:Montana|NE:Nebraska|NV:Nevada|NH:New Hampshire|NJ:New Jersey|NM:New Mexico|NY:New York|NC:North Carolina|ND:North Dakota|OH:Ohio|OK:Oklahoma|OR:Oregon|PA:Pennsylvania|RI:Rhode Island|SC:South Carolina|SD:South Dakota|TN:Tennessee|TX:Texas|UT:Utah|VT:Vermont|VA:Virginia|WA:Washington|WV:West Virginia|WI:Wisconsin|WY:Wyoming".split("|").map(x=>x.split(":"));
  add(household,"state","State of residence","select",{required:true,options:states});
  const retirement=group("Retirement & Projection");
  const retired=add(retirement,"retired","Already retired","checkbox");
  const age=add(retirement,"retirementAge","Planned retirement age","number",{min:18,max:100,step:1});
  add(retirement,"startDate","Projection starting date","date",{required:true,defaultValue:today()});
  add(retirement,"endAge","Projection ending age","number",{required:true,min:18,max:120,step:1,defaultValue:95});
  const spouse=group("Spouse");
  const spouseBirth=add(spouse,"spouseBirthDate","Spouse birth date","date",{max:today()});
  const spouseRetired=add(spouse,"spouseRetired","Spouse already retired","checkbox");
  const spouseAge=add(spouse,"spouseRetirementAge","Spouse planned retirement age","number",{min:18,max:100,step:1});
  const earnings=group("Social Security Estimator (optional)");
  earnings.append(el("p","Only needed to estimate future benefits. Use representative gross Social Security-covered annual earnings, not net paycheck deposits."));
  const earned=add(earnings,"annualEarnings","Your annual earnings ($)","number",{min:0,step:"0.01"});
  const year=add(earnings,"earningsYear","Earnings reference year","number",{min:1900,max:new Date().getFullYear(),step:1});
  const spouseEarn=add(earnings,"spouseAnnualEarnings","Spouse annual earnings ($)","number",{min:0,step:"0.01"});
  const spouseYear=add(earnings,"spouseEarningsYear","Spouse earnings reference year","number",{min:1900,max:new Date().getFullYear(),step:1});
  const sync=()=>{const married=marital.value==="Married";spouse.hidden=!married;spouse.style.display=married?"grid":"none";spouseBirth.required=married;spouseBirth.disabled=!married;spouseRetired.disabled=!married;spouseAge.required=married&&!spouseRetired.checked;spouseAge.disabled=!spouseAge.required;age.required=!retired.checked;age.disabled=retired.checked;year.required=earned.value!=="";for(const input of [spouseEarn,spouseYear]){input.disabled=!married;input.parentElement.hidden=!married;input.parentElement.style.display=married?"grid":"none";}spouseYear.required=married&&spouseEarn.value!=="";};
  form.addEventListener("input",sync);sync();
  const status=el("p");status.setAttribute("role","status");const actions=el("div",null,"editor-actions");const save=el("button","Save General Settings","editor-primary");save.type="submit";actions.append(button("Cancel",()=>open("Planning")),save);form.append(status,actions);
  form.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();form.requestSubmit();}});
  form.onsubmit=async e=>{e.preventDefault();save.disabled=true;status.textContent="Saving…";const values={};for(const [key,input] of Object.entries(controls))values[key]=input.type==="checkbox"?input.checked:input.disabled?null:input.value;try{await window.MFPInstalledDatabase.savePlanningGeneral(values,data._occ);if(root.isConnected)open("Planning");}catch(e){status.textContent=e.message;if(e.code==="MFP_OCC")status.textContent+=" Return to Planning and reopen General Settings.";save.disabled=false;}};
 }
 function table(root,head,rows){const t=el("table");t.style.cssText="border-collapse:collapse;width:100%;text-align:left";const tr=el("tr");for(const h of head){const th=el("th",h);th.style.padding="6px";tr.append(th);}const thead=el("thead");thead.append(tr);t.append(thead);const tbody=el("tbody");for(const row of rows){const r=el("tr");for(const x of row){const td=el("td",x);td.style.cssText="padding:6px;border-top:1px solid #aab3bf";r.append(td);}tbody.append(r);}t.append(tbody);root.append(t);}
 function scenarios(root,data){table(root,["Type","Scenario"],data.scenarios.map(s=>[labels[s.kind]||s.kind,s.name]));root.append(el("p","Default scenarios are stored in your budget. Scenario maintenance will be added in a later build."));}
 function plans(root,data){for(const p of data.plans){root.append(el("h3",p.name));const selected=new Set(p.scenarioIds);table(root,["Use","Type","Scenario"],data.scenarios.map(s=>[selected.has(s.id)?"✓":"",labels[s.kind]||s.kind,s.name]));const b=button("Run Projection",()=>{});b.disabled=true;root.append(b);}root.append(el("p","Plan maintenance and the projection engine are not yet available."));}
 async function render(host,page,open){
  if(!isPage(page))return;const root=el("section",null,"mfp-planning");host.append(root);root.append(el("p","Loading planning settings…"));
  try{const data=await window.MFPInstalledDatabase.loadPlanning();if(!root.isConnected)return;root.replaceChildren();
   if(page==="Planning")menu(root,data,open);
   else if(page==="General Settings")general(root,data,open);
   else if(!data.general){root.append(el("p","Complete General Settings first."),button("General Settings",()=>open("General Settings")));}
   else if(page==="Scenarios")scenarios(root,data);else plans(root,data);
   if(!host.contains(document.activeElement))root.querySelector("button:not([disabled]),input:not([disabled])")?.focus({preventScroll:true});
  }catch(e){if(root.isConnected)root.textContent=e.message;}
 }
 window.MFPPlanning=Object.freeze({isPage,parent,render});
})();
