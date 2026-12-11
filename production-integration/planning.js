/* Local planning setup and read-only initial plan/scenario views. */
(function(){
 "use strict";
 const scriptURL=document.currentScript.src;
 const pages={"Planning":{parent:null},"General Settings":{parent:"Planning"},"Scenarios":{parent:"Planning"},"Income Scenarios":{parent:"Scenarios"},"Edit Income Scenario":{parent:"Income Scenarios"},"Expense Scenarios":{parent:"Scenarios"},"Edit Expense Scenario":{parent:"Expense Scenarios"},"Assumption Scenarios":{parent:"Scenarios"},"Edit Assumption Scenario":{parent:"Assumption Scenarios"},"Strategy Scenarios":{parent:"Scenarios"},"Edit Strategy Scenario":{parent:"Strategy Scenarios"},"Household Scenarios":{parent:"Scenarios"},"Edit Household Scenario":{parent:"Household Scenarios"},"Assets & Liabilities Scenarios":{parent:"Scenarios"},"Edit Assets & Liabilities Scenario":{parent:"Assets & Liabilities Scenarios"},"Plans":{parent:"Planning"},"Edit Plan":{parent:"Plans"},"Prepared Inputs":{parent:"Plans"},"Plan Results":{parent:"Plans"}};
 const sections=[["General Settings","⚙️","Personal and household information"],["Scenarios","📋","Income, expenses, assumptions and strategies"],["Plans","📁","Select scenarios for a financial projection"]];
 const labels={income:"Income",expense:"Expense",assumptions:"Economic Assumptions",strategies:"Strategies",household:"Household",assets:"Assets & Liabilities"};
 function isPage(page){return Object.prototype.hasOwnProperty.call(pages,page);}
 function parent(page){return isPage(page)?pages[page].parent:null;}
 function el(tag,text,cls){const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;}
 function button(text,fn){const b=el("button",text,"mfp-settings-action");b.type="button";b.onclick=fn;return b;}
 // Keep short controls compact without clipping longer labels on narrow screens.
 function compactControl(input,width){input.style.width=width;input.style.maxWidth="100%";input.style.minWidth="0";input.style.justifySelf="start";input.style.boxSizing="border-box";return input;}
 function today(){const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
 function menu(root,data,open){
  const grid=el("div",null,"mfp-import-source-grid mfp-report-menu");
  for(const [name,icon,detail] of sections){const b=el("button",null,"mfp-import-source-card");b.type="button";b.disabled=name!=="General Settings"&&!data.general;b.append(el("span",icon,"mfp-import-source-icon"),el("span",name,"mfp-import-source-name"),el("span",detail+(b.disabled?" — complete General Settings first":""),"mfp-import-source-detail"));b.onclick=()=>open(name);grid.append(b);}
  root.append(grid);
  const referenceNote=el("p",data.reference?.message||"Reference status unavailable.");referenceNote.setAttribute("role","status");
  root.append(referenceNote);if(!data.general)root.append(el("p","Complete General Settings to create your default plan and scenarios."));
 }
 function openSocialSecurityCalculator(data,v,household,selection,onSelect){
   const money=x=>Number(x||0).toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0});
   if(!household.maritalStatus){alert("Choose marital status first.");return;}
   const reference=data.reference?.snapshot?.files?.["Government/SocialSecurityTable.json"];
   const referenceVersion=data.reference?.snapshot?.manifest?.version;
   const status=household.maritalStatus,former=["Divorced","Widowed"].includes(status),married=status==="Married",two=former||married;
   const dialog=el("dialog");dialog.style.cssText="width:min(94vw,760px);max-height:90vh;overflow:auto;box-sizing:border-box;padding:16px;border-radius:8px";
   const heading=el("h3","Social Security Calculator"),note=el("p","Estimate using representative gross annual covered earnings. This is not an SSA calculation from your actual 35-year record. All amounts are before tax and in reference dollars.");
   const f=el("form");f.style.cssText="display:grid;gap:8px";
   const last=selection?.inputs||{},now=new Date().getFullYear();
   const fields={};function field(key,label,type,value,min,max){const l=el("label",label),i=el("input");i.type=type;i.required=true;i.value=value??"";if(min!=null)i.min=min;if(max!=null)i.max=max;if(type==="number")i.step=key.toLowerCase().includes("year")?"1":".01";l.style.cssText="display:grid;gap:3px";compactControl(i,type==="date"?"11em":key.toLowerCase().includes("year")?"7em":"11em");l.append(i);f.append(l);fields[key]=i;return i;}
   field("birthDate","Your birth date","date",household.birthDate,null,today());
   field("annualEarnings","Your annual earnings ($)","number",last.annualEarnings??v.annualEarnings,0);
   field("earningsYear","Your earnings reference year","number",last.earningsYear??v.earningsYear??now-1,1900,now);
   if(married)field("spouseBirthDate","Spouse birth date","date",household.spouseBirthDate,null,today());
   if(former)field("formerBirthDate",status==="Divorced"?"Former spouse birth date":"Deceased spouse birth date","date",last.formerBirthDate,null,today());
   if(two){field("spouseAnnualEarnings",former?"Former/deceased spouse annual earnings ($)":"Spouse annual earnings ($)","number",last.spouseAnnualEarnings??v.spouseAnnualEarnings,0);field("spouseEarningsYear","Spouse earnings reference year","number",last.spouseEarningsYear??v.spouseEarningsYear??now-1,1900,now);}
   if(former)f.append(el("p","This reproduces Troutfin's simplified divorced/widowed model. Eligibility, marriage duration and actual survivor benefit rules must be confirmed with SSA."));
   const historyLabel=el("label");historyLabel.style.cssText="display:flex;align-items:center;gap:6px;font-size:13px";const historical=el("input");historical.type="checkbox";historical.checked=last.showHistoricalAlternatives===true;historyLabel.append(historical,document.createTextNode("Include past claiming ages (for comparison)"));f.append(historyLabel);
   const calc=el("button","Calculate alternatives","editor-primary");calc.type="submit";const close=button("Cancel",()=>dialog.close());f.append(calc,close);
   const entry=el("section");entry.append(heading,note,f);
   const result=el("div");result.setAttribute("aria-live","polite");dialog.append(entry,result);document.body.append(dialog);let worker=null,seq=0,showingAlternatives=false;
   function backToInputs(){showingAlternatives=false;entry.hidden=false;result.replaceChildren();dialog.scrollTop=0;fields.annualEarnings.focus({preventScroll:true});}
   dialog.onclose=()=>{worker?.terminate();dialog.remove();};
   dialog.addEventListener("cancel",e=>{if(showingAlternatives){e.preventDefault();backToInputs();}});
   function backButton(){const b=button("Back",backToInputs);b.className="editor-secondary";b.style.cssText="margin:0;padding:5px 12px;min-height:30px";return b;}
   f.onsubmit=e=>{e.preventDefault();calc.disabled=true;result.textContent="Calculating…";const inputs={birthDate:fields.birthDate.value,filingStatus:status,spouseBirthDate:married?fields.spouseBirthDate.value:null,annualEarnings:Number(fields.annualEarnings.value),earningsYear:Number(fields.earningsYear.value),spouseAnnualEarnings:two?Number(fields.spouseAnnualEarnings.value):null,spouseEarningsYear:two?Number(fields.spouseEarningsYear.value):null,formerBirthDate:former?fields.formerBirthDate.value:null};
    const asOfDate=today();const engineInput={...inputs,startYear:now,asOfDate,showHistoricalAlternatives:historical.checked};if(former){engineInput.birthDate=inputs.formerBirthDate;engineInput.spouseBirthDate=inputs.birthDate;engineInput.annualEarnings=inputs.spouseAnnualEarnings;engineInput.spouseAnnualEarnings=inputs.annualEarnings;}
    try{worker?.terminate();worker=new Worker(new URL("planning-worker.js?v=20261210-491",scriptURL));const id=++seq;
     worker.onerror=()=>{calc.disabled=false;result.textContent="Planning Worker failed to load. Reload the application and retry.";};
     worker.onmessage=event=>{if(event.data.id!==id)return;calc.disabled=false;if(!event.data.ok){result.textContent=event.data.error;return;}const output=event.data.result;
      showingAlternatives=true;entry.hidden=true;result.replaceChildren();
      const bar=el("div");bar.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 4px";const title=el("h3","Claiming Alternatives");title.style.margin="0";const topBack=backButton();bar.append(title,topBack);result.append(bar);
      const fmtAge=(label,fra,date,estimateOnly)=>{const name=label==="FRA"?"FRA ("+Math.floor(fra)+"y "+Math.round((fra-Math.floor(fra))*12)+"m)":label==="Now"?"Claim Now":"Age "+label;if(estimateOnly)return name+" estimate";return historical.checked&&date&&date.slice(0,7)<asOfDate.slice(0,7)?name+" (past)":name;};
      const alternatives=output.scenarios;
      for(const m of alternatives){
       const mainLabel=former?fmtAge(m.spouseClaimLabel,m.spouseFRA,m.spouseClaimDate,m.spouseEstimateOnly):fmtAge(m.primaryClaimLabel,m.primaryFRA,m.primaryClaimDate,m.primaryEstimateOnly),displayLabel=mainLabel+(married?" / spouse "+fmtAge(m.spouseClaimLabel,m.spouseFRA,m.spouseClaimDate,m.spouseEstimateOnly):"");
       const card=el("section");const shade=(former?m.spouseClaimLabel:m.primaryClaimLabel)==="62"?"#e8f2fb":(former?m.spouseClaimLabel:m.primaryClaimLabel)==="70"?"#e6f3e8":"#edf0f5";
       card.style.cssText="display:grid;gap:3px;border:1px solid #aab3bf;border-radius:6px;padding:6px 8px;margin:4px 0;background:"+shade+";color:#173852;font-size:13px;line-height:1.25";
       const line=(s)=>{const p=el("div",s);p.style.margin="0";return p;};
       const header=el("div");header.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap";
       const label=el("strong",displayLabel);label.style.fontSize="14px";
       const use=button("Select",()=>{const selected={mode:"estimate",inputs:{...inputs,showHistoricalAlternatives:historical.checked},reference:{...output.reference,version:reference?referenceVersion:"bundled-2026-2027",source:reference?"Troutfin Reference Data":"bundled"},selection:{...m,displayLabel}};onSelect(selected);dialog.close();});use.className="editor-primary";use.setAttribute("aria-label","Select claiming alternative "+displayLabel);use.style.cssText="margin:0;min-height:28px;padding:4px 10px;font-size:13px";
       header.append(label,use);card.append(header,line("You: "+money(m.primaryFirstMonthAmount)+"/mo · "+(m.primaryFirstMonthYear||"outside projection")));if(former?m.spouseEstimateOnly:m.primaryEstimateOnly)card.append(line("Estimated age-70 benefit; no further delayed credits."));
       if(married){card.append(line("Spouse: "+money(m.spouseFirstMonthAmount)+"/mo · "+(m.spouseFirstMonthYear||"outside projection")+(m.spouseOnOwnBenefits?" · own record":"")));if(m.adjustYear)card.append(line("Spouse increase: "+money(m.spouseAdjustMonthAmount)+"/mo · "+m.adjustYear));}
       if(status==="Widowed")card.append(line("Survivor: "+money(m.survivorAnnualPayable/12)+"/mo"));
       const ageMonths=x=>former?(x.spouseClaimAgeMonths??x.primaryClaimAge*12):(x.primaryClaimAgeMonths??x.primaryClaimAge*12);
       const earlier=alternatives.filter(x=>(!married||x.spouseClaimLabel===m.spouseClaimLabel)&&ageMonths(x)<ageMonths(m)).at(-1);
       const be=earlier?m.breakevenAgainst.find(x=>x.otherScenarioLabel===earlier.label):null;
       card.append(line("Lifetime: "+money(m.lifetimeTotalTo95)+(earlier?" · Break-even: "+(be?.year?"age "+be.ageAtBreakeven+" ("+be.year+")":"none"):"")));
       const breakdown=el("details");breakdown.append(el("summary","Annual Income Detail"));table(breakdown,married?["Year","Age","You","Spouse","Cumulative"]:["Year","Age","You","Cumulative"],m.cumulativeByYear.map(r=>married?[String(r.year),String(r.primaryAge)+"/"+String(r.spouseAge),money(r.primaryIncome),money(r.spouseIncome),money(r.cumulative)]:[String(r.year),String(r.primaryAge),money(r.primaryIncome),money(r.cumulative)]));card.append(breakdown);result.append(card);
      }
      if(!reference||output.reference.Year!==output.startYear){const warning=el("small",!reference?"Offline reference values ("+output.reference.Year+")":"Using latest available reference year: "+output.reference.Year);warning.style.cssText="display:block;margin:4px 0;color:#865000";result.append(warning);}
      if(historical.checked){const note=el("small","Past claiming ages are hypothetical comparisons, not retroactive claims.");note.style.cssText="display:block;margin:4px 0;color:#526575";result.append(note);}
      const bottom=el("div");bottom.style.cssText="display:flex;justify-content:flex-end;margin-top:4px";bottom.append(backButton());result.append(bottom);dialog.scrollTop=0;topBack.focus({preventScroll:true});
     };worker.postMessage({id,input:engineInput,reference});}catch(err){calc.disabled=false;result.textContent=err.message;}
   };dialog.showModal();(fields.birthDate.value?(married&&!fields.spouseBirthDate.value?fields.spouseBirthDate:fields.annualEarnings):fields.birthDate).focus();
  }
 function general(root,data,open){
  const v=data.general||{},form=el("form",null,"transaction-form");form.style.cssText="display:grid;gap:10px;max-width:620px";root.append(form);
  const controls={},add=(host,key,title,type,opts={})=>{const l=el("label",title);l.style.cssText="display:grid;gap:3px";let input;
   if(type==="select"){input=el("select");input.add(new Option("Select…",""));for(const x of opts.options)input.add(new Option(Array.isArray(x)?x[1]:x,Array.isArray(x)?x[0]:x));}
   else{input=el("input");input.type=type;if(opts.min!=null)input.min=opts.min;if(opts.max!=null)input.max=opts.max;if(opts.step!=null)input.step=opts.step;}
   input.name=key;input.required=!!opts.required;if(type==="checkbox"){input.checked=v[key]===true;l.style.cssText="display:flex;align-items:center;gap:8px";l.prepend(input);}else{input.value=v[key]??opts.defaultValue??"";compactControl(input,type==="date"?"11em":type==="number"?"6em":key==="maritalStatus"?"11em":key==="filingStatus"?"19em":key==="state"?"15em":"16em");l.append(input);}
   host.append(l);controls[key]=input;return input;};
  function group(title){const g=el("fieldset");g.style.cssText="display:grid;gap:8px;border:1px solid #aab3bf;border-radius:6px;padding:10px;min-width:0";g.append(el("legend",title));form.append(g);return g;}
  const household=group("Household");
  add(household,"birthDate","Your birth date","date",{required:true,max:today()});
  const marital=add(household,"maritalStatus","Marital status","select",{required:true,options:["Single","Married","Divorced","Widowed"]});
  add(household,"filingStatus","Tax filing status","select",{required:true,options:["Single","Married Filing Jointly","Married Filing Separately","Head of Household","Qualifying Surviving Spouse"]});
  const states="AL:Alabama|AK:Alaska|AZ:Arizona|AR:Arkansas|CA:California|CO:Colorado|CT:Connecticut|DE:Delaware|DC:District of Columbia|FL:Florida|GA:Georgia|HI:Hawaii|ID:Idaho|IL:Illinois|IN:Indiana|IA:Iowa|KS:Kansas|KY:Kentucky|LA:Louisiana|ME:Maine|MD:Maryland|MA:Massachusetts|MI:Michigan|MN:Minnesota|MS:Mississippi|MO:Missouri|MT:Montana|NE:Nebraska|NV:Nevada|NH:New Hampshire|NJ:New Jersey|NM:New Mexico|NY:New York|NC:North Carolina|ND:North Dakota|OH:Ohio|OK:Oklahoma|OR:Oregon|PA:Pennsylvania|RI:Rhode Island|SC:South Carolina|SD:South Dakota|TN:Tennessee|TX:Texas|UT:Utah|VT:Vermont|VA:Virginia|WA:Washington|WV:West Virginia|WI:Wisconsin|WY:Wyoming".split("|").map(x=>x.split(":"));
  add(household,"state","State of residence","select",{required:true,options:states});
  const retirement=group("Retirement");
  const completeYear=add(retirement,"completedActionYear","Retirement Actions Complete Through Year","number",{min:1900,max:Number(today().slice(0,4)),step:1,defaultValue:Object.hasOwn(v,"completedActionYear")?"":2026});completeYear.title="Leave blank to project this year; a completed year has no new proposed retirement actions.";
  const retired=add(retirement,"retired","Already retired","checkbox");
  const age=add(retirement,"retirementAge","Planned retirement age","number",{min:18,max:100,step:1});

  const spouse=group("Spouse");
  const spouseBirth=add(spouse,"spouseBirthDate","Spouse birth date","date",{max:today()});
  const spouseRetired=add(spouse,"spouseRetired","Spouse already retired","checkbox");
  const spouseAge=add(spouse,"spouseRetirementAge","Spouse planned retirement age","number",{min:18,max:100,step:1});

  const aca=group("ACA (If Applicable)");add(aca,"acaYear","Benchmark Year","number",{min:1900,max:2100,step:1});add(aca,"acaPremium","Your Annual Benchmark Premium ($)","number",{min:0,step:.01});add(aca,"spouseAcaPremium","Spouse Annual Benchmark Premium ($)","number",{min:0,step:.01});aca.append(el("small","Enter unsubsidized annual SLCSP amounts. Premiums stop at Medicare age."));
  const ss=group("Social Security Income"),prior=v.socialSecurity||{},methods=[["receiving","I am already receiving benefits"],["known","I know my expected future benefit"],["estimate","Help me estimate my future benefit"],["none","I do not expect to receive benefits"]];
  let ssMode=prior.mode||"",selection=prior.mode==="estimate"?prior:null;
  const ssChoices=el("div");ssChoices.style.cssText="display:grid;gap:8px";ss.append(ssChoices);
  const details=el("div");details.style.cssText="display:grid;gap:8px";ss.append(details);
  const ssRadio=new Map();
  for(const [key,label] of methods){const l=el("label"),r=el("input");r.type="radio";r.name="ssMode";r.value=key;r.checked=ssMode===key;l.style.cssText="display:flex;gap:8px;align-items:center;justify-content:flex-start;text-align:left;min-width:0";r.style.cssText="width:18px;min-width:18px;height:18px;flex:0 0 18px;margin:0;padding:0";const labelText=el("span",label);labelText.style.cssText="flex:1 1 auto;min-width:0;text-align:left";l.append(r,labelText);ssChoices.append(l);ssRadio.set(key,r);r.onchange=()=>{ssMode=key;renderSS();if(key==="estimate")openCalculator();};}
  let primaryDraft={...(prior.primary||{})},spouseDraft={...(prior.spouse||{})};
  function manualFields(host,person,mode){if(mode==="none")return;const l=el("label","Gross monthly benefit ($)"),amt=el("input");l.style.cssText="display:grid;gap:3px;margin-top:12px";amt.type="number";amt.min="0";amt.step=".01";amt.required=true;amt.value=person.monthly??"";amt.oninput=()=>person.monthly=amt.value;compactControl(amt,"10em");l.append(amt);host.append(l);if(mode==="known"){const l=el("label","Benefit starting date"),date=el("input");l.style.cssText="display:grid;gap:3px";date.type="date";compactControl(date,"11em");date.required=true;date.value=person.beginDate??"";date.oninput=()=>person.beginDate=date.value;l.append(date);host.append(l);}host.append(el("p","Future increases calculated automatically using COLA."));}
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
    const s=el("select");s.required=true;s.add(new Option("Select…",""));for(const [k,l] of methods.filter(x=>x[0]!=="estimate"))s.add(new Option(l,k));s.value=spouseDraft.mode||"";compactControl(s,"24em");s.onchange=()=>{spouseDraft.mode=s.value;renderSS();};h.append(s);if(s.value)manualFields(h,spouseDraft,s.value);details.append(h);
   }
  }
  const money=x=>Number(x||0).toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0});
  function openCalculator(){openSocialSecurityCalculator(data,v,{maritalStatus:marital.value,birthDate:controls.birthDate.value,spouseBirthDate:spouseBirth.value},selection,selected=>{controls.birthDate.value=selected.inputs.birthDate;if(marital.value==="Married")spouseBirth.value=selected.inputs.spouseBirthDate;previousHousehold=householdSignature();selection=selected;ssMode="estimate";ssRadio.get("estimate").checked=true;renderSS();});}
  const householdSignature=()=>JSON.stringify([marital.value,controls.birthDate.value,marital.value==="Married"?spouseBirth.value:null]);
  let previousMarital=marital.value,previousHousehold=householdSignature();
  const sync=()=>{const married=marital.value==="Married";spouse.hidden=!married;spouse.style.display=married?"grid":"none";spouseBirth.required=married;spouseBirth.disabled=!married;spouseRetired.disabled=!married;spouseAge.required=married&&!spouseRetired.checked;spouseAge.disabled=!spouseAge.required;age.required=!retired.checked;age.disabled=retired.checked;const signature=householdSignature();if(previousMarital!==marital.value||previousHousehold!==signature){previousMarital=marital.value;previousHousehold=signature;selection=null;renderSS();}};
  form.addEventListener("input",sync);form.addEventListener("change",sync);sync();renderSS();
  const status=el("p");status.setAttribute("role","status");const actions=el("div",null,"editor-actions");const save=el("button","Save","editor-primary");save.type="submit";const cancel=button("Cancel",()=>open("Planning"));cancel.className="editor-secondary";actions.style.cssText="display:flex;justify-content:flex-end;align-items:center;gap:8px;flex-wrap:wrap";for(const control of [save,cancel])control.style.cssText="flex:0 0 auto;width:auto;min-width:0;margin:0";actions.append(cancel,save);form.append(status,actions);
  form.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();form.requestSubmit();}});
  form.onsubmit=async e=>{e.preventDefault();save.disabled=true;status.textContent="Saving…";const values={};for(const [key,input] of Object.entries(controls))values[key]=input.type==="checkbox"?input.checked:input.disabled?null:input.value;try{if(!ssMode)throw Error("Choose a Social Security income option.");values.socialSecurity=ssMode==="estimate"?selection:{mode:ssMode,primary:primaryDraft,spouse:spouseDraft};if(ssMode==="estimate"&&!selection)throw Error("Run the Social Security calculator and select an alternative.");await window.MFPInstalledDatabase.savePlanningGeneral(values,data._occ);if(root.isConnected)open("Planning");}catch(e){status.textContent=e.message;if(e.code==="MFP_OCC")status.textContent+=" Return to Planning and reopen General Settings.";save.disabled=false;}};
 }
 function table(root,head,rows){const t=el("table");t.style.cssText="border-collapse:collapse;width:100%;text-align:left";const tr=el("tr");for(const h of head){const th=el("th",h);th.style.padding="6px";tr.append(th);}const thead=el("thead");thead.append(tr);t.append(thead);const tbody=el("tbody");for(const row of rows){const r=el("tr");for(const x of row){const td=el("td",x);td.style.cssText="padding:6px;border-top:1px solid #aab3bf";r.append(td);}tbody.append(r);}t.append(tbody);root.append(t);}
 const baseIncomeName="Base Income Scenario";
 const isBaseIncome=s=>["Base Income Scenario","Base Income","Default Income"].includes(s.name);
 const baseExpenseName="Base Expense Scenario",isBaseExpense=s=>["Base Expense Scenario","Base Expenses","Default Expenses"].includes(s.name);
 const baseAssumptionName="Base Economic Assumptions",isBaseAssumption=s=>["Base Economic Assumptions","Default Economic Assumptions","Base Assumption Scenario"].includes(s.name);
 const baseStrategyName="Base Strategies",isBaseStrategy=s=>["Base Strategies","Default Strategies"].includes(s.name);
 const baseHouseholdName="Base Household",isBaseHousehold=s=>["Base Household","Default Household"].includes(s.name);
 const baseAssetsName="Base Assets & Liabilities",isBaseAssets=s=>["Base Assets & Liabilities","Default Assets & Liabilities"].includes(s.name);
 const scenarioName=s=>s.kind==="assets"&&isBaseAssets(s)?baseAssetsName:s.kind==="household"&&isBaseHousehold(s)?baseHouseholdName:s.kind==="strategies"&&isBaseStrategy(s)?baseStrategyName:s.kind==="income"&&isBaseIncome(s)?baseIncomeName:s.kind==="expense"&&isBaseExpense(s)?baseExpenseName:s.kind==="assumptions"&&isBaseAssumption(s)?baseAssumptionName:s.name;
 const expenseTypes=["Living","Medical","Donations"];
 const expenseSourceLabels={budgetMonth:"Budget month × 12",budgetYear:"Budget year",history:"Average historical expenses",none:"None"};
 function defaultBudgetMonth(){const d=new Date();d.setDate(1);d.setMonth(d.getMonth()+1);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");}
 function expenseBaseline(details={}){
  const month=defaultBudgetMonth(),source=Object.hasOwn(expenseSourceLabels,details.source)?details.source:"budgetMonth";
  const current=month.slice(0,4),now=new Date();now.setDate(1);now.setMonth(now.getMonth()-12);
  return {source,budgetMonth:/^\d{4}-\d{2}$/.test(details.budgetMonth||details.month||"")?(details.budgetMonth||details.month):month,budgetYear:Number(details.budgetYear)||Number(current),historyStart:/^\d{4}-\d{2}-01$/.test(details.historyStart||"")?details.historyStart.slice(0,7):now.getFullYear()+"-"+String(now.getMonth()+1).padStart(2,"0"),historyMonths:Number(details.historyMonths)||12};
 }
 // Every full-screen scenario editor registers a leave guard. History is restored if Back is declined.
 function canLeave(){const root=document.querySelector("#accountContent .mfp-planning");return root?._canLeave?root._canLeave():true;}
 function hasUnsavedChanges(){const root=document.querySelector("#accountContent .mfp-planning");return !!root?._dirty?.();}
 window.addEventListener("beforeunload",e=>{if(hasUnsavedChanges()){e.preventDefault();e.returnValue="";}});
 function scenarios(root,data,open){
  const menu=el("div",null,"mfp-import-source-grid mfp-report-menu");
  for(const [kind,label] of Object.entries(labels)){
   const b=el("button",null,"mfp-import-source-card");b.type="button";b.append(el("span",kind==="income"?"💵":"📋","mfp-import-source-icon"),el("span",(kind==="strategies"?"Strategy":label)+" Scenarios","mfp-import-source-name"),el("span",data.scenarios.filter(s=>s.kind===kind).length+" scenario(s)"+(["income","expense","assumptions","strategies","household","assets"].includes(kind)?"":" · maintenance coming soon"),"mfp-import-source-detail"));
   b.disabled=!["income","expense","assumptions","strategies","household","assets"].includes(kind);b.onclick=()=>open(kind==="assets"?"Assets & Liabilities Scenarios":kind==="household"?"Household Scenarios":kind==="strategies"?"Strategy Scenarios":kind==="assumptions"?"Assumption Scenarios":kind==="expense"?"Expense Scenarios":"Income Scenarios");menu.append(b);
  }root.append(menu);
 }
 const pencil='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20H4v-8M15 5l4 4M8 16l1-4L19 2l4 4-10 10-5 1z"/></svg>';
 const incomeTypes=["W2 Wages","Self-Employment","Pension","Interest","Dividends","Capital Gains","Other Taxable","Non-Taxable"];
 const trash='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg>';
 const plus='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
 function iconButton(label,svg,fn,cls){const b=button("",fn);b.className=cls;b.innerHTML=svg;b.title=label;b.setAttribute("aria-label",label);return b;}
 function addButton(label,fn){const b=iconButton(label,plus,fn,"editor-primary grid-add-button");b.style.cssText="display:flex;align-items:center;justify-content:center;width:36px;height:34px;min-width:36px;padding:0;margin:0;flex:0 0 auto";return b;}
 function actionColumn(id,label,svg,onAction,allowed=()=>true){return {colId:id,headerName:"",width:36,minWidth:32,maxWidth:48,sortable:false,filter:false,suppressMovable:true,lockPosition:"left",cellRenderer:p=>{if(!p.data||!allowed(p.data))return "";const b=iconButton(label,svg,()=>onAction(p.data),"grid-icon-button");b.tabIndex=-1;b.style.cssText="display:flex;align-items:center;justify-content:center;width:100%;height:100%;padding:0;background:transparent;border:0;color:inherit;cursor:pointer";b.addEventListener("click",e=>e.stopPropagation());return b;}};}
 function makeGrid(root,host,columns,rows,onEdit,onAdd,onDelete,canDelete=()=>true,tall=false){
  const grid=el("div",null,"ag-theme-quartz financial-grid");
  const height=count=>tall==="editor"?"clamp(58px, calc(100dvh - 265px), 38dvh)":tall?"max(190px, 56dvh)":"clamp(110px,"+(34+count*29)+"px,52dvh)";grid.style.cssText="width:100%;max-width:100%;min-width:0;height:"+height(rows.length)+";";host.append(grid);
  const create=window.MFPGridResize?.createGrid||window.agGrid?.createGrid;
  if(!create){grid.textContent="The grid could not load. Refresh the application.";return null;}
  const api=create(grid,{theme:"legacy",rowData:rows,columnDefs:[actionColumn("edit","Edit",pencil,onEdit),actionColumn("delete","Delete",trash,onDelete,canDelete),...columns],getRowId:p=>String(p.data.id),rowHeight:29,headerHeight:29,defaultColDef:{resizable:true,sortable:true},onCellDoubleClicked:p=>{if(p.data&&!["edit","delete"].includes(p.column?.getColId()))onEdit(p.data);},onCellKeyDown:p=>{const e=p.event;if(e.repeat)return;if(e.key==="Delete"||(["Enter"," "].includes(e.key)&&p.column?.getColId()==="delete")){e.preventDefault();e.stopPropagation();if(p.data&&canDelete(p.data))onDelete(p.data);}else if(e.key==="Enter"||e.key===" "&&p.column?.getColId()==="edit"){e.preventDefault();e.stopPropagation();if(p.data)onEdit(p.data);}else if(e.key==="Insert"){e.preventDefault();e.stopPropagation();onAdd();}}});
  grid._focusVisibleRow=()=>{if(api.getDisplayedRowCount())api.setFocusedCell(0,"edit");else host.parentElement?.querySelector(".grid-add-button")?.focus();};
  const observer=new MutationObserver(()=>{if(!root.isConnected){observer.disconnect();api.destroy();}});observer.observe(document.getElementById("accountContent")||document.body,{childList:true,subtree:true});
  return {api,grid,setRows(next){api.setGridOption("rowData",next);grid.style.height=height(next.length);},focus(id){const node=api.getRowNode(String(id));if(node?.rowIndex!=null){api.ensureIndexVisible(node.rowIndex);api.setFocusedCell(node.rowIndex,"edit");}}};
 }
 function scenarioList(root,data,open,options,kind){
  const expense=kind==="expense",assumptions=kind==="assumptions",strategies=kind==="strategies",household=kind==="household",assets=kind==="assets",label=assets?"Assets & Liabilities":household?"Household":strategies?"Strategy":assumptions?"Assumption":expense?"Expense":"Income",isBase=assets?isBaseAssets:household?isBaseHousehold:strategies?isBaseStrategy:assumptions?isBaseAssumption:expense?isBaseExpense:isBaseIncome;
  let current=data,busy=false,grid;const all=()=>current.scenarios.filter(s=>s.kind===kind).sort((a,b)=>Number(isBase(b))-Number(isBase(a)));
  const edit=(s,base=false)=>{if(root.isConnected&&!busy)open("Edit "+label+" Scenario",{planningScenario:{id:s?.id||null,base:base||!!s&&isBase(s)}});};
  const add=()=>edit(null,!all().length);
  const toolbar=el("div");toolbar.style.cssText="display:flex;justify-content:flex-end;margin:0 0 6px";const addControl=addButton("New "+label+" Scenario",add);toolbar.append(addControl);root.append(toolbar);
  const host=el("div");root.append(host);
  const status=el("p");status.setAttribute("role","status");root.append(status);
  const rows=()=>all().map(s=>({id:s.id,name:scenarioName(s),sources:s.details?.rows?.length||0,baseline:expense?expenseSourceLabels[expenseBaseline(s.details).source]:"",scenario:s}));
  async function remove(r){
   if(busy||isBase(r.scenario))return;
   if(!confirm("Delete "+label.toLowerCase()+" scenario "+r.name+"?"))return;
   busy=true;addControl.disabled=true;status.textContent="Deleting…";
   try{const index=rows().findIndex(x=>x.id===r.id);await window.MFPInstalledDatabase[assets?"deleteAssetsScenario":household?"deleteHouseholdScenario":strategies?"deleteStrategyScenario":assumptions?"deleteAssumptionScenario":expense?"deleteExpenseScenario":"deleteIncomeScenario"](r.id,current._occ);current=await window.MFPInstalledDatabase.loadPlanning();if(root.isConnected){const next=rows();grid?.setRows(next);status.textContent="";const focus=next[Math.min(index,next.length-1)];if(focus)grid?.focus(focus.id);else addControl.focus();}}
   catch(e){status.textContent=e.message;if(e.code==="MFP_OCC"){try{current=await window.MFPInstalledDatabase.loadPlanning();if(root.isConnected)grid?.setRows(rows());}catch{}}}
   finally{busy=false;addControl.disabled=false;}
  }
  grid=makeGrid(root,host,[{field:"name",headerName:"Scenario",flex:1,minWidth:160},...(expense?[{field:"baseline",headerName:"Baseline",width:170}]:[]),...(!assumptions&&!strategies&&!household?[{field:"sources",headerName:assets?"Changes":"Sources",width:86}]:[])],rows(),r=>edit(r.scenario),add,remove,r=>!isBase(r.scenario),assets);
  const list=all();if(!options.fromHistory){if(list.length===0)edit(null,true);else if(list.length===1&&isBase(list[0]))edit(list[0]);}
 }
 function sourceDialog(initial,onSave,onDelete,onClose,expense=false){
  const label=expense?"Expense":"Income",typeKey=expense?"expenseType":"incomeType",types=expense?expenseTypes:incomeTypes;
  const overlay=el("div",null,"editor-overlay");overlay.id="mfp-income-source-overlay";overlay.style.cssText="box-sizing:border-box;max-width:100%;max-height:100dvh;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain";
  const dialog=el("section",null,"editor-dialog");dialog.style.cssText="box-sizing:border-box;width:min(100%,520px);max-width:100%;min-width:0;flex:0 1 auto";dialog.setAttribute("role","dialog");dialog.setAttribute("aria-modal","true");dialog.setAttribute("aria-label",(initial?"Edit ":"Add ")+label);
  dialog.append(el("h3",(initial?"Edit ":"Add ")+label));const form=el("form",null,"transaction-form");form.style.minWidth="0";dialog.append(form);
  const controls={};const start=today();const values=initial||{description:"",[typeKey]:"",amount:"",frequency:expense?"Once":"Annual",startDate:start,endDate:""};
  function field(key,label,type,width){const l=el("label",label),i=el(type==="select"?"select":"input");l.style.minWidth="0";if(type==="select"){if(key===typeKey){i.add(new Option("Select…",""));for(const t of types)i.add(new Option(t,t));}else for(const f of ["Annual","Monthly","Quarterly","Once"])i.add(new Option(f,f));}else i.type=type;if(type==="number"){i.min="0";i.step=".01";i.inputMode="decimal";}i.required=key!=="endDate";i.value=values[key]??"";compactControl(i,width);i.style.boxSizing="border-box";l.append(i);form.append(l);controls[key]=i;}
  field("description","Description","text","100%");field(typeKey,label+" Type","select","17em");field("amount",expense?"Amount ($)":"Gross amount ($)","number","11em");field("frequency","Frequency","select","12em");field("startDate","Start date","date","12em");field("endDate","End date (optional)","date","12em");
  const endHint=el("small","Leave blank for recurring entries that continue through the projection. Once occurs only on the start date.");endHint.style.cssText="color:#526575;font-size:.8rem";form.append(endHint);
  const status=el("div");status.setAttribute("role","alert");status.style.color="#b42318";form.append(status);
  const actions=el("div",null,"editor-actions");actions.style.cssText="flex-wrap:wrap;align-items:center;gap:8px";const cancel=button("Cancel",close);cancel.className="editor-secondary";const save=el("button","Save","editor-primary");save.type="submit";if(initial&&onDelete){const del=button("Delete",()=>{if(confirm("Delete this "+label.toLowerCase()+" entry?")){onDelete();close();}});del.className="editor-secondary";del.style.marginRight="auto";actions.append(del);}actions.append(cancel,save);form.append(actions);
  let closed=false;function finish(){if(closed)return;closed=true;onClose?.();}
  function close(){if(closed)return;window.closePrototypeModal(overlay);finish();}
  overlay.addEventListener("keydown",e=>{if(e.defaultPrevented||e.isComposing)return;if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close();}else if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();e.stopPropagation();form.requestSubmit();}else if(e.key==="Tab"){const items=[...dialog.querySelectorAll("input,select,button")].filter(x=>!x.disabled&&x.tabIndex>=0);if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0]?.focus();}}});
  form.onsubmit=e=>{e.preventDefault();const next=Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.value]));next.description=next.description.trim();if(!next.description||!next.amount||!Number.isFinite(Number(next.amount))||Number(next.amount)<0){status.textContent="Enter a description and valid amount.";return;}if(next.endDate&&next.endDate<next.startDate){status.textContent="End date must be on or after the start date.";return;}next.amount=Math.round(Number(next.amount)*100)/100;next.endDate=next.endDate||null;onSave(next);close();};
  overlay.append(dialog);document.body.append(overlay);window.openPrototypeModal(overlay,finish);controls.description.focus({preventScroll:true});
 }
 function editScenario(root,data,options,kind){
  const expense=kind==="expense",label=expense?"Expense":"Income",isBase=expense?isBaseExpense:isBaseIncome,baseName=expense?baseExpenseName:baseIncomeName,typeKey=expense?"expenseType":"incomeType",types=expense?expenseTypes:incomeTypes;
  const api=window.MFPInstalledDatabase,selection=options.planningScenario||{},s=data.scenarios.find(x=>x.kind===kind&&x.id===selection.id),base=!!selection.base||!!s&&isBase(s);
  if(selection.id&&!s){root.append(el("p","Scenario no longer exists."));return;}
  const form=el("form",null,"transaction-form");form.style.cssText="display:grid;gap:10px;min-width:0;padding:8px 4px;box-sizing:border-box";root.append(form);
  const title=el("h3",base?baseName:(s?"Edit ":"New ")+label+" Scenario");title.style.cssText="margin:0;color:#173a59";form.append(title);
  const nameLabel=el("label","Scenario Name"),name=el("input");name.type="text";name.required=true;name.maxLength=120;name.value=base?baseName:s?.name||"";name.readOnly=base;nameLabel.style.cssText="display:grid;grid-template-columns:minmax(0,1fr);min-width:0;width:100%;max-width:100%;box-sizing:border-box";compactControl(name,"100%");name.style.maxWidth="min(100%, 260px)";name.style.minWidth="0";nameLabel.append(name);form.append(nameLabel);
  let baselineValues=expenseBaseline(s?.details),baselineControls={};
  if(!expense){const ss=el("p","Social Security is taken from General Settings.");ss.style.cssText="margin:0;color:#526575;font-size:.9rem";form.append(ss);}
  else{
   const group=el("fieldset");group.style.cssText="display:grid;gap:8px;border:1px solid #b9cbd8;border-radius:8px;padding:10px;min-width:0;margin:0";group.append(el("legend","Recurring Expense Baseline"));form.append(group);
   const choices=el("div");choices.style.cssText="display:grid;gap:8px";group.append(choices);
   for(const [value,text] of Object.entries(expenseSourceLabels)){const l=el("label"),radio=el("input");radio.type="radio";radio.name="expenseBaseline";radio.value=value;radio.checked=baselineValues.source===value;radio.style.cssText="width:18px;min-width:18px;margin:0;padding:0;flex:0 0 18px";l.style.cssText="display:flex;align-items:center;gap:8px;text-align:left";l.append(radio,el("span",text));choices.append(l);radio.onchange=()=>{baselineValues.source=value;renderBaseline();expenseHeading.textContent=value==="none"?"Expenses":"Additional Expenses";};}
   const host=el("div");host.style.cssText="display:grid;gap:8px;min-width:0";group.append(host);
   function renderBaseline(){host.replaceChildren();baselineControls={};function field(key,title,type,width,min,max){const l=el("label",title),i=el("input");l.style.cssText="display:grid;gap:4px;min-width:0";i.type=type;i.required=true;i.value=baselineValues[key];if(min!=null)i.min=min;if(max!=null)i.max=max;if(type==="number")i.step="1";compactControl(i,width);i.oninput=()=>baselineValues[key]=i.value;l.append(i);host.append(l);baselineControls[key]=i;}
    if(baselineValues.source==="budgetMonth"){field("budgetMonth","Budget month","month","13em");host.append(el("small","Use the selected month’s budgeted expenses multiplied by 12."));}
    else if(baselineValues.source==="budgetYear"){field("budgetYear","Budget year","number","8em",1900,2200);host.append(el("small","Use all 12 months of budgeted expenses for the selected year."));}
    else if(baselineValues.source==="history"){field("historyStart","Starting month","month","13em");field("historyMonths","Number of months","number","8em",1,1200);host.append(el("small","Average actual expenses over the selected calendar months, then multiply by 12."));}else host.append(el("small","All expenses will be entered below."));
   }renderBaseline();
  }
  let serial=0,active=false,saving=false,grid=null;const rows=(s?.details?.rows||[]).map(r=>({...r,id:String(++serial)}));
  const rowBar=el("div");rowBar.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0";const add=addButton("Add "+label,()=>editRow(null));const expenseHeading=el("strong",expense?(baselineValues.source==="none"?"Expenses":"Additional Expenses"):"Other Income Sources");rowBar.append(expenseHeading,add);form.append(rowBar);
  const host=el("div");host.style.minWidth="0";form.append(host);
  const columns=[{field:"description",headerName:"Description",flex:1,minWidth:140},{field:typeKey,headerName:label+" Type",width:135,valueFormatter:p=>p.value||"Unclassified"},{field:"amount",headerName:expense?"Amount":"Gross Amount",width:115,valueFormatter:p=>Number(p.value).toLocaleString("en-US",{style:"currency",currency:"USD"}),cellStyle:{textAlign:"right"}},{field:"frequency",headerName:"Frequency",width:100},{field:"startDate",headerName:"Start Date",width:110},{field:"endDate",headerName:"End Date",width:110}];
  function editRow(row){
   if(active||saving)return;active=true;let focusId=row?.id;
   sourceDialog(row,next=>{if(row){Object.assign(row,next);}else{focusId=String(++serial);rows.push({...next,id:focusId});}grid?.setRows(rows.map(x=>({...x})));},row?()=>{const index=rows.findIndex(x=>x.id===row.id);if(index>=0)rows.splice(index,1);focusId=rows[Math.min(index,rows.length-1)]?.id;grid?.setRows(rows.map(x=>({...x})));}:null,()=>{active=false;requestAnimationFrame(()=>{if(!root.isConnected)return;if(focusId)grid?.focus(focusId);else add.focus();});},expense);
  }
  function deleteRow(row){if(active||saving||!confirm("Delete "+label.toLowerCase()+" entry "+row.description+"?"))return;const index=rows.findIndex(x=>x.id===row.id);if(index<0)return;rows.splice(index,1);grid?.setRows(rows.map(x=>({...x})));const focus=rows[Math.min(index,rows.length-1)];if(focus)grid?.focus(focus.id);else add.focus();}
  // Grid rows are copies for reliable change detection; edit the draft source by its stable ID.
  grid=makeGrid(root,host,columns,rows.map(x=>({...x})),row=>editRow(rows.find(x=>x.id===row.id)),()=>editRow(null),deleteRow);
  const status=el("p");status.setAttribute("role","status");status.style.margin="0";const actions=el("div",null,"editor-actions");actions.style.cssText="flex-wrap:wrap;gap:8px";
  const currentDraft=()=>JSON.stringify({name:name.value,rows:rows.map(({id,...r})=>r),baseline:expense?baselineValues:null});
  let original=currentDraft();root._planningHistory={...history.state};
  root._dirty=()=>currentDraft()!==original;
  root._canLeave=()=>!saving&&(!root._dirty()||confirm("Abandon your unsaved changes?"));
  const cancel=button("Cancel",()=>document.getElementById("back")?.click());cancel.className="editor-secondary";const save=el("button","Save","editor-primary");save.type="submit";actions.append(cancel,save);form.append(status,actions);
  form.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();form.requestSubmit();}});
  form.onsubmit=async e=>{e.preventDefault();if(saving||active)return;if(rows.some(r=>!types.includes(r[typeKey]))){status.textContent="Choose a "+label+" Type for each entry before saving.";return;}saving=true;save.disabled=cancel.disabled=add.disabled=true;status.textContent="Saving…";try{const details={rows:rows.map(({id,...r})=>r)};if(expense){const v=baselineValues;Object.assign(details,{source:v.source,budgetMonth:v.budgetMonth,budgetYear:Number(v.budgetYear),historyStart:v.historyStart+"-01",historyMonths:Number(v.historyMonths)});}await api[expense?"saveExpenseScenario":"saveIncomeScenario"]({id:s?.id||null,base,name:name.value.trim(),details},data._occ);original=currentDraft();saving=false;if(root.isConnected)document.getElementById("back")?.click();}catch(err){status.textContent=err.message+(err.code==="MFP_OCC"?" Return to the scenario list and reopen before retrying.":"");}finally{saving=false;save.disabled=cancel.disabled=add.disabled=false;}};
  (base?add:name).focus({preventScroll:true});
 }
 const assumptionSections=[
  ["Core Inflation Rates",[
   ["CpiU","General Inflation (CPI-U)","Annual growth of general expenses and non-COLA income."],
   ["Cola","COLA Inflation","Annual Social Security cost-of-living adjustment."],
   ["CboCpiU","CBO CPI-U Income Inflation","Growth of future tax brackets and deductions."],
   ["AWI","AWI - Average Wage Index","Growth of wage-indexed Social Security amounts."],
   ["CMS_Rate","CMS / IRMAA Inflation","Growth assumptions for IRMAA thresholds and Medicare surcharges."],
   ["Medical","Medical Inflation","Growth of healthcare expenses and Medicare premiums."]]],
  ["Return Rates",[
   ["ExpectedReturn","Expected Returns","Expected growth of Traditional retirement accounts."],
   ["TaxableReturnsRate","Taxable Account Returns","Expected growth of taxable accounts."],
   ["RothReturnsRate","Roth Account Returns","Expected growth of Roth accounts."]]],
  ["Other Assumptions",[
   ["IrmaaSafetyMargin","IRMAA Safety Margin","Dollar buffer below IRMAA thresholds.","currency"],
   ["RmdStartAge","RMD Start Age","Age used for required minimum distribution planning.","age"]]]
 ];
 function assumptionDefaults(data){
  const files=data.reference?.snapshot?.files||{},infl=files["Inputs/InflationTable.json"]?.[0]||{},returns=files["Inputs/ReturnCurve.json"]?.[0]||{};
  const val=(v,fallback)=>Number.isFinite(v)?v:fallback,r=val(returns.ExpectedReturn,.04);
  return {CpiU:val(infl.CpiU,.024),Cola:val(infl.Cola,.026),CboCpiU:val(infl.CboCpiU,.025),AWI:val(infl.AWI,.035),CMS_Rate:.06,Medical:val(infl.Medical,.05),ExpectedReturn:r,TaxableReturnsRate:r-.005,RothReturnsRate:r+.005,IrmaaSafetyMargin:1000,RmdStartAge:73};
 }
 function editAssumptions(root,data,options){
  const api=window.MFPInstalledDatabase,selection=options.planningScenario||{},s=data.scenarios.find(x=>x.kind==="assumptions"&&x.id===selection.id),base=!!selection.base||!!s&&isBaseAssumption(s);
  if(selection.id&&!s){root.append(el("p","Scenario no longer exists."));return;}
  const defaults=assumptionDefaults(data),saved=s?.details?.overrides||{},controls={};let saving=false;
  if(!base){const baseValues=data.scenarios.find(x=>x.kind==="assumptions"&&isBaseAssumption(x))?.details?.overrides||{};for(const key of Object.keys(defaults))if(Number.isFinite(baseValues[key]))defaults[key]=baseValues[key];}
  const form=el("form",null,"transaction-form");form.style.cssText="display:grid;gap:12px;min-width:0;padding:8px 4px;box-sizing:border-box";root.append(form);
  const nameLabel=el("label","Scenario Name"),name=el("input");name.type="text";name.required=true;name.maxLength=120;name.value=base?baseAssumptionName:s?.name||"";name.readOnly=base;nameLabel.style.cssText="display:grid;grid-template-columns:minmax(0,1fr);min-width:0;width:100%;max-width:100%;box-sizing:border-box";compactControl(name,"100%");name.style.maxWidth="min(100%, 260px)";name.style.minWidth="0";nameLabel.append(name);form.append(nameLabel);
  const note=el("p","Default values are used unless you change them. For each assumption, the plan uses the first non-default value in priority order.");note.style.cssText="margin:0;color:#526575;font-size:.9rem";form.append(note);
  const reset=button("Reset to Defaults",()=>{if(saving)return;for(const input of Object.values(controls))input.value="";});reset.className="editor-secondary";reset.style.cssText="width:auto;margin:0";
  if(base&&!data.reference?.snapshot){const ref=el("small","Using bundled defaults (reference data unavailable).");ref.style.cssText="color:#526575";form.append(ref);}
  const isRate=key=>!["IrmaaSafetyMargin","RmdStartAge"].includes(key);
  function displayValue(key,n){return isRate(key)?String(Number((Number(n)*100).toFixed(6))):String(n);}
  function matchesDefault(key,n){return isRate(key)?Math.round(n*1e6)===Math.round(defaults[key]*1e8):key==="IrmaaSafetyMargin"?Math.round(n*100)===Math.round(defaults[key]*100):n===defaults[key];}
  function defaultLabel(key){return isRate(key)?(defaults[key]*100).toFixed(2)+"%":key==="IrmaaSafetyMargin"?defaults[key].toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2}):String(defaults[key]);}
  for(const [heading,fields] of assumptionSections){
   const group=el("fieldset");group.style.cssText="display:grid;gap:12px;min-width:0;margin:0;padding:12px;border:1px solid #b9cbd8;border-radius:8px";group.append(el("legend",heading));
   for(const [key,label,help,type] of fields){const wrap=el("div");wrap.style.cssText="display:grid;gap:4px;min-width:0";const l=el("label",label+(isRate(key)?" (%)":type==="currency"?" ($)":"")),input=el("input");l.style.cssText="display:grid;gap:4px;font-weight:600;font-size:.9rem";input.type="number";input.required=false;input.inputMode=type==="age"?"numeric":"decimal";input.step=type==="age"?"1":"0.01";input.min=type==="age"?"73":(["ExpectedReturn","TaxableReturnsRate","RothReturnsRate"].includes(key)?"-100":"0");if(type==="age")input.max="115";else if(isRate(key))input.max="100";input.placeholder=displayValue(key,defaults[key]);input.value=Number.isFinite(saved[key])?displayValue(key,saved[key]):"";input.addEventListener("blur",()=>{if(input.value!==""&&input.validity.valid&&matchesDefault(key,Number(input.value)))input.value="";});input.setAttribute("aria-label",label+(isRate(key)?" percent":type==="currency"?" dollars":""));compactControl(input,type==="currency"?"12em":"9em");l.append(input);const desc=el("small",(base?"Default: ":"Base: ")+defaultLabel(key)+". "+help);desc.style.cssText="color:#526575;font-weight:400";if(isRate(key))input.title="Percent per year";wrap.append(l,desc);group.append(wrap);controls[key]=input;}
   form.append(group);
  }
  const draft=()=>JSON.stringify({name:name.value,values:Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.value]))});
  let original=draft();root._planningHistory={...history.state};root._dirty=()=>draft()!==original;root._canLeave=()=>!saving&&(!root._dirty()||confirm("Abandon your unsaved changes?"));
  const status=el("p");status.setAttribute("role","status");status.style.margin="0";const actions=el("div",null,"editor-actions"),cancel=button("Cancel",()=>document.getElementById("back")?.click()),save=el("button","Save","editor-primary");cancel.className="editor-secondary";save.type="submit";actions.style.cssText="display:flex;justify-content:flex-end;align-items:center;gap:8px;flex-wrap:wrap";actions.append(reset,cancel,save);form.append(status,actions);
  form.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();form.requestSubmit();}});
  form.onsubmit=async e=>{e.preventDefault();if(saving)return;const overrides={};for(const [key,input] of Object.entries(controls)){if(input.value===""){overrides[key]=null;continue;}const n=Number(input.value);if(!Number.isFinite(n)){status.textContent="Enter a valid value or leave the assumption blank.";return;}overrides[key]=matchesDefault(key,n)?null:isRate(key)?n/100:n;}saving=true;save.disabled=cancel.disabled=reset.disabled=true;status.textContent="Saving…";try{await api.saveAssumptionScenario({id:s?.id||null,base,name:name.value.trim(),details:{overrides}},data._occ);original=draft();saving=false;if(root.isConnected)document.getElementById("back")?.click();}catch(err){status.textContent=err.message+(err.code==="MFP_OCC"?" Return to the scenario list and reopen before retrying.":"");}finally{saving=false;save.disabled=cancel.disabled=reset.disabled=false;}};
  reset.title="Clear all overrides and inherit scenario or application defaults";(base?controls.CpiU:name).focus({preventScroll:true});
 }

 const rothStrategyOptions={"None":"No Roth conversions","BracketFill":"Fill current tax bracket","BracketFill_IRMAA":"Fill bracket, respect IRMAA","BracketFill_ACA_Ignore":"Fill bracket, ignore ACA limits","BracketFill_IgnoreAllLimits":"Fill bracket, ignore IRMAA and ACA limits","IRMAA_TargetTier":"Target IRMAA tier","IRMAA_Ignore":"Ignore IRMAA","RMD_Only":"RMD-sized conversion","RMD_PlusBracket":"RMD-sized amount plus bracket headroom","PreSocialSecurity":"Before Social Security","PreRMD":"Before RMD age","TargetRothBalance":"Target Roth balance","SmoothSpending":"Smooth Spending"};
 const qcdStrategyOptions={"None":"No QCD","PlannedOnly":"Planned giving only","MaxAllowed":"Maximum allowed (or RMD if smaller)","OptimizeToRMD":"Reduce taxable RMD","OptimizeToIRMAA":"Reduce MAGI up to planned giving","PlannedPlusOptimize":"Planned giving plus optimization"};
 function editStrategies(root,data,options){
  const api=window.MFPInstalledDatabase,selection=options.planningScenario||{},s=data.scenarios.find(x=>x.kind==="strategies"&&x.id===selection.id),base=!!selection.base||!!s&&isBaseStrategy(s);
  if(selection.id&&!s){root.append(el("p","Scenario no longer exists."));return;}
  const saved=s?.details?.overrides||{},baseValues=base?{}:data.scenarios.find(x=>x.kind==="strategies"&&isBaseStrategy(x))?.details?.overrides||{};
  const baseRoth=baseValues.roth||{type:"None",intensity:1,targetIrmaaTier:0,targetRothPercent:1},baseQcd=baseValues.qcd||{type:"None"};
  const form=el("form",null,"transaction-form");form.style.cssText="display:grid;gap:12px;min-width:0;padding:8px 4px;box-sizing:border-box";root.append(form);
  const nameLabel=el("label","Scenario Name"),name=el("input");name.type="text";name.required=true;name.maxLength=120;name.value=base?baseStrategyName:s?.name||"";name.readOnly=base;nameLabel.style.cssText="display:grid;grid-template-columns:minmax(0,1fr);min-width:0;width:100%;max-width:100%;box-sizing:border-box";compactControl(name,"100%");name.style.maxWidth="min(100%, 260px)";name.style.minWidth="0";nameLabel.append(name);form.append(nameLabel);
  const note=el("p","The first selected scenario that sets each strategy takes precedence. Inherit uses the next scenario or Base; selecting No Roth conversions or No QCD explicitly disables that strategy.");note.style.cssText="margin:0;color:#526575;font-size:.9rem";form.append(note);
  const group=heading=>{const g=el("fieldset");g.style.cssText="display:grid;gap:10px;min-width:0;margin:0;padding:12px;border:1px solid #b9cbd8;border-radius:8px";g.append(el("legend",heading));form.append(g);return g;};
  const field=(g,label,control,width)=>{const l=el("label",label);l.style.cssText="display:grid;gap:4px;min-width:0";compactControl(control,width);l.append(control);g.append(l);return l;};
  const select=(opts,value)=>{const a=el("select");for(const [k,v] of Object.entries(opts)){const o=el("option",v);o.value=k;a.append(o);}a.value=value;return a;};
  const num=(v,min,max,step)=>{const n=el("input");n.type="number";n.min=String(min);n.max=String(max);n.step=String(step);n.required=true;n.value=String(v);return n;};
  const roth=group("Roth Conversions");
  const rothType=select({...(!base?{"":"Inherit (Base: "+rothStrategyOptions[baseRoth.type]+")"}:{}),...rothStrategyOptions},saved.roth?.type||(base?baseRoth.type:""));
  field(roth,"Roth conversion strategy",rothType,"30em");
  const intensity=num((saved.roth?.intensity??baseRoth.intensity??1)*100,0,200,.01),intensityRow=field(roth,"Conversion intensity (%)",intensity,"9em");
  const tier=select(Object.fromEntries(Array.from({length:6},(_,i)=>[i,"Tier "+i])),String(saved.roth?.targetIrmaaTier??baseRoth.targetIrmaaTier??0)),tierRow=field(roth,"Target IRMAA tier",tier,"12em");
  const target=num((saved.roth?.targetRothPercent??baseRoth.targetRothPercent??1)*100,0,100,.01),targetRow=field(roth,"Target Roth share of assets (%)",target,"9em");
  const help=el("small","Intensity adjusts the calculated conversion amount. RMD-sized strategies use the RMD as a sizing reference only; the required distribution itself cannot be converted.");help.style.color="#526575";roth.append(help);
  const update=()=>{const active=rothType.value!==""&&rothType.value!=="None";for(const [row,control,visible] of [[intensityRow,intensity,active],[tierRow,tier,rothType.value==="IRMAA_TargetTier"],[targetRow,target,rothType.value==="TargetRothBalance"]]){row.style.display=visible?"grid":"none";control.disabled=!visible;}};
  rothType.onchange=update;update();
  const qcd=group("Qualified Charitable Distributions (QCD)");
  const qcdType=select({...(!base?{"":"Inherit (Base: "+qcdStrategyOptions[baseQcd.type]+")"}:{}),...qcdStrategyOptions},saved.qcd?.type||(base?baseQcd.type:""));
  field(qcd,"QCD pattern",qcdType,"30em");
  const giving=el("small","Planned annual giving comes from selected Expense Scenarios (Donations). The projection will apply the QCD pattern without counting planned giving twice.");giving.style.color="#526575";qcd.append(giving);
  const draft=()=>({name:name.value,overrides:{roth:rothType.value?{type:rothType.value,intensity:intensity.disabled?1:Number(intensity.value)/100,targetIrmaaTier:tier.disabled?null:Number(tier.value),targetRothPercent:target.disabled?null:Number(target.value)/100}:null,qcd:qcdType.value?{type:qcdType.value}:null}});
  let original=JSON.stringify(draft()),saving=false;root._planningHistory={...history.state};root._dirty=()=>JSON.stringify(draft())!==original;root._canLeave=()=>!saving&&(!root._dirty()||confirm("Abandon your unsaved changes?"));
  const status=el("p");status.setAttribute("role","status");status.style.margin="0";
  const actions=el("div",null,"editor-actions"),reset=button("Reset to Defaults",()=>{if(saving)return;rothType.value=base?baseRoth.type:"";qcdType.value=base?baseQcd.type:"";intensity.value=String((baseRoth.intensity??1)*100);tier.value=String(baseRoth.targetIrmaaTier??0);target.value=String((baseRoth.targetRothPercent??1)*100);update();}),cancel=button("Cancel",()=>document.getElementById("back")?.click()),save=el("button","Save","editor-primary");
  reset.className=cancel.className="editor-secondary";save.type="submit";actions.style.cssText="display:flex;justify-content:flex-end;align-items:center;gap:8px;flex-wrap:wrap";actions.append(reset,cancel,save);form.append(status,actions);
  form.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();form.requestSubmit();}});
  form.onsubmit=async e=>{e.preventDefault();if(saving)return;saving=true;save.disabled=cancel.disabled=reset.disabled=true;status.textContent="Saving…";try{const v=draft();await api.saveStrategyScenario({id:s?.id||null,base,name:v.name.trim(),details:{overrides:v.overrides}},data._occ);original=JSON.stringify(draft());saving=false;if(root.isConnected){root._canLeave=()=>true;root._dirty=()=>false;if(options.returnToList)options.returnToList();else document.getElementById("back")?.click();}}catch(err){status.textContent=err.message+(err.code==="MFP_OCC"?" Return to the scenario list and reopen before retrying.":"");}finally{saving=false;save.disabled=cancel.disabled=reset.disabled=false;}};
  (base?rothType:name).focus({preventScroll:true});
 }

 function editHousehold(root,data,options){
  const api=window.MFPInstalledDatabase,selection=options.planningScenario||{},s=data.scenarios.find(x=>x.kind==="household"&&x.id===selection.id),base=!!selection.base||!!s&&isBaseHousehold(s);
  if(selection.id&&!s){root.append(el("p","Scenario no longer exists."));return;}
  const saved=s?.details?.overrides||{},baseValues=base?{}:data.scenarios.find(x=>x.kind==="household"&&isBaseHousehold(x))?.details?.overrides||{},defaults={...data.general};
  for(const [key,value] of Object.entries(baseValues))if(value!=null)defaults[key]=value;
  const form=el("form",null,"transaction-form");form.style.cssText="display:grid;gap:12px;min-width:0;padding:8px 4px;box-sizing:border-box";root.append(form);
  const nameLabel=el("label","Scenario Name"),name=el("input");name.type="text";name.required=true;name.maxLength=120;name.value=base?baseHouseholdName:s?.name||"";name.readOnly=base;nameLabel.style.cssText="display:grid;grid-template-columns:minmax(0,1fr);min-width:0;width:100%;max-width:100%;box-sizing:border-box";compactControl(name,"100%");name.style.maxWidth="min(100%, 260px)";name.style.minWidth="0";nameLabel.append(name);form.append(nameLabel);
  const note=el("p","Leave fields unchanged to inherit General Settings or the Base Household. The first explicit override in plan priority order wins. Changes apply from the start of the projection, not to your actual household.");note.style.cssText="margin:0;color:#526575;font-size:.9rem";form.append(note);
  const controls={},benefits={};
  const group=heading=>{const g=el("fieldset");g.style.cssText="display:grid;gap:10px;min-width:0;margin:0;padding:12px;border:1px solid #b9cbd8;border-radius:8px";g.append(el("legend",heading));form.append(g);return g;};
  const field=(g,label,input,width)=>{const l=el("label",label);l.style.cssText="display:grid;gap:4px;min-width:0";compactControl(input,width);l.append(input);g.append(l);return l;};
  const select=opts=>{const a=el("select");for(const [value,label] of opts)a.add(new Option(label,value));return a;};
  const defaultText=(key,opts)=>{const val=defaults[key];return val==null||val===""?"Not set":opts?.find(x=>x[0]===String(val))?.[1]||String(val);};
  function add(g,key,label,type,opts){
   let input;
   if(type==="select"){input=select([["","Inherit ("+defaultText(key,opts)+")"],...opts]);input.value=saved[key]==null?"":String(saved[key]);}
   else{input=el("input");input.type=type;input.value=saved[key]??"";if(type==="date")input.max=today();else{input.min="18";input.max="100";input.step="1";input.placeholder=defaults[key]??"";}}
   const l=field(g,label,input,type==="date"?"11em":type==="number"?"8em":"24em");if(type!=="select"){const desc=el("small","Inherited: "+defaultText(key));desc.style.color="#526575";l.append(desc);}
   controls[key]={input,type};
  }
  const states="AL:Alabama|AK:Alaska|AZ:Arizona|AR:Arkansas|CA:California|CO:Colorado|CT:Connecticut|DE:Delaware|DC:District of Columbia|FL:Florida|GA:Georgia|HI:Hawaii|ID:Idaho|IL:Illinois|IN:Indiana|IA:Iowa|KS:Kansas|KY:Kentucky|LA:Louisiana|ME:Maine|MD:Maryland|MA:Massachusetts|MI:Michigan|MN:Minnesota|MS:Mississippi|MO:Missouri|MT:Montana|NE:Nebraska|NV:Nevada|NH:New Hampshire|NJ:New Jersey|NM:New Mexico|NY:New York|NC:North Carolina|ND:North Dakota|OH:Ohio|OK:Oklahoma|OR:Oregon|PA:Pennsylvania|RI:Rhode Island|SC:South Carolina|SD:South Dakota|TN:Tennessee|TX:Texas|UT:Utah|VT:Vermont|VA:Virginia|WA:Washington|WV:West Virginia|WI:Wisconsin|WY:Wyoming".split("|").map(x=>x.split(":"));
  const pair=arr=>arr.map(x=>[x,x]),bool=[["true","Yes"],["false","No"]];
  const household=group("Household");
  add(household,"birthDate","Your birth date","date");
  add(household,"maritalStatus","Marital status","select",pair(["Single","Married","Divorced","Widowed"]));
  add(household,"filingStatus","Tax filing status","select",pair(["Single","Married Filing Jointly","Married Filing Separately","Head of Household","Qualifying Surviving Spouse"]));
  add(household,"state","State of residence","select",states);
  const retirement=group("Retirement");
  add(retirement,"retired","Already retired","select",bool);add(retirement,"retirementAge","Planned retirement age","number");
  const spouse=group("Spouse");
  add(spouse,"spouseBirthDate","Spouse birth date","date");add(spouse,"spouseRetired","Spouse already retired","select",bool);add(spouse,"spouseRetirementAge","Spouse planned retirement age","number");
  spouse.append(el("small","Spouse fields are used only for an applicable household. Review income, expenses and tax filing status when changing marital status."));
  const aca=group("ACA (If Applicable)");for(const [key,label,min,max,step] of [["acaYear","Benchmark Year",1900,2100,1],["acaPremium","Your Annual Benchmark Premium ($)",0,1000000,.01],["spouseAcaPremium","Spouse Annual Benchmark Premium ($)",0,1000000,.01]]){const input=el("input");input.type="number";input.min=String(min);input.max=String(max);input.step=String(step);input.value=saved[key]??"";input.placeholder=defaults[key]??"";field(aca,label,input,"10em");controls[key]={input,type:"number"};}aca.append(el("small","Blank inherits; zero disables that person’s ACA premium."));
  const social=group("Social Security Income");
  const effective=key=>controls[key].input.value||defaults[key]||"";
  const householdValues=()=>({maritalStatus:effective("maritalStatus"),birthDate:effective("birthDate"),spouseBirthDate:effective("spouseBirthDate")});
  const inheritedEstimate=defaults.socialSecurityEstimate||(data.general.socialSecurity?.mode==="estimate"?data.general.socialSecurity:null);
  let selectedEstimate=saved.socialSecurityEstimate||null;
  const estimateMode=()=>benefits.primarySocialSecurity?.mode.value==="estimate";
  const estimateMatches=(estimate)=>{const h=householdValues();return !!estimate&&estimate.inputs?.birthDate===h.birthDate&&estimate.inputs?.filingStatus===h.maritalStatus&&(h.maritalStatus!=="Married"||estimate.inputs?.spouseBirthDate===h.spouseBirthDate);};
  const estimateSummary=el("p");estimateSummary.style.cssText="margin:0;color:#526575";
  const launch=button("Open Social Security Calculator",()=>openSocialSecurityCalculator(data,data.general,householdValues(),selectedEstimate||inheritedEstimate,selected=>{
   for(const [key,value] of [["birthDate",selected.inputs.birthDate],["spouseBirthDate",selected.inputs.spouseBirthDate]])if(value&&value!==effective(key))controls[key].input.value=value===defaults[key]?"":value;
   selectedEstimate=selected;benefits.primarySocialSecurity.mode.value="estimate";syncSocial();
  }));
  function benefit(key,label,person){
   const prior=defaults[key]??(inheritedEstimate?{mode:"estimate"}:data.general.socialSecurity?.[person]??{mode:"none"});
   const priorLabel=prior.mode==="estimate"?"Calculated estimate":prior.mode==="none"?"No benefit":prior.mode+" — $"+Number(prior.monthly||0).toLocaleString("en-US")+"/mo";
   const old=saved[key]||{},mode=select([["","Inherit ("+priorLabel+")"],["receiving",person==="primary"?"I am already receiving benefits":"Spouse is already receiving benefits"],["known",person==="primary"?"I know my expected future benefit":"Spouse's expected future benefit is known"],...(person==="primary"?[["estimate","Help me estimate future benefits"]]:[]),["none",person==="primary"?"I do not expect to receive benefits":"Spouse does not expect to receive benefits"]]);mode.value=person==="primary"&&selectedEstimate?"estimate":old.mode||"";
   const modeRow=field(social,label,mode,"34em");
   const amt=el("input");amt.type="number";amt.min="0";amt.step=".01";amt.value=old.monthly??prior.monthly??"";const amountRow=field(social,label+" gross monthly benefit ($)",amt,"10em");
   const start=el("input");start.type="date";start.value=old.beginDate??prior.beginDate??"";const dateRow=field(social,label+" benefit starting date",start,"11em");
   const update=()=>{const visible=person==="primary"||effective("maritalStatus")==="Married"&&!estimateMode();modeRow.style.display=visible?"grid":"none";mode.disabled=!visible;const show=visible&&(mode.value==="receiving"||mode.value==="known");amountRow.style.display=show?"grid":"none";amt.disabled=!show;amt.required=show;const date=visible&&mode.value==="known";dateRow.style.display=date?"grid":"none";start.disabled=!date;start.required=date;};mode.onchange=()=>{syncSocial();if(person==="primary"&&mode.value==="estimate"&&!estimateMatches(selectedEstimate))launch.click();};benefits[key]={mode,amt,start,update,prior};
  }
  benefit("primarySocialSecurity","Your Social Security","primary");benefit("spouseSocialSecurity","Spouse Social Security","spouse");
  social.append(launch,estimateSummary);
  function syncSocial(){
   const married=effective("maritalStatus")==="Married";spouse.hidden=!married;spouse.style.display=married?"grid":"none";for(const key of ["spouseBirthDate","spouseRetired","spouseRetirementAge"])controls[key].input.disabled=!married;
   for(const b of Object.values(benefits))b.update();
   const chosen=estimateMode(),valid=estimateMatches(selectedEstimate);launch.hidden=!chosen;launch.style.display=chosen?"":"none";launch.textContent=valid?"Reopen Social Security Calculator":"Open Social Security Calculator";
   estimateSummary.textContent=chosen?(valid?"Selected: "+selectedEstimate.selection.displayLabel+" — "+Number(selectedEstimate.selection.primaryFirstMonthAmount||0).toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0})+"/month"+(married?" + spouse "+Number(selectedEstimate.selection.spouseFirstMonthAmount||0).toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0})+"/month":""):"Select a claiming alternative before saving."):(inheritedEstimate&&!estimateMatches(inheritedEstimate)?"Household differs from the inherited estimate. Review the estimate before running the plan.":"");
  }
  form.addEventListener("input",syncSocial);form.addEventListener("change",syncSocial);syncSocial();
  social.append(el("small","The calculator uses this scenario's effective household and earnings. A selected estimate replaces Social Security for the household; General Settings remains unchanged."));
  const values=()=>{const overrides={};for(const [key,{input,type}] of Object.entries(controls)){const v=input.value;overrides[key]=input.disabled||v===""?null:type==="number"?Number(v):key==="retired"||key==="spouseRetired"?v==="true":v;}
   overrides.socialSecurityEstimate=estimateMode()?selectedEstimate:null;
   for(const [key,{mode,amt,start}] of Object.entries(benefits))overrides[key]=estimateMode()||mode.disabled||!mode.value?null:mode.value==="none"?{mode:"none"}:{mode:mode.value,monthly:amt.value===""?null:Number(amt.value),beginDate:mode.value==="known"?start.value:null,cola:true};return overrides;};
  const draft=()=>JSON.stringify({name:name.value,estimateMode:estimateMode(),overrides:values()});let original=draft(),saving=false;root._planningHistory={...history.state};root._dirty=()=>draft()!==original;root._canLeave=()=>!saving&&(!root._dirty()||confirm("Abandon your unsaved changes?"));
  const status=el("p");status.setAttribute("role","status");status.style.margin="0";
  const actions=el("div",null,"editor-actions"),reset=button("Reset to Defaults",()=>{if(saving)return;for(const {input} of Object.values(controls))input.value="";for(const {mode,amt,start,update,prior} of Object.values(benefits)){mode.value="";amt.value=prior.monthly??"";start.value=prior.beginDate??"";update();}selectedEstimate=null;syncSocial();}),cancel=button("Cancel",()=>document.getElementById("back")?.click()),save=el("button","Save","editor-primary");
  reset.className=cancel.className="editor-secondary";save.type="submit";actions.style.cssText="display:flex;justify-content:flex-end;align-items:center;gap:8px;flex-wrap:wrap";actions.append(reset,cancel,save);form.append(status,actions);
  form.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();form.requestSubmit();}});
  form.onsubmit=async e=>{e.preventDefault();if(saving)return;saving=true;save.disabled=cancel.disabled=reset.disabled=true;status.textContent="Saving…";try{if(estimateMode()&&!estimateMatches(selectedEstimate))throw Error("Run the Social Security calculator and select an alternative for this household.");await api.saveHouseholdScenario({id:s?.id||null,base,name:name.value.trim(),details:{overrides:values()}},data._occ);original=draft();saving=false;if(root.isConnected){root._canLeave=()=>true;root._dirty=()=>false;if(options.returnToList)options.returnToList();else document.getElementById("back")?.click();}}catch(err){status.textContent=err.message+(err.code==="MFP_OCC"?" Return to the scenario list and reopen before retrying.":"");}finally{saving=false;save.disabled=cancel.disabled=reset.disabled=false;}};
  (base?controls.maritalStatus.input:name).focus({preventScroll:true});
 }

 const assetEventLabels={opening:"Starting Account Override",purchase:"Purchase Asset",inherit:"Inherit Non-Cash Asset",cashGift:"Inherit Cash / Receive Cash Gift",sale:"Sell Existing Asset",borrow:"New Loan",repay:"Pay Off Existing Liability",revalue:"Change Existing Asset Value"};
 const assetMoney=x=>Number(x||0).toLocaleString("en-US",{style:"currency",currency:"USD"});
 function assetPayment(principal,annualRate,months){if(!principal||!months)return 0;const r=annualRate/12;return r?principal*r/(-Math.expm1(-months*Math.log1p(r))):principal/months;}
 function assetEventDialog(initial,accounts,usedOpening,onSave){
  const old=initial||{},overlay=el("div",null,"editor-overlay"),dialog=el("section",null,"editor-dialog");overlay.style.cssText="box-sizing:border-box;max-width:100%;max-height:100dvh;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain";dialog.style.cssText="box-sizing:border-box;width:min(100%,520px);max-width:100%;min-width:0;flex:0 1 auto;border:0";dialog.setAttribute("role","dialog");dialog.setAttribute("aria-modal","true");dialog.setAttribute("aria-label",initial?"Edit Asset or Liability":"Add Asset or Liability");
  dialog.append(el("h3",initial?"Edit Asset or Liability":"Add Asset or Liability"));
  const f=el("form",null,"transaction-form");f.style.cssText="display:grid;grid-template-columns:minmax(0,1fr);gap:9px;min-width:0";dialog.append(f);
  const controls={},add=(key,label,type,value,opts={})=>{const l=el("label",label);l.style.cssText="display:grid;gap:4px;min-width:0;font-size:.9rem;font-weight:600";let a;
   if(type==="select"){a=window.MFPDropdown.create(opts.options,value??"",{label,minWidth:220});a.style.textAlign="left";}else{a=el("input");a.type=type;a.value=value??"";if(type==="number"){a.step=opts.step||".01";if(opts.min!=null)a.min=opts.min;if(opts.max!=null)a.max=opts.max;}if(type==="text")a.maxLength=120;}
   compactControl(a,type==="date"?"10.5em":type==="number"?"12em":"100%");if(type==="date")a.style.padding="8px 5px";l.append(a);f.append(l);controls[key]={a,l,required:!!opts.required};return a;};
  const kind=add("kind","Change Type","select",old.kind||"purchase",{options:Object.entries(assetEventLabels),required:true});
  const description=add("description","Description","text",old.description||"",{required:true});
  const date=add("date","Date","date",old.date||today(),{required:true});
  const account=add("accountId","Existing Account","select",old.accountId||"",{options:[["","Select account…"],...window.MFPDropdown.accountItems(accounts)],required:true});
  const debt=add("debtAccountId","Liability to Pay Off (Optional)","select",old.debtAccountId||"",{options:[["","None"],...window.MFPDropdown.accountItems(accounts.filter(a=>a.effectivePlanningClass==="Liability"))]});
  const amount=add("amount","Amount ($)","number",old.amount??"",{min:0,required:true});
  const openingBalance=add("openingBalance","Starting Balance ($; Negative for Debt)","number",old.openingBalance??"");
  const excluded=add("excluded","Include this account in the plan?","select",old.excluded==null?"":String(old.excluded),{options:[["","Inherit"],["false","Include"],["true","Exclude"]]});
  const protect=add("protectionMode","Protected Cash","select",old.protectAll===true?"all":old.protectedCash!=null?"fixed":"",{options:[["","Inherit"],["all","Protect Entire Balance"],["fixed","Fixed Amount"]]});
  const reserve=add("protectedCash","Protected Cash Reserve ($)","number",old.protectedCash??"",{min:0});const reserveHint=el("small","Kept in net worth, not available to spend.");reserveHint.style.cssText="color:#526575;font-weight:400";controls.protectedCash.l.append(reserveHint);
  const loan=add("loanAmount","Loan Principal ($)","number",old.loanAmount??0,{min:0});
  const rate=add("annualRate","Annual Interest Rate (%)","number",old.annualRate==null?0:old.annualRate*100,{min:0,max:100,step:".001"});
  const term=add("termMonths","Loan Term (Months)","number",old.termMonths??360,{min:1,max:600,step:1});
  const fees=add("fees","Closing Costs ($)","number",old.fees??0,{min:0});
  const appreciation=add("appreciation","Annual Appreciation / Depreciation (%)","number",old.appreciation==null?"":old.appreciation*100,{min:-100,max:100,step:".01"});appreciation.placeholder="+ / − rate";
  const pairRows=[];function pair(first,second){const row=el("div");row.style.cssText="display:grid;grid-template-columns:"+"minmax(0,10.5em) minmax(0,12em)"+";column-gap:6px;align-items:start;min-width:0";const a=controls[first].l,b=controls[second].l;a.before(row);row.append(a,b);compactControl(controls[first].a,"10.5em");pairRows.push(row);}pair("date","amount");pair("loanAmount","fees");pair("annualRate","termMonths");const hint=el("small");hint.style.cssText="display:block;margin:0;color:#526575;font-size:.82rem;overflow-wrap:anywhere";controls.kind.l.after(hint);const info=el("p");info.style.cssText="margin:0;color:#526575;overflow-wrap:anywhere";f.append(info);
  const status=el("p");status.setAttribute("role","status");f.append(status);
  const visible=(key,yes,required=controls[key].required)=>{const {a,l}=controls[key];l.style.display=yes?"grid":"none";a.disabled=!yes;a.required=yes&&required;};
  function update(){const k=kind.value,a=accounts.find(x=>String(x.id)===account.value),opening=k==="opening",purchase=k==="purchase",financed=purchase&&Number(loan.value)>0,borrowing=k==="borrow",existing=["opening","sale","repay","revalue"].includes(k);
   visible("description",!opening);visible("date",!opening);visible("accountId",existing);visible("debtAccountId",k==="sale");visible("amount",!opening&&k!=="repay");visible("openingBalance",opening,false);visible("excluded",opening,false);visible("protectionMode",opening&&a?.effectivePlanningClass==="Taxable",false);visible("protectedCash",opening&&a?.effectivePlanningClass==="Taxable"&&protect.value==="fixed",true);visible("loanAmount",purchase,false);visible("annualRate",financed||borrowing,true);visible("termMonths",financed||borrowing,true);visible("fees",purchase||k==="sale"||borrowing,false);visible("appreciation",purchase||k==="inherit"||k==="revalue",false);
   controls.amount.l.firstChild.textContent=purchase?"Price ($)":k==="sale"?"Price ($)":k==="inherit"?"Value ($)":k==="revalue"?"Value ($)":borrowing?"Loan Principal ($)":"Cash Received ($)";
   for(const row of pairRows)row.style.display=[...row.children].some(x=>x.style.display!=="none")?"grid":"none";
   const n=Number(amount.value||0),p=purchase?Number(loan.value||0):borrowing?n:0,cost=Number(fees.value||0);
   hint.textContent=({opening:"Blank fields inherit; the first override wins.",purchase:"Closing costs exclude down payment; put other expenses in Expense Scenarios.",inherit:"Adds property without using cash.",cashGift:"Adds spendable cash.",sale:"Adds proceeds less costs and any selected debt.",borrow:"Adds cash and a repayment schedule.",repay:"Pays off the projected outstanding debt.",revalue:"Changes value without a cash flow."})[k]||"";
   reserve.title="Protected cash remains in net worth but cannot fund routine withdrawals.";
   info.textContent=purchase?"Down payment: "+assetMoney(n-p)+" · Cash required: "+assetMoney(n-p+cost)+(p>0?" · Monthly P&I: "+assetMoney(assetPayment(p,Number(rate.value||0)/100,Number(term.value||0))):""):borrowing?"Net cash: "+assetMoney(n-cost)+" · Monthly P&I: "+assetMoney(assetPayment(n,Number(rate.value||0)/100,Number(term.value||0))):"";info.hidden=!info.textContent;
  }
  f.addEventListener("input",update);f.addEventListener("change",update);update();
  const actions=el("div",null,"editor-actions"),cancel=button("Cancel",close),save=el("button","Save","editor-primary");cancel.className="editor-secondary";save.type="submit";actions.append(cancel,save);f.append(actions);
  let closed=false;function finish(){closed=true;}function close(){if(closed)return;window.closePrototypeModal(overlay);finish();}
  overlay.addEventListener("keydown",e=>{if(e.defaultPrevented||e.isComposing)return;if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close();}else if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();e.stopPropagation();f.requestSubmit();}else if(e.key==="Tab"){const items=[...dialog.querySelectorAll("input,select,button")].filter(x=>!x.disabled&&x.tabIndex>=0&&x.getClientRects().length);if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0]?.focus();}}});
  f.onsubmit=e=>{e.preventDefault();try{const k=kind.value,out={id:old.id||crypto.randomUUID(),kind:k};if(!account.disabled&&!account.value)throw Error("Choose an existing account.");if(k==="opening"){if(usedOpening.has(account.value))throw Error("This account already has a starting override in this scenario.");out.accountId=account.value;out.openingBalance=openingBalance.value===""?null:Number(openingBalance.value);out.excluded=excluded.value===""?null:excluded.value==="true";out.protectAll=!protect.disabled&&protect.value==="all"?true:null;out.protectedCash=reserve.disabled||reserve.value===""?null:Number(reserve.value);if(out.openingBalance==null&&out.excluded==null&&out.protectedCash==null&&out.protectAll!==true)throw Error("Enter at least one starting override.");if(out.excluded===true&&(out.protectedCash!=null||out.protectAll===true))throw Error("An excluded account cannot have a protected cash reserve.");}
   else{out.description=description.value.trim();if(!out.description)throw Error("Enter a description.");out.date=date.value;if(!account.disabled)out.accountId=account.value;if(!debt.disabled)out.debtAccountId=debt.value||null;if(!amount.disabled)out.amount=Number(amount.value);if(!loan.disabled)out.loanAmount=Number(loan.value||0);if(!rate.disabled){out.annualRate=Number(rate.value)/100;out.termMonths=Number(term.value);}if(!fees.disabled)out.fees=Number(fees.value||0);if(!appreciation.disabled)out.appreciation=appreciation.value===""?null:Number(appreciation.value)/100;if(k==="purchase"&&out.loanAmount>out.amount)throw Error("Loan principal cannot exceed purchase price.");if(k==="borrow"&&out.fees>out.amount)throw Error("Loan costs cannot exceed proceeds.");if(k==="sale"&&out.debtAccountId===out.accountId)throw Error("Asset and debt must be different accounts.");}
   onSave(out);close();}catch(err){status.textContent=err.message;}};
  overlay.append(dialog);document.body.append(overlay);window.openPrototypeModal(overlay,finish);kind.focus({preventScroll:true});
 }
 async function editAssets(root,data,options){
  const api=window.MFPInstalledDatabase,selection=options.planningScenario||{},s=data.scenarios.find(x=>x.kind==="assets"&&x.id===selection.id),base=!!selection.base||!!s&&isBaseAssets(s);
  if(selection.id&&!s){root.append(el("p","Scenario no longer exists."));return;}
  root.append(el("p","Loading current accounts…"));const metadata=await api.loadMetadata();if(!root.isConnected)return;root.replaceChildren();
  const accounts=(metadata.accounts||[]).filter(a=>!a.closed||Math.abs(a.balance)>.005),accountMap=new Map(accounts.map(a=>[String(a.id),a]));
  let rows=(s?.details?.rows||[]).map(r=>({...r})),saving=false;
  const form=el("form",null,"transaction-form");form.style.cssText="display:grid;grid-template-columns:minmax(0,1fr);gap:12px;min-width:0;width:100%;max-width:100%;padding:8px 4px;box-sizing:border-box;overflow-wrap:anywhere";root.append(form);
  const nameLabel=el("label","Scenario Name"),name=el("input");name.type="text";name.required=true;name.maxLength=120;name.value=base?baseAssetsName:s?.name||"";name.readOnly=base;nameLabel.style.cssText="display:grid;grid-template-columns:minmax(0,1fr);min-width:0;width:100%;max-width:100%;box-sizing:border-box";compactControl(name,"100%");name.style.maxWidth="min(100%, 260px)";name.style.minWidth="0";nameLabel.append(name);form.append(nameLabel);
  const current=el("details");current.append(el("summary","Current accounts and planning classifications ("+accounts.length+")"));
  table(current,["Account","Class","Balance"],accounts.map(a=>[a.name,a.effectivePlanningClass||"Needs classification",assetMoney(a.balance)]));current.style.minWidth="0";current.querySelector("table").style.tableLayout="fixed";form.append(current);
  const toolbar=el("div");toolbar.style.cssText="display:flex;justify-content:flex-end";const host=el("div");host.style.cssText="width:100%;min-width:0;max-width:100%;overflow:hidden";let grid;
  const display=()=>rows.map(r=>({...r,kindLabel:assetEventLabels[r.kind],label:r.kind==="opening"?(accountMap.get(r.accountId)?.name||"Missing account"):r.description,when:r.date||"Start",amountLabel:r.kind==="opening"?(r.openingBalance==null?"Inherit":assetMoney(r.openingBalance)):r.kind==="repay"?"Outstanding":assetMoney(r.amount),loanLabel:r.kind==="purchase"&&r.loanAmount?assetMoney(r.loanAmount):r.kind==="borrow"?assetMoney(r.amount):""}));
  const refresh=id=>{grid?.setRows(display());if(id)grid?.focus(id);};
  const edit=r=>{if(saving)return;assetEventDialog(r,accounts,new Set(rows.filter(x=>x.kind==="opening"&&x.id!==r?.id).map(x=>x.accountId)),out=>{const i=rows.findIndex(x=>x.id===out.id);if(i>=0)rows[i]=out;else rows.push(out);refresh(out.id);});};
  const remove=r=>{if(!saving&&confirm("Delete this scenario change?")){rows=rows.filter(x=>x.id!==r.id);refresh();}};
  const add=()=>edit(null);const addControl=addButton("Add asset or liability change",add);toolbar.append(addControl);form.append(toolbar,host);
  grid=makeGrid(root,host,[{field:"kindLabel",headerName:"Change",width:178,minWidth:135},{field:"label",headerName:"Description",flex:1,minWidth:155},{field:"when",headerName:"Date",width:112},{field:"amountLabel",headerName:"Value",width:125},{field:"loanLabel",headerName:"Loan",width:125}],display(),edit,add,remove,()=>true,"editor");
  form.style.gap="5px";form.style.padding="4px";if(grid)grid.grid.style.marginBottom="0";
  const draft=()=>JSON.stringify({name:name.value,rows});let original=draft();root._planningHistory={...history.state};root._dirty=()=>draft()!==original;root._canLeave=()=>!saving&&(!root._dirty()||confirm("Abandon your unsaved changes?"));
  const status=el("div");status.setAttribute("role","status");status.style.margin="0";const actions=el("div",null,"editor-actions"),cancel=button("Cancel",()=>document.getElementById("back")?.click()),save=el("button","Save","editor-primary");cancel.className="editor-secondary";save.type="submit";actions.style.cssText="display:flex;justify-content:flex-end;gap:8px";actions.append(cancel,save);form.append(status,actions);
  form.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();form.requestSubmit();}});
  form.onsubmit=async e=>{e.preventDefault();if(saving)return;saving=true;save.disabled=cancel.disabled=addControl.disabled=true;status.textContent="Saving…";try{await api.saveAssetsScenario({id:s?.id||null,base,name:name.value.trim(),details:{rows}},data._occ);original=draft();saving=false;if(root.isConnected){root._dirty=()=>false;root._canLeave=()=>true;if(options.returnToList)options.returnToList();else document.getElementById("back")?.click();}}catch(err){status.textContent=err.message+(err.code==="MFP_OCC"?" Return to the scenario list and reopen before retrying.":"");}finally{saving=false;save.disabled=cancel.disabled=addControl.disabled=false;}};
  (base?addControl:name).focus({preventScroll:true});
 }
 function plans(root,data,open){
  const api=window.MFPInstalledDatabase;let current=data,busy=false,grid;
  const edit=r=>{if(!busy)open("Edit Plan",{planningPlan:{id:r?.id||null}});},add=()=>edit(null);
  const toolbar=el("div");toolbar.style.cssText="display:flex;justify-content:flex-end";const addControl=addButton("Add Plan",add);toolbar.append(addControl);root.append(toolbar);
  const host=el("div"),status=el("div");status.setAttribute("role","status");root.append(host,status);
  const rows=()=>current.plans.map(p=>({...p,count:p.scenarioIds.length}));
  const base=r=>["Base Plan","My Financial Plan"].includes(r.name);
  const remove=async r=>{if(busy||base(r)||!confirm("Delete Plan "+r.name+"?"))return;busy=true;addControl.disabled=true;try{await api.deletePlanningPlan(r.id,current._occ);current=await api.loadPlanning();grid?.setRows(rows());status.textContent="";}catch(e){status.textContent=e.message;}finally{busy=false;addControl.disabled=false;}};
  grid=makeGrid(root,host,[{colId:"prepare",headerName:"",width:34,minWidth:34,maxWidth:34,sortable:false,cellRenderer:x=>{const b=iconButton("Run "+x.data.name,'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M8 5v14l11-7z"/></svg>',()=>open("Plan Results",{planningPlan:{id:x.data.id}}),"grid-icon-button");b.style.cssText="background:transparent;border:0;color:inherit;padding:0";b.addEventListener("click",e=>e.stopPropagation());return b;}},{field:"name",headerName:"Plan",flex:1,minWidth:160,tooltipField:"name"},{field:"count",headerName:"Scenarios",width:85}],rows(),edit,add,remove,r=>!base(r));
 }
 async function preparedInputs(root,data,options){
  const plan=data.plans.find(p=>p.id===options.planningPlan?.id);if(!plan){root.append(el("p","Select a Plan first."));return;}
  const title=el("h3",plan.name);title.style.margin="3px 0";root.append(title);
  const status=el("div","Preparing annual inputs…");status.setAttribute("role","status");root.append(status);
  const prepared=await window.MFPInstalledDatabase.loadPlanningPreparation(plan.id,today());if(!root.isConnected)return;
  const pools=prepared.opening.pools,summary=el("div");summary.style.cssText="display:flex;gap:4px 14px;flex-wrap:wrap;font-size:.88rem;margin:2px 0 4px";root.append(summary);
  const notes=el("details"),noteTitle=el("summary","Projection notes");notes.append(noteTitle);const warnings=el("div");notes.append(warnings);root.append(notes);
  const tabs=el("div");tabs.style.cssText="display:flex;gap:4px;flex-wrap:wrap;margin:4px 0";root.append(tabs);
  const grid=el("div",null,"ag-theme-quartz financial-grid");grid.style.cssText="width:100%;min-width:0;max-width:100%;height:180px;margin:0;overscroll-behavior:contain;--ag-cell-horizontal-padding:4px";root.append(grid);
  const fields=(list)=>list.map(([field,headerName,width])=>({field,headerName,width:width||130,minWidth:90,resizable:true,headerClass:"financial-right-header",cellStyle:{justifyContent:"flex-end",whiteSpace:"nowrap"},valueFormatter:x=>x.value==null?"—":assetMoney(x.value)}));
  const year={field:"year",headerName:"Year (Ages)",width:124,minWidth:100,pinned:"left",lockPinned:true,valueFormatter:x=>{const y=Number(x.value),g=prepared.general,age=y-Number(g.birthDate.slice(0,4)),sp=g.maritalStatus==="Married"&&g.spouseBirthDate?"/"+(y-Number(g.spouseBirthDate.slice(0,4))):"";return y+" ("+age+sp+")";}};
  const sets={
   action:fields([["availableWith","Spendable",112],["livingNeed","Living Need",117],["taxWithout","Tax",105],["conversionTax","Conversion Tax",140],["qcd","Optimized QCD",140],["totalCashNeeded","Total Cash Needed",155]]),
   summary:fields([["availableSpendingCash","Available Spending Cash",195],["netWorth","Net Worth"],["spendable","Spendable Assets",145],["gross","Gross Income"],["expenses","Cash Outflows"],["tax","Taxes"],["medicareCharged","Medicare Charged",150],["withdrawal","Withdrawals"],["surplus","Cash Surplus"],["shortfall","Shortfall"]]),
   balances:fields([["netWorth","Net Worth"],["spendable","Spendable Assets",145],["taxable","Taxable"],["traditional","Traditional"],["roth","Roth"],["protected","Protected Cash"],["assets","Other Assets"],["debt","Liabilities"],["growth","Investment Growth",150]]),
   income:fields([["gross","Gross Income"],["ssi","Gross Social Security",160],["netSsi","Social Security Less Medicare",200],["wages","Wages"],["pension","Pension"],["incomeInterest","Interest"],["dividends","Dividends"],["selfEmployment","Self-Employment",145],["otherTaxable","Other Taxable"],["gains","Capital Gains"],["nonTaxable","Non-Taxable"],["assetCashIn","Asset Cash In"],["living","Living"],["medical","Medical"],["donations","Donations"],["capitalOut","Capital Out"],["cardPayoff","Opening Card Payoff",155],["payments","Loan Payments"],["expenses","Cash Outflows"],["withdrawal","Withdrawals"],["surplus","Cash Surplus"],["shortfall","Shortfall"]]),
   assets:fields([["protected","Protected Cash"],["assets","Other Assets"],["debt","Liabilities"],["assetCashIn","Asset Cash In"],["capitalOut","Capital Out"],["cardPayoff","Opening Card Payoff",155],["cardProtected","From Protected Cash",155],["payments","Loan Payments"],["interest","Loan Interest"],["principal","Principal Paid"],["netWorth","Net Worth"]]),
   taxes:fields([["agi","AGI"],["magi","MAGI"],["deduction","Standard Deduction",155],["taxableIncome","Taxable Income"],["taxableSs","Taxable Social Security",170],["federal","Federal Tax"],["state","State Tax Estimate",155],["fica","FICA"],["niit","NIIT"],["tax","Total Tax"],["medicare","Medicare Total"],["irmaa","IRMAA"],["medicareCharged","Medicare Charged",150],["acaBenchmark","ACA Benchmark",145],["acaCredit","ACA Subsidy"],["aca","ACA Premium Charged",165]]),
   strategies:fields([["rmd","RMD"],["qcd","QCD"],["charity","Other Donations"],["conversion","Roth Conversion",150],["fromTaxable","From Taxable"],["fromTraditional","From Traditional",150],["fromRoth","From Roth"],["withdrawal","Total Withdrawals",150],["deposit","Deposit to Taxable",150],["surplus","Cash Surplus"],["shortfall","Shortfall"]]),
   inputs:fields([["gross","Gross Income"],["ssi","Social Security"],["wages","Wages"],["pension","Pension"],["incomeInterest","Interest"],["dividends","Dividends"],["selfEmployment","Self-Employment",145],["otherTaxable","Other Taxable"],["gains","Capital Gains"],["nonTaxable","Non-Taxable"],["living","Living"],["medical","Medical"],["donations","Donations"],["assetCashIn","Asset Cash In"],["capitalOut","Capital Out"],["cardPayoff","Opening Card Payoff",155],["cardProtected","From Protected Cash",155],["payments","Loan Payments"],["interest","Loan Interest"],["protected","Protected Cash"],["assets","Other Assets"],["debt","Liabilities"]])};
  const inputRows=prepared.income.map((r,i)=>{const e=prepared.expenses[i],a=prepared.asset.rows[i],c=prepared.cashFlows[i];return {year:r.Year,gross:r.Ssi+r.Pension+r.Interest+r.Dividend+r.Other+r.SelfEmployment+r.CapitalGains,living:e.Living,medical:e.Medical,donations:e.Donations,capitalOut:c.capitalOutflow,cardPayoff:c.cardPayoff??0,cardProtected:c.cardPayoffProtected??0,payments:c.loanPayments,interest:c.loanInterest,protected:a.protectedCash,assets:a.otherAssets,debt:-a.liabilities,ssi:r.Ssi,wages:r.Wages,pension:r.Pension,incomeInterest:r.Interest,dividends:r.Dividend,selfEmployment:r.SelfEmployment,otherTaxable:r.OtherTaxable,gains:r.CapitalGains,nonTaxable:r.NonTaxable,assetCashIn:c.assetCashIn,principal:a.loanPrincipalPaid};});
  const baselineCols=[{field:"category",headerName:"Category",minWidth:145,width:190},{field:"group",headerName:"Group",width:145},{field:"classification",headerName:"Classification",width:125},{field:"annualAmount",headerName:"Annual Amount",width:140,valueFormatter:x=>assetMoney(x.value)},{field:"included",headerName:"Included",width:85,valueFormatter:x=>x.value?"Yes":"No"}];const baselineRows=(prepared.baselineDetails||[]).map((r,i)=>({...r,year:"baseline-"+i}));
  const create=window.MFPGridResize?.createGrid||window.agGrid?.createGrid;if(!create)throw Error("Grid unavailable.");
  let resultRows=[],actionRows=[],accountRows=[],active="action",running=null,worker=null,disposed=false,seq=0,selectedYear=null;
  const api=create(grid,{theme:"legacy",rowData:[],columnDefs:[year,...sets.action],rowHeight:30,headerHeight:32,defaultColDef:{sortable:false,resizable:true,suppressMovable:true,wrapText:false,wrapHeaderText:false},getRowId:x=>String(x.data.rowId??x.data.year),suppressDragLeaveHidesColumns:true,onRowDoubleClicked:e=>{if(active==="action"&&e.data?.year){selectedYear=e.data.year;show("accounts");}}});
  const accountBar=el("div");accountBar.style.cssText="display:none;align-items:center;gap:6px;flex-wrap:wrap;margin:2px 0";const accountSelect=el("select");accountSelect.setAttribute("aria-label","Action year");accountSelect.style.cssText="width:6em;min-width:0";const accountMessage=el("small");accountBar.append(el("span","Action Year"),accountSelect,accountMessage);root.insertBefore(accountBar,grid);accountSelect.onchange=()=>{selectedYear=Number(accountSelect.value);show("accounts");};
  const accountCols=[{field:"name",headerName:"Account",pinned:"left",width:170,minWidth:110},{field:"owner",headerName:"Owner",width:85},{field:"type",headerName:"Retirement Type",width:125},{field:"cls",headerName:"Class",width:105},...fields([["opening","Opening Spendable",155],["basis","RMD Basis"],["required","Full-Year RMD"],["remainingRmd","Remaining RMD"],["qcd","QCD"],["rmdCash","RMD Cash (Included)",155],["cashWithdrawal","Total Cash Withdrawal",175],["conversion","Convert to Roth",145],["conversionIn","Roth Received",140],["deposit","Deposit"],["growth","Growth"],["ending","Ending Spendable",150]]),{field:"note",headerName:"Review / Destination",width:250}];
  let actual=prepared.historicalActuals;const buildActualRows=()=>actual?[{rowId:"actual:tax",label:"Income Taxes — actual taxes paid",amount:actual.taxesPaid},{rowId:"actual:living",label:"Living Expenses",amount:actual.living},{rowId:"actual:medical",label:"Medical Expenses",amount:actual.medical},{rowId:"actual:donations",label:"Donations",amount:actual.donations},{rowId:"actual:income",label:"Unclassified Income",amount:actual.unclassifiedIncome},{rowId:"actual:ignored",label:"Ignored Income",amount:actual.ignoredIncome},...Object.entries(actual.classifiedIncome??{}).map(([name,amount])=>({rowId:"actual:classified:"+name,label:"Classified Income: "+name,amount})),...(actual.incomeGroups??[]).map((r,i)=>({rowId:"actual:source:"+i,label:r.payee+" — "+(r.type||"Unclassified"),amount:r.amount})),...(actual.accounts??[]).flatMap(a=>[{rowId:"actual:opening:"+a.id,label:(actual.year-1)+" Dec 31: "+a.name,amount:a.opening},{rowId:"actual:ending:"+a.id,label:"Balance through "+actual.through+": "+a.name,amount:a.ending}])]:[];let actualRows=buildActualRows();const actualCols=[{field:"label",headerName:"Actuals / Prior Year Balances",width:300,minWidth:145},...fields([["amount","Amount",145]])];
  const buttons=new Map();function show(key){active=key;accountBar.style.display=key==="accounts"?"flex":"none";if(key==="accounts"){const selected=accountRows.find(x=>x.year===selectedYear);accountSelect.value=String(selectedYear??"");accountMessage.textContent=selected?selected.warnings.length?"Review "+selected.warnings.length+" allocation note(s)":"Estimated account actions":"No projected accounts";accountMessage.title=selected?.warnings.join("\n")??"";api.setGridOption("columnDefs",accountCols);api.setGridOption("rowData",selected?.rows??[]);}else{api.setGridOption("columnDefs",key==="baseline"?baselineCols:key==="actuals"?actualCols:[year,...sets[key]]);api.setGridOption("rowData",key==="baseline"?baselineRows:key==="inputs"?inputRows:key==="action"?actionRows:key==="actuals"?actualRows:resultRows);}for(const [id,b] of buttons){b.className=id===key?"editor-primary":"editor-secondary";b.setAttribute("aria-pressed",String(id===key));}}
  for(const [key,label] of [["action","Action Plan"],["accounts","Accounts"],["summary","Summary"],["balances","Balances"],["income","Income & Expenses"],["assets","Assets & Loans"],["taxes","Taxes"],["strategies","Strategies"],["inputs","Inputs"],["baseline","Expense Baseline"],["actuals","Actuals"]]){if(key==="actuals"&&!actual)continue;const b=button(label,()=>show(key));b.style.cssText="width:auto;min-width:0;flex:0 1 auto;margin:0;padding:4px 7px;font-size:.85rem";buttons.set(key,b);tabs.append(b);}show("action");
  function header(last){summary.replaceChildren(el("strong","Starting Net Worth ("+prepared.start+"): "+assetMoney(prepared.openingNetWorth)),el("span","Spendable: "+assetMoney(pools.Taxable+pools.Traditional+pools.Roth)),el("span","Protected: "+assetMoney(pools.Protected)));if(last)summary.append(el("strong","Ending Net Worth ("+last.CalendarYear+"): "+assetMoney(last.NetWorth)));}
  header(null);
  function project(){return new Promise((resolve,reject)=>{const id=++seq;worker?.terminate();worker=new Worker(new URL("retirement-worker.js?v=20261211-534",scriptURL),{type:"module"});worker.onmessage=e=>{if(e.data?.id!==id)return;worker?.terminate();worker=null;e.data.ok?resolve(e.data.result):reject(Error(e.data.error));};worker.onerror=e=>{worker?.terminate();worker=null;reject(Error(e.message||"Retirement worker failed to load."));};worker.postMessage({id,prepared,reference:prepared.projectionReference??data.reference?.snapshot,options:{medicalIncludesMedicare:false}});});}
  async function run(){if(running||disposed)return;status.textContent="Calculating retirement projection…";resultRows=[];actionRows=[];accountRows=[];header(null);if(!["inputs","baseline"].includes(active))show(active);try{running=project();const output=await running;if(disposed||!root.isConnected)return;const result=output.results;if(output.historicalTax){const h=output.historicalTax;actualRows=buildActualRows().concat([["Gross Social Security (tax input)",h.grossSocialSecurity],["Taxable Traditional Distributions",h.taxableTraditional],["Taxable Roth Conversions",h.taxableConversion],["Taxable Social Security",h.taxableSocialSecurity],["AGI",h.agi],["MAGI",h.magi],["Federal Income Tax",h.federal],["State Tax Estimate",h.state],["Payroll / Self-Employment Tax",h.fica],["NIIT",h.niit],["Total Estimated Tax",h.totalTax],["Actual Taxes Paid",h.taxesPaid],["Estimated Tax Still Due (negative = excess)",h.taxBalance]].map(([label,amount],i)=>({rowId:"actual:historicalTax:"+i,label,amount})));}actionRows=result.map(r=>{const a=r.ActionPlan,round=n=>Math.round(n*100)/100,livingNeed=round(Math.max(0,a.cashNeedWithout-a.taxWithout));return {...a,year:r.CalendarYear,livingNeed,totalCashNeeded:round(livingNeed+a.taxWithout+a.conversionTax+a.qcd)};});accountRows=result.map(r=>({year:r.CalendarYear,rows:(r.AccountActions??[]).map(a=>({...a,rowId:r.CalendarYear+":"+a.id})),warnings:r.AccountWarnings??[]}));accountSelect.replaceChildren(...accountRows.map(r=>new Option(String(r.year),String(r.year))));selectedYear=result[0]?.CalendarYear??null;resultRows=result.map((r,i)=>{const input=inputRows[i];return {...input,availableSpendingCash:r.SpendableIncome,netSsi:r.SsGross-r.MedicareCharged,netWorth:r.NetWorth,spendable:r.TotalAssets,taxable:r.EndTaxable,traditional:r.End401k,roth:r.EndRoth,protected:r.ProtectedCash,assets:r.OtherAssets,debt:-r.Liabilities,growth:r.EarningsToTaxable+r.EarningsToTraditional+r.EarningsToRoth,expenses:input.living+input.medical+r.CharitableGiving+r.QcdOptimized+input.capitalOut+input.payments+input.cardPayoff,donations:r.CharitableGiving+r.QcdOptimized,tax:r.TotalTax,medicareCharged:r.MedicareCharged,withdrawal:r.TotalWithdrawal,surplus:Math.max(0,r.LeftoverCash),shortfall:r.Shortfall,agi:r.Agi,magi:r.Magi,deduction:r.StdDeduction,taxableIncome:r.TaxableIncome,taxableSs:r.TaxableSs,federal:r.FederalTax,state:r.StateTaxBurden,fica:r.TotalFica,niit:r.NiitTax,medicare:r.Medicare,irmaa:r.IrmaaApplied,aca:r.AcaCharged,acaBenchmark:r.SLCSP_Total,acaCredit:r.ACACredit,rmd:r.Rmd,qcd:r.QcdOptimized,charity:r.CharitableGiving,conversion:r.RothConversion,fromTaxable:r.WithdrawFromTaxable,fromTraditional:r.WithdrawFrom401k,fromRoth:r.WithdrawFromRoth,deposit:r.DepositToTaxable};});const last=result.at(-1);header(last);status.textContent=last?(last.Shortfall>.01?"Spendable funds shortfall in "+last.CalendarYear+": "+assetMoney(last.Shortfall):last.TotalAssets===0?"Spendable funds depleted in "+last.CalendarYear:"Projected through "+last.CalendarYear)+" · Reference "+(output.referenceVersion??"unknown"):"No projected years";const all=[...(prepared.warnings||[]),...(output.warnings||[]),...new Set(accountRows.flatMap(r=>r.warnings)),...(actual?["Historical income through "+actual.through+" is used only for tax estimates and MAGI; completed-year cash flows are not replayed."]:[])];noteTitle.textContent="Projection Notes ("+all.length+")";warnings.replaceChildren(...all.map(x=>el("p",x)));show(active);}catch(e){if(disposed||!root.isConnected)return;status.textContent="Projection failed: "+e.message;warnings.replaceChildren(...(prepared.warnings||[]).map(x=>el("p",x)));show("inputs");}finally{running=null;fit();}}
  grid._focusVisibleRow=()=>{if(api.getDisplayedRowCount())api.setFocusedCell(0,api.getAllDisplayedColumns()[0].getColId());};const vv=window.visualViewport;function fit(){if(root.isConnected){const bottom=(vv?.offsetTop||0)+(vv?.height||window.innerHeight);grid.style.height=Math.max(90,Math.floor(bottom-grid.getBoundingClientRect().top-12))+"px";}}
  const resize=new ResizeObserver(fit);for(const item of [...root.children].filter(x=>x!==grid))resize.observe(item);vv?.addEventListener("resize",fit);window.addEventListener("resize",fit);const observer=new MutationObserver(()=>{if(!root.isConnected){disposed=true;worker?.terminate();worker=null;observer.disconnect();resize.disconnect();vv?.removeEventListener("resize",fit);window.removeEventListener("resize",fit);api.destroy();}});observer.observe(document.getElementById("accountContent")||document.body,{childList:true,subtree:true});requestAnimationFrame(fit);await run();
 }
 async function classifyPastIncome(plan,data,onSaved){
  const db=window.MFPInstalledDatabase,dialog=el("dialog"),form=el("form",null,"transaction-form"),title=el("h3","Classify Actual Income"),status=el("div","Loading actual income…"),host=el("div"),actions=el("div",null,"editor-actions"),cancel=button("Cancel",()=>dialog.close()),save=el("button","Save","editor-primary");
  dialog.style.cssText="width:min(700px,96vw);max-height:90dvh;overflow:auto;box-sizing:border-box;overscroll-behavior:contain";form.style.cssText="display:grid;gap:6px;min-width:0";save.type="submit";save.disabled=true;cancel.className="editor-secondary";actions.append(cancel,save);form.append(title,status,host,actions);dialog.append(form);document.body.append(dialog);dialog.addEventListener("close",()=>dialog.remove());dialog.showModal();
  let saving=false,changed=new Map(),overrideDirty=false;const dirty=()=>changed.size>0||overrideDirty;
  const types=["Social Security","Self-Employment","W2 Wages","Pension","Interest","Dividends","Capital Gains","Other Taxable","Traditional Distribution","Roth Conversion","Non-Taxable","Ignore"],choices=[["","Unclassified"],...types.map(t=>[t,t==="Ignore"?"Ignore (Not Income)":t])];
  dialog.addEventListener("cancel",e=>{if(saving||dirty()&&!confirm("Discard unsaved income classifications?"))e.preventDefault();});
  cancel.onclick=()=>{if(!saving&&(!dirty()||confirm("Discard unsaved income classifications?")))dialog.close();};
  try{
   const asOf=today(),response=await db.loadPlanningPreparation(plan.id,asOf,{incomeOnly:true});if(!dialog.open)return;const actual=response.actual,occ=response._occ;if(!actual){status.textContent="This Plan does not use historical actuals.";return;}
   const groups=actual.incomeGroups??[],effective=g=>changed.has(g.key)?changed.get(g.key):g.type||"";
   title.textContent="Classify "+actual.year+" Income";
   const update=()=>{const remaining=groups.filter(g=>!effective(g)).length;status.textContent=groups.length+" payee(s) · "+remaining+" unclassified · Jan 1 through "+actual.through;save.disabled=saving||!dirty();};
   const table=el("div");table.style.cssText="display:grid;gap:4px;min-width:0";host.append(table);
   const rowStyle="display:grid;grid-template-columns:minmax(90px,1fr) minmax(75px,auto) minmax(125px,auto);align-items:center;gap:6px;min-width:0;padding:4px 0;border-bottom:1px solid #8884";
   const header=el("div");header.style.cssText=rowStyle+";font-weight:bold";const amountHeading=el("span","Amount");amountHeading.style.textAlign="right";header.append(el("span","Payee / Group"),amountHeading,el("span","Income Type"));table.append(header);
   for(const g of groups){
    const row=el("div"),name=el("span",g.payee),total=el("span",assetMoney(g.amount)),dd=window.MFPDropdown.create(choices,effective(g),{label:"Income type",minWidth:130});
    row.style.cssText=rowStyle;name.style.cssText="overflow-wrap:anywhere";total.style.cssText="white-space:nowrap;text-align:right";row.append(name,total,dd);table.append(row);
    dd.addEventListener("change",()=>{if(dd.value===(g.type||""))changed.delete(g.key);else changed.set(g.key,dd.value);update();});
   }
   if(!groups.length)host.append(el("p","No income transactions for this year."));
   const tax=el("details"),taxFields={};tax.style.cssText="min-width:0";tax.append(el("summary","Tax Statement Adjustments (Optional)"),el("small","Only override totals when the actual deposits differ from gross or taxable statement amounts."));
   for(const [key,label] of [["grossSocialSecurity","Gross Social Security"],["taxableTraditional","Taxable Traditional Distributions (excluding conversions)"],["taxableConversion","Taxable Roth Conversions"]]){const field=el("label",label),input=el("input");input.type="number";input.min="0";input.step=".01";input.placeholder="Use classified total";input.value=actual.taxOverrides?.[key]??"";compactControl(input,"12em");field.style.cssText="display:grid;gap:2px";field.append(input);tax.append(field);taxFields[key]=input;input.addEventListener("input",()=>{overrideDirty=true;update();});}
   host.append(tax);update();
   form.onsubmit=async e=>{e.preventDefault();if(saving||!dirty())return;saving=true;save.disabled=cancel.disabled=true;status.textContent="Saving…";try{await db.saveActualIncomeTypes({planId:plan.id,asOf,year:actual.year,entries:[...changed].map(([key,type])=>({key,type})),overrides:Object.fromEntries(Object.entries(taxFields).map(([key,input])=>[key,input.value===""?null:Number(input.value)]))},occ);const updated=await db.loadPlanning();onSaved(updated._occ);changed.clear();overrideDirty=false;dialog.close();}catch(err){status.textContent=err.message;}finally{saving=false;cancel.disabled=false;save.disabled=!dirty();}};
  }catch(e){status.textContent=e.message;}
 }
 function editPlan(root,data,open,options){
  const db=window.MFPInstalledDatabase,id=options.planningPlan?.id,plan=data.plans.find(p=>p.id===id);if(id&&!plan){root.append(el("p","Plan no longer exists."));return;}
  const base=plan&&["Base Plan","My Financial Plan"].includes(plan.name),byId=new Map(data.scenarios.map(s=>[s.id,s]));
  const initial=plan?.scenarioIds||data.plans.find(p=>p.name==="Base Plan")?.scenarioIds||[];
  const included=new Set(initial);let order=[...initial,...data.scenarios.map(s=>s.id).filter(id=>!included.has(id))],saving=false,api;
  const form=el("form",null,"transaction-form");form.style.cssText="display:grid;gap:6px;min-width:0;width:100%;padding:4px;box-sizing:border-box";root.append(form);
  const label=el("label","Plan Name"),name=el("input");name.required=true;name.maxLength=120;name.value=plan?.name||"";name.readOnly=!!base;compactControl(name,"18em");label.append(name);form.append(label);
  const asOf=today(),calendarYear=Number(asOf.slice(0,4)),completedYear=Object.hasOwn(data.general,"completedActionYear")?data.general.completedActionYear:2026,actualYear=completedYear===calendarYear?calendarYear:calendarYear-1;
  const useActuals=el("input");useActuals.type="checkbox";useActuals.checked=plan?.useHistoricalActuals!==false;const actualLabel=el("label");actualLabel.style.cssText="display:flex;gap:6px;align-items:center;flex-wrap:wrap";actualLabel.append(useActuals,el("span","Use "+actualYear+" Actuals in TroutFin"));form.append(actualLabel);
  const income=button("Classify "+actualYear+" Income",()=>classifyPastIncome(plan,data,occ=>{data._occ=occ;}));income.style.cssText="justify-self:start;margin:0";const updateActuals=()=>{income.hidden=!useActuals.checked;income.disabled=!plan||plan.useHistoricalActuals===false||saving;income.title=income.disabled?"Save the Plan with actuals enabled first.":"";};useActuals.addEventListener("change",updateActuals);form.append(income);updateActuals();
  const grid=el("div",null,"ag-theme-quartz financial-grid");grid.classList.add("mfp-plan-scenario-grid");grid.style.cssText="width:100%;min-width:0;max-width:100%;height:85px;margin:0;overscroll-behavior:contain;--ag-row-height:30px";form.append(grid);
  const style=el("style");style.textContent=".mfp-plan-scenario-grid .ag-row-drag{cursor:grab;touch-action:none;display:inline-flex;align-items:center;justify-content:center;width:24px}.mfp-plan-scenario-grid .ag-row-drag:active{cursor:grabbing}.mfp-plan-scenario-grid .ag-cell[col-id=order],.mfp-plan-scenario-grid .ag-cell[col-id=include]{justify-content:center;padding:0!important}.mfp-plan-scenario-grid .ag-cell[col-id=include] input{width:17px;height:17px;margin:0;cursor:pointer}.mfp-plan-scenario-grid .ag-body-viewport{overscroll-behavior:contain}";root.append(style);
  const note=el("small","Highest priority first. First explicit override wins.");form.append(note);
  const status=el("div");status.setAttribute("role","status");const actions=el("div",null,"editor-actions"),cancel=button("Cancel",()=>document.getElementById("back")?.click()),save=el("button","Save","editor-primary");cancel.className="editor-secondary";save.type="submit";actions.style.cssText="display:flex;justify-content:flex-end;gap:8px";actions.append(cancel,save);form.append(status,actions);
  const rows=()=>order.map(id=>({id,name:byId.has(id)?scenarioName(byId.get(id)):"Missing Scenario",kind:labels[byId.get(id)?.kind]||"",included:included.has(id)}));
  const selected=()=>order.filter(id=>included.has(id));
  const toggle=id=>{if(saving)return;if(included.has(id))included.delete(id);else included.add(id);const node=api?.getRowNode(String(id));if(node)node.setDataValue("include",included.has(id));};
  const move=(id,delta,col)=>{if(saving)return;const i=order.indexOf(id),j=i+delta;if(i<0||j<0||j>=order.length)return;[order[i],order[j]]=[order[j],order[i]];api.setGridOption("rowData",rows());api.ensureIndexVisible(j);api.setFocusedCell(j,col||"order");};
  const create=window.MFPGridResize?.createGrid||window.agGrid?.createGrid;
  if(!create){status.textContent="Grid unavailable. Refresh the application.";save.disabled=true;return;}
  api=create(grid,{theme:"legacy",rowData:rows(),getRowId:p=>String(p.data.id),rowHeight:30,headerHeight:29,rowDragManaged:true,suppressMoveWhenRowDragging:false,animateRows:false,suppressDragLeaveHidesColumns:true,defaultColDef:{sortable:false,filter:false,resizable:false,suppressMovable:true,suppressKeyboardEvent:p=>{const e=p.event;if(e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();move(p.data.id,e.key==="ArrowUp"?-1:1,p.column.getColId());return true;}if(!e.ctrlKey&&!e.altKey&&!e.metaKey&&[" ","Enter"].includes(e.key)&&p.column.getColId()==="include"){e.preventDefault();if(!e.repeat)toggle(p.data.id);return true;}return false;}},columnDefs:[
   {colId:"order",headerName:"",width:30,minWidth:30,maxWidth:30,rowDrag:true,lockPosition:"left"},
   {field:"included",colId:"include",headerName:"Use",width:43,minWidth:43,maxWidth:43,lockPosition:"left",cellRenderer:p=>{const c=el("input");c.type="checkbox";c.checked=!!p.value;c.disabled=saving;c.tabIndex=-1;c.setAttribute("aria-label","Include "+p.data.name);c.addEventListener("click",e=>{e.stopPropagation();toggle(p.data.id);});return c;}},
   {field:"name",headerName:"Scenario",flex:1,minWidth:120,resizable:true,tooltipField:"name"},
   {field:"kind",headerName:"Type",width:125,minWidth:90,resizable:true,hide:window.innerWidth<500}],
   onRowDragEnd:e=>{if(saving){api.setGridOption("rowData",rows());return;}const next=[];e.api.forEachNode(n=>next.push(n.data.id));if(next.length===order.length)order=next;}
  });
  grid._focusVisibleRow=()=>{if(api.getDisplayedRowCount())api.setFocusedCell(0,"include");};
  const viewport=window.visualViewport;
  function fitGrid(){if(!root.isConnected)return;const rect=grid.getBoundingClientRect(),footer=actions.getBoundingClientRect(),bottom=(viewport?.offsetTop||0)+(viewport?.height||window.innerHeight),tail=Math.max(0,footer.bottom-rect.bottom),available=Math.floor(bottom-rect.top-tail-16);const height=Math.max(58,Math.min(29+order.length*30+12,available));if(grid.style.height!==height+"px")grid.style.height=height+"px";}
  const resize=new ResizeObserver(fitGrid);for(const item of [label,actualLabel,income,note,status,actions,document.querySelector("header")].filter(Boolean))resize.observe(item);
  window.addEventListener("resize",fitGrid);viewport?.addEventListener("resize",fitGrid);
  const observer=new MutationObserver(()=>{if(!root.isConnected){observer.disconnect();resize.disconnect();window.removeEventListener("resize",fitGrid);viewport?.removeEventListener("resize",fitGrid);api.destroy();}});observer.observe(document.getElementById("accountContent")||document.body,{childList:true,subtree:true});requestAnimationFrame(fitGrid);
  const draft=()=>JSON.stringify({name:name.value,scenarioIds:selected(),useHistoricalActuals:useActuals.checked});let original=draft();root._planningHistory={...history.state};root._dirty=()=>draft()!==original;root._canLeave=()=>!saving&&(!root._dirty()||confirm("Abandon your unsaved changes?"));
  form.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();form.requestSubmit();}});
  form.onsubmit=async e=>{e.preventDefault();if(saving)return;if(!selected().length){status.textContent="Select at least one scenario.";return;}saving=true;save.disabled=cancel.disabled=true;name.disabled=true;api.setGridOption("suppressRowDrag",true);api.refreshCells({force:true});status.textContent="Saving…";try{await db.savePlanningPlan({id:plan?.id||null,name:name.value.trim(),scenarioIds:selected(),useHistoricalActuals:useActuals.checked},data._occ);original=draft();saving=false;root._canLeave=()=>true;if(options.returnToList)options.returnToList();else open("Plans");}catch(err){status.textContent=err.message;}finally{saving=false;if(root.isConnected){save.disabled=cancel.disabled=name.disabled=false;api.setGridOption("suppressRowDrag",false);api.refreshCells({force:true});}}};
  if(base)grid._focusVisibleRow();else name.focus({preventScroll:true});
 }
 async function render(host,page,open,options={}){
  if(!isPage(page))return;const root=el("section",null,"mfp-planning");root.style.cssText="min-width:0;max-width:100%;width:100%;box-sizing:border-box;overflow-wrap:anywhere";host.append(root);root.append(el("p","Loading planning settings…"));
  try{const reference=await window.MFPInstalledDatabase.refreshPlanningReference(page==="Planning");if(!root.isConnected)return;const data=await window.MFPInstalledDatabase.loadPlanning();data.reference=reference;if(!root.isConnected)return;root.replaceChildren();
   if(page==="Planning")menu(root,data,open);
   else if(page==="General Settings")general(root,data,open);
   else if(!data.general){root.append(el("p","Complete General Settings first."),button("General Settings",()=>open("General Settings")));}
   else if(page==="Scenarios")scenarios(root,data,open);else if(page==="Income Scenarios"||page==="Expense Scenarios"||page==="Assumption Scenarios")scenarioList(root,data,open,options,page==="Assumption Scenarios"?"assumptions":page==="Expense Scenarios"?"expense":"income");else if(page==="Assets & Liabilities Scenarios")scenarioList(root,data,open,options,"assets");else if(page==="Edit Assets & Liabilities Scenario")await editAssets(root,data,options);else if(page==="Household Scenarios")scenarioList(root,data,open,options,"household");else if(page==="Edit Household Scenario")editHousehold(root,data,options);else if(page==="Strategy Scenarios")scenarioList(root,data,open,options,"strategies");else if(page==="Edit Strategy Scenario")editStrategies(root,data,options);else if(page==="Edit Assumption Scenario")editAssumptions(root,data,options);else if(page==="Edit Income Scenario"||page==="Edit Expense Scenario")editScenario(root,data,options,page==="Edit Expense Scenario"?"expense":"income");else if(page==="Edit Plan")editPlan(root,data,open,options);else if(page==="Prepared Inputs"||page==="Plan Results")await preparedInputs(root,data,options);else plans(root,data,open);
   if(!document.querySelector("dialog[open]")&&!host.contains(document.activeElement))root.querySelector("button:not([disabled]),input:not([disabled])")?.focus({preventScroll:true});
  }catch(e){if(root.isConnected)root.textContent=e.message;}
 }
 window.MFPPlanning=Object.freeze({isPage,parent,render,canLeave,hasUnsavedChanges});
})();
