/* Shared transaction editor: used by account registers and the all-accounts Transactions page.
   Transaction editing uses the installed local SQLite database when available. */
window.TransactionEditor=(()=>{
function attachAutocomplete(input,kind,accounts=[],sourceAccount=()=>"",onPick=()=>{},settings={}){
 const lookup=window.TransactionLookups;
 const wrap=input.closest(".clearable-input")?.parentElement||input.parentElement;wrap.classList.add("autocomplete-field");
 input.setAttribute("autocomplete","off");input.setAttribute("role","combobox");input.setAttribute("aria-autocomplete","list");
 const list=document.createElement("div");list.className="autocomplete-results";list.setAttribute("role","listbox");list.hidden=true;wrap.append(list);
 const floating=!!settings.floating;if(floating&&typeof list.showPopover==="function")list.setAttribute("popover","manual");
 function placeList(){if(!floating)return;const r=input.getBoundingClientRect(),vv=window.visualViewport,w=vv?.width||window.innerWidth,h=vv?.height||window.innerHeight,x=vv?.offsetLeft||0,y=vv?.offsetTop||0;const width=Math.min(Math.max(r.width,280),Math.max(80,w-8)),below=y+h-r.bottom-4,above=r.top-y-4,down=below>=Math.min(180,above);list.style.cssText="position:fixed;inset:auto;margin:0;z-index:3000;box-sizing:border-box;left:"+Math.max(x+4,Math.min(r.left,x+w-width-4))+"px;width:"+width+"px;max-height:"+Math.max(60,Math.min(230,down?below:above))+"px;"+(down?"top:"+r.bottom+"px":"bottom:"+(window.innerHeight-r.top)+"px");if(list.hasAttribute("popover")&&!list.matches(":popover-open"))list.showPopover();}
 let active=-1; const listId="tx-options-"+Math.random().toString(36).slice(2);list.id=listId;input.setAttribute("aria-controls",listId);function hide(){if(floating&&list.hasAttribute("popover")&&list.matches(":popover-open"))list.hidePopover();list.hidden=true;active=-1;input.setAttribute("aria-expanded","false");input.removeAttribute("aria-activedescendant");}function highlight(i){const options=[...list.children];if(!options.length)return;active=(i+options.length)%options.length;options.forEach((o,j)=>{o.setAttribute("aria-selected",String(j===active));o.style.background=j===active?"#d5e7fa":"";});input.setAttribute("aria-activedescendant",options[active].id);options[active].scrollIntoView({block:"nearest"});}
 let picked=kind==="category"?lookup.findCategory(input.value)?.name||"":input.value;
 function matches(){if(settings.search)return settings.search(input.value);if(kind==="category")return lookup.categoryMatches(input.value);
 if(kind==="split"){
 const q=input.value.trim().toLocaleLowerCase();
 return [...lookup.categoryMatches(input.value),...accounts.filter(a=>a.name!==sourceAccount()&&(!q||a.name.toLocaleLowerCase().includes(q))).map(a=>({name:a.name,account:true}))];
 }
 const q=input.value.trim().toLocaleLowerCase();
 return lookup.payeeMatches(input.value);}
 function choose(value){input.value=typeof value==="string"?value:value.account&&kind==="split"?"Transfer : "+value.name:value.key||value.name;picked=input.value;hide();onPick(value);input.dispatchEvent(new Event("change",{bubbles:true}));}
 function update(){
   const results=matches();active=-1;input.removeAttribute("aria-activedescendant");list.replaceChildren();
   for(const item of results){const option=document.createElement("button");option.type="button";option.tabIndex=-1;option.id=listId+"-"+list.children.length;option.className="autocomplete-option";option.setAttribute("role","option");option.textContent=kind==="payee"?(typeof item==="string"?item:"Transfer → "+item.name):kind==="split"?(item.account?"Transfer → "+item.name:item.key):item.key;option.addEventListener("pointerdown",e=>e.preventDefault());option.onclick=()=>choose(item);list.append(option);}
   if(!results.length){hide();return;}list.hidden=false;placeList();input.setAttribute("aria-expanded","true");
 }
 input.addEventListener("input",()=>{picked="";update();});
 
 input.addEventListener("blur",hide);
 input.addEventListener("keydown",e=>{if(e.ctrlKey||e.metaKey||e.altKey)return;if(e.key==="Escape"&&!list.hidden){e.preventDefault();e.stopPropagation();hide();}else if(e.key==="ArrowDown"||e.key==="ArrowUp"){if(settings.gridNavigation&&list.hidden)return;if(floating&&list.hidden)update();if(!list.hidden){e.preventDefault();e.stopPropagation();highlight(active<0?(e.key==="ArrowDown"?0:list.children.length-1):active+(e.key==="ArrowDown"?1:-1));}}else if(e.key==="Enter"&&list.hidden){update();if(!list.hidden){e.preventDefault();e.stopPropagation();highlight(0);}}else if(e.key==="Enter"&&!list.hidden&&(active>=0||floating)){e.preventDefault();e.stopPropagation();list.children[active>=0?active:0]?.click();}else if(e.key==="Tab")hide();});
 return {valid:()=>kind!=="category"||!!lookup.findCategory(input.value),selected:()=>picked};
}
function makeClearable(input){if(input.dataset.clearable)return;input.dataset.clearable="true";const parent=input.parentNode;const wrap=document.createElement("span");wrap.className="clearable-input";parent.insertBefore(wrap,input);wrap.append(input);const button=document.createElement("button");button.type="button";button.className="clear-input-button";button.tabIndex=-1;button.textContent="×";button.setAttribute("aria-label","Clear "+(input.getAttribute("aria-label")||input.placeholder||"field"));wrap.append(button);const update=()=>{button.hidden=!input.value;};button.addEventListener("pointerdown",e=>e.preventDefault());button.onclick=()=>{input.value="";input.focus();input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));update();};input.addEventListener("input",update);input.addEventListener("change",update);update();}
function amountOperator(event){
 if(event.ctrlKey||event.altKey||event.metaKey||event.isComposing)return null;
 if(event.code==="NumpadAdd"||event.key==="+")return "+";
 if(event.code==="NumpadSubtract"||event.key==="-"||event.key==="−")return "−";
 return null;
}
function bindAmountCalculator(input,settings={}){
 if(input.dataset.calculatorKeyboard)return;
 input.dataset.calculatorKeyboard="true";
 input.addEventListener("keydown",event=>{
  const operator=amountOperator(event);if(!operator||input.disabled||input.readOnly)return;
  if(settings.nativeMinus&&operator==="−")return;
  event.preventDefault();event.stopImmediatePropagation();
  if(!event.repeat)openAmountCalculator(input,{...settings,initialOperator:operator});
 },true);
}
function clampCalculatorPosition(x,y,width,height,viewportWidth,viewportHeight){
 const inset=4,maxX=Math.max(inset,viewportWidth-width-inset),maxY=Math.max(inset,viewportHeight-height-inset);
 return {left:Math.min(maxX,Math.max(inset,x)),top:Math.min(maxY,Math.max(inset,y))};
}
function makeCalculatorMovable(backdrop,panel,heading){
 let drag=null,moved=false;
 const life=new AbortController();
 const place=(x,y)=>{
  const pos=clampCalculatorPosition(x,y,panel.offsetWidth,panel.offsetHeight,backdrop.clientWidth,backdrop.clientHeight);
  panel.style.position="absolute";panel.style.margin="0";panel.style.left=pos.left+"px";panel.style.top=pos.top+"px";moved=true;
 };
 heading.addEventListener("pointerdown",event=>{
  if(!event.isPrimary||event.button!==0)return;
  const rect=panel.getBoundingClientRect(),base=backdrop.getBoundingClientRect();
  drag={id:event.pointerId,x:event.clientX-rect.left,y:event.clientY-rect.top};
  place(rect.left-base.left,rect.top-base.top);
  heading.setPointerCapture(event.pointerId);event.preventDefault();
 });
 heading.addEventListener("pointermove",event=>{
  if(!drag||event.pointerId!==drag.id)return;
  const base=backdrop.getBoundingClientRect();
  place(event.clientX-base.left-drag.x,event.clientY-base.top-drag.y);
 });
 const end=event=>{if(drag?.id===event.pointerId)drag=null;};
 for(const name of ["pointerup","pointercancel","lostpointercapture"])heading.addEventListener(name,end);
 const resize=()=>{if(moved)place(panel.offsetLeft,panel.offsetTop);};
 window.addEventListener("resize",resize,{signal:life.signal});
 window.visualViewport?.addEventListener("resize",resize,{signal:life.signal});
 return ()=>life.abort();
}
function openAmountCalculator(input,{allowNegative=false,initialOperator=null,averageSpending=null}={}){
 const existing=document.querySelector(".amount-calculator-overlay");if(existing){existing._disposeCalculator?.();existing.remove();}
 const backdrop=document.createElement("div");backdrop.className="amount-calculator-overlay";
 const panel=document.createElement("section");panel.className="amount-calculator";panel.setAttribute("role","dialog");panel.setAttribute("aria-modal","true");panel.setAttribute("aria-label","Amount calculator");
 const heading=document.createElement("strong");heading.className="calculator-drag-handle";heading.textContent="Calculator";heading.title="Drag to move the calculator";
 const expression=document.createElement("div");expression.className="calculator-expression";expression.setAttribute("aria-live","polite");
 const display=document.createElement("output");display.className="calculator-display";display.setAttribute("aria-label","Calculator result");
 const grid=document.createElement("div");grid.className="calculator-keys";
 const actions=document.createElement("div");actions.className="calculator-actions";
 panel.append(heading,expression,display,grid,actions);backdrop.append(panel);
 const starting=String(input.value||"").replace(/[$,]/g,"").trim();
 let current=starting&&Number.isFinite(Number(starting))?String(Number(starting)):"0";
 let accumulator=null,operator=null,fresh=true,invalid=false,averaging=false,averageNote="",monthsInput=null,averageButton=null;
 const format=n=>Number.isFinite(n)?String(Math.round((n+Number.EPSILON)*1e10)/1e10):"Error";
 function show(){display.textContent=current;expression.textContent=operator!==null?format(accumulator)+" "+operator:averageNote;display.classList.toggle("calculator-error",invalid);}
 function calculate(a,op,b){if(op==="+")return a+b;if(op==="−")return a-b;if(op==="×")return a*b;if(op==="÷")return b===0?NaN:a/b;return b;}
 function press(key){
  if(averaging)return;averageNote="";
  if(key==="C"){current="0";accumulator=null;operator=null;fresh=true;invalid=false;}
  else if(key==="⌫"){if(invalid){current="0";invalid=false;}else current=current.length<=1?"0":current.slice(0,-1);fresh=false;}
  else if(key==="±"){if(!invalid&&current!=="0")current=current.startsWith("-")?current.slice(1):"-"+current;}
  else if(key==="."){if(invalid)return;if(fresh){current="0.";fresh=false;}else if(!current.includes("."))current+=".";}
  else if(/^\d$/.test(key)){if(invalid){current="0";invalid=false;}if(fresh||current==="0"){current=key;fresh=false;}else if(current.replace(/[^\d]/g,"").length<14)current+=key;}
  else if(["+","−","×","÷"].includes(key)){if(invalid)return;const value=Number(current);if(operator!==null&&!fresh){const result=calculate(accumulator,operator,value);current=format(result);if(!Number.isFinite(result)){invalid=true;operator=null;accumulator=null;show();return;}accumulator=result;}else if(accumulator===null)accumulator=value;operator=key;fresh=true;}
  else if(key==="="){if(operator!==null&&!invalid){const result=calculate(accumulator,operator,Number(current));current=format(result);invalid=!Number.isFinite(result);accumulator=null;operator=null;fresh=true;}}
  show();
 }
 for(const key of ["C","⌫","÷","×","7","8","9","−","4","5","6","+","1","2","3","=","±","0","."]){const button=document.createElement("button");button.type="button";button.textContent=key;button.className="calculator-key"+(["+","−","×","÷","="].includes(key)?" calculator-operator":"");button.onclick=()=>press(key);grid.append(button);}
 function close(){backdrop._disposeCalculator?.();backdrop.remove();if(input.isConnected)input.focus({preventScroll:true});}
 const cancel=document.createElement("button");cancel.type="button";cancel.className="editor-secondary";cancel.textContent="Cancel";cancel.onclick=close;
 const ok=document.createElement("button");ok.type="button";ok.className="editor-primary";ok.textContent="OK";ok.onclick=()=>{if(averaging)return;if(operator!==null)press("=");const value=Number(current);if(invalid||!Number.isFinite(value)){display.textContent="Invalid calculation";return;}if(value<0&&!allowNegative){display.textContent="Use a positive amount";return;}const rounded=Math.round((value+Number.EPSILON)*100)/100;input.value=rounded.toFixed(2);input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));close();};
 actions.append(cancel,ok);
 if(typeof averageSpending==="function"){
  const row=document.createElement("div");row.style.cssText="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin:4px 0;font-size:12px";
  const label=document.createElement("label");label.textContent="Months";label.style.cssText="display:flex;align-items:center;gap:4px";
  monthsInput=document.createElement("input");monthsInput.type="number";monthsInput.inputMode="numeric";monthsInput.min="1";monthsInput.max="120";monthsInput.step="1";monthsInput.value="12";monthsInput.setAttribute("aria-label","Number of previous months");monthsInput.style.cssText="width:54px;min-width:0;padding:3px;box-sizing:border-box;font:inherit;color:inherit";
  label.append(monthsInput);
  averageButton=document.createElement("button");averageButton.type="button";averageButton.className="editor-secondary";averageButton.textContent="Average Spending";averageButton.style.cssText="flex:1;min-width:0;padding:6px 4px;font:inherit";
  averageButton.title="Replace calculator value with average actual monthly spending, excluding the current and selected months";
  const detail=document.createElement("div");detail.setAttribute("role","status");detail.style.cssText="width:100%;font-size:11px;line-height:1.2;overflow-wrap:anywhere";
  averageButton.onclick=async()=>{
   if(averaging)return;const count=Number(monthsInput.value);
   if(!Number.isInteger(count)||count<1||count>120){detail.textContent="Enter 1–120 whole months.";monthsInput.focus();return;}
   averaging=true;averageButton.disabled=ok.disabled=monthsInput.disabled=true;detail.textContent="Reading actual spending…";
   try{
    const result=await averageSpending(count);if(!backdrop.isConnected)return;
    if(!Number.isSafeInteger(result.averageCents)||!Number.isSafeInteger(result.totalCents))throw Error("Invalid spending total.");
    current=(result.averageCents/100).toFixed(2);accumulator=null;operator=null;fresh=true;invalid=false;
    averageNote=(result.totalCents/100).toFixed(2)+" ÷ "+count;show();detail.textContent=result.from+" through "+result.to; 
   }catch(e){if(backdrop.isConnected)detail.textContent=e.message;}
   finally{averaging=false;averageButton.disabled=ok.disabled=monthsInput.disabled=false;if(backdrop.isConnected)averageButton.focus({preventScroll:true});}
  };
  row.append(label,averageButton,detail);panel.insertBefore(row,grid);
 }
 backdrop.addEventListener("keydown",event=>{event.stopPropagation();if(event.target===monthsInput&&event.key!=="Escape"&&event.key!=="Tab"&&event.key!=="Enter")return;if(event.key==="Escape"){event.preventDefault();close();}else if(event.key==="Enter"&&!event.isComposing&&!event.altKey&&!event.metaKey&&!event.shiftKey){event.preventDefault();if(!event.repeat){if(!event.ctrlKey&&(event.target===monthsInput||event.target===averageButton))averageButton.click();else ok.click();}}else if(event.key==="Tab"){const buttons=[...panel.querySelectorAll("button,input")].filter(b=>!b.disabled);if(event.shiftKey&&document.activeElement===buttons[0]){event.preventDefault();buttons.at(-1).focus();}else if(!event.shiftKey&&document.activeElement===buttons.at(-1)){event.preventDefault();buttons[0].focus();}}else if(event.key==="Backspace"){event.preventDefault();press("⌫");}else{const mapped=event.key==="*"?"×":event.key==="/"?"÷":event.key==="-"?"−":event.key; if((/^[0-9.+]$/.test(mapped))||["−","×","÷","="].includes(mapped)){event.preventDefault();press(mapped);}}});
 backdrop.addEventListener("pointerdown",event=>{if(event.target===backdrop)close();});
 document.body.append(backdrop);backdrop._disposeCalculator=makeCalculatorMovable(backdrop,panel,heading);if(initialOperator==="+"||initialOperator==="−")press(initialOperator);else show();cancel.focus();
}
function addAmountCalculator(input,settings={}){
 const wrap=input.closest(".clearable-input");if(!wrap||wrap.parentElement?.classList.contains("amount-input-tools"))return;
 const tools=document.createElement("div");tools.className="amount-input-tools";wrap.before(tools);tools.append(wrap);
 const button=document.createElement("button");button.type="button";button.className="amount-calculator-button";button.setAttribute("aria-label","Open calculator for "+(input.getAttribute("aria-label")||"amount"));button.title="Calculator";button.textContent="▦";button.onclick=()=>openAmountCalculator(input,settings);tools.append(button);bindAmountCalculator(input,settings);
}

