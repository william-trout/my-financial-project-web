function matchesBankStatus(t,status){const reconciled=t.reconciled===true||t.reconciliation_id!=null;const cleared=t.cleared===true||reconciled;return status==="cleared-or-reconciled"?cleared:status==="uncleared"?!cleared:status==="cleared"?cleared&&!reconciled:status==="reconciled"?reconciled:false;}
function statusFilterLabel(status){return ({"unapproved":"Needs approval","invalid":"Invalid category","cleared-or-reconciled":"Cleared or reconciled","uncleared":"Uncleared","cleared":"Cleared","reconciled":"Reconciled"})[status]||status;}

const accountOrderKey="mfp-account-display-order-v1";
function orderedAccounts(onBudget){let order=[];try{order=JSON.parse(localStorage.getItem(accountOrderKey)||"[]");}catch(e){}return sampleAccounts.filter(a=>a.onBudget===onBudget).sort((a,b)=>{const x=order.indexOf(a.name),y=order.indexOf(b.name);return (x<0?1e6:x)-(y<0?1e6:y);});}
function accountsInDisplayOrder(){return [...orderedAccounts(true),...orderedAccounts(false)];}
function saveAccountOrder(names){let order=[];try{order=JSON.parse(localStorage.getItem(accountOrderKey)||"[]");}catch(e){}localStorage.setItem(accountOrderKey,JSON.stringify([...order.filter(n=>!names.includes(n)),...names]));}
let liveGrids=[];
function destroyGrids(){for(const g of liveGrids)g.destroy();liveGrids=[];}
function gridButton(title,fn){const b=document.createElement("button");b.type="button";b.textContent=title;if(title==="Columns"||title==="Edit"){b.classList.add("grid-icon-button");b.title=title;b.setAttribute("aria-label",title);b.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(title==="Columns"?'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>':'<path d="M12 20H4v-8M15 5l4 4M8 16l1-4L19 2l4 4-10 10-5 1z"/>')+'</svg>';}b.onclick=fn;return b;}
function makeGrid(parent,key,data,columns,sorter,searchButton,sortSelect){
 const toolbar=addText(parent,"div","grid-toolbar","");if(searchButton){toolbar.classList.add("transaction-grid-toolbar");toolbar.append(searchButton);if(sortSelect)toolbar.append(sortSelect);for(const bottom of [false,true]){const jump=document.createElement("button");jump.type="button";jump.className="grid-jump-button";jump.title=bottom?"Jump to bottom":"Jump to top";jump.setAttribute("aria-label",jump.title);jump.innerHTML='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+(bottom?'<path d="M12 3v13m-5-5 5 5 5-5M5 21h14"/>':'<path d="M12 21V8m-5 5 5-5 5 5M5 3h14"/>')+'</svg>';jump.onclick=()=>{if(!api)return;const count=api.getDisplayedRowCount();if(count)api.ensureIndexVisible(bottom?count-1:0,bottom?"bottom":"top");};toolbar.append(jump);}const searchPanel=parent.closest("#accountContent")?.querySelector(".register-filter-panel");if(searchPanel)toolbar.after(searchPanel);}
 if(key==="accounts"){const heading=parent.querySelector("h3");if(heading){const header=document.createElement("div");header.className="account-grid-header";heading.before(header);header.append(heading,toolbar);}}
 const dialog=document.createElement("dialog");dialog.className="grid-columns-dialog";parent.append(dialog);
 const storageKey="financial-ag-grid-v3-"+key+(key==="accounts"?"":"-compact");let saved=null;try{saved=JSON.parse(localStorage.getItem(storageKey)||"null");}catch(e){}
 let ready=false,resetting=false;

 const host=addText(parent,"div","financial-grid ag-theme-quartz","");
 host.style.height=key==="accounts"?Math.min(340,85+data.length*45)+"px":"55vh";
 let api=null,cancelled=false;
 liveGrids.push({destroy:()=>{cancelled=true;if(api)api.destroy();dialog.remove();}});
 requestAnimationFrame(()=>{
 if(cancelled||!host.isConnected)return;
 try{
 if(!window.agGrid||typeof window.agGrid.createGrid!=="function")throw new Error("AG Grid library did not load");
 const defs=columns.filter(c=>!c.locked||key==="accounts"||c.field==="selected"||c.field==="edit").map(c=>({field:c.field,headerName:c.locked?"":c.title,flex:key!=="accounts"&&!c.locked?1:undefined,width:c.width,minWidth:c.locked?c.width:40,cellStyle:{textAlign:c.hozAlign==="right"?"right":"left"},headerClass:c.hozAlign==="right"?"financial-right-header":"financial-left-header",maxWidth:c.locked?c.width:undefined,resizable:false,sortable:key!=="accounts"&&!c.locked,lockPosition:c.locked?"left":undefined,suppressMovable:!!c.locked,lockVisible:!!c.locked,suppressSizeToFit:!!c.locked,suppressAutoSize:!!c.locked,sort:sorter?.column===c.field?sorter.dir:undefined,rowDrag:key==="accounts"&&c.field==="order",cellRenderer:key==="accounts"&&c.field==="edit"?p=>{const b=gridButton("Edit",()=>{const account=sampleAccounts.find(a=>a.name===p.data.name);if(account)editAccountSetup(account);});b.addEventListener("click",e=>e.stopPropagation());return b;}:c.field==="edit"?p=>{const b=c.formatter({getRow:()=>({getData:()=>p.data})});b.addEventListener("click",e=>e.stopPropagation());return b;}:c.field==="selected"?p=>{const input=c.formatter({getRow:()=>({getData:()=>p.data})});input.addEventListener("click",e=>e.stopPropagation());return input;}:c.multiline?p=>{const box=document.createElement("div");box.className="compact-transaction-cell";if(c.field==="payee"&&key!=="accounts"){box.classList.add("transaction-combined");const details=document.createElement("div");details.className="transaction-combined-details";const amounts=document.createElement("div");amounts.className="transaction-combined-amounts";for(const [value,cls,flag] of c.multiline(p.data)){if(!value)continue;const line=document.createElement("div");line.className=cls;if(flag&&flag.kind!=="reconcile"){const mark=document.createElement("span");mark.className="tx-status-icon "+(flag.ok?"tx-status-ok":"tx-status-pending");mark.textContent=flag.kind==="approval"?"●":flag.ok?"✓":"○";if(flag.kind==="approval")mark.classList.add("tx-approval-dot");mark.title=flag.label;mark.setAttribute("aria-label",flag.label);line.append(mark);}if(p.data.transferId&&cls.startsWith("tx-secondary")&&value.includes("Transfer : ")){const b=document.createElement("button");b.type="button";b.title="Go to linked transfer";b.setAttribute("aria-label",b.title);b.style.cssText="border:0;background:transparent;padding:0 4px 0 0;color:#2563eb;font-size:14px;line-height:1;box-shadow:none";b.textContent="⇄";b.onclick=e=>{e.stopPropagation();jumpToTransfer(p.data.transferId);};line.append(b);}line.append(document.createTextNode(value));if(flag?.kind==="reconcile"&&!p.data.approved){const warning=document.createElement("span");warning.className="tx-needs-approval";warning.textContent="Needs approval";line.append(warning);line.classList.add("tx-date-line");}details.append(line);}if(p.data.splitLines?.length){for(const split of p.data.splitLines){const line=document.createElement("div");line.className="tx-secondary";line.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:8px";const label=document.createElement("span");label.style.cssText="min-width:0;overflow-wrap:anywhere";if(split.counterpartId){const b=document.createElement("button");b.type="button";b.title="Go to linked transfer";b.setAttribute("aria-label",b.title);b.style.cssText="border:0;background:transparent;padding:0 4px 0 0;color:#2563eb;font-size:14px;box-shadow:none";b.textContent="⇄";b.onclick=e=>{e.stopPropagation();jumpToTransfer(split.counterpartId);};label.append(b);}label.append(document.createTextNode(split.label));const value=document.createElement("span");value.style.cssText="white-space:nowrap;font-variant-numeric:tabular-nums";value.textContent=money(split.amount);line.append(label,value);details.append(line);}}for(const [value,cls] of [[money(p.data.amount),"tx-primary"],[key==="all-transactions"?p.data.account:"","tx-secondary"],[p.data.balance===undefined?"":"Balance","tx-secondary"],[p.data.balance===undefined?"":money(p.data.balance),"tx-secondary"]]){if(!value)continue;const line=document.createElement("div");line.className=cls;line.textContent=value;amounts.append(line);}const reconciliation=document.createElement("span");reconciliation.className="tx-reconciliation "+(p.data.cleared?"tx-status-ok":"tx-status-pending");reconciliation.textContent=p.data.cleared?"✓":"";if(p.data.reconciled)reconciliation.classList.add("tx-reconciled");reconciliation.title=p.data.reconciled?"Reconciled":p.data.cleared?"Cleared by bank":"Not cleared by bank";reconciliation.setAttribute("aria-label",reconciliation.title);box.append(reconciliation,details,amounts);return box;}for(const [value,cls] of c.multiline(p.data)){if(value===undefined||value===null||value==="")continue;const line=document.createElement("div");line.className=cls;line.textContent=value;box.append(line);}return box;}:undefined,valueFormatter:key==="accounts"&&c.field==="balance"?p=>money(p.value):undefined}));

 api=window.agGrid.createGrid(host,{theme:"legacy",suppressDragLeaveHidesColumns:true,autoSizePadding:2,suppressColumnVirtualisation:true,columnDefs:defs,rowData:data,getRowStyle:p=>p.data?.id===transferHighlight?{backgroundColor:"#fff0a8"}:undefined,onFirstDataRendered:e=>{if(transferHighlight){e.api.forEachNode(n=>{if(n.data?.id===transferHighlight)e.api.ensureIndexVisible(n.rowIndex,"middle");});}},pagination:false,rowDragManaged:key==="accounts",suppressMoveWhenRowDragging:false,animateRows:key==="accounts",onRowDragEnd:e=>{if(key!=="accounts"||!e.overNode)return;const names=[];e.api.forEachNodeAfterFilterAndSort(n=>{if(n.data?.name)names.push(n.data.name);});if(names.length)saveAccountOrder(names);},rowHeight:key==="accounts"?44:64,headerHeight:key==="accounts"?40:0,onRowClicked:e=>{if(key!=="accounts"||e.event?.target?.closest?.("button, .ag-row-drag")||!e.data)return;const account=sampleAccounts.find(a=>a.name===e.data.name);if(account)showRegister(account);},defaultColDef:{sortable:key!=="accounts",resizable:false},onFirstDataRendered:e=>{if(saved)e.api.applyColumnState({state:[...e.api.getColumnState().filter(c=>columns.some(d=>d.locked&&d.field===c.colId)),...saved.filter(c=>!columns.some(d=>d.locked&&d.field===c.colId)).map(c=>key==="accounts"?{...c,sort:null,sortIndex:null}:c)],applyOrder:true});if(key==="accounts"){const flexible=columns.filter(c=>!c.locked).map(c=>c.field);if(flexible.length)e.api.autoSizeColumns(flexible,true);requestAnimationFrame(()=>{if(!cancelled&&flexible.length)e.api.autoSizeColumns(flexible,true);});}ready=true;},onColumnResized:e=>{if(e.finished)save();},onColumnMoved:e=>{if(e.finished)save();},onColumnVisible:save,onSortChanged:save});
 if(!api)throw new Error("createGrid returned no API");

 function save(){if(!ready||resetting||!api)return;try{localStorage.setItem(storageKey,JSON.stringify(api.getColumnState().map(({width,flex,...state})=>state)));}catch(e){}}
 function panel(){dialog.replaceChildren();addText(dialog,"h3","","Configure columns");const list=addText(dialog,"div","grid-column-list","");const state=api.getColumnState().filter(c=>!columns.some(d=>d.locked&&d.field===c.colId));state.forEach((c,i)=>{const row=addText(list,"div","grid-column-option","");const label=addText(row,"label","","");const check=document.createElement("input");check.type="checkbox";check.checked=!c.hide;check.onchange=()=>{api.setColumnsVisible([c.colId],check.checked);save();};label.append(check,document.createTextNode(" "+defs.find(d=>d.field===c.colId).headerName));function move(j){const s=api.getColumnState();const x=s.findIndex(v=>v.colId===state[i].colId),y=s.findIndex(v=>v.colId===state[j].colId);[s[x],s[y]]=[s[y],s[x]];api.applyColumnState({state:s,applyOrder:true});save();panel();}const up=gridButton("↑",()=>move(i-1));up.disabled=i===0;const down=gridButton("↓",()=>move(i+1));down.disabled=i===state.length-1;row.append(up,down);});dialog.append(gridButton("Reset defaults",()=>{resetting=true;api.resetColumnState();api.autoSizeAllColumns(key==="accounts");if(data.length)api.ensureIndexVisible(0,"top");try{localStorage.removeItem(storageKey);}catch(e){}resetting=false;panel();}),gridButton("Done",()=>dialog.close()));}
 if(key==="accounts")toolbar.append(gridButton("Columns",()=>{panel();dialog.showModal();}));

 }catch(error){const status=addText(parent,"div","grid-error","");status.textContent="AG Grid error: "+error.message+" ("+data.length+" input records)";console.error(error);}
 });
 return null;
}
let transferHighlight=null;
function jumpToTransfer(id){const t=sampleTransactions.find(t=>t.id===id);const a=t&&sampleAccounts.find(a=>a.name===t.account);if(!a){alert("Linked transaction is not available in a visible account.");return;}show("Accounts");showRegister(a);selectedMonth=t.date.slice(0,7);transferHighlight=id;renderRegister();}
function transactionGrid(parent,key,items,options={}){
 const rows=items.map(t=>({id:t.id,transferId:t.transferId||t.splitParentId,date:t.date,payee:t.payee,account:t.account,approved:!!t.approved,cleared:t.cleared===true||t.reconciled===true||t.reconciliation_id!=null,reconciled:t.reconciled===true||t.reconciliation_id!=null,invalidAccount:!sampleAccounts.some(a=>a.name===t.account),invalidCategory:TransactionLookups.categoryProblem(t,sampleAccounts),category:t.splitParentId?"Transfer : "+(sampleTransactions.find(p=>p.id===t.splitParentId)?.account||"Original account"):t.type==="transfer"?"Transfer : "+t.transferTo:(t.category?categoryLabel(t.category):sampleAccounts.find(a=>a.name===t.account)?.onBudget&&Number(t.amount)>0?"Income Available This Month":""),amount:t.amount,status:[!t.approved?"Needs approval":"",TransactionLookups.categoryProblem(t,sampleAccounts)||""].filter(Boolean).join(" · "),splitLines:(t.splits||[]).map(s=>({label:s.type==="transfer"?"Transfer : "+s.transferTo:categoryLabel(s.category),amount:s.amount,counterpartId:s.counterpartId||null})),splits:(t.splits||[]).map(s=>(s.type==="transfer"?"Transfer : "+s.transferTo:categoryLabel(s.category))+": "+money(s.amount)).join(" | "),balance:options.balances?.get(t.id)}));
 const lookup=id=>items.find(t=>t.id===id);
 const columns=[];
 if(options.refresh)columns.push({title:"",field:"selected",locked:true,width:28,headerSort:false,frozen:true,formatter:cell=>{const input=document.createElement("input");input.type="checkbox";input.dataset.transactionId=cell.getRow().getData().id;input.checked=selectedTransactionIds.has(input.dataset.transactionId);input.setAttribute("aria-label","Select transaction");input.onchange=()=>{input.checked?selectedTransactionIds.add(input.dataset.transactionId):selectedTransactionIds.delete(input.dataset.transactionId);options.refresh();};return input;}});
 columns.unshift({title:"Edit",field:"edit",locked:true,width:32,headerSort:false,formatter:cell=>gridButton("Edit",()=>editTransaction(lookup(cell.getRow().getData().id)))});columns.push({title:"Date",field:"date",width:110},{title:"Payee",field:"payee",width:180});
 
 columns.push({title:"Category",field:"category",width:150},{title:"Amount",field:"amount",width:115,hozAlign:"right",formatter:c=>money(c.getValue())});
 if(options.balances)columns.push({title:"Balance",field:"balance",width:120,hozAlign:"right",formatter:c=>money(c.getValue())});
 columns.push({title:"Status",field:"status",width:150},{title:"Splits",field:"splits",width:220});
 const compact=columns.filter(c=>c.locked);compact.push({title:"Transaction",field:"payee",width:180,multiline:r=>[[r.date,"tx-secondary",{kind:"reconcile",ok:r.cleared,label:r.cleared?"Cleared by bank":"Not cleared by bank"}],[r.payee,"tx-primary",null],[[key==="all-transactions"?(r.invalidAccount?"Invalid account: ":"")+r.account:"",r.splitLines?.length?"":r.category||r.invalidCategory].filter(Boolean).join(" · "),"tx-secondary"+(r.invalidAccount||r.invalidCategory?" tx-invalid":"")]]});const [field,dir]=(options.sort||"date-desc").split("-");rows.sort((a,b)=>{const x=a[field],y=b[field];const cmp=typeof x==="number"&&typeof y==="number"?x-y:String(x??"").localeCompare(String(y??""));return dir==="desc"?-cmp:cmp;});return makeGrid(parent,key,rows,compact,null,options.searchButton,options.sortSelect);
}
const sampleAccounts=[
{name:"Checking",type:"checking",balance:2500,onBudget:true},
{name:"Savings",type:"savings",balance:5000,onBudget:true},
{name:"Credit Card",type:"credit",balance:-450,onBudget:true},
{name:"Retirement Account",type:"investment",balance:35000,onBudget:false},
{name:"Investment Account",type:"investment",balance:12000,onBudget:false}
];
function editAccountSetup(a=null){const creating=!a;
const overlay=document.createElement("div");overlay.className="editor-overlay";const dialog=document.createElement("section");dialog.className="editor-dialog";dialog.setAttribute("role","dialog");dialog.setAttribute("aria-modal","true");
const heading=document.createElement("h3");heading.textContent=creating?"Add Account":"Account Setup — "+a.name;dialog.append(heading);const form=document.createElement("form");form.className="transaction-form";const nameLabel=document.createElement("label");nameLabel.textContent="Account Name";const nameInput=document.createElement("input");nameInput.type="text";nameInput.required=true;nameInput.value=a?.name||"";nameLabel.append(nameInput);form.append(nameLabel);const label=document.createElement("label");label.textContent="Account Type";const select=document.createElement("select");for(const [value,name] of [["checking","Checking"],["savings","Savings"],["credit","Credit Card"],["investment","Investment"],["other","Other"]]){const option=document.createElement("option");option.value=value;option.textContent=name;select.append(option);}if(a?.type&&!Array.from(select.options).some(o=>o.value===a.type)){const o=document.createElement("option");o.value=a.type;o.textContent=a.type;select.append(o);}select.value=a?.type||"checking";const hasTransactions=!!a&&sampleTransactions.some(t=>t.account===a.name||t.transferTo===a.name);select.disabled=hasTransactions;label.append(select);form.append(label);const budgetLabel=document.createElement("label");budgetLabel.textContent="Budget Status";const budgetSelect=document.createElement("select");for(const [value,title] of [["yes","On-Budget"],["no","Off-Budget"]]){const option=document.createElement("option");option.value=value;option.textContent=title;budgetSelect.append(option);}budgetSelect.value=a?.onBudget===false?"no":"yes";budgetSelect.disabled=hasTransactions;budgetLabel.append(budgetSelect);form.append(budgetLabel);if(hasTransactions){const note=document.createElement("p");note.textContent="Account type and budget status cannot be changed once an account contains transactions.";form.append(note);}const balanceLabel=document.createElement("label");balanceLabel.textContent=creating?(window.MFPRealData?"Beginning Balance (zero for now)":"Beginning Balance"):"Current Balance (display only)";const balanceInput=document.createElement("input");balanceInput.type="number";balanceInput.step="0.01";balanceInput.value=creating?"0.00":String(a.balance);balanceInput.readOnly=!creating||!!window.MFPRealData;balanceLabel.append(balanceInput);form.append(balanceLabel);if(creating)window.TransactionEditor.attachAmountCalculator(balanceInput);const closedLabel=document.createElement("label");closedLabel.className="editor-check";const closedInput=document.createElement("input");closedInput.type="checkbox";closedInput.checked=!!a?.closed;closedInput.disabled=creating;closedLabel.append(closedInput,document.createTextNode(" Closed account"));form.append(closedLabel);const actions=document.createElement("div");actions.className="editor-actions";const cancel=document.createElement("button");cancel.type="button";cancel.className="editor-secondary";cancel.textContent="Cancel";cancel.onclick=()=>window.closePrototypeModal(overlay);const save=document.createElement("button");save.type="submit";save.className="editor-primary";save.textContent=creating?"Add Account":"Save Account";actions.append(cancel,save);form.append(actions);form.onsubmit=async e=>{e.preventDefault();const newName=nameInput.value.trim();if(!newName)return;if(sampleAccounts.some(other=>other!==a&&other.name.toLowerCase()===newName.toLowerCase())){alert("Another account already has that name.");return;}if(window.MFPRealData){save.disabled=cancel.disabled=true;try{await window.MFPInstalledDatabase.saveAccount(a,{name:newName,type:select.value,onBudget:budgetSelect.value==="yes",closed:closedInput.checked,balance:Number(balanceInput.value)});overlay.dataset.modalOpen="";overlay.remove();history.replaceState({screen:"Accounts"},"","#Accounts");await loadInstalledRecords();}catch(error){alert("Could not save account: "+error.message);}finally{save.disabled=cancel.disabled=false;}return;}if(!creating&&closedInput.checked&&Math.round(Number(a.balance)*100)!==0){alert("Account balance must be $0.00 before closing.");return;}if(creating){const balance=Number(balanceInput.value);if(!Number.isFinite(balance)){alert("Enter a valid beginning balance.");return;}sampleAccounts.push({name:newName,type:select.value,balance,onBudget:budgetSelect.value==="yes",closed:false});window.closePrototypeModal(overlay);renderAccounts();return;}const oldName=a.name;for(const t of sampleTransactions){if(t.account===oldName)t.account=newName;if(t.transferTo===oldName)t.transferTo=newName;for(const split of t.splits||[]){if(split.transferTo===oldName)split.transferTo=newName;if(split.type==="transfer"&&split.payee===oldName)split.payee=newName;}}a.name=newName;a.type=select.value;a.onBudget=budgetSelect.value==="yes";window.closePrototypeModal(overlay);renderAccounts();};dialog.append(form);overlay.append(dialog);document.body.append(overlay);window.openPrototypeModal(overlay);
}
const categoryLabel=name=>{const c=window.TransactionLookups.findCategory(name||"");return c?c.key:(name||"");};
const money=n=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(n);
function renderAccounts(){
 destroyGrids();
const container=document.getElementById("accountContent");container.replaceChildren();const addAccount=document.createElement("button");addAccount.type="button";addAccount.className="add-transaction";addAccount.textContent="+ Add Account";addAccount.onclick=()=>editAccountSetup();
for(const [title,onBudget] of [["On-Budget Accounts",true],["Off-Budget Accounts",false]]){
const accounts=orderedAccounts(onBudget).filter(a=>!a.closed);
const section=document.createElement("section");section.className="account-group";
const heading=document.createElement("h3");heading.textContent=title;section.append(heading);
makeGrid(section,"accounts",accounts.map(a=>({name:a.name,type:a.type,balance:a.balance})),[{title:"Order",field:"order",locked:true,width:25},{title:"Edit",field:"edit",locked:true,width:30,headerSort:false,formatter:c=>gridButton("Edit",()=>editAccountSetup(accounts.find(a=>a.name===c.getRow().getData().name)))},{title:"Account",field:"name",width:180,formatter:c=>gridButton(c.getValue(),()=>showRegister(accounts.find(a=>a.name===c.getValue())))},{title:"Type",field:"type",width:120},{title:"Balance",field:"balance",width:130,hozAlign:"right",formatter:c=>money(c.getValue())}]);
const subtotal=document.createElement("div");subtotal.className="subtotal";
const label=document.createElement("span");label.textContent="Subtotal";
const amount=document.createElement("span");amount.className="amount";amount.textContent=money(accounts.reduce((sum,a)=>sum+a.balance,0));
subtotal.append(label,amount);section.append(subtotal);container.append(section);
}
const closedAccounts=sampleAccounts.filter(a=>a.closed);{const closedSection=document.createElement("section");closedSection.className="account-group";const closedToggle=document.createElement("button");closedToggle.type="button";closedToggle.className="account-closed-toggle";closedToggle.style.cssText="display:flex;align-items:center;justify-content:space-between;width:100%;padding:10px 12px;text-align:left;font-weight:600;background:#e8eff5;color:inherit;border:0;border-radius:0";closedToggle.setAttribute("aria-expanded","false");closedToggle.textContent="▸ Closed Accounts ("+closedAccounts.length+")";const closedList=document.createElement("div");closedList.hidden=true;closedToggle.onclick=()=>{closedList.hidden=!closedList.hidden;closedToggle.setAttribute("aria-expanded",String(!closedList.hidden));closedToggle.textContent=(closedList.hidden?"▸ ":"▾ ")+"Closed Accounts ("+closedAccounts.length+")";};closedSection.append(closedToggle,closedList);if(!closedAccounts.length){const empty=document.createElement("p");empty.className="note";empty.textContent="No accounts are marked closed yet. Open Account Setup to close an account with a zero balance.";closedList.append(empty);}for(const a of closedAccounts){const entry=document.createElement("div");entry.style.cssText="display:flex;justify-content:space-between;align-items:center;padding:7px 10px;gap:8px";const name=document.createElement("button");name.type="button";name.textContent=a.name;name.onclick=()=>showRegister(a);const edit=gridButton("Edit",()=>editAccountSetup(a));const balance=document.createElement("span");balance.className="amount";balance.textContent=money(a.balance);balance.title="Raw imported balance: "+String(a.rawBalance??a.balance);if(Math.abs(a.balance)>=0.01){balance.style.color="#b42318";balance.title+=" — nonzero closed-account balance; investigate reconciliation";}entry.append(name,balance,edit);closedList.append(entry);}container.append(closedSection);}const total=document.createElement("div");total.className="overall";
const label=document.createElement("span");label.textContent="All Accounts Total";
const amount=document.createElement("span");amount.className="amount";amount.textContent=money(sampleAccounts.reduce((sum,a)=>sum+a.balance,0));
total.append(label,amount);container.append(total);container.append(addAccount);
const note=document.createElement("p");note.className="note";note.textContent=window.MFPRealData?"Balances calculated from installed SQLite transactions. Account and ordinary transaction maintenance enabled.":"Illustrative sample balances only — not your financial data.";container.append(note);
}
const sampleTransactions=[
{account:"Checking",date:"2026-10-15",payee:"Paycheck",category:"Income",amount:2100},
{account:"Checking",date:"2026-11-03",payee:"Grocery Store",category:"Groceries",amount:-86.42},
{account:"Checking",date:"2026-11-08",payee:"Utility Company",category:"Utilities",amount:-123.50},
{account:"Checking",date:"2026-11-12",payee:"Supermarket",category:"Split",amount:-75.00,splits:[{category:"Groceries",amount:-55},{category:"Household",amount:-20}]},
{account:"Checking",date:"2026-11-18",payee:"Deposit",category:"Income",amount:450},
{account:"Savings",date:"2026-11-05",payee:"Interest",category:"Interest Income",amount:8.25},
{account:"Credit Card",date:"2026-11-09",payee:"Gas Station",category:"Transportation",amount:-48.25},
{account:"Retirement Account",date:"2026-11-01",payee:"Sample Contribution",category:"Transfer",amount:500},
{account:"Investment Account",date:"2026-11-20",payee:"Dividend",category:"Investment Income",amount:25}
];
// Synthetic demo-only transactions for testing automatic loading in one account.
const demoPayees=["Grocery Store","Fuel Station","Electric Utility","Hardware Store","Pharmacy","Restaurant","Internet Provider","Coffee Shop"];
const demoCategories=["Groceries","Transportation","Utilities","Household","Health","Dining Out","Utilities","Dining Out"];
for(let i=0;i<180;i++){const day=String(i%28+1).padStart(2,"0");const month=i<90?"11":"10";sampleTransactions.push({account:"Checking",date:"2026-"+month+"-"+day,payee:demoPayees[i%demoPayees.length]+" (demo "+(i+1)+")",category:demoCategories[i%demoCategories.length],amount:-Number((8+(i*13%120)+((i*7)%100)/100).toFixed(2))});}
sampleTransactions.forEach((t,i)=>{t.id="demo-"+i;t.approved=i%3!==1;t.cleared=i%4===0;t.reconciled=i%8===0;});
const selectedTransactionIds=new Set();
function applyTransactionBalance(t,multiplier){
 const source=sampleAccounts.find(a=>a.name===t.account);
 if(source)source.balance+=multiplier*t.amount;
 if(t.type==="transfer"&&t.transferTo){const dest=sampleAccounts.find(a=>a.name===t.transferTo);if(dest)dest.balance-=multiplier*t.amount;}
 for(const s of t.splits||[]){if(s.type==="transfer"&&s.transferTo){const dest=sampleAccounts.find(a=>a.name===s.transferTo);if(dest)dest.balance-=multiplier*s.amount;}}
}
async function saveTransaction(next,old){if(window.MFPRealData){await window.MFPInstalledDatabase.ordinaryTransaction(next,old);return;}
 if(old){applyTransactionBalance(old,-1);delete old.type;delete old.transferTo;delete old.splits;Object.assign(old,next);applyTransactionBalance(old,1);}
 else{sampleTransactions.push(next);applyTransactionBalance(next,1);}
 selectedTransactionIds.clear();
 if(activeAccount){renderRegister();}
 else renderAllTransactions();
}
function editTransaction(t=null,defaultAccount=null){if(window.MFPRealData&&t?.splitCounterpart){const parent=sampleTransactions.find(x=>x.id===t.splitParentId);if(!parent){alert("Original split transaction is unavailable.");return;}t=parent;defaultAccount=parent.account;}if(window.MFPRealData&&t?.reconciled){alert("Reconciled transactions cannot be edited.");return;}
 TransactionEditor.open({transaction:t,accounts:accountsInDisplayOrder(),transactions:sampleTransactions,defaultAccount:defaultAccount||activeAccount?.name,onSave:saveTransaction,onDelete:window.MFPRealData?t=>window.MFPInstalledDatabase.ordinaryTransaction(null,t,true):null});
}
const baseDate="2026-10-01";
let activeAccount=null,selectedMonth="2026-11";
let registerSearch="",registerSort="date-asc",registerCategory="all",registerStatus="all",allStatus="all",registerFilterOpen=false,searchClosePending=false,allSearch="",allCategory="all",allSort="date-desc",allFilterOpen=false,allAccountFilter=[];
function monthShift(month,delta){const [y,m]=month.split("-").map(Number);const d=new Date(Date.UTC(y,m-1+delta,1));return d.toISOString().slice(0,7);}
function labelMonth(month){const [y,m]=month.split("-").map(Number);return new Date(Date.UTC(y,m-1,1)).toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});}
function addText(parent,tag,cls,value){const el=document.createElement(tag);if(cls)el.className=cls;el.textContent=value;parent.append(el);return el;}
function updateTransactionPosition(){const root=document.getElementById("accountContent");const indicator=root?.querySelector(".transaction-position");if(!indicator)return;const rows=[...root.querySelectorAll("article.transaction")];const total=Number(indicator.dataset.total)||0;if(!rows.length){indicator.textContent="Viewing 0 of "+total+" transactions";return;}let first=-1,last=-1;for(let i=0;i<rows.length;i++){const rect=rows[i].getBoundingClientRect();if(rect.bottom>0&&rect.top<window.innerHeight){if(first<0)first=i;last=i;}}indicator.textContent=first<0?"Loaded "+rows.length+" of "+total+" transactions":"Viewing "+(first+1)+"–"+(last+1)+" of "+total+" transactions";}
window.addEventListener("scroll",updateTransactionPosition,{passive:true});
window.addEventListener("resize",updateTransactionPosition);
function filterDescription(parent,matched,total,criteria,onClear){const active=criteria.length>0;const bar=addText(parent,"div","filter-summary"+(active?" is-filtered":""),"");const description=addText(bar,"span","",active?"Filtered: "+matched+" of "+total+" transactions — "+criteria.join(" · "):total+" transactions");if(active){const clear=addText(bar,"button","filter-clear","Clear filters");clear.type="button";clear.onclick=onClear;}return bar;}
function updateFilterToggle(button,active){button.classList.toggle("has-active-filters",active);button.setAttribute("aria-label",active?"Search filters active":"Search filters");}
function customCategoryPicker(select){select.classList.add("native-category-select");const wrap=document.createElement("div");wrap.className="custom-category-picker";const trigger=document.createElement("button");trigger.type="button";trigger.className="custom-category-trigger";trigger.setAttribute("aria-label","Filter by category");const menu=document.createElement("div");menu.className="custom-category-menu";menu.hidden=true;menu.setAttribute("role","listbox");function refresh(){trigger.textContent=select.selectedOptions[0]?.textContent||"All categories";}function close(){menu.hidden=true;trigger.setAttribute("aria-expanded","false");}trigger.onclick=()=>{menu.hidden=!menu.hidden;trigger.setAttribute("aria-expanded",String(!menu.hidden));};for(const option of select.options){const item=document.createElement("button");item.type="button";item.className="custom-category-option";item.setAttribute("role","option");item.textContent=option.textContent;item.onclick=()=>{select.value=option.value;refresh();close();select.dispatchEvent(new Event("change",{bubbles:true}));};menu.append(item);}wrap.append(trigger,menu);select.after(wrap);refresh();document.addEventListener("pointerdown",event=>{if(!wrap.isConnected)return;if(!wrap.contains(event.target))close();},{capture:true,signal:undefined});return wrap;}
function clearableInput(input){if(input.dataset.clearable==="true")return;input.dataset.clearable="true";const wrap=document.createElement("span");wrap.className="clearable-input";input.parentNode.insertBefore(wrap,input);wrap.append(input);const clear=document.createElement("button");clear.type="button";clear.className="clear-input-button";clear.textContent="×";clear.setAttribute("aria-label","Clear "+(input.getAttribute("aria-label")||input.placeholder||"field"));clear.onclick=()=>{input.value="";input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));input.focus();};wrap.append(clear);const update=()=>{clear.hidden=!input.value;};input.addEventListener("input",update);input.addEventListener("change",update);update();}
function renderRegister(){
 destroyGrids();
const account=activeAccount,container=document.getElementById("accountContent");container.replaceChildren();
document.getElementById("pageTitle").textContent=account.name;
document.getElementById("pageText").textContent="Illustrative transactions only — no personal data.";
const nav=addText(container,"div","register-nav","");
const prev=addText(nav,"button","","‹ Prev");prev.type="button";prev.onclick=()=>{selectedMonth=monthShift(selectedMonth,-1);renderRegister();};
const label=addText(nav,"strong","",selectedMonth==="all"?"All dates":labelMonth(selectedMonth));
const next=addText(nav,"button","","Next ›");next.type="button";next.disabled=selectedMonth==="all";next.onclick=()=>{selectedMonth=monthShift(selectedMonth,1);renderRegister();};
prev.disabled=selectedMonth==="all";
const toggle=addText(nav,"button","range-toggle",selectedMonth==="all"?"Monthly View":"All Transactions");
toggle.type="button";
toggle.setAttribute("aria-pressed",selectedMonth==="all"?"true":"false");
toggle.onclick=()=>{selectedMonth=selectedMonth==="all"?"2026-11":"all";renderRegister();};
const tx=sampleTransactions.filter(t=>t.account===account.name).sort((a,b)=>a.date.localeCompare(b.date));
const tools=addText(container,"div","register-tools","");
function toolControl(className,title,control){const wrap=addText(tools,"label",className,"");addText(wrap,"span","",title);wrap.append(control);return control;}
const search=document.createElement("input");search.type="search";search.placeholder="Payee, category, amount…";search.value=registerSearch;search.setAttribute("aria-label","Search transactions");
const sort=document.createElement("select");sort.setAttribute("aria-label","Sort transactions");
for(const [value,title] of [["date-asc","Date: oldest first"],["date-desc","Date: newest first"],["amount-asc","Amount: low to high"],["amount-desc","Amount: high to low"],["payee-asc","Payee: A to Z"],["payee-desc","Payee: Z to A"],["category-asc","Category: A to Z"],["category-desc","Category: Z to A"],["balance-asc","Balance: low to high"],["balance-desc","Balance: high to low"]]){const o=document.createElement("option");o.value=value;o.textContent=title;sort.append(o);}sort.value=registerSort;const filterButton=document.createElement("button");filterButton.type="button";filterButton.className="filter-toggle";filterButton.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg>';filterButton.setAttribute("aria-label","Search filters");filterButton.setAttribute("aria-expanded",String(registerFilterOpen));tools.append(filterButton);const filterPanel=document.createElement("section");filterPanel.className="register-filter-panel";filterPanel.setAttribute("aria-label","Search");filterPanel.hidden=!registerFilterOpen;tools.after(filterPanel);const panelHeader=document.createElement("div");panelHeader.className="search-panel-header";const panelTitle=document.createElement("strong");panelTitle.textContent="Search";const panelClose=document.createElement("button");panelClose.type="button";panelClose.className="search-panel-close";panelClose.textContent="×";panelClose.setAttribute("aria-label","Close Search panel");panelHeader.append(panelTitle,panelClose);filterPanel.append(panelHeader);function closeSearchPanel(){if(!registerFilterOpen)return;registerFilterOpen=false;filterPanel.hidden=true;filterButton.setAttribute("aria-expanded","false");if(history.state?.screen==="register-search"){searchClosePending=true;history.back();}}filterButton.onclick=()=>{if(registerFilterOpen){closeSearchPanel();return;}registerFilterOpen=true;filterPanel.hidden=false;filterButton.setAttribute("aria-expanded","true");if(history.state?.screen!=="register-search")history.pushState({screen:"register-search",account:account.name},"",location.href);};panelClose.onclick=closeSearchPanel;function filterControl(title,control){const wrap=document.createElement("label");wrap.className="filter-field";const caption=document.createElement("span");caption.textContent=title;wrap.append(caption,control);filterPanel.append(wrap);}filterControl("Search transactions",search);clearableInput(search);
const category=document.createElement("select");category.setAttribute("aria-label","Filter by category");
const categories=account.onBudget?[...new Set(tx.flatMap(t=>t.splits?t.splits.filter(s=>s.type!=="transfer").map(s=>s.category):[t.type==="transfer"?"":t.category]).filter(c=>c&&TransactionLookups.isVisibleCategory(c)))].sort():[];
for(const value of ["all",...categories]){const o=document.createElement("option");o.value=value;o.textContent=value==="all"?"All categories":categoryLabel(value);category.append(o);}category.value=registerCategory;category.hidden=!account.onBudget;if(account.onBudget){filterControl("Category",category);customCategoryPicker(category);}
search.addEventListener("input",()=>{registerSearch=search.value;renderRegister();const input=document.querySelector(".register-filter-panel input[type=search]");if(input){input.focus();input.setSelectionRange(registerSearch.length,registerSearch.length);}});
sort.onchange=()=>{registerSort=sort.value;renderRegister();};
category.onchange=()=>{registerCategory=category.value;renderRegister();};
const status=document.createElement("select");status.setAttribute("aria-label","Filter by transaction status");
for(const [value,label] of [["all","All statuses"],["unapproved","Needs approval"],["invalid","Invalid category"],["cleared-or-reconciled","Cleared or reconciled"],["uncleared","Uncleared"],["cleared","Cleared"],["reconciled","Reconciled"]]){const o=document.createElement("option");o.value=value;o.textContent=label;status.append(o);}
status.value=registerStatus;filterControl("Status",status);
status.onchange=()=>{registerStatus=status.value;renderRegister();};
const baseline=account.balance-tx.reduce((s,t)=>s+t.amount,0);
const before=selectedMonth==="all"?0:tx.filter(t=>t.date.slice(0,7)<selectedMonth).reduce((s,t)=>s+t.amount,0);
const periodTx=selectedMonth==="all"?tx:tx.filter(t=>t.date.slice(0,7)===selectedMonth);
const query=registerSearch.trim().toLowerCase();
const visible=periodTx.filter(t=>(registerStatus==="all"||(registerStatus==="unapproved"&&!t.approved)||(registerStatus==="invalid"&&!!TransactionLookups.categoryProblem(t,sampleAccounts))||matchesBankStatus(t,registerStatus))&&(!account.onBudget||registerCategory==="all"||(t.splits?t.splits.some(s=>s.category===registerCategory):t.category===registerCategory))&&(!query||[t.payee,t.category||"",t.date,String(t.amount),money(t.amount),...(t.splits||[]).map(s=>s.category||s.transferTo||"")].some(v=>v.toLowerCase().includes(query))));
const comparators={"date-asc":(a,b)=>a.date.localeCompare(b.date),"date-desc":(a,b)=>b.date.localeCompare(a.date),"amount-asc":(a,b)=>a.amount-b.amount,"amount-desc":(a,b)=>b.amount-a.amount,"payee-asc":(a,b)=>a.payee.localeCompare(b.payee),"payee-desc":(a,b)=>b.payee.localeCompare(a.payee)};
if(comparators[registerSort])visible.sort(comparators[registerSort]);
const registerCriteria=[];if(registerSearch.trim())registerCriteria.push('Text: "'+registerSearch.trim()+'"');if(account.onBudget&&registerCategory!=="all")registerCriteria.push("Category: "+categoryLabel(registerCategory));if(registerStatus!=="all")registerCriteria.push("Status: "+statusFilterLabel(registerStatus));updateFilterToggle(filterButton,registerCriteria.length>0);
const beginning=baseline+before;
const ending=beginning+periodTx.reduce((s,t)=>s+t.amount,0);
const summary=addText(container,"div","register-summary","");
for(const [label,value] of [["Beginning Balance",beginning],["Period Transactions",ending-beginning],["Ending Balance",ending]]){
addText(summary,"span","",label);addText(summary,"strong","amount",money(value));
}
nav.after(summary);
const actionPanel=document.createElement("div");actionPanel.className="selection-panel";container.append(actionPanel);
const selectionHeader=addText(actionPanel,"div","selection-header","");
const count=addText(selectionHeader,"strong","selection-count","0 selected");
const selectVisible=addText(selectionHeader,"button","action-secondary","Select all shown");
selectVisible.type="button";
const actionBar=addText(actionPanel,"div","selection-bar","");
actionBar.hidden=true;
const clearSelection=addText(actionBar,"button","action-secondary","Clear");
clearSelection.type="button";
const categoryAction=document.createElement("select");categoryAction.setAttribute("aria-label","Change category for selected transactions");
const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent="Change Category…";categoryAction.append(placeholder);
for(const name of categories){const option=document.createElement("option");option.value=name;option.textContent=name;categoryAction.append(option);}
actionBar.append(categoryAction);
const moveAccount=document.createElement("select");moveAccount.setAttribute("aria-label","Move selected transactions to account");
const movePrompt=document.createElement("option");movePrompt.value="";movePrompt.textContent="Move to Account…";moveAccount.append(movePrompt);
for(const a of sampleAccounts){const opt=document.createElement("option");opt.value=a.name;opt.textContent=a.name;moveAccount.append(opt);}
actionBar.append(moveAccount);
const approveAction=addText(actionBar,"button","action-primary","Approve Selected");approveAction.type="button";
const deleteAction=addText(actionBar,"button","action-danger","Delete Selected");deleteAction.type="button";
const selectionStatus=addText(container,"p","selection-status","");
function refreshSelection(){
const n=selectedTransactionIds.size;
actionBar.hidden=n===0;
count.textContent=n+" selected";
approveAction.disabled=!n;categoryAction.disabled=!n;moveAccount.disabled=!n;clearSelection.disabled=!n;deleteAction.disabled=!n;
for(const input of container.querySelectorAll("input[data-transaction-id]"))input.checked=selectedTransactionIds.has(input.dataset.transactionId);
}
selectVisible.onclick=()=>{for(const t of visible)selectedTransactionIds.add(t.id);refreshSelection();};
clearSelection.onclick=()=>{selectedTransactionIds.clear();refreshSelection();};
categoryAction.onchange=()=>{
const chosen=categoryAction.value;if(!chosen)return;
if(window.MFPRealData){alert("Database records are currently read-only.");return;}
const targets=sampleTransactions.filter(t=>selectedTransactionIds.has(t.id));
if(targets.some(t=>t.splits)&&!confirm("This will replace the category splits on selected split transactions with one category. Continue?")){categoryAction.value="";return;}
for(const t of targets){t.category=chosen;delete t.splits;}
selectionStatus.textContent="Updated category for "+targets.length+" sample transaction(s).";
selectedTransactionIds.clear();registerCategory="all";renderRegister();
};
moveAccount.onchange=()=>{
 const destination=moveAccount.value;if(!destination)return;
 const targets=sampleTransactions.filter(t=>selectedTransactionIds.has(t.id)&&t.account!==destination);
 if(!targets.length){moveAccount.value="";return;}
 if(!confirm("Move "+targets.length+" selected transaction(s) to "+destination+"? Account balances will be updated.")){moveAccount.value="";return;}
 const dest=sampleAccounts.find(a=>a.name===destination);
 if(!dest){moveAccount.value="";return;}
 for(const t of targets){
   const source=sampleAccounts.find(a=>a.name===t.account);
   if(source)source.balance-=t.amount;
   dest.balance+=t.amount;t.account=destination;
 }
 selectedTransactionIds.clear();renderRegister();
};
approveAction.onclick=()=>{
const targets=sampleTransactions.filter(t=>selectedTransactionIds.has(t.id));
for(const t of targets)t.approved=true;
selectedTransactionIds.clear();renderRegister();
};
deleteAction.onclick=async()=>{
const targets=sampleTransactions.filter(t=>selectedTransactionIds.has(t.id));
if(!targets.length)return;
if(window.MFPRealData){if(!confirm("Delete "+targets.length+" selected transaction(s), including any linked transfers? You can Undo this operation."))return;deleteAction.disabled=true;try{await window.MFPInstalledDatabase.deleteSelectedTransactions(targets.map(t=>t.id));selectedTransactionIds.clear();}catch(e){alert("Delete failed: "+e.message);deleteAction.disabled=false;}return;}
const total=targets.reduce((sum,t)=>sum+t.amount,0);
if(!confirm("Delete "+targets.length+" selected sample transaction(s)? This will change their account balances by "+money(-total)+". This action cannot be undone in this session."))return;
for(const t of targets){const i=sampleTransactions.indexOf(t);if(i!==-1)sampleTransactions.splice(i,1);const account=sampleAccounts.find(a=>a.name===t.account);if(account)account.balance-=t.amount;}
selectedTransactionIds.clear();renderRegister();
};
filterDescription(container,visible.length,periodTx.length,registerCriteria,()=>{registerSearch="";registerCategory="all";registerStatus="all";renderRegister();});
addText(container,"p","note","Showing "+visible.length+" of "+periodTx.length+" transactions in this period.");
if(!visible.length)addText(container,"p","note","No matching sample transactions.");
let running=beginning;const balances=new Map();for(const t of periodTx){running+=t.amount;balances.set(t.id,running);}transactionGrid(container,"register",visible,{refresh:refreshSelection,balances,sort:registerSort,searchButton:filterButton,sortSelect:sort});
refreshSelection();
const addButton=addText(container,"button","add-transaction register-add-bottom","+ Add Transaction");addButton.type="button";addButton.onclick=()=>editTransaction(null,account.name);
if(!window.MFPRealData)addText(container,"p","note","Demo only: changes reset when the page reloads.");
}
function showRegister(account,fromHistory=false){if(!fromHistory)history.pushState({screen:"register",account:account.name},"","#account="+encodeURIComponent(account.name));
activeAccount=account;selectedMonth="2026-11";registerSearch="";registerSort="date-asc";registerCategory="all";registerStatus="all";registerFilterOpen=false;selectedTransactionIds.clear();
document.getElementById("back").textContent="← Accounts";
document.getElementById("back").onclick=()=>show("Accounts");
renderRegister();
}

function renderAllTransactions(){
 destroyGrids();
 activeAccount=null;selectedTransactionIds.clear();
 const container=document.getElementById("accountContent");container.replaceChildren();
 document.getElementById("pageTitle").textContent="Transactions";
 document.getElementById("pageText").textContent="All accounts · sample transactions only.";
 const tools=addText(container,"div","register-tools","");
 
 const sort=document.createElement("select");sort.setAttribute("aria-label","Sort transactions");
 for(const [value,label] of [["date-desc","Date: newest first"],["date-asc","Date: oldest first"],["amount-asc","Amount: low to high"],["amount-desc","Amount: high to low"],["payee-asc","Payee: A to Z"],["payee-desc","Payee: Z to A"]]){const o=document.createElement("option");o.value=value;o.textContent=label;sort.append(o);}sort.querySelectorAll('option[value^="balance-"]').forEach(o=>o.remove());sort.value=allSort;
 const toggle=document.createElement("button");toggle.type="button";toggle.className="filter-toggle";toggle.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg>';toggle.setAttribute("aria-expanded",String(allFilterOpen));tools.append(toggle);
 const panel=document.createElement("section");panel.className="register-filter-panel";panel.setAttribute("aria-label","Search");panel.hidden=!allFilterOpen;tools.after(panel);
 const header=addText(panel,"div","search-panel-header","");addText(header,"strong","","Search");const close=addText(header,"button","search-panel-close","×");close.type="button";close.setAttribute("aria-label","Close Search panel");
 function closePanel(){if(!allFilterOpen)return;allFilterOpen=false;panel.hidden=true;toggle.setAttribute("aria-expanded","false");if(history.state?.screen==="transactions-search"){searchClosePending=true;history.back();}}
 toggle.onclick=()=>{if(allFilterOpen){closePanel();return;}allFilterOpen=true;panel.hidden=false;toggle.setAttribute("aria-expanded","true");history.pushState({screen:"transactions-search"},"",location.href);};
 close.onclick=closePanel;
 function field(label,control){const wrap=addText(panel,"label","filter-field","");addText(wrap,"span","",label);wrap.append(control);}
 const search=document.createElement("input");search.type="search";search.value=allSearch;search.placeholder="Payee, account, category, amount…";search.setAttribute("aria-label","Search all transactions");field("Search transactions",search);clearableInput(search);
 const category=document.createElement("select");category.setAttribute("aria-label","Filter by category");
 const cats=[...new Set(sampleTransactions.flatMap(t=>t.splits?t.splits.map(s=>s.category):[t.category]).filter(c=>c&&c!=="Split"&&TransactionLookups.isVisibleCategory(c)))].sort();
 for(const value of ["all",...cats]){const o=document.createElement("option");o.value=value;o.textContent=value==="all"?"All categories":categoryLabel(value);category.append(o);}category.value=allCategory;field("Category",category);customCategoryPicker(category);
 const status=document.createElement("select");status.setAttribute("aria-label","Filter by transaction status");
 for(const [value,label] of [["all","All statuses"],["unapproved","Needs approval"],["invalid","Invalid category"],["cleared-or-reconciled","Cleared or reconciled"],["uncleared","Uncleared"],["cleared","Cleared"],["reconciled","Reconciled"]]){const o=document.createElement("option");o.value=value;o.textContent=label;status.append(o);}status.value=allStatus;field("Status",status);
 const accountField=addText(panel,"div","filter-field","");addText(accountField,"span","","Accounts");
 const accountWrap=addText(accountField,"div","custom-category-picker","");
 const accountTrigger=addText(accountWrap,"button","custom-category-trigger","");accountTrigger.type="button";accountTrigger.setAttribute("aria-expanded","false");
 const accountFilter=addText(accountWrap,"div","custom-category-menu","");accountFilter.hidden=true;
 const clearEvery=addText(accountFilter,"button","custom-category-option","Clear");clearEvery.type="button";
 const accountChecks=new Map();
 function refreshAccounts(){accountTrigger.textContent=allAccountFilter.length?allAccountFilter.length===1?allAccountFilter[0]:allAccountFilter.length+" accounts selected":"All accounts";}
 function closeAccounts(){accountFilter.hidden=true;accountTrigger.setAttribute("aria-expanded","false");}
 accountTrigger.onclick=()=>{accountFilter.hidden=!accountFilter.hidden;accountTrigger.setAttribute("aria-expanded",String(!accountFilter.hidden));};
 document.addEventListener("pointerdown",event=>{if(accountWrap.isConnected&&!accountWrap.contains(event.target))closeAccounts();},true);
 const activeGroup=addText(accountFilter,"div","account-filter-group","");const activeHeading=addText(activeGroup,"div","custom-category-option","Active Accounts");activeHeading.style.cssText="font-weight:700;background:#e8eff5;padding:8px";
 const closedGroup=addText(accountFilter,"div","account-filter-group","");const closedHeading=document.createElement("button");closedHeading.type="button";closedHeading.className="custom-category-option";closedHeading.style.cssText="display:block;width:100%;text-align:left;font-weight:700;background:#e8eff5;padding:8px";const closedItems=document.createElement("div");closedItems.hidden=true;const closedCount=sampleAccounts.filter(a=>a.closed).length;closedHeading.textContent="▸ Closed Accounts ("+closedCount+")";closedHeading.setAttribute("aria-expanded","false");closedHeading.onclick=e=>{e.stopPropagation();closedItems.hidden=!closedItems.hidden;closedHeading.setAttribute("aria-expanded",String(!closedItems.hidden));closedHeading.textContent=(closedItems.hidden?"▸ ":"▾ ")+"Closed Accounts ("+closedCount+")";};closedGroup.append(closedHeading,closedItems);
 for(const account of accountsInDisplayOrder()){const parent=account.closed?closedItems:activeGroup;const label=addText(parent,"label","custom-category-option account-filter-item","");label.style.display="flex";label.style.whiteSpace="normal";label.style.boxSizing="border-box";const checkbox=document.createElement("input");checkbox.type="checkbox";checkbox.checked=allAccountFilter.includes(account.name);label.append(checkbox,document.createTextNode(" "+account.name));accountChecks.set(account.name,checkbox);checkbox.onchange=()=>{allAccountFilter=[...accountChecks].filter(([,box])=>box.checked).map(([name])=>name);refreshAccounts();populate();};}
 clearEvery.onclick=()=>{allAccountFilter=[];for(const box of accountChecks.values())box.checked=false;refreshAccounts();populate();};refreshAccounts();
 const selectionPanel=addText(container,"div","selection-panel","");
 const selectionHeader=addText(selectionPanel,"div","selection-header","");
 const selectedCount=addText(selectionHeader,"strong","selection-count","0 selected");
 const selectShown=addText(selectionHeader,"button","action-secondary","Select all shown");selectShown.type="button";
 const actionBar=addText(selectionPanel,"div","selection-bar","");actionBar.hidden=true;
 const clear=addText(actionBar,"button","action-secondary","Clear");clear.type="button";
 const changeCategory=document.createElement("select");changeCategory.setAttribute("aria-label","Change category for selected transactions");
 changeCategory.add(new Option("Change Category…",""));const availableCategories=[...new Set(sampleTransactions.flatMap(t=>t.splits?.length?t.splits.filter(part=>part.type!=="transfer").map(part=>part.category):[t.type==="transfer"?"":t.category]).filter(Boolean))].sort();for(const name of availableCategories)changeCategory.add(new Option(categoryLabel(name),name));actionBar.append(changeCategory);
 const move=document.createElement("select");move.setAttribute("aria-label","Move selected transactions to account");
 move.add(new Option("Move to Account…",""));for(const a of sampleAccounts)move.add(new Option(a.name,a.name));actionBar.append(move);
 const approve=addText(actionBar,"button","action-primary","Approve Selected");approve.type="button";
 const remove=addText(actionBar,"button","action-danger","Delete Selected");remove.type="button";
 const statusText=addText(container,"p","selection-status","");
 let shown=[];
 function refreshSelection(){const n=selectedTransactionIds.size;selectedCount.textContent=n+" selected";actionBar.hidden=!n;for(const el of container.querySelectorAll("input[data-transaction-id]"))el.checked=selectedTransactionIds.has(el.dataset.transactionId);}
 selectShown.onclick=()=>{shown.forEach(t=>selectedTransactionIds.add(t.id));refreshSelection();};
 clear.onclick=()=>{selectedTransactionIds.clear();refreshSelection();};
 function selectedRows(){return sampleTransactions.filter(t=>selectedTransactionIds.has(t.id));}
 function readOnly(){if(window.MFPRealData){alert("Installed SQLite records are read-only until persistent editing and backup are implemented.");return true;}return false;}
 changeCategory.onchange=()=>{const value=changeCategory.value;if(!value)return;if(readOnly()){changeCategory.value="";return;}const rows=selectedRows();if(rows.some(t=>t.splits?.length)&&!confirm("Replace category splits on selected transactions?")){changeCategory.value="";return;}rows.forEach(t=>{t.category=value;delete t.splits;});selectedTransactionIds.clear();populate();};
 move.onchange=()=>{const value=move.value;if(!value)return;if(readOnly()){move.value="";return;}const rows=selectedRows().filter(t=>t.account!==value);if(!rows.length||!confirm("Move "+rows.length+" transactions to "+value+"?")){move.value="";return;}const dest=sampleAccounts.find(a=>a.name===value);if(!dest)return;rows.forEach(t=>{const src=sampleAccounts.find(a=>a.name===t.account);if(src)src.balance-=t.amount;dest.balance+=t.amount;t.account=value;});selectedTransactionIds.clear();populate();};
 approve.onclick=()=>{if(readOnly())return;selectedRows().forEach(t=>t.approved=true);selectedTransactionIds.clear();populate();};
 remove.onclick=()=>{if(readOnly())return;const rows=selectedRows();if(!rows.length||!confirm("Delete "+rows.length+" selected sample transactions?"))return;rows.forEach(t=>{const i=sampleTransactions.indexOf(t);if(i>=0)sampleTransactions.splice(i,1);const a=sampleAccounts.find(a=>a.name===t.account);if(a)a.balance-=t.amount;});selectedTransactionIds.clear();populate();};
 const list=addText(container,"div","all-transactions","");
 function populate(){
  destroyGrids();tools.after(panel);tools.append(toggle,sort);list.replaceChildren();const query=allSearch.trim().toLowerCase();
  const tx=sampleTransactions.filter(t=>(!allAccountFilter.length||allAccountFilter.includes(t.account))&&(allStatus==="all"||(allStatus==="unapproved"&&!t.approved)||(allStatus==="invalid"&&!!TransactionLookups.categoryProblem(t,sampleAccounts))||matchesBankStatus(t,allStatus))&&(allCategory==="all"||(t.splits?t.splits.some(s=>s.category===allCategory):t.category===allCategory))&&(!query||[t.payee,t.account,t.category||"",categoryLabel(t.category),t.date,String(t.amount),money(t.amount),...(t.splits||[]).flatMap(s=>[s.payee||"",s.category||"",categoryLabel(s.category),s.transferTo||""])].some(v=>String(v).toLowerCase().includes(query))));
  const comparators={"date-asc":(a,b)=>a.date.localeCompare(b.date),"date-desc":(a,b)=>b.date.localeCompare(a.date),"amount-asc":(a,b)=>a.amount-b.amount,"amount-desc":(a,b)=>b.amount-a.amount,"payee-asc":(a,b)=>a.payee.localeCompare(b.payee),"payee-desc":(a,b)=>b.payee.localeCompare(a.payee)};
  if(comparators[allSort])tx.sort(comparators[allSort]);
  const allCriteria=[];if(allAccountFilter.length)allCriteria.push("Accounts: "+allAccountFilter.length+" selected");if(allSearch.trim())allCriteria.push('Text: "'+allSearch.trim()+'"');if(allCategory!=="all")allCriteria.push("Category: "+categoryLabel(allCategory));if(allStatus!=="all")allCriteria.push("Status: "+statusFilterLabel(allStatus));updateFilterToggle(toggle,allCriteria.length>0);filterDescription(list,tx.length,sampleTransactions.length,allCriteria,()=>{allSearch="";allCategory="all";allStatus="all";allAccountFilter=[];renderAllTransactions();});
  shown=tx;transactionGrid(list,"all-transactions",tx,{sort:allSort,searchButton:toggle,sortSelect:sort,refresh:refreshSelection});refreshSelection();
 }
 search.oninput=()=>{allSearch=search.value;populate();};
 category.onchange=()=>{allCategory=category.value;populate();};
 status.onchange=()=>{allStatus=status.value;populate();};
 sort.onchange=()=>{allSort=sort.value;populate();};
 populate();
 const add=addText(container,"button","add-transaction register-add-bottom","+ Add Transaction");add.type="button";add.onclick=()=>editTransaction();
 addText(container,"p","note",window.MFPRealData?"Ordinary transactions can be edited. Transfers, splits and bulk operations are not enabled yet.":"Prototype: changes reset when the page reloads.");
}
const descriptions={
Accounts:"Account balances and individual account transaction registers will appear here.",
Transactions:"Search, add, and manage transactions here.",
Budget:"Category budgeting and monthly carryover will appear here.",
Import:"Import tools for Empower and YNAB will appear here.",
Reports:"Monthly summaries and reports will appear here.",
Settings:"Local data, encrypted backups, and preferences will appear here."
};
function show(page,fromHistory=false){destroyGrids();if(!fromHistory)history.pushState({screen:page||"home"},"",page?"#"+encodeURIComponent(page):location.pathname+location.search);
const home=!page;
document.getElementById("home").hidden=!home;
document.getElementById("detail").hidden=home;
if(!home){document.getElementById("pageTitle").textContent=page;document.getElementById("pageText").textContent=page==="Accounts"?"On-budget and off-budget accounts, together on one screen.":descriptions[page]||"";document.getElementById("accountContent").replaceChildren();if(page==="Accounts")renderAccounts();if(page==="Transactions")renderAllTransactions();document.getElementById("back").textContent="← Home";document.getElementById("back").onclick=()=>show(null);}
}
document.querySelectorAll("[data-page]").forEach(button=>button.addEventListener("click",()=>show(button.dataset.page)));
document.getElementById("back").addEventListener("click",()=>show(null));
window.openPrototypeModal=function(overlay,onCancel){overlay.dataset.modalOpen="true";overlay._onModalCancel=onCancel;history.pushState({screen:"modal"},"",location.href);};
let modalClosePending=false;
window.closePrototypeModal=function(overlay){if(!overlay||!overlay.isConnected)return;overlay.dataset.modalOpen="";overlay.remove();if(history.state?.screen==="modal"){modalClosePending=true;history.back();}};
window.addEventListener("popstate",event=>{if(modalClosePending){modalClosePending=false;return;}const openModal=document.querySelector('.editor-overlay[data-modal-open="true"]');if(openModal){openModal.dataset.modalOpen="";openModal.remove();openModal._onModalCancel?.();return;}if(window.MFPBudgetPickerActive){history.pushState({screen:"Settings"},"","#Settings");if(document.getElementById("pageTitle")?.textContent!=="Settings")show("Settings",true);return;}if(searchClosePending){searchClosePending=false;if(event.state?.screen==="register"||event.state?.screen==="Transactions")return;}if(allFilterOpen&&event.state?.screen!=="transactions-search"){allFilterOpen=false;const panel=document.querySelector(".register-filter-panel");const button=document.querySelector(".filter-toggle");if(panel)panel.hidden=true;if(button)button.setAttribute("aria-expanded","false");if(event.state?.screen==="Transactions")return;}if(registerFilterOpen&&event.state?.screen!=="register-search"){registerFilterOpen=false;const panel=document.querySelector(".register-filter-panel");const button=document.querySelector(".filter-toggle");if(panel)panel.hidden=true;if(button)button.setAttribute("aria-expanded","false");if(activeAccount&&event.state?.screen==="register")return;}const active=document.querySelector('.editor-overlay[data-modal-open="true"]');if(active){active.dataset.modalOpen="";active.remove();active._onModalCancel?.();return;}const state=event.state||{screen:"home"};if(state.screen==="transactions-search"){allFilterOpen=true;const panel=document.querySelector(".register-filter-panel");const button=document.querySelector(".filter-toggle");if(panel){panel.hidden=false;if(button)button.setAttribute("aria-expanded","true");return;}show("Transactions",true);return;}if(state.screen==="register-search"){registerFilterOpen=true;const panel=document.querySelector(".register-filter-panel");const button=document.querySelector(".filter-toggle");if(panel){panel.hidden=false;if(button)button.setAttribute("aria-expanded","true");return;}const account=sampleAccounts.find(a=>a.name===state.account);if(account){show("Accounts",true);showRegister(account,true);registerFilterOpen=true;renderRegister();}return;}if(state.screen==="register"){const account=sampleAccounts.find(a=>a.name===state.account);show("Accounts",true);if(account)showRegister(account,true);}else show(state.screen==="home"?null:state.screen,true);});
function closeSearchWhenOutside(target){if(target instanceof Element&&target.closest(".filter-toggle,.register-filter-panel"))return;if((!registerFilterOpen&&!allFilterOpen)||document.querySelector('.editor-overlay[data-modal-open="true"]'))return;const panel=document.querySelector(".register-filter-panel");const toggle=document.querySelector(".filter-toggle");if(!panel||!toggle)return;if(target instanceof Node&&(panel.contains(target)||toggle.contains(target)))return;registerFilterOpen=false;allFilterOpen=false;panel.hidden=true;toggle.setAttribute("aria-expanded","false");if(history.state?.screen==="register-search"||history.state?.screen==="transactions-search"){searchClosePending=true;history.back();}}
document.addEventListener("pointerdown",event=>closeSearchWhenOutside(event.target),true);

if(!history.state)history.replaceState({screen:"home"},"",location.pathname+location.search);if(location.hash==="#Settings"||history.state?.screen==="Settings")show("Settings",true);

// Use the installed device-local SQLite database when present; keep demo data only otherwise.
async function loadInstalledRecords(event){const visibleContext=event&&window.MFPCaptureUndoContext?.();try{const data=await window.MFPInstalledDatabase?.loadRecords();if(!data)return;sampleAccounts.splice(0,sampleAccounts.length,...data.accounts);sampleTransactions.splice(0,sampleTransactions.length,...data.transactions);TransactionLookups.setImportedCategories(data.categoryNames,data.visibleCategoryNames);TransactionLookups.setImportedPayees(data.payeeNames||[]);window.MFPRealData=true;selectedTransactionIds.clear();const ctx=event?.detail?.undoContext;if(ctx){restoreUndoContext(ctx);return;}if(visibleContext?.screen==="register"||visibleContext?.screen==="Transactions"){restoreUndoContext(visibleContext,true);return;}const screen=document.getElementById("pageTitle")?.textContent==="Settings"?"Settings":history.state?.screen;if(screen==="register"){const a=sampleAccounts.find(x=>x.name===history.state.account);show("Accounts",true);if(a)showRegister(a,true);}else if(screen==="Accounts"||screen==="Transactions")show(screen,true);else if(!screen||screen==="home")show(null,true);console.info("Installed local SQLite data loaded:",data.accounts.length,"accounts,",data.transactions.length,"transactions");}catch(error){console.error("Could not load installed SQLite database",error);alert("Could not load the installed SQLite database: "+error.message+". Sample data remains visible.");}}
window.addEventListener("mfp-keep-settings",()=>{if(document.getElementById("pageTitle")?.textContent!=="Settings")show("Settings",true);history.replaceState({screen:"Settings"},"","#Settings");});
window.addEventListener("mfp-database-installed",loadInstalledRecords);
loadInstalledRecords();

window.MFPCaptureUndoContext=()=>({screen:document.getElementById("detail").hidden?"home":document.querySelector(".register-nav")?"register":document.getElementById("pageTitle").textContent,account:activeAccount?.name,accountId:activeAccount?.id,registerFilterOpen,allFilterOpen,month:selectedMonth,registerSearch,registerSort,registerCategory,registerStatus,allStatus,allSearch,allCategory,allSort,allAccountFilter:[...allAccountFilter],selected:[...selectedTransactionIds],scroll:window.scrollY,gridScroll:document.querySelector(".ag-body-viewport")?.scrollTop||0});
function restoreUndoContext(c,preserveHistory=false){const account=sampleAccounts.find(a=>c.accountId!=null?a.id===c.accountId:a.name===c.account);const register=c.screen==="register"||c.screen==="register-search";if(register&&account){activeAccount=account;if(!preserveHistory)history.replaceState({screen:"register",account:account.name},"","#account="+encodeURIComponent(account.name));document.getElementById("home").hidden=true;document.getElementById("detail").hidden=false;document.getElementById("back").textContent="← Accounts";document.getElementById("back").onclick=()=>show("Accounts");}else{const page=register?"Accounts":c.screen==="transactions-search"?"Transactions":c.screen==="home"||c.screen==="modal"?null:c.screen;show(page,true);if(!preserveHistory)history.replaceState({screen:page||"home"},"",page?"#"+encodeURIComponent(page):location.pathname+location.search);}
selectedMonth=c.month||selectedMonth;registerSearch=c.registerSearch||"";registerSort=c.registerSort||"date-asc";registerCategory=c.registerCategory||"all";registerStatus=c.registerStatus||"all";allStatus=c.allStatus||"all";allSearch=c.allSearch||"";allCategory=c.allCategory||"all";allSort=c.allSort||"date-desc";allAccountFilter=c.allAccountFilter||[];registerFilterOpen=!!c.registerFilterOpen;allFilterOpen=!!c.allFilterOpen;selectedTransactionIds.clear();for(const id of c.selected||[])if(sampleTransactions.some(t=>t.id===id))selectedTransactionIds.add(id);if(register&&account)renderRegister();else if(c.screen==="Transactions"||c.screen==="transactions-search")renderAllTransactions();requestAnimationFrame(()=>{window.scrollTo(0,c.scroll||0);const grid=document.querySelector(".ag-body-viewport");if(grid)grid.scrollTop=c.gridScroll||0;});}
const undoMenuButton=document.getElementById("undoMenuButton");
undoMenuButton.onclick=async()=>{const dialog=document.createElement("dialog");dialog.style.cssText="position:fixed;inset:auto;margin:0;top:0;right:8px;width:min(300px,85vw);max-height:75dvh;overflow:auto;border:1px solid #173852;border-radius:8px;padding:8px 12px 12px;color:#173852;box-shadow:0 5px 18px #0003;z-index:2000";function closeRow(){const row=document.createElement("div");row.style.cssText="display:flex;justify-content:flex-end";const x=document.createElement("button");x.type="button";x.textContent="×";x.setAttribute("aria-label","Close menu");x.style.cssText="border:0;background:transparent;color:inherit;font-size:26px;line-height:1;padding:4px 8px";x.onclick=()=>dialog.close();row.append(x);dialog.append(row);}closeRow();const service=window.MFPInstalledDatabase;function button(label,fn,disabled=false){const b=document.createElement("button");b.type="button";b.textContent=label;b.disabled=disabled;b.style.cssText="display:block;width:100%;text-align:left;padding:12px;margin:8px 0;border:1px solid #aab8c5;border-radius:7px;background:white;color:inherit;white-space:pre-line";b.onclick=fn;dialog.append(b);return b;}async function action(forward,count){dialog.close();try{await service[forward?"redo":"undo"](count);}catch(e){alert("Could not "+(forward?"redo":"undo")+": "+e.message);}}try{const h=await service.historyInfo();button("↶ Undo"+(h.undo.length?" ("+h.undo.length+")\n"+h.undo[0].description:" — none"),()=>action(false,1),!h.undo.length);button("↷ Redo"+(h.redo.length?" ("+h.redo.length+")\n"+h.redo[0].description:" — none"),()=>action(true,1),!h.redo.length);button("Undo history",()=>{dialog.replaceChildren();closeRow();const heading=document.createElement("h3");heading.textContent="Undo history";dialog.append(heading);if(!h.undo.length)dialog.append("No operations yet.");h.undo.forEach((e,i)=>button(e.description+"\n"+new Date(e.time).toLocaleString()+" · Undo "+(i+1),()=>{if(confirm("Undo "+(i+1)+" consecutive operations?"))action(false,i+1);}));});button("Settings",()=>{dialog.close();show("Settings");});}catch(e){dialog.append("Could not read undo history: "+e.message);}dialog.onclose=()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",escape,true);dialog.remove();};function outside(e){if(!dialog.contains(e.target)){dialog.close();}}function escape(e){if(e.key==="Escape"){e.preventDefault();dialog.close();}}document.body.append(dialog);dialog.style.top=(undoMenuButton.getBoundingClientRect().bottom+4)+"px";dialog.show();document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",escape,true);};
