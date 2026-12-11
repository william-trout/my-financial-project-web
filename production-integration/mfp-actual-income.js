/* Actual-income classification is a single historical calendar year, grouped by stable payee or payee-group IDs. */
function actualIncomePeriod(asOf,completedYear,enabled=true){
 if(!enabled)return null;
 const year=Number(asOf.slice(0,4)),completed=completedYear===year;
 return {year:completed?year:year-1,through:completed?asOf:`${year-1}-12-31`,completed:true};
}
function aggregateActualIncome(rows,period,types,saved={}){
 const groups=new Map();
 for(const r of rows){if(r.date<`${period.year}-01-01`||r.date>period.through)continue;
  const key=r.payeeKey||"payee:",g=groups.get(key)??{key,payee:r.displayPayee||r.payee||"Unidentified Payee",cents:0,count:0};
  g.cents+=Number(r.cents);g.count++;groups.set(key,g);
 }
 const incomeGroups=[...groups.values()].map(({cents,...g})=>({...g,amount:cents/100,type:types.includes(saved[g.key])?saved[g.key]:""})).sort((a,b)=>a.payee.localeCompare(b.payee)||a.key.localeCompare(b.key));
 const sums=new Map();let unclassified=0,ignored=0,unclassifiedCount=0;
 for(const g of incomeGroups){const cents=Math.round(g.amount*100);if(!g.type){unclassified+=cents;unclassifiedCount++;}else if(g.type==="Ignore")ignored+=cents;else sums.set(g.type,(sums.get(g.type)??0)+cents);}
 return {incomeGroups,classifiedIncome:Object.fromEntries([...sums].map(([k,v])=>[k,v/100])),unclassifiedIncome:unclassified/100,ignoredIncome:ignored/100,unclassifiedCount,incomeSources:incomeGroups.filter(g=>!g.type).map(({payee,amount})=>({payee,amount}))};
}
export {actualIncomePeriod,aggregateActualIncome};
