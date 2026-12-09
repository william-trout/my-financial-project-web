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
root.MFPScheduleCore=Object.freeze({frequencies,validDate,addDays,nextDate,occurrences,today,importMatches});
})(globalThis);