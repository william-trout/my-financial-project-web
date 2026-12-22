/* Normalize bank export files to the common import rows. */
(function(){
"use strict";
const core=globalThis.MFPEmpowerPreviewCore;
const clean=x=>String(x??"").trim();
function table(text){
 const rows=core.csv(text);if(rows.length<2)throw Error("CSV must contain headings and transaction rows.");
 const headers=rows.shift().map(clean);
 if(headers.some(h=>!h)||new Set(headers.map(core.norm)).size!==headers.length)throw Error("CSV headings must be nonblank and unique.");
 return {headers,rows};
}
function date(s,format){
 s=clean(s);if(format==="iso"&&!/^\d{4}-\d{1,2}-\d{1,2}$/.test(s))throw Error("Expected YYYY-MM-DD: "+s);
 if(format==="us"&&!/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(s))throw Error("Expected MM/DD/YYYY: "+s);
 if(format==="eu"){const m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);if(!m)throw Error("Expected DD/MM/YYYY: "+s);s=m[2]+"/"+m[1]+"/"+m[3];}
 return core.dateValue(s);
}
function validFormat(f){
 if(!f||typeof f.id!=="string"||!clean(f.name)||!f.columns||!["signed","reverse","separate"].includes(f.amountMode)||!["auto","iso","us","eu"].includes(f.dateFormat))throw Error("Invalid CSV format.");
 const c=f.columns;if(!c.date||!c.payee||(f.amountMode==="separate"?(!c.debit||!c.credit||c.debit===c.credit):!c.amount))throw Error("Map all required CSV columns.");
}
function custom(text,f,destination){
 validFormat(f);const {headers,rows}=table(text),c=f.columns;
 const required=[c.date,c.payee,c.category,c.externalId,c.notes,c.account,...(f.amountMode==="separate"?[c.debit,c.credit]:[c.amount])].filter(Boolean);
 for(const h of required)if(!headers.includes(h))throw Error("Missing mapped CSV column: "+h+". Edit the format.");
 if(!c.account&&!destination)throw Error("Choose a destination account.");
 const sourceType="csv:"+f.id;
 return rows.map((row,i)=>{try{
  if(row.length!==headers.length)throw Error("Wrong column count");
  const get=k=>clean(row[headers.indexOf(c[k])]);
  const bankAccount=c.account?get("account"):String(destination.id);
  if(!bankAccount)throw Error("Missing account");
  let cents;
  if(f.amountMode==="separate"){
   const debit=get("debit"),credit=get("credit");if(!debit&&!credit)throw Error("Missing debit and credit");
   cents=(credit?Math.abs(core.centsValue(credit)):0)-(debit?Math.abs(core.centsValue(debit)):0);
  }else cents=core.centsValue(get("amount"))*(f.amountMode==="reverse"?-1:1);
  return {id:String(i+1),date:date(get("date"),f.dateFormat),account:f.name+" ["+f.id+"] / "+(c.account?bankAccount:destination.name),description:get("payee"),category:get("category"),tags:"",notes:get("notes"),notesMapped:!!c.notes,externalId:get("externalId"),sourceType:c.account?sourceType+":"+bankAccount:sourceType,cents};
 }catch(e){throw Error("CSV data row "+(i+1)+": "+e.message);}});
}
function qfx(text){
 text=String(text);if(!/<OFX(?:\s|>)/i.test(text))throw Error("Not an OFX/QFX file.");
 const value=(s,k)=>clean(s.match(new RegExp("<"+k+">\\s*([^<\\r\\n]*)","i"))?.[1]).replace(/&amp;/gi,"&").replace(/&lt;/gi,"<").replace(/&gt;/gi,">").replace(/&quot;/gi,'"').replace(/&apos;/gi,"'");
 const rows=[];
 const blocks=[...text.matchAll(/<(STMTRS|CCSTMTRS)>([\s\S]*?)<\/\1>/gi)];
 if(!blocks.length)throw Error("No bank or credit card statements in file.");
 const institution=value(text,"FID")||value(text,"ORG")||"unknown";
 for(const [,kind,body] of blocks){
  const account=value(body,"ACCTID");if(!account)throw Error("OFX account identifier missing.");
  const bank=value(body,"BANKID"),sourceType="ofx:"+institution+":"+bank+":"+account;
  for(const m of body.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi)){
   const t=m[1],dt=value(t,"DTPOSTED"),match=dt.match(/^(\d{4})(\d{2})(\d{2})/);
   if(!match)throw Error("Invalid OFX posted date: "+dt);
   const description=value(t,"NAME")||value(t,"MEMO"),type=value(t,"TRNTYPE");
   rows.push({id:String(rows.length+1),date:core.dateValue(match.slice(1).join("-")),account:"QFX / "+institution+" / "+account,description,category:/^(XFER)$/i.test(type)?"Transfer":"",tags:"",notes:value(t,"MEMO"),notesMapped:/<MEMO(?:\s|>)/i.test(t),externalId:value(t,"FITID"),sourceType,cents:core.centsValue(value(t,"TRNAMT"))});
  }
 }
 if(!rows.length)throw Error("No OFX transactions found.");
 const mapped=rows.some(row=>row.notesMapped);for(const row of rows)row.notesMapped=mapped;
 return rows;
}
globalThis.MFPTransactionReaders=Object.freeze({table,validFormat,custom,qfx});
})();