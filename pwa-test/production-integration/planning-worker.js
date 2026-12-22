/* Troutfin Retirement.Core SocialSecurityEstimator and SSIMetricsAnalyzer port.
 * Approximation using representative annual wages, not SSA earnings history.
 * Government reference snapshot from Troutfin Reference Data Government/SocialSecurityTable.json (SSA).
 * No personal information is sent over the network. */
"use strict";
const REFERENCE=Object.freeze([{"Year":2026,"BendPoint1":1286,"BendPoint2":7749,"WageBase":184500},{"Year":2027,"BendPoint1":1340,"BendPoint2":8077,"WageBase":192300}]);
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
function dateParts(value){if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error("Enter a valid birth date.");const d=new Date(value+"T00:00:00Z");if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==value)throw Error("Enter a valid birth date.");return {year:d.getUTCFullYear(),month:d.getUTCMonth()+1};}
function fra(y){return y<=1937?65:y<=1942?65+(y-1937)*2/12:y<=1954?66:y<=1959?66+(y-1954)*2/12:67;}
function reduction(f,a){const m=Math.round((f-a)*12);return Math.min(m,36)*5/9/100+Math.max(0,m-36)*5/12/100;}
function pia(w,g){const a=Math.min(w,g.TaxableMax)/12,b1=g.BendPoint1,b2=g.BendPoint2;return Math.min(a,b1)*.9+Math.max(0,Math.min(a-b1,b2-b1))*.32+Math.max(0,a-b2)*.15;}
function claimInfo(b,w,g,skip){const f=fra(b.year),p=pia(w,g);return [62,f,70].map((age,i)=>{const n=b.year*12+b.month-1+Math.round(age*12);return {age,label:["62","FRA","70"][i],year:Math.floor(n/12),month:n%12+1,monthly:p*(age<f?1-reduction(f,age):skip?1:1+Math.round((Math.min(70,age)-f)*12)*2/3/100)};});}
/* Normal UI offers only current/future claiming choices. Legacy historical mode remains available for comparisons. */
function availableClaims(b,w,g,skip,asOf){
 const options=claimInfo(b,w,g,skip);
 if(!asOf)return options;
 const month=asOf.year*12+asOf.month-1,birth=b.year*12+b.month-1,ageMonths=month-birth;
 const at70=options[2];
 if(ageMonths>=70*12)return [{...at70,estimateOnly:true}];
 const future=options.filter(c=>c.year*12+c.month-1>=month);
 if(ageMonths<62*12||future.some(c=>c.year*12+c.month-1===month))return future;
 const age=ageMonths/12,f=fra(b.year),p=pia(w,g);
 const monthly=p*(age<f?1-reduction(f,age):skip?1:1+Math.round((Math.min(70,age)-f)*12)*2/3/100);
 return [{age,label:"Now",year:asOf.year,month:asOf.month,monthly},...future];
}
function paid(c,y){return y<c.year?0:y===c.year?13-c.month:12;}
function estimate(input,reference=REFERENCE){
 const fs=String(input.filingStatus||"").toLowerCase(),single=fs==="single",married=fs==="married",divorced=fs==="divorced",widowed=fs==="widowed";
 if(![single,married,divorced,widowed].some(Boolean))throw Error("Choose a Social Security marital status.");
 const p=dateParts(input.birthDate),s=single?null:dateParts(input.spouseBirthDate);
 function wage(v){if(v==null||v===""||!Number.isFinite(Number(v))||Number(v)<0)throw Error("Enter gross annual covered earnings (zero is allowed).");return Number(v);}
 const pw=wage(input.annualEarnings),sw=single?0:wage(input.spouseAnnualEarnings);
 const start=Number(input.startYear??new Date().getFullYear());if(!Number.isInteger(start)||start<1900||start>2200)throw Error("Invalid start year.");
 // Keep the original representative-wage, reference-dollar estimate. Do not mix historical eligibility-year bend points with present-dollar wages.
 if(!Array.isArray(reference)||!reference.length||reference.some((r,i)=>!r||!Number.isInteger(r.Year)||i>0&&r.Year!==reference[i-1].Year+1||!Number.isInteger(r.BendPoint1)||!Number.isInteger(r.BendPoint2)||!Number.isInteger(r.WageBase)||r.BendPoint1<=0||r.BendPoint2<=r.BendPoint1||r.WageBase<=0))throw Error("Invalid Social Security reference table.");
 const row=reference.find(r=>r.Year===start)||reference.filter(r=>r.Year<start).at(-1);
 if(!row)throw Error("No Social Security parameters for the selected reference year.");
 const g={Year:row.Year,BendPoint1:row.BendPoint1,BendPoint2:row.BendPoint2,WageBase:row.WageBase,TaxableMax:row.WageBase};
 const targetSpouse=divorced||widowed,asOf=input.asOfDate&&!input.showHistoricalAlternatives?dateParts(input.asOfDate):null;
 if(asOf&&asOf.year!==start)throw Error("Claim comparison date must be in the start year.");
 const pInfos=targetSpouse?claimInfo(p,pw,g,input.skipDelayedCredits):availableClaims(p,pw,g,input.skipDelayedCredits,asOf),sInfos=s?availableClaims(s,sw,g,input.skipDelayedCredits,asOf):[null];
 const endYear=asOf?Math.max(start,(targetSpouse?s:p).year+95):p.year+95,planEndYear=Math.max(endYear,(targetSpouse?s:p).year+115);
 const all=[];
 for(const pc of pInfos)for(const sc of sInfos){
  const own=sc?.monthly??0,base=sc&&(married||divorced)?.5*pia(pw,g):0;
  const spousal=sc?base*(sc.age<fra(s.year)?1-reduction(fra(s.year),sc.age):1):0;
  const survivor=widowed?round(pc.monthly*(sc.age>=fra(s.year)?1:1-reduction(fra(s.year),sc.age))):0;
  const rows=[];for(let year=start;year<=planEndYear;year++){
   const pm=paid(pc,year),sm=sc?paid(sc,year):0;
   const effective=widowed?Math.max(survivor,own):Math.max(own,divorced||married&&pm>0?spousal:0);
   const pa=round(pm*pc.monthly),sa=round(sm*effective);
   rows.push({year,agePrimary:year-p.year,ageSpouse:s?year-s.year:null,primaryMonthly:pc.monthly,primaryNumMonths:pm,primaryAnnual:pa,spouseMonthly:effective,spouseNumMonths:sm,spouseAnnual:sa,combinedAnnual:pa+sa,spouseOwnMonthlyBeforeAdjust:own,spousalBase:base,spouseSpousalMonthly:spousal});
  }
  all.push({label:pc.label+(sc?"_Spouse"+sc.label:""),primaryClaimLabel:pc.label,spouseClaimLabel:sc?.label??null,primaryClaimAge:Math.trunc(pc.age),spouseClaimAge:sc?Math.trunc(sc.age):null,...(asOf?{primaryClaimAgeMonths:Math.round(pc.age*12),spouseClaimAgeMonths:sc?Math.round(sc.age*12):null,primaryEstimateOnly:!!pc.estimateOnly,spouseEstimateOnly:!!sc?.estimateOnly}:{}),primaryClaimDate:pc.year+"-"+String(pc.month).padStart(2,"0")+"-01",spouseClaimDate:sc?sc.year+"-"+String(sc.month).padStart(2,"0")+"-01":null,primaryFRA:fra(p.year),spouseFRA:s?fra(s.year):null,survivorMonthlyFromPrimary:survivor,survivorAnnualFromPrimary:round(survivor*12),survivorAnnualPayable:widowed?round(Math.max(survivor,own)*12):0,cashRows:rows});
 }
 const filtered=targetSpouse?all.filter(a=>a.primaryClaimLabel==="62"):all;
 const metrics=filtered.map(a=>{
  let cum=0;const rows=a.cashRows,first=rows.find(r=>targetSpouse?r.spouseNumMonths>0:r.primaryNumMonths>0),sf=rows.find(r=>r.spouseNumMonths>0),paidRows=rows.filter(r=>r.spouseNumMonths>0),adjust=paidRows.slice(1).find((r,i)=>round(r.spouseMonthly)>round(paidRows[i].spouseMonthly)+.01);
  const planIncomeByYear=rows.map(r=>{const primaryIncome=targetSpouse?r.spouseAnnual:r.primaryAnnual,spouseIncome=targetSpouse?0:r.spouseAnnual;cum+=primaryIncome+spouseIncome;return {year:r.year,primaryAge:targetSpouse?r.ageSpouse:r.agePrimary,spouseAge:targetSpouse?0:r.ageSpouse??0,primaryIncome,spouseIncome,cumulative:round(cum)};});
  const cumulativeByYear=planIncomeByYear.filter(r=>r.year<=endYear);
  return {...a,planIncomeByYear,scenarioLabel:a.label,primaryClaimAge:targetSpouse?a.spouseClaimAge:a.primaryClaimAge,primaryFirstMonthAmount:round(first?(targetSpouse?first.spouseMonthly:first.primaryMonthly):0),primaryFirstMonthAge:first?(targetSpouse?first.ageSpouse:first.agePrimary):0,primaryFirstMonthYear:first?.year??0,spouseFirstMonthAmount:married?round(sf?.spouseMonthly??0):0,spouseFirstMonthAge:married?sf?.ageSpouse??0:0,spouseFirstMonthYear:married?sf?.year??0:0,spouseOnOwnBenefits:!!sf&&sf.spouseOwnMonthlyBeforeAdjust>0&&sf.spouseOwnMonthlyBeforeAdjust>=(widowed?a.survivorMonthlyFromPrimary:sf.spouseSpousalMonthly),adjustYear:adjust?.year??null,spouseAdjustMonthAmount:round(adjust?.spouseMonthly??0),spouseAdjustMonthAge:adjust?.ageSpouse??0,lifetimeTotalTo95:cumulativeByYear.at(-1)?.cumulative??0,cumulativeByYear,breakevenAgainst:[]};
 });
 // The C# API has a typo in its married target birth-date check ("marrried").
 // Use primary birth date for married comparisons, and the actual claimant for former-spouse cases.
 for(const a of metrics)for(const b of metrics){if(a===b)continue;const cross=a.cumulativeByYear.find((r,i)=>r.cumulative>(b.cumulativeByYear[i]?.cumulative??0));a.breakevenAgainst.push({otherScenarioLabel:b.label,year:cross?.year??null,ageAtBreakeven:cross?cross.year-(targetSpouse?s.year:p.year):null});}
 return {reference:g,startYear:start,scenarios:metrics,claimScenarios:all};
}
if(typeof self!=="undefined")self.onmessage=e=>{const {id,input,reference}=e.data||{};try{self.postMessage({id,ok:true,result:estimate(input,reference)});}catch(error){self.postMessage({id,ok:false,error:error.message});}};
