/* Shared transaction editor: used by account registers and the all-accounts Transactions page.
   Prototype only: edits live in memory until reload. No user records are uploaded. */
window.TransactionEditor=(()=>{
function open({transaction=null,accounts,transactions,defaultAccount,onSave,onCancel}){
 const existing=document.getElementById("transaction-editor-overlay");if(existing)existing.remove();
 const overlay=document.createElement("div");overlay.className="editor-overlay";overlay.id="transaction-editor-overlay";
 const dialog=document.createElement("section");dialog.className="editor-dialog";dialog.setAttribute("role","dialog");dialog.setAttribute("aria-modal","true");dialog.setAttribute("aria-label",transaction?"Edit transaction":"Add transaction");
 const title=document.createElement("h3");title.textContent=transaction?"Edit Transaction":"Add Transaction";dialog.append(title);
 const form=document.createElement("form");form.className="transaction-form";dialog.append(form);
 function field(label,type,value,required=false){
   const wrap=document.createElement("label");wrap.textContent=label;
   const input=document.createElement("input");input.type=type;input.value=value??"";input.required=required;
   if(type==="number"){input.step="0.01";input.inputMode="decimal";}
   wrap.append(input);form.append(wrap);return input;
 }
 const accountWrap=document.createElement("label");accountWrap.textContent="Account";
 const account=document.createElement("select");account.required=true;
 for(const a of accounts){const opt=document.createElement("option");opt.value=a.name;opt.textContent=a.name;account.append(opt);}
 account.value=transaction?.account||defaultAccount||accounts[0]?.name||"";accountWrap.append(account);form.append(accountWrap);
 const date=field("Date","date",transaction?.date||new Date().toLocaleDateString("en-CA"),true);
 const payee=field("Payee","text",transaction?.payee||"",true);
 const category=field("Category","text",transaction?.splits?"":transaction?.category||"",false);
 const amount=field("Amount (negative for spending, positive for income)","number",transaction?.amount??"",true);
 const approvedWrap=document.createElement("label");approvedWrap.className="editor-check";
 const approved=document.createElement("input");approved.type="checkbox";approved.checked=transaction?.approved??true;
 approvedWrap.append(approved,document.createTextNode(" Approved"));form.append(approvedWrap);
 const splitToggle=document.createElement("label");splitToggle.className="editor-check";
 const splitCheck=document.createElement("input");splitCheck.type="checkbox";splitCheck.checked=!!transaction?.splits;
 splitToggle.append(splitCheck,document.createTextNode(" Split across categories"));form.append(splitToggle);
 const splitArea=document.createElement("div");splitArea.className="editor-splits";form.append(splitArea);
 function splitLine(cat="",amt=""){
   const line=document.createElement("div");line.className="editor-split-line";
   const c=document.createElement("input");c.placeholder="Category";c.setAttribute("aria-label","Split category");c.value=cat;
   const a=document.createElement("input");a.type="number";a.step="0.01";a.inputMode="decimal";a.placeholder="Amount";a.setAttribute("aria-label","Split amount");a.value=amt;
   const remove=document.createElement("button");remove.type="button";remove.textContent="×";remove.setAttribute("aria-label","Remove split");remove.onclick=()=>line.remove();
   line.append(c,a,remove);splitArea.insertBefore(line,addSplit);return line;
 }
 const addSplit=document.createElement("button");addSplit.type="button";addSplit.textContent="+ Add split";addSplit.className="editor-secondary";splitArea.append(addSplit);
 addSplit.onclick=()=>splitLine();
 for(const s of transaction?.splits||[])splitLine(s.category,s.amount);
 function toggleSplits(){splitArea.hidden=!splitCheck.checked;category.parentElement.hidden=splitCheck.checked;if(splitCheck.checked&&!splitArea.querySelector(".editor-split-line")){splitLine();splitLine();}}
 splitCheck.onchange=toggleSplits;toggleSplits();
 const error=document.createElement("p");error.className="editor-error";error.setAttribute("role","alert");form.append(error);
 const actions=document.createElement("div");actions.className="editor-actions";
 const cancel=document.createElement("button");cancel.type="button";cancel.textContent="Cancel";cancel.className="editor-secondary";
 const save=document.createElement("button");save.type="submit";save.textContent="Save Transaction";save.className="editor-primary";
 actions.append(cancel,save);form.append(actions);
 function close(){overlay.remove();document.removeEventListener("keydown",onKey);}
 function onKey(e){if(e.key==="Escape"){close();onCancel?.();}}
 cancel.onclick=()=>{close();onCancel?.();};
 form.onsubmit=e=>{
   e.preventDefault();error.textContent="";
   const cents=Math.round(Number(amount.value)*100);
   if(!Number.isFinite(cents)||!amount.value){error.textContent="Enter a valid amount.";return;}
   const next={id:transaction?.id||"demo-new-"+Date.now()+"-"+Math.random().toString(36).slice(2),account:account.value,date:date.value,payee:payee.value.trim(),category:category.value.trim(),amount:cents/100,approved:approved.checked};
   if(!next.payee||!next.date||!next.account){error.textContent="Account, date and payee are required.";return;}
   if(splitCheck.checked){
     const lines=[...splitArea.querySelectorAll(".editor-split-line")];
     if(!lines.length){error.textContent="Add at least one split.";return;}
     const splits=[];let sum=0;
     for(const line of lines){const [c,a]=line.querySelectorAll("input");const value=Math.round(Number(a.value)*100);
       if(!c.value.trim()||a.value===""||!Number.isFinite(value)){error.textContent="Every split needs a category and amount.";return;}
       splits.push({category:c.value.trim(),amount:value/100});sum+=value;
     }
     if(sum!==cents){error.textContent="Split amounts must add up to "+(cents/100).toFixed(2)+".";return;}
     next.category="Split";next.splits=splits;
   }else if(!next.category){error.textContent="Enter a category or enable splits.";return;}
   onSave(next,transaction);close();
 };
 overlay.append(dialog);document.body.append(overlay);document.addEventListener("keydown",onKey);
 payee.focus();
}
return {open};
})();