function choosePayeeGroup(name,prior,onChoose,returnFocus){
 const api=window.MFPInstalledDatabase;
 return api.loadPayeeCatalog().then(data=>{
  const make=(tag,text)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;return e;};
  const button=(text,fn)=>{const b=make("button",text);b.type="button";b.onclick=fn;return b;};
  const dialog=make("dialog");dialog.className="mfp-payee-group-picker";dialog.style.cssText="width:min(92vw,520px);max-height:85dvh;overflow:auto;padding:12px;border:1px solid #9aafc0;border-radius:8px;box-sizing:border-box";
  dialog.append(make("h3","Payee Group"),make("p",name));
  const normalized=v=>String(v??"").trim().toLowerCase(),matches=data.payees.filter(p=>normalized(p.name)===normalized(name)),existing=matches.length===1?matches[0]:null;
  const map=new Map(data.groups.map(g=>[String(g.id),g])),path=id=>{const out=[],seen=new Set();while(id&&map.has(String(id))&&!seen.has(String(id))){id=String(id);seen.add(id);const g=map.get(id);out.unshift(g.name);id=g.parentId;}return out.join(" → ");};
  const groups=data.groups.map(g=>[String(g.id),path(g.id)]).sort((a,b)=>a[1].localeCompare(b[1]));
  const target=window.MFPDropdown.create([["__none__","No group"],...groups,["__new__","+ Create a group"]],prior?.create?"__new__":prior?.groupId??existing?.groupId??"__none__",{label:"Payee group",minWidth:250});target.style.width="100%";
  const create=make("div"),label=make("label","New group name"),input=make("input");input.type="text";input.value=prior?.create?prior.name:name;input.style.width="100%";label.append(input);create.append(label);
  const note=make("p","This changes the group for all transactions using this exact payee, without changing their original payee name. The assignment is saved with the transaction.");note.style.fontSize="12px";
  const error=make("div");error.style.color="#a42222";error.setAttribute("role","alert");
  const update=()=>{create.hidden=target.value!=="__new__";};target.addEventListener("change",update);update();
  const actions=make("div");actions.style.cssText="display:flex;justify-content:flex-end;gap:8px;margin-top:10px";
  const apply=button("Select",()=>{const id=target.value;if(id==="__new__"){const groupName=input.value.trim();if(!groupName||groupName.length>200){error.textContent="Enter a group name (1–200 characters).";return;}onChoose({create:true,name:groupName,label:groupName,payee:name});}else if(id==="__none__"){onChoose({groupId:null,label:"No group",payee:name});}else{onChoose({groupId:id,label:path(id),payee:name});}dialog.close();});apply.className="editor-primary";
  actions.append(button("Cancel",()=>dialog.close()),apply);dialog.append(target,create,note,error,actions);document.body.append(dialog);
  dialog.addEventListener("close",()=>{dialog.remove();returnFocus?.focus({preventScroll:true});},{once:true});dialog.addEventListener("cancel",e=>{e.preventDefault();e.stopPropagation();dialog.close();});
  dialog.addEventListener("keydown",e=>{if(e.ctrlKey&&e.key==="Enter"){e.preventDefault();e.stopPropagation();apply.click();}});dialog.showModal();target.focus();
 });
}

