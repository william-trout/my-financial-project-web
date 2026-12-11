/* Local planning setup and read-only initial plan/scenario views. */
(function(){
 "use strict";
 const scriptURL=document.currentScript.src;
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
  root.append(grid);
  const referenceNote=el("p",data.reference?.message||"Reference status unavailable.");referenceNote.setAttribute("role","status");
  const refresh=button("Refresh Reference Data",async()=>{refresh.disabled=true;referenceNote.textContent="Checking Troutfin reference data…";try{const r=await window.MFPInstalledDatabase.refreshPlanningReference(true);referenceNote.textContent=r.message+(r.error?" ("+r.error+")":"");}catch(e){referenceNote.textContent=e.message;}finally{refresh.disabled=false;}});
  root.append(referenceNote,refresh);if(!data.general)root.append(el("p","Complete General Settings to create your default plan and scenarios."));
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

  const ss=group("Social Security Income"),prior=v.socialSecurity||{},methods=[["receiving","I am already receiving benefits"],["known","I know my expected future benefit"],["estimate","Help me estimate my future benefit"],["none","I do not expect to receive benefits"]];
  let ssMode=prior.mode||"",selection=prior.mode==="estimate"?prior:null;
  const ssChoices=el("div");ssChoices.style.cssText="display:grid;gap:8px";ss.append(ssChoices);
  const details=el("div");details.style.cssText="display:grid;gap:8px";ss.append(details);
  const ssRadio=new Map();
  for(const [key,label] of methods){const l=el("label"),r=el("input");r.type="radio";r.name="ssMode";r.value=key;r.checked=ssMode===key;l.style.cssText="display:flex;gap:8px;align-items:center";l.append(r,document.createTextNode(label));ssChoices.append(l);ssRadio.set(key,r);r.onchange=()=>{ssMode=key;renderSS();if(key==="estimate")openCalculator();};}
  let primaryDraft={...(prior.primary||{})},spouseDraft={...(prior.spouse||{})};
  function manualFields(host,person,mode){if(mode==="none")return;const l=el("label","Gross monthly benefit ($)"),amt=el("input");amt.type="number";amt.min="0";amt.step=".01";amt.required=true;amt.value=person.monthly??"";amt.oninput=()=>person.monthly=amt.value;l.append(amt);host.append(l);if(mode==="known"){const l=el("label","Benefit starting date"),date=el("input");date.type="date";date.required=true;date.value=person.beginDate??"";date.oninput=()=>person.beginDate=date.value;l.append(date);host.append(l);}host.append(el("p","Future increases calculated automatically using COLA."));}
  function renderSS(){
   details.replaceChildren();
   if(ssMode==="estimate"){
    const launch=button(selection?"Reopen Social Security Calculator":"Open Social Security Calculator",openCalculator);details.append(launch);
    if(selection){const m=selection.selection;details.append(el("p","Selected: "+m.displayLabel+" — "+money(m.primaryFirstMonthAmount)+"/month"+(m.spouseFirstMonthAmount?" + spouse "+money(m.spouseAdjustMonthAmount||m.spouseFirstMonthAmount)+"/month":"")+". Estimated in reference dollars."));}
    else details.append(el("p","Select a claiming alternative before saving."));
    if(marital.value==="Married")details.append(el("p","The estimator compares both spouses' claiming alternatives together. If one already receives benefits, use known amounts and start dates instead."));
    return;
   }
   if(ssMode)manualFields(details,primaryDraft,ssMode);
   if(ssMode&&marital.value==="Married"){
    const h=el("fieldset");h.style.cssText="display:grid;gap:6px";h.append(el("legend","Spouse Social Security"));
    const s=el("select");s.required=true;s.add(new Option("Select…",""));for(const [k,l] of methods.filter(x=>x[0]!=="estimate"))s.add(new Option(l,k));s.value=spouseDraft.mode||"";s.onchange=()=>{spouseDraft.mode=s.value;renderSS();};h.append(s);if(s.value)manualFields(h,spouseDraft,s.value);details.append(h);
   }
  }
  const money=x=>Number(x||0).toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0});
  function openCalculator(){
   if(!controls.birthDate.value||!marital.value||marital.value==="Married"&&!spouseBirth.value){alert("Enter birth date, marital status and spouse birth date (if married) first.");return;}
   const reference=data.reference?.snapshot?.files?.["Government/SocialSecurityTable.json"];
   const referenceVersion=data.reference?.snapshot?.manifest?.version;
   const referenceLabel=reference?"Troutfin reference snapshot "+referenceVersion+(data.reference.status==="cached"?" (cached)":""):"Bundled 2026–2027 SSA reference values (live reference data unavailable)";
   const status=marital.value,former=["Divorced","Widowed"].includes(status),married=status==="Married",two=former||married;
   const dialog=el("dialog");dialog.style.cssText="width:min(94vw,760px);max-height:90vh;overflow:auto;box-sizing:border-box;padding:16px;border-radius:8px";
   const heading=el("h3","Social Security Calculator"),note=el("p","Estimate using representative gross annual covered earnings. This is not an SSA calculation from your actual 35-year record. All amounts are before tax and in reference dollars.");
   const f=el("form");f.style.cssText="display:grid;gap:8px";
   const last=selection?.inputs||{},now=new Date().getFullYear();
   const fields={};function field(key,label,type,value,min,max){const l=el("label",label),i=el("input");i.type=type;i.required=true;i.value=value??"";if(min!=null)i.min=min;if(max!=null)i.max=max;if(type==="number")i.step=key.toLowerCase().includes("year")?"1":".01";l.style.cssText="display:grid;gap:3px";l.append(i);f.append(l);fields[key]=i;return i;}
   field("annualEarnings","Your annual earnings ($)","number",last.annualEarnings??v.annualEarnings,0);
   field("earningsYear","Your earnings reference year","number",last.earningsYear??v.earningsYear??now-1,1900,now);
   if(former)field("formerBirthDate",status==="Divorced"?"Former spouse birth date":"Deceased spouse birth date","date",last.formerBirthDate,null,today());
   if(two){field("spouseAnnualEarnings",former?"Former/deceased spouse annual earnings ($)":"Spouse annual earnings ($)","number",last.spouseAnnualEarnings??v.spouseAnnualEarnings,0);field("spouseEarningsYear","Spouse earnings reference year","number",last.spouseEarningsYear??v.spouseEarningsYear??now-1,1900,now);}
   if(former)f.append(el("p","This reproduces Troutfin's simplified divorced/widowed model. Eligibility, marriage duration and actual survivor benefit rules must be confirmed with SSA."));
   const calc=el("button","Calculate alternatives","editor-primary");calc.type="submit";const close=button("Cancel",()=>dialog.close());f.append(calc,close);
   const result=el("div");result.setAttribute("aria-live","polite");dialog.append(heading,note,el("p",referenceLabel),f,result);document.body.append(dialog);dialog.onclose=()=>{worker?.terminate();dialog.remove();};let worker=null,seq=0;
   f.onsubmit=e=>{e.preventDefault();calc.disabled=true;result.textContent="Calculating…";const inputs={birthDate:controls.birthDate.value,filingStatus:status,spouseBirthDate:married?spouseBirth.value:null,annualEarnings:Number(fields.annualEarnings.value),earningsYear:Number(fields.earningsYear.value),spouseAnnualEarnings:two?Number(fields.spouseAnnualEarnings.value):null,spouseEarningsYear:two?Number(fields.spouseEarningsYear.value):null,formerBirthDate:former?fields.formerBirthDate.value:null};
    const engineInput={...inputs,startYear:now};if(former){engineInput.birthDate=inputs.formerBirthDate;engineInput.spouseBirthDate=inputs.birthDate;engineInput.annualEarnings=inputs.spouseAnnualEarnings;engineInput.spouseAnnualEarnings=inputs.annualEarnings;}
    try{worker?.terminate();worker=new Worker(new URL("planning-worker.js?v=20261210-489",scriptURL));const id=++seq;
     worker.onerror=()=>{calc.disabled=false;result.textContent="Planning Worker failed to load. Reload the application and retry.";};
     worker.onmessage=event=>{if(event.data.id!==id)return;calc.disabled=false;if(!event.data.ok){result.textContent=event.data.error;return;}const output=event.data.result;result.replaceChildren(el("h4","Claiming alternatives"),el("p","Reference: "+referenceLabel+"; using "+output.reference.Year+" parameters"+(output.reference.Year!==output.startYear?" (latest available year)":"")+". Lifetime totals through the original estimator's age-95 horizon; COLA not included in comparison."));
      const fmtAge=(label,fra)=>label==="FRA"?"FRA ("+Math.floor(fra)+"y "+Math.round((fra-Math.floor(fra))*12)+"m)":label;
      const alternatives=output.scenarios;for(const m of alternatives){const mainLabel=former?fmtAge(m.spouseClaimLabel,m.spouseFRA):fmtAge(m.primaryClaimLabel,m.primaryFRA),displayLabel=mainLabel+(married?" / spouse "+fmtAge(m.spouseClaimLabel,m.spouseFRA):"");const card=el("section");card.style.cssText="border:1px solid #aab3bf;border-radius:6px;padding:8px;margin:8px 0";
       card.append(el("strong",displayLabel),el("p","Your benefit "+money(m.primaryFirstMonthAmount)+"/mo starting "+(m.primaryFirstMonthYear||"outside projection")));
       if(married){card.append(el("p","Spouse "+money(m.spouseFirstMonthAmount)+"/mo starting "+(m.spouseFirstMonthYear||"outside projection")+(m.spouseOnOwnBenefits?" · own record":" · spousal comparison")));if(m.adjustYear)card.append(el("p","Spousal adjustment: "+money(m.spouseAdjustMonthAmount)+"/mo in "+m.adjustYear));}
       if(status==="Widowed")card.append(el("p","Estimated survivor benefit: "+money(m.survivorAnnualPayable/12)+"/mo"));
       card.append(el("p","Cumulative benefits: "+money(m.lifetimeTotalTo95)));
       const earlier=alternatives.filter(x=>x.spouseClaimLabel===m.spouseClaimLabel&&x.primaryClaimAge<m.primaryClaimAge).at(-1)||(!married?alternatives.filter(x=>x.primaryClaimAge<m.primaryClaimAge).at(-1):null);if(earlier){const be=m.breakevenAgainst.find(x=>x.otherScenarioLabel===earlier.label);card.append(el("p",be?.year?"Exceeds the preceding claiming choice in "+be.year+" (age "+be.ageAtBreakeven+").":"Does not exceed the preceding claiming choice within the modeled horizon."));}
       const breakdown=el("details");breakdown.append(el("summary","Annual benefit schedule"));table(breakdown,["Year","You","Spouse","Cumulative"],m.cumulativeByYear.map(r=>[String(r.year),money(r.primaryIncome),money(r.spouseIncome),money(r.cumulative)]));card.append(breakdown);
       card.append(button("Use this alternative",()=>{selection={mode:"estimate",inputs,reference:{...output.reference,version:reference?referenceVersion:"bundled-2026-2027",source:reference?"Troutfin Reference Data":"bundled"},selection:{...m,displayLabel}};ssMode="estimate";ssRadio.get("estimate").checked=true;dialog.close();renderSS();}));result.append(card);
      }
     };worker.postMessage({id,input:engineInput,reference});}catch(err){calc.disabled=false;result.textContent=err.message;}
   };dialog.showModal();fields.annualEarnings.focus();
  }
  let previousMarital=marital.value;
  const sync=()=>{const married=marital.value==="Married";spouse.hidden=!married;spouse.style.display=married?"grid":"none";spouseBirth.required=married;spouseBirth.disabled=!married;spouseRetired.disabled=!married;spouseAge.required=married&&!spouseRetired.checked;spouseAge.disabled=!spouseAge.required;age.required=!retired.checked;age.disabled=retired.checked;if(previousMarital!==marital.value){previousMarital=marital.value;selection=null;renderSS();}};
  form.addEventListener("input",sync);sync();renderSS();
  const status=el("p");status.setAttribute("role","status");const actions=el("div",null,"editor-actions");const save=el("button","Save General Settings","editor-primary");save.type="submit";actions.append(button("Cancel",()=>open("Planning")),save);form.append(status,actions);
  form.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();form.requestSubmit();}});
  form.onsubmit=async e=>{e.preventDefault();save.disabled=true;status.textContent="Saving…";const values={};for(const [key,input] of Object.entries(controls))values[key]=input.type==="checkbox"?input.checked:input.disabled?null:input.value;try{if(!ssMode)throw Error("Choose a Social Security income option.");values.socialSecurity=ssMode==="estimate"?selection:{mode:ssMode,primary:primaryDraft,spouse:spouseDraft};if(ssMode==="estimate"&&!selection)throw Error("Run the Social Security calculator and select an alternative.");await window.MFPInstalledDatabase.savePlanningGeneral(values,data._occ);if(root.isConnected)open("Planning");}catch(e){status.textContent=e.message;if(e.code==="MFP_OCC")status.textContent+=" Return to Planning and reopen General Settings.";save.disabled=false;}};
 }
 function table(root,head,rows){const t=el("table");t.style.cssText="border-collapse:collapse;width:100%;text-align:left";const tr=el("tr");for(const h of head){const th=el("th",h);th.style.padding="6px";tr.append(th);}const thead=el("thead");thead.append(tr);t.append(thead);const tbody=el("tbody");for(const row of rows){const r=el("tr");for(const x of row){const td=el("td",x);td.style.cssText="padding:6px;border-top:1px solid #aab3bf";r.append(td);}tbody.append(r);}t.append(tbody);root.append(t);}
 function scenarios(root,data){table(root,["Type","Scenario"],data.scenarios.map(s=>[labels[s.kind]||s.kind,s.name]));root.append(el("p","Default scenarios are stored in your budget. Scenario maintenance will be added in a later build."));}
 function plans(root,data){for(const p of data.plans){root.append(el("h3",p.name));const selected=new Set(p.scenarioIds);table(root,["Use","Type","Scenario"],data.scenarios.map(s=>[selected.has(s.id)?"✓":"",labels[s.kind]||s.kind,s.name]));const b=button("Run Projection",()=>{});b.disabled=true;root.append(b);}root.append(el("p","Plan maintenance and the projection engine are not yet available."));}
 async function render(host,page,open){
  if(!isPage(page))return;const root=el("section",null,"mfp-planning");host.append(root);root.append(el("p","Loading planning settings…"));
  try{const reference=await window.MFPInstalledDatabase.refreshPlanningReference();if(!root.isConnected)return;const data=await window.MFPInstalledDatabase.loadPlanning();data.reference=reference;if(!root.isConnected)return;root.replaceChildren();
   if(page==="Planning")menu(root,data,open);
   else if(page==="General Settings")general(root,data,open);
   else if(!data.general){root.append(el("p","Complete General Settings first."),button("General Settings",()=>open("General Settings")));}
   else if(page==="Scenarios")scenarios(root,data);else plans(root,data);
   if(!host.contains(document.activeElement))root.querySelector("button:not([disabled]),input:not([disabled])")?.focus({preventScroll:true});
  }catch(e){if(root.isConnected)root.textContent=e.message;}
 }
 window.MFPPlanning=Object.freeze({isPage,parent,render});
})();
