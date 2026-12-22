/* Actual-income classification is a single historical calendar year, grouped by stable payee or payee-group IDs. */
function actualIncomePeriod(asOf,completedYear,enabled=true){
 if(!enabled)return null;
 const year=Number(asOf.slice(0,4)),completed=completedYear===year;
 return {year:completed?year:year-1,through:completed?asOf:`${year-1}-12-31`,completed:true};
}
function aggregateActualIncome(rows,period,types,saved={}){
 const groups=new Map(),direct=new Map();let directIgnored=0;
 for(const r of rows){if(r.date<`${period.year}-01-01`||r.date>period.through)continue;
  if(types.includes(r.incomeType)){const cents=Number(r.cents);if(r.incomeType==="Ignore")directIgnored+=cents;else direct.set(r.incomeType,(direct.get(r.incomeType)??0)+cents);continue;}
  const key=r.payeeKey||"payee:",g=groups.get(key)??{key,payee:r.displayPayee||r.payee||"Unidentified Payee",cents:0,count:0};
  g.cents+=Number(r.cents);g.count++;groups.set(key,g);
 }
 const incomeGroups=[...groups.values()].map(({cents,...g})=>({...g,amount:cents/100,type:types.includes(saved[g.key])?saved[g.key]:""})).sort((a,b)=>a.payee.localeCompare(b.payee)||a.key.localeCompare(b.key));
 const sums=new Map(direct);let unclassified=0,ignored=directIgnored,unclassifiedCount=0;
 for(const g of incomeGroups){const cents=Math.round(g.amount*100);if(!g.type){unclassified+=cents;unclassifiedCount++;}else if(g.type==="Ignore")ignored+=cents;else sums.set(g.type,(sums.get(g.type)??0)+cents);}
 return {incomeGroups,classifiedIncome:Object.fromEntries([...sums].map(([k,v])=>[k,v/100])),unclassifiedIncome:unclassified/100,ignoredIncome:ignored/100,unclassifiedCount,incomeSources:incomeGroups.filter(g=>!g.type).map(({payee,amount})=>({payee,amount}))};
}
// All amounts in postings are integer cents; each transfer is supplied from its
// outgoing side only. Never count the matching budget receipt as new income.
function retirementActuals(accounts,transfers,categoryLines){
 const byId=new Map(accounts.map(a=>[String(a.id),a])),byAccount={},receipts=new Set(),receiptPostings=[],contributionPostings=[],totals={livingWithdrawals:0,traditionalCash:0,rothCash:0,taxableCash:0,traditionalWithholding:0,rothWithholding:0,traditionalIraContribution:0,traditional401kContribution:0,rothIraContribution:0,roth401kContribution:0,employerMatch:0,qcd:0,rothConversion:0,taxesPaid:0};
 const entry=a=>byAccount[String(a.id)]??=( {accountId:String(a.id),name:a.name,owner:a.owner??"Self",type:a.type,cls:a.cls,livingWithdrawals:0,withholding:0,contribution:0,employerMatch:0,qcd:0,conversion:0});
 const recordReceipt=r=>{if(r.receiptId){receipts.add(String(r.receiptId));receiptPostings.push({id:String(r.receiptId),categoryId:r.receiptCategoryId,cents:Number(r.cents)});}};
 for(const r of transfers){const src=byId.get(String(r.sourceId)),dest=byId.get(String(r.targetId)),v=Number(r.cents);if(!src||!dest||v<=0)continue;
  if(src.cls==="Traditional"&&dest.cls==="Roth"&&(src.owner??"Self")===(dest.owner??"Self")){totals.rothConversion+=v;entry(src).conversion+=v;recordReceipt(r);}
  else if(src.onBudget&&!dest.onBudget&&["Traditional","Roth"].includes(dest.cls)&&["IRA","Employer Plan"].includes(dest.type)){const key=dest.cls==="Traditional"?(dest.type==="IRA"?"traditionalIraContribution":"traditional401kContribution"):(dest.type==="IRA"?"rothIraContribution":"roth401kContribution");totals[key]+=v;entry(dest).contribution+=v;recordReceipt(r);contributionPostings.push({id:String(r.sourceTransactionId??""),categoryId:r.sourceCategoryId,cents:-v});}
  else if(!src.onBudget&&dest.onBudget&&["Traditional","Roth","Taxable"].includes(src.cls)){
   totals.livingWithdrawals+=v;totals[src.cls==="Traditional"?"traditionalCash":src.cls==="Roth"?"rothCash":"taxableCash"]+=v;entry(src).livingWithdrawals+=v;recordReceipt(r);
  }
 }
 for(const r of categoryLines){const src=byId.get(String(r.accountId)),v=-Number(r.cents);if(!src||!v)continue;
  if(r.classification==="Income Taxes"){totals.taxesPaid+=v;if(src.cls==="Traditional"||src.cls==="Roth"){entry(src).withholding+=v;totals[src.cls==="Traditional"?"traditionalWithholding":"rothWithholding"]+=v;}}
  if(r.classification==="Employer Matching Contribution"&&src.cls==="Traditional"&&src.type==="Employer Plan"){totals.employerMatch-=v;entry(src).employerMatch-=v;}
  if(r.classification==="Donations"&&src.cls==="Traditional"&&src.type==="IRA"){entry(src).qcd+=v;totals.qcd+=v;}
 }
 const dollars=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,typeof v==="number"?v/100:v]));
 return {...dollars(totals),traditionalContribution:(totals.traditionalIraContribution+totals.traditional401kContribution)/100,rothContribution:(totals.rothIraContribution+totals.roth401kContribution)/100,traditionalDistribution:(totals.traditionalCash+totals.traditionalWithholding)/100,byAccount:Object.values(byAccount).map(dollars),receiptIds:[...receipts],receiptPostings,contributionPostings};
}
// Legacy net receipts and gross split postings share one cash/tax reconciliation.
function actualSocialSecurity(recorded,grossOverride,explicitPremiums=0){
 const cents=n=>Math.round(Number(n??0)*100),posted=cents(recorded),deductions=cents(explicitPremiums),gross=grossOverride==null?posted:cents(grossOverride),net=posted-deductions;
 if(![posted,deductions,gross,net].every(Number.isFinite)||gross<net||net<0||deductions<0)throw Error("Review recorded Social Security, Medicare Withholding, and gross Social Security override for the selected year.");
 return {gross:gross/100,net:net/100,medicare:(gross-net)/100,recorded:posted/100,explicitPremiums:deductions/100,grossOverride:grossOverride!=null};
}
function remainingBudgetExpenses(budgetRows,postedRows,classes,openMonth,currentQcdCents=0){
 const posted=new Map();for(const r of postedRows){const id=String(r.categoryId);posted.set(id,(posted.get(id)||0)-Number(r.cents));}
 const out={Living:0,Medical:0,Donations:0},currentDonations={value:0};
 for(const r of budgetRows){const id=String(r.categoryId),k=classes.get(id);if(!Object.hasOwn(out,k))continue;const budget=Number(r.cents);const v=r.month===openMonth?Math.max(0,budget-(posted.get(id)||0)):budget;if(k==="Donations"&&r.month===openMonth)currentDonations.value+=v;else out[k]+=v;}
 out.Donations+=Math.max(0,currentDonations.value-currentQcdCents);
 return Object.fromEntries(Object.entries(out).map(([k,v])=>[k,v/100]));
}
function remainingIncomeForecast(actual,closed,plannedMonths,scheduledTypes=new Set()){
 const round=n=>Math.round(n*100)/100,c=actual.classifiedIncome??{},prior=closed?.classifiedIncome??{},ss=actual.socialSecurity;
 if(!ss)throw Error(actual.socialSecurityError??"Review recorded Social Security.");
 const extra={},openMonth=actual.through.slice(0,7);
 for(const [month,values] of Object.entries(plannedMonths))for(const [type,amount] of Object.entries(values)){
  const posted=month===openMonth?Math.max(0,Number(c[type]??0)-Number(prior[type]??0)):0;
  const remaining=scheduledTypes.has(type)?amount:type==="Social Security"&&posted>0?0:Math.max(0,amount-posted);
  extra[type]=round((extra[type]??0)+remaining);
 }
 const additionalGross=extra["Social Security"]??0,premiumRate=ss.gross>0?ss.medicare/ss.gross:0,additionalPremium=round(additionalGross*premiumRate),gross=round(ss.gross+additionalGross),net=round(ss.net+additionalGross-additionalPremium);
 const classifiedIncome={...c};for(const [k,v] of Object.entries(extra))classifiedIncome[k]=round((classifiedIncome[k]??0)+v);
 return {extra,classifiedIncome,socialSecurity:{...ss,gross,net,medicare:round(gross-net)},taxOverrides:{...actual.taxOverrides,grossSocialSecurity:gross}};
}
export {actualIncomePeriod,aggregateActualIncome,retirementActuals,actualSocialSecurity,remainingBudgetExpenses,remainingIncomeForecast};