function open({transaction=null,accounts,transactions,defaultAccount,defaultDate=null,onSave,onCancel,onDelete,onConflict,bulkEdit=null,onFinish=null,scheduledSettings=null,scheduledPosting=false}){
 const previousFocus=document.activeElement;
 const existing=document.getElementById("transaction-editor-overlay");if(existing)existing.remove();
 const overlay=document.createElement("div");overlay.className="editor-overlay";overlay.id="transaction-editor-overlay";
 const dialog=document.createElement("section");dialog.className="editor-dialog";dialog.setAttribute("role","dialog");dialog.setAttribute("aria-modal","true");dialog.setAttribute("aria-label",transaction?"Edit transaction":"Add transaction");
 const title=document.createElement("h3");title.textContent=bulkEdit?"Bulk Edit "+bulkEdit.index+" of "+bulkEdit.total:transaction?"Edit Transaction":"Add Transaction";if(scheduledSettings)title.textContent=scheduledSettings.entity_id?"Edit Scheduled Transaction":"New Scheduled Transaction";else if(scheduledPosting)title.textContent="Enter Scheduled Occurrence";dialog.append(title);if(bulkEdit){const hint=document.createElement("p");hint.style.cssText="margin:0 0 8px;font-size:12px;color:#526575";hint.textContent="Save or Cancel to continue • Esc: skip • Alt+Esc: stop";dialog.append(hint);}
 const form=document.createElement("form");form.className="transaction-form";dialog.append(form);
 function field(label,type,value,required=false){
   const wrap=document.createElement("label");wrap.textContent=label;
   const input=document.createElement("input");input.type=type;input.value=value??"";input.required=required;
   if(type==="number"){input.step="0.01";input.inputMode="decimal";}
   wrap.append(input);form.append(wrap);if(type==="text"||type==="number")makeClearable(input);return input;
 }
 const accountWrap=document.createElement("label");accountWrap.textContent="Account";
 const account=window.MFPDropdown.create(window.MFPDropdown.accountItems(accounts,a=>a.name),transaction?.account||defaultAccount||accounts[0]?.name||"",{label:"Account",minWidth:240});
 accountWrap.append(account);form.append(accountWrap);
 const date=field("Date","date",transaction?.date||defaultDate||new Date().toLocaleDateString("en-CA"),true);
 const firstLine=document.createElement("div");firstLine.className="editor-account-date-line";firstLine.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 36px;align-items:end;gap:6px;grid-column:1/-1";const dateWrap=date.closest("label");form.insertBefore(firstLine,accountWrap);firstLine.append(accountWrap,dateWrap);const notesButton=document.createElement("button");notesButton.type="button";notesButton.innerHTML='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h6"/></svg>';notesButton.title="Transaction notes";notesButton.setAttribute("aria-label","Show or hide transaction notes");notesButton.style.cssText="height:34px;min-width:34px;font-size:22px;border:1px solid #aab3bf;border-radius:5px;background:transparent;color:inherit;cursor:pointer";firstLine.append(notesButton);const notesWrap=document.createElement("label");notesWrap.textContent="Notes";notesWrap.style.cssText="grid-column:1/-1;display:block";const notesInput=document.createElement("textarea");notesInput.rows=4;notesInput.value=transaction?.notes||transaction?.memo||transaction?.note||"";notesInput.style.cssText="display:block;width:100%;min-height:80px;box-sizing:border-box;resize:vertical;white-space:pre-wrap";notesWrap.append(notesInput);notesWrap.hidden=!notesInput.value.trim();firstLine.after(notesWrap);notesButton.onclick=()=>{notesWrap.hidden=!notesWrap.hidden;notesButton.setAttribute("aria-expanded",String(!notesWrap.hidden));if(!notesWrap.hidden)notesInput.focus();};notesButton.setAttribute("aria-expanded",String(!notesWrap.hidden));
 const payee=field("Payee","text",transaction?.payee||"",false);
 const payeeLabel=payee.closest("label"),payeeRow=document.createElement("div"),payeeGroupButton=document.createElement("button");payeeRow.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) 36px;align-items:end;gap:6px;grid-column:1/-1";payeeLabel.before(payeeRow);payeeRow.append(payeeLabel,payeeGroupButton);payeeGroupButton.type="button";payeeGroupButton.innerHTML='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/></svg>';payeeGroupButton.setAttribute("aria-label","Choose payee group");payeeGroupButton.title="Choose payee group";payeeGroupButton.style.cssText="display:flex;align-items:center;justify-content:center;height:34px;width:34px;padding:0;border:1px solid #aab3bf;border-radius:5px;background:transparent;color:inherit;cursor:pointer";
 let pendingPayeeGroup=null;const groupInfo=document.createElement("small");groupInfo.style.cssText="grid-column:1/-1;color:#345a78;margin-top:-3px";groupInfo.hidden=true;payeeRow.after(groupInfo);
 function updateGroupButton(){const name=payee.value.trim();if(pendingPayeeGroup&&pendingPayeeGroup.payee.toLowerCase()!==name.toLowerCase())pendingPayeeGroup=null;payeeGroupButton.disabled=!name;groupInfo.hidden=!pendingPayeeGroup;groupInfo.textContent=pendingPayeeGroup?"Payee group: "+pendingPayeeGroup.label+" (on save)":"";payeeGroupButton.title=pendingPayeeGroup?"Payee group: "+pendingPayeeGroup.label:"Choose payee group";}
 payeeGroupButton.onclick=async()=>{const name=payee.value.trim();if(!name)return;payeeGroupButton.disabled=true;try{await choosePayeeGroup(name,pendingPayeeGroup,choice=>{if(payee.value.trim().toLowerCase()===name.toLowerCase()){pendingPayeeGroup=choice;updateGroupButton();}},payeeGroupButton);}catch(e){alert("Cannot load payee groups: "+e.message);}finally{updateGroupButton();}};
 payee.addEventListener("input",updateGroupButton);payee.addEventListener("change",updateGroupButton);updateGroupButton();
 if(scheduledSettings){payeeGroupButton.style.display="none";payeeRow.style.gridTemplateColumns="minmax(0,1fr)";}attachAutocomplete(payee,"payee");
 const category=field("Category","text",transaction?.splits?"":transaction?.transferTo?"Transfer : "+transaction.transferTo:(window.TransactionLookups.incomeCategory(transaction?.category)||transaction?.category||(transaction?.amount>0&&accounts.find(a=>a.name===transaction.account)?.onBudget?"Income Available This Month":"")),false);
 // Use a non-label container so tapping autocomplete suggestions cannot activate the field label.
 const categoryField=category.closest("label");const categoryTitle=document.createElement("label");categoryTitle.textContent="Category";category.id="transaction-category-input";categoryTitle.htmlFor=category.id;categoryField.replaceChild(categoryTitle,categoryField.firstChild);const categoryContainer=document.createElement("div");categoryContainer.className="category-editor-field";categoryField.replaceWith(categoryContainer);categoryContainer.append(categoryTitle,categoryField.querySelector(".clearable-input"));
 const categoryAutocomplete=attachAutocomplete(category,"split",accounts,()=>account.value);
 const incomeTypes=["Ignore","Social Security","Self-Employment","W2 Wages","Pension","Interest","Dividends","Capital Gains","Other Taxable","Non-Taxable","Traditional Distribution","Roth Conversion"];
 function incomeControl(initial){const wrap=document.createElement("label"),select=document.createElement("select");wrap.textContent="Income Type";wrap.style.gridColumn="1/-1";select.setAttribute("aria-label","Income Type");select.add(new Option("Choose Income Type",""));for(const t of incomeTypes)select.add(new Option(t==="Ignore"?"Budget Only (Not Income)":t==="Non-Taxable"?"Non-Taxable Income":t,t));select.value=initial??"";wrap.append(select);return {wrap,select,show(visible,required=visible){wrap.hidden=!visible;wrap.style.display=visible?"":"none";select.disabled=!visible;select.required=required&&visible;}};}
 const income=incomeControl(transaction?.incomeType);categoryContainer.after(income.wrap);
 const transferBudgetWrap=document.createElement("label");
 transferBudgetWrap.textContent="Budget category (on-budget side)";
 transferBudgetWrap.style.cssText="grid-column:1/-1;display:block";
 const transferBudgetInput=document.createElement("input");transferBudgetInput.type="text";
 transferBudgetInput.value=transaction?.transferTo?(transaction.category||""):"";
 transferBudgetInput.placeholder="Select a budget category";
 transferBudgetWrap.append(transferBudgetInput);
 categoryContainer.after(transferBudgetWrap);transferBudgetWrap.after(income.wrap);
 attachAutocomplete(transferBudgetInput,"split",accounts,()=>account.value);
 function syncTransferBudgetCategory(){
  const destination=accountForCategory(category.value);
  const sourceAccount=accounts.find(a=>a.name===account.value);
  const cross=!!destination&&!!sourceAccount&&!!sourceAccount.onBudget!==!!destination.onBudget;
  transferBudgetWrap.hidden=!cross||splitCheck.checked;
  if(cross&&!transferBudgetInput.dataset.initialized){
   transferBudgetInput.value=sourceAccount.onBudget?(transaction?.category&&!/^Transfer\s*:/i.test(transaction.category)?transaction.category:""):(transaction?.category&&!/^Transfer\s*:/i.test(transaction.category)?transaction.category:"Income Available This Month");
   transferBudgetInput.dataset.initialized="1";
  }
  income.show(!splitCheck.checked&&!!window.TransactionLookups.incomeCode(cross?transferBudgetInput.value:category.value),!cross);
 }
 transferBudgetInput.addEventListener("input",syncTransferBudgetCategory);transferBudgetInput.addEventListener("change",syncTransferBudgetCategory);
 const amountWrap=document.createElement("div");amountWrap.className="editor-amount-row";const amountLabel=document.createElement("label");amountLabel.textContent="Amount";const amount=document.createElement("input");amount.type="number";amount.step="0.01";amount.min="0";amount.inputMode="decimal";amount.required=true;amount.placeholder="0.00";amount.value=transaction?Math.abs(transaction.amount).toFixed(2):"";amountLabel.append(amount);makeClearable(amount);addAmountCalculator(amount);const directionLabel=document.createElement("label");directionLabel.textContent="Transaction";const direction=document.createElement("select");direction.setAttribute("aria-label","Transaction direction");directionLabel.append(direction);amountWrap.append(amountLabel,directionLabel);form.append(amountWrap);
