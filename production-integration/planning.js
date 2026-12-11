/* Local planning setup and read-only initial plan/scenario views. */
(function(){
 "use strict";
 const scriptURL=document.currentScript.src;
 const pages={"Planning":{parent:null},"General Settings":{parent:"Planning"},"Scenarios":{parent:"Planning"},"Income Scenarios":{parent:"Scenarios"},"Plans":{parent:"Planning"}};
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
  const retired=add(retirement,"retired","Already retired","checkbox");
  const age=add(retirement,"retirementAge","Planned retirement age","number",{min:18,max:100,step:1});

  const spouse=group("Spouse");
  const spouseBirth=add(spouse,"spouseBirthDate","Spouse birth date","date",{max:today()});
  const spouseRetired=add(spouse,"spouseRetired","Spouse already retired","checkbox");
  const spouseAge=add(spouse,"spouseRetirementAge","Spouse planned retirement age","number",{min:18,max:100,step:1});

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
  function openCalculator(){
   if(!controls.birthDate.value||!marital.value||marital.value==="Married"&&!spouseBirth.value){alert("Enter birth date, marital status and spouse birth date (if married) first.");return;}
   const reference=data.reference?.snapshot?.files?.["Government/SocialSecurityTable.json"];
   const referenceVersion=data.reference?.snapshot?.manifest?.version;
   const status=marital.value,former=["Divorced","Widowed"].includes(status),married=status==="Married",two=former||married;
   const dialog=el("dialog");dialog.style.cssText="width:min(94vw,760px);max-height:90vh;overflow:auto;box-sizing:border-box;padding:16px;border-radius:8px";
   const heading=el("h3","Social Security Calculator"),note=el("p","Estimate using representative gross annual covered earnings. This is not an SSA calculation from your actual 35-year record. All amounts are before tax and in reference dollars.");
   const f=el("form");f.style.cssText="display:grid;gap:8px";
   const last=selection?.inputs||{},now=new Date().getFullYear();
   const fields={};function field(key,label,type,value,min,max){const l=el("label",label),i=el("input");i.type=type;i.required=true;i.value=value??"";if(min!=null)i.min=min;if(max!=null)i.max=max;if(type==="number")i.step=key.toLowerCase().includes("year")?"1":".01";l.style.cssText="display:grid;gap:3px";compactControl(i,type==="date"?"11em":key.toLowerCase().includes("year")?"7em":"11em");l.append(i);f.append(l);fields[key]=i;return i;}
   field("annualEarnings","Your annual earnings ($)","number",last.annualEarnings??v.annualEarnings,0);
   field("earningsYear","Your earnings reference year","number",last.earningsYear??v.earningsYear??now-1,1900,now);
   if(former)field("formerBirthDate",status==="Divorced"?"Former spouse birth date":"Deceased spouse birth date","date",last.formerBirthDate,null,today());
   if(two){field("spouseAnnualEarnings",former?"Former/deceased spouse annual earnings ($)":"Spouse annual earnings ($)","number",last.spouseAnnualEarnings??v.spouseAnnualEarnings,0);field("spouseEarningsYear","Spouse earnings reference year","number",last.spouseEarningsYear??v.spouseEarningsYear??now-1,1900,now);}
   if(former)f.append(el("p","This reproduces Troutfin's simplified divorced/widowed model. Eligibility, marriage duration and actual survivor benefit rules must be confirmed with SSA."));
   const historyLabel=el("label");historyLabel.style.cssText="display:flex;align-items:center;gap:6px;font-size:13px";const historical=el("input");historical.type="checkbox";historical.checked=false;historyLabel.append(historical,document.createTextNode("Include past claiming ages (for comparison)"));f.append(historyLabel);
   const calc=el("button","Calculate alternatives","editor-primary");calc.type="submit";const close=button("Cancel",()=>dialog.close());f.append(calc,close);
   const entry=el("section");entry.append(heading,note,f);
   const result=el("div");result.setAttribute("aria-live","polite");dialog.append(entry,result);document.body.append(dialog);let worker=null,seq=0,showingAlternatives=false;
   function backToInputs(){showingAlternatives=false;entry.hidden=false;result.replaceChildren();dialog.scrollTop=0;fields.annualEarnings.focus({preventScroll:true});}
   dialog.onclose=()=>{worker?.terminate();dialog.remove();};
   dialog.addEventListener("cancel",e=>{if(showingAlternatives){e.preventDefault();backToInputs();}});
   function backButton(){const b=button("Back",backToInputs);b.className="editor-secondary";b.style.cssText="margin:0;padding:5px 12px;min-height:30px";return b;}
   f.onsubmit=e=>{e.preventDefault();calc.disabled=true;result.textContent="Calculating…";const inputs={birthDate:controls.birthDate.value,filingStatus:status,spouseBirthDate:married?spouseBirth.value:null,annualEarnings:Number(fields.annualEarnings.value),earningsYear:Number(fields.earningsYear.value),spouseAnnualEarnings:two?Number(fields.spouseAnnualEarnings.value):null,spouseEarningsYear:two?Number(fields.spouseEarningsYear.value):null,formerBirthDate:former?fields.formerBirthDate.value:null};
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
       const use=button("Select",()=>{selection={mode:"estimate",inputs:{...inputs,showHistoricalAlternatives:historical.checked},reference:{...output.reference,version:reference?referenceVersion:"bundled-2026-2027",source:reference?"Troutfin Reference Data":"bundled"},selection:{...m,displayLabel}};ssMode="estimate";ssRadio.get("estimate").checked=true;dialog.close();renderSS();});use.className="editor-primary";use.setAttribute("aria-label","Select claiming alternative "+displayLabel);use.style.cssText="margin:0;min-height:28px;padding:4px 10px;font-size:13px";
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
   };dialog.showModal();fields.annualEarnings.focus();
  }
  let previousMarital=marital.value;
  const sync=()=>{const married=marital.value==="Married";spouse.hidden=!married;spouse.style.display=married?"grid":"none";spouseBirth.required=married;spouseBirth.disabled=!married;spouseRetired.disabled=!married;spouseAge.required=married&&!spouseRetired.checked;spouseAge.disabled=!spouseAge.required;age.required=!retired.checked;age.disabled=retired.checked;if(previousMarital!==marital.value){previousMarital=marital.value;selection=null;renderSS();}};
  form.addEventListener("input",sync);sync();renderSS();
  const status=el("p");status.setAttribute("role","status");const actions=el("div",null,"editor-actions");const save=el("button","Save","editor-primary");save.type="submit";const cancel=button("Cancel",()=>open("Planning"));cancel.className="editor-secondary";actions.style.cssText="display:flex;justify-content:flex-end;align-items:center;gap:8px;flex-wrap:wrap";for(const control of [save,cancel])control.style.cssText="flex:0 0 auto;width:auto;min-width:0;margin:0";actions.append(cancel,save);form.append(status,actions);
  form.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();form.requestSubmit();}});
  form.onsubmit=async e=>{e.preventDefault();save.disabled=true;status.textContent="Saving…";const values={};for(const [key,input] of Object.entries(controls))values[key]=input.type==="checkbox"?input.checked:input.disabled?null:input.value;try{if(!ssMode)throw Error("Choose a Social Security income option.");values.socialSecurity=ssMode==="estimate"?selection:{mode:ssMode,primary:primaryDraft,spouse:spouseDraft};if(ssMode==="estimate"&&!selection)throw Error("Run the Social Security calculator and select an alternative.");await window.MFPInstalledDatabase.savePlanningGeneral(values,data._occ);if(root.isConnected)open("Planning");}catch(e){status.textContent=e.message;if(e.code==="MFP_OCC")status.textContent+=" Return to Planning and reopen General Settings.";save.disabled=false;}};
 }
 function table(root,head,rows){const t=el("table");t.style.cssText="border-collapse:collapse;width:100%;text-align:left";const tr=el("tr");for(const h of head){const th=el("th",h);th.style.padding="6px";tr.append(th);}const thead=el("thead");thead.append(tr);t.append(thead);const tbody=el("tbody");for(const row of rows){const r=el("tr");for(const x of row){const td=el("td",x);td.style.cssText="padding:6px;border-top:1px solid #aab3bf";r.append(td);}tbody.append(r);}t.append(tbody);root.append(t);}
 const baseIncomeName="Base Income Scenario";
 const isBaseIncome=s=>["Base Income Scenario","Base Income","Default Income"].includes(s.name);
 const scenarioName=s=>s.kind==="income"&&isBaseIncome(s)?baseIncomeName:s.name;
 function scenarios(root,data,open){
  const menu=el("div",null,"mfp-import-source-grid mfp-report-menu");
  for(const [kind,label] of Object.entries(labels)){
   const b=el("button",null,"mfp-import-source-card");b.type="button";b.append(el("span",kind==="income"?"💵":"📋","mfp-import-source-icon"),el("span",label+" Scenarios","mfp-import-source-name"),el("span",data.scenarios.filter(s=>s.kind===kind).length+" scenario(s)"+(kind==="income"?"":" · maintenance coming soon"),"mfp-import-source-detail"));
   b.disabled=kind!=="income";b.onclick=()=>open("Income Scenarios");menu.append(b);
  }root.append(menu);
 }
 function incomeScenarios(root,data){
  const api=window.MFPInstalledDatabase;let current=data,activeDialog=null,gridApi=null;
  const toolbar=el("div");toolbar.style.cssText="display:flex;justify-content:flex-end;margin-bottom:6px";
  const add=button("New Income Scenario",()=>edit(null,!scenarios().length));toolbar.append(add);const list=el("div"),message=el("p");message.setAttribute("role","status");root.append(toolbar,list,message);
  const scenarios=()=>current.scenarios.filter(s=>s.kind==="income").sort((a,b)=>Number(isBaseIncome(b))-Number(isBaseIncome(a)));
  function renderList(focusId){
   gridApi?.destroy();gridApi=null;list.replaceChildren();const all=scenarios();if(!all.length){list.append(el("p","No income scenarios yet."));return;}
   const grid=el("div",null,"ag-theme-quartz");grid.style.cssText="width:100%;height:"+Math.min(320,Math.max(100,42+34*all.length))+"px";list.append(grid);
   const rows=all.map(s=>({id:s.id,name:scenarioName(s),sources:s.details?.rows?.length||0,scenario:s}));
   if(window.agGrid?.createGrid){
    gridApi=window.agGrid.createGrid(grid,{rowData:rows,columnDefs:[{field:"name",headerName:"Scenario",flex:1,minWidth:165},{field:"sources",headerName:"Other Income Sources",width:165}],getRowId:x=>x.data.id,rowHeight:34,headerHeight:32,onRowClicked:e=>edit(e.data.scenario),onCellKeyDown:e=>{if(e.event.key==="Enter"){e.event.preventDefault();edit(e.data.scenario);}else if(e.event.key==="Insert"){e.event.preventDefault();edit(null);}}});
    const g=gridApi;if(focusId){const index=rows.findIndex(r=>r.id===focusId);if(index>=0)requestAnimationFrame(()=>{if(grid.isConnected)g.setFocusedCell(index,"name");});}
   }else{grid.remove();for(const row of rows){const b=button(row.name+" ("+row.sources+")",()=>edit(row.scenario));b.style.display="block";list.append(b);}}
  }
  const observer=new MutationObserver(()=>{if(!root.isConnected){observer.disconnect();gridApi?.destroy();activeDialog?.close();}});observer.observe(document.getElementById("accountContent")||document.body,{childList:true,subtree:true});
  function edit(s,forceBase=false){
   if(activeDialog)return;
   const base=forceBase||!!s&&isBaseIncome(s),dialog=el("dialog");activeDialog=dialog;
   dialog.style.cssText="width:min(94vw,760px);max-height:90vh;overflow:auto;box-sizing:border-box;padding:14px;border-radius:8px";
   const form=el("form",null,"transaction-form");form.style.cssText="display:grid;gap:10px";dialog.append(el("h3",base?baseIncomeName:s?"Edit Income Scenario":"New Income Scenario"),form);
   const nameLabel=el("label","Scenario name"),name=el("input");name.type="text";name.required=true;name.maxLength=120;name.value=base?baseIncomeName:s?.name||"";name.readOnly=base;nameLabel.style.cssText="display:grid;gap:4px";compactControl(name,"24em");nameLabel.append(name);form.append(nameLabel);
   form.append(el("p","Social Security is taken from General Settings."));
   const incomeRows=(s?.details?.rows||[]).map(r=>({...r})),rowHost=el("div");
   const rowBar=el("div");rowBar.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:8px";rowBar.append(el("strong","Other Income Sources"),button("Add Income Source",()=>{incomeRows.push({description:"",amount:"",frequency:"Monthly",startDate:today(),endDate:""});renderRows();rowHost.lastElementChild?.querySelector("input")?.focus();}));form.append(rowBar,rowHost);
   function renderRows(){
    rowHost.replaceChildren();if(!incomeRows.length){rowHost.append(el("p","No additional income sources."));return;}
    for(const [index,r] of incomeRows.entries()){
     const row=el("fieldset");row.style.cssText="display:flex;flex-wrap:wrap;align-items:end;gap:8px;padding:8px;margin:0 0 8px;min-width:0";
     function field(key,label,type,width){const l=el("label",label),i=el(type==="select"?"select":"input");l.style.cssText="display:grid;gap:3px;min-width:0";if(type==="select"){for(const f of ["Monthly","Quarterly","Annual","Once"])i.add(new Option(f,f));}else i.type=type;i.value=r[key]??"";if(type==="number"){i.min="0";i.step=".01";}i.required=key!=="endDate";compactControl(i,width);i.oninput=()=>r[key]=i.value;i.onchange=()=>r[key]=i.value;l.append(i);row.append(l);}
     field("description","Description","text","16em");field("amount","Gross amount ($)","number","9em");field("frequency","Frequency","select","10em");field("startDate","Start date","date","11em");field("endDate","End date (optional)","date","11em");
     row.append(button("Remove",()=>{incomeRows.splice(index,1);renderRows();}));rowHost.append(row);
    }
   }renderRows();
   const status=el("p");status.setAttribute("role","status");const actions=el("div",null,"editor-actions");actions.style.cssText="display:flex;justify-content:flex-end;gap:8px";
   const cancel=button("Cancel",()=>dialog.close());cancel.className="editor-secondary";const save=el("button","Save","editor-primary");save.type="submit";for(const x of [cancel,save])x.style.cssText="width:auto;flex:0 0 auto;margin:0";actions.append(cancel,save);form.append(status,actions);
   let saving=false;dialog.addEventListener("cancel",e=>{if(saving)e.preventDefault();});
   dialog.onclose=()=>{activeDialog=null;dialog.remove();if(root.isConnected){renderList(s?.id);if(!s)add.focus();}};
   form.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();form.requestSubmit();}});
   form.onsubmit=async e=>{e.preventDefault();if(saving)return;saving=true;save.disabled=cancel.disabled=true;status.textContent="Saving…";try{
    const result=await api.saveIncomeScenario({id:s?.id||null,base,name:name.value.trim(),details:{rows:incomeRows.map(r=>({...r,description:r.description.trim(),amount:Number(r.amount),endDate:r.endDate||null}))}},current._occ);
    current=await api.loadPlanning();if(root.isConnected){message.textContent="Income scenario saved.";s=current.scenarios.find(x=>x.id===result.scenarioId)||s;dialog.close();}
   }catch(err){status.textContent=err.message+(err.code==="MFP_OCC"?" Close and reopen Income Scenarios before retrying.":"");}finally{saving=false;save.disabled=cancel.disabled=false;}};
   document.body.append(dialog);dialog.showModal();(base?rowBar.querySelector("button"):name).focus();
  }
  renderList();const all=scenarios();if(all.length===0)edit(null,true);else if(all.length===1&&isBaseIncome(all[0]))edit(all[0]);
 }
 function plans(root,data){root.append(el("p","Projections will start on the current date and run until available funds are depleted or age 115 is reached, whichever comes first."));for(const p of data.plans){root.append(el("h3",p.name));const selected=new Set(p.scenarioIds);table(root,["Use","Type","Scenario"],data.scenarios.map(s=>[selected.has(s.id)?"✓":"",labels[s.kind]||s.kind,scenarioName(s)]));const b=button("Run Projection",()=>{});b.disabled=true;root.append(b);}root.append(el("p","Plan maintenance and the projection engine are not yet available."));}
 async function render(host,page,open){
  if(!isPage(page))return;const root=el("section",null,"mfp-planning");host.append(root);root.append(el("p","Loading planning settings…"));
  try{const reference=await window.MFPInstalledDatabase.refreshPlanningReference(page==="Planning");if(!root.isConnected)return;const data=await window.MFPInstalledDatabase.loadPlanning();data.reference=reference;if(!root.isConnected)return;root.replaceChildren();
   if(page==="Planning")menu(root,data,open);
   else if(page==="General Settings")general(root,data,open);
   else if(!data.general){root.append(el("p","Complete General Settings first."),button("General Settings",()=>open("General Settings")));}
   else if(page==="Scenarios")scenarios(root,data,open);else if(page==="Income Scenarios")incomeScenarios(root,data);else plans(root,data);
   if(!document.querySelector("dialog[open]")&&!host.contains(document.activeElement))root.querySelector("button:not([disabled]),input:not([disabled])")?.focus({preventScroll:true});
  }catch(e){if(root.isConnected)root.textContent=e.message;}
 }
 window.MFPPlanning=Object.freeze({isPage,parent,render});
})();
