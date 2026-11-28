/* Shared transaction editor: used by account registers and the all-accounts Transactions page.
   Prototype only: edits live in memory until reload. No user records are uploaded. */
window.TransactionEditor=(()=>{
function attachAutocomplete(input,kind){
 const lookup=window.TransactionLookups;
 const wrap=input.parentElement;wrap.classList.add("autocomplete-field");
 input.setAttribute("autocomplete","off");input.setAttribute("role","combobox");input.setAttribute("aria-autocomplete","list");
 const list=document.createElement("div");list.className="autocomplete-results";list.setAttribute("role","listbox");list.hidden=true;wrap.append(list);
 let picked=kind==="category"?lookup.findCategory(input.value)?.name||"":input.value;
 function matches(){return kind==="payee"?lookup.payeeMatches(input.value):lookup.categoryMatches(input.value);}
 function choose(value){input.value=kind==="payee"?value:value.name;picked=input.value;list.hidden=true;input.setAttribute("aria-expanded","false");input.dispatchEvent(new Event("change",{bubbles:true}));}
 function update(){
   const results=matches().slice(0,30);list.replaceChildren();
   for(const item of results){const option=document.createElement("button");option.type="button";option.className="autocomplete-option";option.setAttribute("role","option");option.textContent=kind==="payee"?item:item.key;option.addEventListener("pointerdown",e=>e.preventDefault());option.onclick=()=>choose(item);list.append(option);}
   list.hidden=!results.length;input.setAttribute("aria-expanded",String(!list.hidden));
 }
 input.addEventListener("input",()=>{picked="";update();});
 input.addEventListener("focus",update);
 input.addEventListener("blur",()=>setTimeout(()=>{list.hidden=true;input.setAttribute("aria-expanded","false");},150));
 input.addEventListener("keydown",e=>{if(e.key==="Escape")list.hidden=true;if(e.key==="ArrowDown"&&!list.hidden){e.preventDefault();list.querySelector("button")?.focus();}});
 list.addEventListener("keydown",e=>{if(e.key==="Escape"){list.hidden=true;input.focus();}});
 return {valid:()=>kind!=="category"||!!lookup.findCategory(input.value),selected:()=>picked};
}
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
 const payeeAutocomplete=attachAutocomplete(payee,"payee");
 const typeWrap=document.createElement("label");typeWrap.textContent="Transaction type";
 const type=document.createElement("select");for(const [v,label] of [["regular","Income / Expense"],["transfer","Transfer between accounts"]]){const opt=document.createElement("option");opt.value=v;opt.textContent=label;type.append(opt);}
 type.value=transaction?.type==="transfer"?"transfer":"regular";typeWrap.append(type);form.append(typeWrap);
 const transferWrap=document.createElement("label");transferWrap.textContent="Transfer to account";
 const transferTo=document.createElement("select");for(const a of accounts){const opt=document.createElement("option");opt.value=a.name;opt.textContent=a.name;transferTo.append(opt);}
 transferTo.value=transaction?.transferTo||accounts.find(a=>a.name!==account.value)?.name||"";transferWrap.append(transferTo);form.append(transferWrap);
 const category=field("Category","text",transaction?.splits?"":transaction?.category||"",false);
 const categoryAutocomplete=attachAutocomplete(category,"category");
 const amount=field("Amount (negative for spending, positive for income)","number",transaction?.amount??"",true);
 const approvedWrap=document.createElement("label");approvedWrap.className="editor-check";
 const approved=document.createElement("input");approved.type="checkbox";approved.checked=transaction?.approved??true;
 approvedWrap.append(approved,document.createTextNode(" Approved"));form.append(approvedWrap);
 const autoTransferHint=document.createElement("p");autoTransferHint.className="note";form.append(autoTransferHint);
 function accountForPayee(value){return accounts.find(a=>a.name.toLocaleLowerCase()===value.trim().replace(/^transfer\s*:\s*/i,"").toLocaleLowerCase()&&a.name!==account.value);}
 function detectPayeeTransfer(){const match=accountForPayee(payee.value);if(match&&type.value!=="transfer"&&!splitCheck.checked){type.value="transfer";transferTo.value=match.name;updateRequirements();}autoTransferHint.textContent=match?"Payee matches account: "+match.name+" (transfer suggested).":"";}
 const splitToggle=document.createElement("label");splitToggle.className="editor-check";
 const splitCheck=document.createElement("input");splitCheck.type="checkbox";splitCheck.checked=!!transaction?.splits;
 splitToggle.append(splitCheck,document.createTextNode(" Split across categories"));form.append(splitToggle);
 const splitArea=document.createElement("div");splitArea.className="editor-splits";form.append(splitArea);
 function splitLine(cat="",amt="",kind="regular",destination=""){
   const line=document.createElement("div");line.className="editor-split-line";
   const mode=document.createElement("select");mode.setAttribute("aria-label","Split allocation type");
   for(const [v,label] of [["regular","Income / Expense"],["transfer","Transfer"]]){const o=document.createElement("option");o.value=v;o.textContent=label;mode.append(o);}
   mode.value=kind;
   const categoryInput=document.createElement("input");categoryInput.placeholder="Category";categoryInput.setAttribute("aria-label","Split category");categoryInput.value=cat;
   const destinationInput=document.createElement("select");destinationInput.setAttribute("aria-label","Split destination account");
   for(const acct of accounts){const o=document.createElement("option");o.value=acct.name;o.textContent=acct.name;destinationInput.append(o);}
   destinationInput.value=destination||accounts.find(acct=>acct.name!==account.value)?.name||"";
   const amountInput=document.createElement("input");amountInput.type="number";amountInput.step="0.01";amountInput.inputMode="decimal";amountInput.placeholder="Amount";amountInput.setAttribute("aria-label","Split amount");amountInput.value=amt;
   const remove=document.createElement("button");remove.type="button";remove.textContent="×";remove.setAttribute("aria-label","Remove split");remove.onclick=()=>{line.remove();showCategoryWarning();};
   line.append(mode,categoryInput,destinationInput,amountInput,remove);splitArea.insertBefore(line,addSplit);
   attachAutocomplete(categoryInput,"category");
   function refresh(){categoryInput.parentElement.hidden=mode.value==="transfer";destinationInput.hidden=mode.value!=="transfer";if(form.querySelector(".category-warning"))showCategoryWarning();}
   mode.onchange=refresh;refresh();return line;
 }
 const addSplit=document.createElement("button");addSplit.type="button";addSplit.textContent="+ Add split";addSplit.className="editor-secondary";splitArea.append(addSplit);
 addSplit.onclick=()=>splitLine();
 for(const s of transaction?.splits||[])splitLine(s.category||"",s.amount,s.type==="transfer"||s.transferTo?"transfer":"regular",s.transferTo||"");
 function toggleSplits(){splitArea.hidden=!splitCheck.checked;category.parentElement.hidden=splitCheck.checked;if(splitCheck.checked&&!splitArea.querySelector(".editor-split-line")){splitLine();splitLine();}}
 function updateRequirements(){
 const transfer=type.value==="transfer";const budget=accounts.find(a=>a.name===account.value)?.onBudget===true;
 transferWrap.hidden=!transfer;
 if(transfer)splitCheck.checked=false;
 category.parentElement.hidden=transfer||!budget||splitCheck.checked;
 splitToggle.hidden=transfer;
 splitArea.hidden=transfer||!splitCheck.checked;
 category.required=false;
 }
 splitCheck.onchange=updateRequirements;account.onchange=()=>{updateRequirements();detectPayeeTransfer();};type.onchange=updateRequirements;payee.addEventListener("change",detectPayeeTransfer);payee.addEventListener("blur",detectPayeeTransfer);updateRequirements();
 const error=document.createElement("p");error.className="editor-error";error.setAttribute("role","alert");form.append(error);
 const warning=document.createElement("p");warning.className="category-warning";warning.setAttribute("role","status");form.append(warning);
 function showCategoryWarning(){
   const budget=accounts.find(a=>a.name===account.value)?.onBudget;
   if(!budget||type.value==="transfer"){warning.textContent="";category.removeAttribute("aria-invalid");return;}
   const splits=splitCheck.checked?[...splitArea.querySelectorAll(".editor-split-line")].map(line=>({type:line.querySelector("select").value,category:line.querySelector('input[aria-label="Split category"]').value,transferTo:line.querySelector("select[aria-label='Split destination account']").value})) : null;
   const problem=window.TransactionLookups.categoryProblem({account:account.value,type:type.value,category:category.value,splits},accounts);
   warning.textContent=problem?"⚠ "+problem+" — you can save and fix it later.":"";
   category.setAttribute("aria-invalid",String(!!problem&&!splits));
 }
 category.addEventListener("input",showCategoryWarning);category.addEventListener("change",showCategoryWarning);
 splitArea.addEventListener("input",showCategoryWarning);splitArea.addEventListener("change",showCategoryWarning);
 account.addEventListener("change",showCategoryWarning);
 type.addEventListener("change",showCategoryWarning);
 splitCheck.addEventListener("change",showCategoryWarning);
 showCategoryWarning();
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
   if(type.value!=="transfer"&&splitCheck.checked){
     const lines=[...splitArea.querySelectorAll(".editor-split-line")];
     if(!lines.length){error.textContent="Add at least one split.";return;}
     const splits=[];let sum=0;
     for(const line of lines){const c=line.querySelector('input[aria-label="Split category"]');const a=line.querySelector('input[aria-label="Split amount"]');const kind=line.querySelector('select[aria-label="Split allocation type"]').value;const dest=line.querySelector('select[aria-label="Split destination account"]').value;const value=Math.round(Number(a.value)*100);
       if(a.value===""||!Number.isFinite(value)){error.textContent="Every split needs a valid amount.";a.focus();return;}
       if(kind==="transfer"){if(dest===account.value){error.textContent="A split transfer must go to a different account.";return;}splits.push({type:"transfer",transferTo:dest,amount:value/100});}
       else splits.push({category:accounts.find(acct=>acct.name===account.value)?.onBudget?c.value.trim():"",amount:value/100});
       sum+=value;
     }
     if(sum!==cents){error.textContent="Split amounts must add up to "+(cents/100).toFixed(2)+".";return;}
     next.category="Split";next.splits=splits;
    }else if(type.value==="transfer"){
     if(transferTo.value===account.value){error.textContent="Choose a different destination account for the transfer.";transferTo.focus();return;}
     next.type="transfer";next.transferTo=transferTo.value;next.category="";
   }else if(!accounts.find(a=>a.name===next.account)?.onBudget){next.category="";delete next.splits;}
   
   window.TransactionLookups.addPayee(next.payee);
   onSave(next,transaction);close();
 };
 overlay.append(dialog);document.body.append(overlay);document.addEventListener("keydown",onKey);
 payee.focus();
}
return {open};
})();