function updateDirection(reset=false){const type=accounts.find(a=>a.name===account.value)?.type;const credit=window.MFPAccountType?.isRevolving(type)??(type==="credit");const previous=reset?"out":direction.value||(transaction?.amount>=0?"in":"out");direction.replaceChildren();for(const [value,label] of [["out",credit?"Purchase":"Expense"],["in",credit?"Payment":"Deposit"]]){const opt=document.createElement("option");opt.value=value;opt.textContent=label;direction.append(opt);}direction.value=previous;}updateDirection();
 const statusRow=document.createElement("div");statusRow.className="editor-transaction-status";const clearedWrap=document.createElement("label");clearedWrap.className="editor-check";const cleared=document.createElement("input");cleared.type="checkbox";cleared.checked=transaction?.cleared===true||transaction?.reconciled===true;cleared.disabled=transaction?.reconciled===true;clearedWrap.append(cleared,document.createTextNode(" Cleared"));statusRow.append(clearedWrap);form.append(statusRow);function updateClearedWarning(){dialog.classList.toggle("editor-bank-cleared",transaction?.reconciled===true||transaction?.reconciliation_id!=null);}cleared.addEventListener("change",updateClearedWarning);updateClearedWarning();
 function accountForCategory(value){const match=/^transfer\s*:\s*(.+)$/i.exec(value.trim());return match?accounts.find(a=>a.name!==account.value&&a.name.toLocaleLowerCase()===match[1].trim().toLocaleLowerCase()):null;}
 const splitToggle=document.createElement("label");splitToggle.className="editor-check";
 const splitCheck=document.createElement("input");splitCheck.type="checkbox";splitCheck.checked=!!transaction?.splits;
 splitToggle.append(splitCheck,document.createTextNode(" Split"));statusRow.append(splitToggle);
 const splitArea=document.createElement("div");splitArea.className="editor-splits";form.append(splitArea);
 function splitLine(cat="",amt="",kind="regular",destination="",splitPayee="",incomeType=null){
 const line=document.createElement("div");line.className="editor-split-line";
 const payeeInput=document.createElement("input");payeeInput.type="hidden";payeeInput.setAttribute("aria-label","Split payee");payeeInput.value=splitPayee;const recipient=document.createElement("input");recipient.type="text";recipient.placeholder="Category / account";recipient.setAttribute("aria-label","Split category or account");
 recipient.value=kind==="transfer"?"Transfer : "+destination:cat;
 const amountInput=document.createElement("input");amountInput.type="number";amountInput.step="0.01";amountInput.inputMode="decimal";amountInput.placeholder="Amount";amountInput.setAttribute("aria-label","Split amount");amountInput.title="Positive follows transaction direction; negative reverses it.";amountInput.value=amt;
 const remove=document.createElement("button");remove.type="button";remove.textContent="×";remove.setAttribute("aria-label","Remove split");remove.onclick=()=>{line.remove();showCategoryWarning();};
 const payeeWrap=document.createElement("div");payeeWrap.className="split-payee-wrap";payeeWrap.hidden=true;payeeWrap.append(payeeInput);const categoryWrap=document.createElement("div");categoryWrap.className="split-category-wrap";categoryWrap.append(recipient);const amountWrap=document.createElement("div");amountWrap.className="split-amount-wrap";amountWrap.append(amountInput);const budgetCat=document.createElement("input");budgetCat.type="text";budgetCat.placeholder="Budget category";budgetCat.setAttribute("aria-label","Split transfer budget category");budgetCat.value=kind==="transfer"?cat:"";const budgetWrap=document.createElement("div");budgetWrap.style.gridColumn="1/-1";budgetWrap.hidden=true;budgetWrap.append(budgetCat);const lineIncome=incomeControl(incomeType);line._incomeControl=lineIncome;line.append(payeeWrap,categoryWrap,amountWrap,remove,budgetWrap,lineIncome.wrap);const showBudget=()=>{const source=accounts.find(a=>a.name===account.value),dest=accountForCategory(recipient.value);budgetWrap.hidden=!(dest&&source&&!!dest.onBudget!==!!source.onBudget);if(!budgetWrap.hidden&&!budgetCat.value&&!source.onBudget&&dest.onBudget)budgetCat.value="Income Available This Month";lineIncome.show(!!window.TransactionLookups.incomeCode(dest?budgetCat.value:recipient.value)&&(!dest||!budgetWrap.hidden),!dest);};budgetCat.addEventListener("input",showBudget);budgetCat.addEventListener("change",showBudget);recipient.addEventListener("change",showBudget);recipient.addEventListener("input",showBudget);account.addEventListener("change",showBudget);attachAutocomplete(budgetCat,"category",accounts,()=>account.value);showBudget();makeClearable(payeeInput);makeClearable(recipient);makeClearable(amountInput);addAmountCalculator(amountInput,{allowNegative:true,nativeMinus:true});splitArea.insertBefore(line,splitActions);
 attachAutocomplete(recipient,"split",accounts,()=>account.value,()=>showCategoryWarning());
 recipient.addEventListener("input",showCategoryWarning);
 return line;
 }
 const splitActions=document.createElement("div");splitActions.className="editor-split-actions";splitActions.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;grid-column:1/-1";splitArea.append(splitActions);
 const addSplit=document.createElement("button");addSplit.type="button";addSplit.textContent="+ Add split";addSplit.className="editor-secondary";addSplit.style.cssText="width:100%;min-width:0;margin:0";splitActions.append(addSplit);
 addSplit.onclick=()=>{if([...splitArea.querySelectorAll(".editor-split-line")].some(line=>[...line.querySelectorAll("input")].every(input=>!input.value.trim())))return;splitLine().querySelector('input[aria-label="Split category or account"]').focus();};
 const recalculate=document.createElement("button");recalculate.type="button";recalculate.className="editor-secondary";recalculate.textContent="Recalculate Total";recalculate.onclick=()=>{const values=[...splitArea.querySelectorAll(".editor-split-line input[aria-label='Split amount']")];if(values.some(v=>v.value===""||!Number.isFinite(Number(v.value)))){error.textContent="Enter a valid amount for each split first.";return;}const total=values.reduce((sum,v)=>sum+Math.round(Number(v.value)*100),0);if(total<0){error.textContent="Split total is opposite to the selected transaction direction. Choose the other direction and reverse the split signs.";return;}amount.value=(total/100).toFixed(2);amount.dispatchEvent(new Event("input",{bubbles:true}));error.textContent="";};recalculate.style.cssText="width:100%;min-width:0;margin:0";splitActions.append(recalculate);
 for(const s of transaction?.splits||[])splitLine(s.category||"",s.amount*(transaction.amount<0?-1:1),s.type==="transfer"||s.transferTo?"transfer":"regular",s.transferTo||"",s.payee||"",s.incomeType);
 function updateRequirements(){
 const budget=accounts.find(a=>a.name===account.value)?.onBudget===true;
 const transfer=!!accountForCategory(category.value)&&!splitCheck.checked;
 categoryContainer.hidden=splitCheck.checked;
 splitArea.hidden=!splitCheck.checked;for(const line of splitArea.querySelectorAll(".editor-split-line")){const ctl=line._incomeControl;if(ctl){ctl.select.disabled=!splitCheck.checked||ctl.wrap.hidden;ctl.select.required=splitCheck.checked&&!ctl.wrap.hidden&&!accountForCategory(line.querySelector('input[aria-label="Split category or account"]').value);}}
 splitToggle.hidden=false;
 category.required=false;
 syncTransferBudgetCategory();if(form.querySelector(".category-warning"))showCategoryWarning();
 }
 splitCheck.onchange=()=>{updateRequirements();if(splitCheck.checked&&!splitArea.querySelector('.editor-split-line'))splitLine().querySelector('input[aria-label="Split category or account"]').focus();};account.onchange=()=>{updateDirection(true);updateRequirements();};
 payee.addEventListener("input",updateRequirements);payee.addEventListener("change",updateRequirements);
 updateRequirements();
 const error=document.createElement("p");error.className="editor-error";error.setAttribute("role","alert");form.append(error);
 const warning=document.createElement("p");warning.className="category-warning";warning.setAttribute("role","status");form.append(warning);
 function showCategoryWarning(){
 const budget=accounts.find(a=>a.name===account.value)?.onBudget;
 if(!budget||(!splitCheck.checked&&accountForCategory(category.value))){warning.textContent="";category.removeAttribute("aria-invalid");return;}
 const splits=splitCheck.checked?[...splitArea.querySelectorAll(".editor-split-line")].map(line=>{
 const name=line.querySelector('input[aria-label="Split category or account"]').value;
 return accountForCategory(name)?{type:"transfer",transferTo:accountForCategory(name).name}:{category:name};
 }):null;
 const problem=window.TransactionLookups.categoryProblem({account:account.value,category:category.value,splits},accounts);
 warning.textContent=problem?"⚠ "+problem+" — you can save and fix it later.":"";
 category.setAttribute("aria-invalid",String(!!problem&&!splits));
 }
 function applyIncomeDirection(){if(window.TransactionLookups.incomeCategory(category.value)&&accounts.find(a=>a.name===account.value)?.onBudget&&!splitCheck.checked)direction.value="in";}
 category.addEventListener("input",()=>{syncTransferBudgetCategory();showCategoryWarning();});category.addEventListener("change",()=>{syncTransferBudgetCategory();applyIncomeDirection();showCategoryWarning();});account.addEventListener("change",applyIncomeDirection);
 splitArea.addEventListener("input",showCategoryWarning);splitArea.addEventListener("change",showCategoryWarning);
 account.addEventListener("change",showCategoryWarning);
 payee.addEventListener("input",showCategoryWarning);
 splitCheck.addEventListener("change",showCategoryWarning);
 showCategoryWarning();
 let scheduleFields=null;
 if(scheduledSettings){
  clearedWrap.hidden=true;clearedWrap.style.display="none";const rule=scheduledSettings,core=window.MFPScheduleCore,box=document.createElement("fieldset");box.className="mfp-schedule-section";box.style.cssText="grid-column:1/-1;display:grid;gap:6px;border:1px solid #b6c8d8;padding:6px;min-width:0;margin:0";const legend=document.createElement("legend");legend.textContent="Schedule";box.append(legend);form.append(box);
  const row=(parent,cols)=>{const r=document.createElement("div");r.className="schedule-row";r.style.cssText="display:grid;grid-template-columns:"+cols+";gap:6px;align-items:end;min-width:0";parent.append(r);return r;};
  const line1=row(box,"minmax(0,1.5fr) minmax(0,1fr) minmax(0,1fr)"),line2=row(box,"minmax(0,7.5rem) minmax(0,1fr)"),line3=row(box,"repeat(3,minmax(0,1fr))");line3.classList.add("schedule-flags");
  const field=(parent,label,type,value,options=null)=>{const wrap=document.createElement("label"),n=document.createElement(options?"select":"input");if(options){for(const [v,text] of options){const o=document.createElement("option");o.value=v;o.textContent=text;n.append(o);}}else n.type=type;if(type==="checkbox"){n.checked=!!value;wrap.append(n,document.createTextNode(label));}else{n.value=value??"";wrap.append(document.createTextNode(label),n);if(type==="number"){n.step="1";n.inputMode="numeric";}}parent.append(wrap);return n;};
  const frequency=field(line1,"Repeat:","",rule.frequency||"Monthly",Object.entries(core.frequencies)),day=field(line1,"Day:","number",1),second=field(line1,"Second Day:","number",rule.second_day||15),remaining=field(line2,"Number of Times:","number",rule.remaining),end=field(line2,"End Date (optional):","date",rule.end_date),estimate=field(line3,"Estimated","checkbox",rule.estimate),forecast=field(line3,"Projections","checkbox",rule.include_forecast??true),match=field(line3,"Suggestions","checkbox",rule.match_enabled??true);
  remaining.placeholder="∞";remaining.title="Leave blank for unlimited occurrences";remaining.min=1;remaining.max=100000;
  const reminder=field(row(box,"minmax(0,1fr)"),"Reminder Days:","number",rule.reminder_days??7);
  const custom=row(box,"minmax(0,1fr) minmax(0,1fr)"),interval=field(custom,"Every:","number",rule.interval_count||1),unit=field(custom,"Interval unit:","",rule.interval_unit||"months",[["days","Days"],["weeks","Weeks"],["months","Months"],["years","Years"]]);
  for(const n of [day,second]){n.min=1;n.max=31;}interval.min=1;interval.max=1200;reminder.min=-1;reminder.max=365;
  for(const n of [day,second,remaining,reminder,interval]){n.classList.add("schedule-number");n.style.setProperty("--schedule-number-width",[day,second].includes(n)?"calc(2ch + 16px)":"calc(4ch + 16px)");}
  const dateDay=()=>Number(date.value.slice(8,10))||1,secondDefault=n=>(n+13)%31+1;
  let anchor=rule.anchor_day||dateDay(),first=rule.frequency==="TwiceAMonth"?(rule.anchor_day===rule.second_day?rule.second_day:rule.twice_a_month_start_day||anchor):anchor,other=rule.frequency==="TwiceAMonth"?(first===rule.second_day?rule.twice_a_month_start_day:rule.second_day):secondDefault(first),previous=frequency.value,secondEdited=rule.frequency==="TwiceAMonth";
  const rememberDay=()=>{if(previous==="TwiceAMonth"){first=Number(day.value)||dateDay();other=Number(second.value)||secondDefault(first);}else if(!day.disabled)anchor=Number(day.value)||dateDay();};
  const show=()=>{const f=frequency.value,twice=f==="TwiceAMonth",anchored=["Monthly","EveryOtherMonth","Every3Months","TwiceAYear","Yearly"].includes(f)||f==="Custom"&&["months","years"].includes(unit.value);day.disabled=!twice&&!anchored;day.value=twice?first:anchor;second.value=other;second.disabled=!twice;second.parentElement.hidden=!twice;second.parentElement.style.display=twice?"":"none";line1.style.gridTemplateColumns=twice?"minmax(0,1fr) minmax(0,3.6rem) minmax(0,4.7rem)":"minmax(0,1fr) minmax(0,3.6rem)";custom.hidden=f!=="Custom";custom.style.display=f==="Custom"?"grid":"none";previous=f;};
  frequency.onchange=()=>{rememberDay();if(frequency.value==="TwiceAMonth"&&previous!=="TwiceAMonth"){first=anchor;if(!secondEdited)other=secondDefault(first);}show();};unit.onchange=()=>{rememberDay();show();};day.addEventListener("input",()=>{if(frequency.value==="TwiceAMonth"){first=Number(day.value)||dateDay();if(!secondEdited){other=secondDefault(first);second.value=other;}}else anchor=Number(day.value)||dateDay();});second.addEventListener("input",()=>{secondEdited=true;other=Number(second.value)||secondDefault(first);});date.addEventListener("change",()=>{anchor=dateDay();first=anchor;if(!secondEdited)other=secondDefault(first);show();});show();
  scheduleFields=()=>{rememberDay();const twice=frequency.value==="TwiceAMonth";return {frequency:frequency.value,anchor_day:twice?first:anchor,twice_a_month_start_day:Math.min(first,other),second_day:Math.max(first,other),interval_count:Number(interval.value),interval_unit:unit.value,end_date:end.value||null,remaining:remaining.value===""?null:Number(remaining.value),reminder_days:Number(reminder.value),estimate:estimate.checked,include_forecast:forecast.checked,match_enabled:match.checked,paused:rule.paused||0};};
 }
 const actions=document.createElement("div");actions.className="editor-actions";
 const cancel=document.createElement("button");cancel.type="button";cancel.textContent="Cancel";cancel.className="editor-secondary";
 const save=document.createElement("button");save.type="submit";save.textContent=scheduledSettings?"Save Schedule":scheduledPosting?"Post Transaction":"Save Transaction";save.className="editor-primary";
 let stop=null;if(bulkEdit){cancel.textContent="Skip";stop=document.createElement("button");stop.type="button";stop.className="editor-secondary";stop.textContent="Stop Bulk Edit";stop.title="Stop Bulk Edit (Alt+Esc or Ctrl+Esc)";stop.setAttribute("aria-keyshortcuts","Alt+Escape Control+Escape");stop.onclick=()=>{if(!save.disabled)close("abort");};actions.append(stop);}if(onDelete&&transaction){const del=document.createElement('button');del.type='button';del.textContent='Delete';del.className='editor-secondary';del.onclick=async()=>{if(!confirm('Delete this transaction?'))return;del.disabled=save.disabled=cancel.disabled=true;try{await onDelete(transaction);close("deleted");}catch(e){if(e.code==="MFP_OCC"&&onConflict){alert(e.message);close("conflict");await onConflict();}else error.textContent=e.message;}finally{del.disabled=save.disabled=cancel.disabled=false;}};actions.append(del);}actions.append(cancel,save);form.append(actions);
 function restoreFocus(){if(previousFocus?.isConnected)previousFocus.focus();}
 let finished=false;function finish(reason){if(finished)return;finished=true;onFinish?.(reason);}
 function removeKeys(){overlay.removeEventListener("keydown",onKey);overlay.removeEventListener("keydown",bulkEscape,true);window.removeEventListener("keydown",stopBulkKey,true);}
 function close(reason="cancelled"){removeKeys();window.closePrototypeModal(overlay);restoreFocus();finish(reason);}
 function stopBulkKey(e){if(!bulkEdit||finished||!overlay.isConnected||e.ctrlKey===e.altKey||e.metaKey||e.shiftKey||e.isComposing||!(e.key==="Escape"||e.key==="Esc"||e.code==="Escape"||e.keyCode===27))return;e.preventDefault();e.stopImmediatePropagation();if(!e.repeat&&!save.disabled)stop?.click();}
 function bulkEscape(e){if(!bulkEdit||e.key!=="Escape"||e.isComposing)return;if(e.ctrlKey||e.altKey){stopBulkKey(e);return;}e.preventDefault();e.stopImmediatePropagation();if(!save.disabled&&!e.repeat)close("cancelled");}
 function onKey(e){if(e.defaultPrevented||e.isComposing)return;if(e.key==="Escape"){e.preventDefault();e.stopPropagation();if(!save.disabled){close();onCancel?.();}}else if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();e.stopPropagation();if(!save.disabled&&!e.repeat)form.requestSubmit(save);}else if(e.key==="Tab"){const items=[...dialog.querySelectorAll("input,select,textarea,button,[tabindex]")].filter(el=>!el.disabled&&el.tabIndex>=0&&el.getClientRects().length&&!el.closest("[hidden]"));const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}else if(e.key==="Enter"&&e.target.matches("input:not([type=checkbox])")&&!e.ctrlKey&&!e.metaKey){e.preventDefault();if(e.target.type==="date"&&!e.repeat){e.stopPropagation();try{if(typeof e.target.showPicker==="function")e.target.showPicker();else e.target.click();}catch{e.target.click();}}}}
 cancel.onclick=()=>{close();onCancel?.();};
 form.onsubmit=async e=>{
   e.preventDefault();if(finished||save.disabled)return;error.textContent="";
   const magnitude=Math.round(Number(amount.value)*100);const cents=(direction.value==="out"?-1:1)*magnitude;
   if(!Number.isFinite(cents)||!amount.value||Number(amount.value)<0){error.textContent="Enter a valid amount.";return;}
   const next={id:transaction?.id||"demo-new-"+Date.now()+"-"+Math.random().toString(36).slice(2),account:account.value,date:date.value,notes:notesInput.value,payee:payee.value.trim(),category:category.value.trim(),amount:cents/100,cleared:cleared.checked};
   if(!next.date||!next.account){error.textContent="Account and date are required.";return;}
   if(splitCheck.checked){
     const lines=[...splitArea.querySelectorAll(".editor-split-line")];
     if(!lines.length){error.textContent="Add at least one split.";return;}
     const splits=[];let sum=0;
     for(const line of lines){
       const p=line.querySelector('input[aria-label="Split category or account"]');
       const amt=line.querySelector('input[aria-label="Split amount"]');
       const value=(direction.value==="out"?-1:1)*Math.round(Number(amt.value)*100);
       if(amt.value===""||!Number.isFinite(value)){error.textContent="Every split needs a valid amount.";amt.focus();return;}
       const splitPayee=line.querySelector('input[aria-label="Split payee"]').value.trim();const dest=/^transfer\s*:/i.test(p.value)?accountForCategory(p.value):null;
       if(dest){const source=accounts.find(a=>a.name===account.value),cross=!!source?.onBudget!==!!dest.onBudget,transferCategory=line.querySelector('input[aria-label="Split transfer budget category"]').value.trim();if(cross&&!transferCategory){error.textContent="Choose a budget category for each cross-budget split transfer.";return;}splits.push({type:"transfer",transferTo:dest.name,payee:next.payee,amount:value/100,category:cross?transferCategory:"",incomeType:line._incomeControl.select.disabled?null:line._incomeControl.select.value||null});}
       else {const type=line._incomeControl.select.value;if(window.TransactionLookups.incomeCode(p.value)&&!type){error.textContent="Choose an Income Type for each income split.";return;}splits.push({payee:splitPayee,category:p.value.trim(),amount:value/100,incomeType:line._incomeControl.select.disabled?null:type||null});}
       sum+=value;
     }
     if(sum!==cents){error.textContent="Split amounts must add up to "+(cents/100).toFixed(2)+".";return;}
     next.category="Split";next.splits=splits;
   }else{
     const dest=/^transfer\s*:/i.test(next.category||"")?accountForCategory(next.category):null;
     if(dest){next.type="transfer";next.transferTo=dest.name;next.transferCategory=transferBudgetWrap.hidden?"":transferBudgetInput.value.trim();next.category="";if(!transferBudgetWrap.hidden&&!next.transferCategory){error.textContent="Choose a budget category for this cross-budget transfer.";return;}}
     
   }
   if(!splitCheck.checked){next.incomeType=income.select.disabled?null:income.select.value||null;if(!next.transferTo&&window.TransactionLookups.incomeCode(next.category)&&!next.incomeType){error.textContent="Choose an Income Type.";income.select.focus();return;}}
   if(pendingPayeeGroup){if(next.type==="transfer"){error.textContent="Payee grouping is not available for transfer transactions.";return;}next.payeeGroup={groupId:pendingPayeeGroup.groupId??null,create:!!pendingPayeeGroup.create,name:pendingPayeeGroup.name??"",payee:pendingPayeeGroup.payee};}
   save.disabled=cancel.disabled=true;try{if(scheduleFields)next.scheduleRule=scheduleFields();await onSave(next,transaction);if(!scheduledSettings)window.TransactionLookups.addPayee(next.payee);close("saved");}catch(e){if(e.code==="MFP_OCC"&&onConflict){alert(e.message);close("conflict");await onConflict();}else error.textContent=e.message;}finally{if(!finished)save.disabled=cancel.disabled=false;}
 };
 overlay.append(dialog);document.body.append(overlay);window.openPrototypeModal(overlay,()=>{removeKeys();restoreFocus();onCancel?.();finish("cancelled");});overlay.addEventListener("keydown",onKey);if(bulkEdit){window.addEventListener("keydown",stopBulkKey,true);overlay.addEventListener("keydown",bulkEscape,true);}
  // Existing payees are already entered; move directly to the category.
 const initialField=transaction&&payee.value.trim()
   ?(splitCheck.checked?(splitArea.querySelector('input[aria-label="Split category or account"]')||addSplit):category)
   :payee;
 initialField.focus();
}
return {open,openAmountCalculator,bindAmountCalculator,amountOperator,attachAutocomplete,attachAmountCalculator(input){makeClearable(input);addAmountCalculator(input);}};
})();
