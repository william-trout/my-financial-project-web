/* YNAB4 frequency names; calendar-based scheduling, never automatic posting. */
(function(root){
"use strict";
const frequencies={Once:"One time",Daily:"Daily",Weekly:"Weekly",EveryOtherWeek:"Every two weeks",Every4Weeks:"Every four weeks",TwiceAMonth:"Twice monthly",Monthly:"Monthly",EveryOtherMonth:"Every two months",Every3Months:"Quarterly",TwiceAYear:"Semiannually",Yearly:"Annually",Custom:"Custom interval"};
const validDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
const fmt=d=>d.toISOString().slice(0,10);
const addDays=(s,n)=>{const d=new Date(s+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+n);return fmt(d);};
const monthDay=(y,m,day)=>{const d=new Date(Date.UTC(y,m,1));d.setUTCDate(Math.min(day,new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()));return fmt(d);};
function nextDate(s,r){if(!validDate(s))throw Error("Invalid recurrence date.");const d=new Date(s+"T00:00:00Z"),y=d.getUTCFullYear(),m=d.getUTCMonth(),anchor=Number(r.anchor_day)||d.getUTCDate(),f=r.frequency;if(f==="Once")return null;
 if(f==="TwiceAMonth"){for(const [yy,mm] of [[y,m],[y,m+1]])for(const day of [Number(r.twice_a_month_start_day)||1,Number(r.second_day)||15]){const v=monthDay(yy,mm,day);if(v>s)return v;}throw Error("Invalid twice-monthly schedule.");}
 const days={Daily:1,Weekly:7,EveryOtherWeek:14,Every4Weeks:28},months={Monthly:1,EveryOtherMonth:2,Every3Months:3,TwiceAYear:6,Yearly:12};if(days[f])return addDays(s,days[f]);if(months[f])return monthDay(y,m+months[f],anchor);
 if(f==="Custom"){const n=Number(r.interval_count),u=r.interval_unit;if(!Number.isInteger(n)||n<1||n>1200)throw Error("Invalid custom interval.");if(u==="days")return addDays(s,n);if(u==="weeks")return addDays(s,n*7);if(u==="months"||u==="years")return monthDay(y,m+n*(u==="years"?12:1),anchor);}throw Error("Invalid recurrence frequency.");}
function occurrences(row,to,max=10000){if(!validDate(to)||row.paused||row.deleted||!row.txn_date)return [];const out=[];let date=row.txn_date,regular=row.regular_date||date,remaining=row.remaining;for(let i=0;i<max&&date&&date<=to&&(remaining==null||remaining>0)&&(!row.end_date||date<=row.end_date);i++){out.push(date);if(remaining!=null)remaining--;regular=nextDate(regular,row);while(regular&&regular<=date)regular=nextDate(regular,row);date=regular;}return out;}
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
function importMatches(row,schedules,payees=[],groups=[]){
 if(row.status&&row.status!=="Ready"||!validDate(row.date)||!Number.isSafeInteger(row.cents))return [];
 const norm=v=>String(v||"").trim().toLowerCase(),name=norm(row.mfpPayee),groupNames=new Map(groups.map(g=>[String(g.id),norm(g.name)]));
 const groupFor=n=>{const ids=new Set(payees.filter(p=>norm(p.name)===n&&p.groupId).map(p=>String(p.groupId)));for(const [id,label] of groupNames)if(label===n)ids.add(id);return ids.size===1?[...ids][0]:null;};
 const group=groupFor(name);
 return schedules.filter(r=>!r.paused&&!r.deleted&&r.match_enabled&&String(r.account_id)===String(row.accountId)&&r.txn_date>=addDays(row.date,-7)&&r.txn_date<=addDays(row.date,7)&&Math.sign(r.amount_milliunits)===Math.sign(row.cents)&&(!r.target_account_id?!row.transferTargetId:!!row.transferTargetId&&String(r.target_account_id)===String(row.transferTargetId))&&(r.target_account_id||norm(r.template.payee)===name&&!!name||group&&groupFor(norm(r.template.payee))===group)&&(r.estimate||Math.round(Number(r.amount_milliunits)*100)===row.cents)).map(r=>({id:r.entity_id,date:r.txn_date,payee:r.template.payee||r.template.transferTo,amount:Number(r.amount_milliunits)}));
}
const projectedTypes=Object.freeze(["Social Security","W2 Wages","Self-Employment","Pension","Interest","Dividends","Capital Gains","Other Taxable","Non-Taxable"]);
function projectedIncome(rows,accounts,from,to,{budget=false}={}){
 if(!validDate(from)||!validDate(to)||from>to)return [];
 const out=[],byId=new Map(accounts.map(a=>[String(a.id),a])),incomeIds=["Category/__ImmediateIncome__","Category/__DeferredIncome__"];
 for(const r of rows){
  if(r.paused||r.deleted||r.include_forecast===0||r.include_forecast===false)continue;
  const a=byId.get(String(r.account_id));if(!a)continue;
  const p=typeof r.payload_json==="string"?JSON.parse(r.payload_json):r.payload_json||{},lines=p.splits?.length?p.splits:[{categoryId:r.category_id,targetId:r.target_account_id,amount:r.amount_milliunits,incomeType:p.incomeType}];
  const eligible=[];
  for(const l of lines){
   if(!incomeIds.includes(l.categoryId))continue;
   let cents=Math.round(Number(l.amount)*100);const target=l.targetId?byId.get(String(l.targetId)):null;
   if(l.targetId){if(!budget||!target||!!a.onBudget===!!target.onBudget)continue;if(!a.onBudget)cents=-cents;}
   else if(!a.onBudget)continue;
   if(!Number.isSafeInteger(cents)||cents<=0||(!budget&&!projectedTypes.includes(l.incomeType)))continue;
   eligible.push({cents,incomeType:l.incomeType||"",deferred:l.categoryId===incomeIds[1],payee:p.payee||p.transferTo||a.name||"Scheduled income",account:!a.onBudget&&target?target.name:a.name});
  }
  if(!eligible.length)continue;
  for(const date of occurrences(r,to,100001)){
   if(date<from)continue;
   for(const l of eligible){const month=budget&&l.deferred?monthDay(Number(date.slice(0,4)),Number(date.slice(5,7)),1).slice(0,7):date.slice(0,7);out.push({...l,date,month});}
  }
 }
 return out;
}
// Estimate total net worth, not on-budget cash. All amounts are integer cents.
function netWorthForecast({asOf,opening,budgets,postings,booked,rows,accounts}){
 if(!validDate(asOf))throw Error("Invalid projection date.");
 const first=asOf.slice(0,7),budgetMonths=new Map(),byId=new Map(accounts.map(a=>[String(a.id),a]));
 for(const b of budgets){if(!(Number(b.cents)>0))continue;const m=String(b.month).slice(0,7);if(!budgetMonths.has(m))budgetMonths.set(m,new Map());const cats=budgetMonths.get(m),id=String(b.categoryId);cats.set(id,(cats.get(id)||0)+Number(b.cents));}
 const nextMonth=m=>monthDay(Number(m.slice(0,4)),Number(m.slice(5,7)),1).slice(0,7);
 const endMonth=m=>addDays(nextMonth(m)+"-01",-1);
 const months=[];let m=asOf===endMonth(first)?nextMonth(first):first;
 // A blank budget month is not a zero-expense month. Never project across a gap.
 while(budgetMonths.has(m)&&months.length<12000){months.push(m);m=nextMonth(m);}
 if(!months.length)return {asOf,opening,months:[],stoppedAt:m};
 const end=endMonth(months.at(-1)),posted=new Map(),ledger=new Map(),scheduled=new Map(),transfers=new Map();
 const key=(month,category)=>JSON.stringify([month,String(category)]);
 for(const p of postings){const k=key(String(p.month).slice(0,7),p.categoryId);posted.set(k,(posted.get(k)||0)-Number(p.cents||0));}
 for(const p of booked){const month=String(p.month).slice(0,7);ledger.set(month,(ledger.get(month)||0)+Number(p.cents||0));}
 const incomeIds=new Set(["Category/__ImmediateIncome__","Category/__DeferredIncome__"]);
 for(const r of rows){
  if(r.paused||r.deleted||r.include_forecast===0||r.include_forecast===false)continue;
  const account=byId.get(String(r.account_id));if(!account||account.closed)continue;
  const p=typeof r.payload_json==="string"?JSON.parse(r.payload_json):r.payload_json||{};
  const lines=p.splits?.length?p.splits:[{categoryId:r.category_id,targetId:r.target_account_id,amount:r.amount_milliunits}];
  for(const date of occurrences(r,end,100001)){
   if(date<=asOf)continue;const month=date.slice(0,7);if(!budgetMonths.has(month))continue;
   for(const l of lines){
    const cents=Math.round(Number(l.amount)*100);if(!Number.isSafeInteger(cents))continue;
    if(l.targetId){
     // Both accounts belong to this net worth. A categorized budget-to-tracking
     // transfer can consume an expense budget but cannot reduce net worth.
     const target=byId.get(String(l.targetId));if(!target||target.closed||!!target.onBudget===!!account.onBudget)continue;
     const budgetCents=account.onBudget?cents:-cents;
     if(budgetCents<0&&l.categoryId&&!incomeIds.has(l.categoryId)){const k=key(month,l.categoryId);transfers.set(k,(transfers.get(k)||0)-budgetCents);}
     continue;
    }
    if(cents>0&&incomeIds.has(l.categoryId))scheduled.set(month,(scheduled.get(month)||0)+cents);
   }
  }
 }
 let balance=opening;const result=[];
 for(const month of months){
  let budget=0,remaining=0;for(const [id,cents] of budgetMonths.get(month)){budget+=cents;const k=key(month,id),spent=Math.max(0,posted.get(k)||0),transfer=transfers.get(k)||0;remaining+=Math.max(0,cents-spent-transfer);}
  const income=scheduled.get(month)||0,bookedNet=ledger.get(month)||0,change=income+bookedNet-remaining;balance+=change;
  result.push({month,through:endMonth(month),budget,remaining,income,bookedNet,change,balance});
 }
 return {asOf,opening,months:result,stoppedAt:m};
}
root.MFPScheduleCore=Object.freeze({frequencies,validDate,addDays,nextDate,occurrences,today,importMatches,projectedTypes,projectedIncome,netWorthForecast});
})(globalThis);