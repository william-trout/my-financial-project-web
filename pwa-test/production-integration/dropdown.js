/* Shared touch-safe dropdown for transaction editing and import configuration. */
(function(){
"use strict";
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
function create(items,initial="",settings={}){
 const choices=items.map(([value,label,group])=>[String(value??""),String(label),group||""]);
 const trigger=el("button");trigger.type="button";trigger.className="mfp-shared-dropdown";trigger.setAttribute("aria-haspopup","dialog");trigger.setAttribute("aria-expanded","false");
 if(settings.label)trigger.setAttribute("aria-label",settings.label);
 let value="",popup=null;
 function set(v){value=String(v??"");trigger.textContent=choices.find(c=>c[0]===value)?.[1]??settings.placeholder??"Select";}
 Object.defineProperty(trigger,"value",{get:()=>value,set,configurable:true});set(initial);
 function open(){
  if(trigger.disabled||popup)return;
  const rect=trigger.getBoundingClientRect(),vv=window.visualViewport,w=vv?.width||window.innerWidth,h=vv?.height||window.innerHeight,x=vv?.offsetLeft||0,y=vv?.offsetTop||0;
  const d=el("dialog");popup=d;d.className="mfp-shared-dropdown-menu";d.setAttribute("aria-label",trigger.getAttribute("aria-label")||settings.label||"Choose option");
  const list=el("div");list.className="mfp-shared-dropdown-list";d.append(list);let group=null,active=null,parent=list,closedPanel=null,closedToggle=null;
  function finish(){if(popup!==d)return;popup=null;trigger.setAttribute("aria-expanded","false");d.remove();if(trigger.isConnected)trigger.focus({preventScroll:true});}
  function close(){if(d.open)d.close();finish();}
  for(const [id,label,section] of choices){
   if(section!==group){group=section;parent=list;if(section==="Closed Accounts"){closedToggle=el("button","▸ Closed Accounts ("+choices.filter(c=>c[2]===section).length+")");closedToggle.type="button";closedToggle.className="mfp-shared-dropdown-group";closedToggle.dataset.mfpTreeToggle="1";closedToggle.style.cssText="display:block;width:100%;text-align:left";closedToggle.setAttribute("aria-expanded","false");closedPanel=el("div");closedPanel.dataset.mfpClosedAccountList="1";closedPanel.hidden=true;closedToggle.onclick=e=>{e.stopPropagation();closedPanel.hidden=!closedPanel.hidden;closedToggle.setAttribute("aria-expanded",String(!closedPanel.hidden));closedToggle.textContent=(closedPanel.hidden?"▸ ":"▾ ")+"Closed Accounts ("+choices.filter(c=>c[2]==="Closed Accounts").length+")";};list.append(closedToggle,closedPanel);parent=closedPanel;}else if(section){const heading=el("div",section);heading.className="mfp-shared-dropdown-group";list.append(heading);}}
   const b=el("button",label);b.type="button";b.className="mfp-shared-dropdown-option";b.setAttribute("aria-pressed",String(id===value));if(id===value&&!active&&section!=="Closed Accounts")active=b;
   b.onclick=e=>{e.stopPropagation();const changed=value!==id;set(id);close();if(changed)trigger.dispatchEvent(new Event("change",{bubbles:true}));};parent.append(b);
  }
  if(!choices.length)list.append(el("p","No choices available."));
  const maxW=Math.max(80,w-16),width=Math.min(maxW,Math.max(rect.width,settings.minWidth||180));
  const below=y+h-rect.bottom-8,above=rect.top-y-8,useBelow=below>=Math.min(180,above)||below>=above;
  // Position at the field when possible; use the full viewport when space is tight.
  const maxH=Math.max(80,Math.min(420,h-16,Math.max(below,above)));
  d.style.width=width+"px";d.style.maxHeight=maxH+"px";d.style.left=Math.max(x+8,Math.min(rect.left,x+w-width-8))+"px";
  if(useBelow)d.style.top=Math.max(y+8,Math.min(rect.bottom+3,y+h-maxH-8))+"px";
  else {d.style.top="auto";d.style.bottom=Math.max(8,window.innerHeight-rect.top+3)+"px";}
  d.addEventListener("close",finish,{once:true});
  d.addEventListener("cancel",e=>{e.preventDefault();e.stopPropagation();close();});
  // Modal backdrop absorbs both taps and scroll; dismissal never reaches the underlying field.
  d.addEventListener("click",e=>{if(e.target===d){e.preventDefault();e.stopPropagation();close();}});
  d.addEventListener("keydown",e=>{
   if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close();return;}
   const buttons=[...list.querySelectorAll("button")].filter(b=>!b.closest("[hidden]"));if(!buttons.length)return;
   const index=buttons.indexOf(document.activeElement);let next=-1;
   if(e.key==="ArrowDown")next=(index+1+buttons.length)%buttons.length;
   else if(e.key==="ArrowUp")next=(index<0?buttons.length-1:(index-1+buttons.length)%buttons.length);
   else if(e.key==="Home")next=0;else if(e.key==="End")next=buttons.length-1;
   else if(e.key==="Tab")next=(index+(e.shiftKey?-1:1)+buttons.length)%buttons.length;
   else if(e.key.length===1&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&e.key!==" "){const q=e.key.toLowerCase();for(let i=1;i<=buttons.length;i++){const j=(index+i+buttons.length)%buttons.length;if(buttons[j].textContent.toLowerCase().startsWith(q)){next=j;break;}}}
   if(next<0)return;e.preventDefault();e.stopPropagation();buttons[next].focus({preventScroll:true});buttons[next].scrollIntoView({block:"nearest"});
  });
  document.body.append(d);trigger.setAttribute("aria-expanded","true");try{d.showModal();}catch(e){finish();throw e;}
  (active||(closedPanel&&choices.some(c=>c[0]===value&&c[2]==="Closed Accounts")?closedToggle:null)||list.querySelector("button")||d).focus({preventScroll:true});active?.scrollIntoView({block:"nearest"});
 }
 trigger.addEventListener("click",e=>{e.preventDefault();e.stopPropagation();open();});
 trigger.addEventListener("keydown",e=>{if(!settings.gridNavigation&&["ArrowDown","ArrowUp"].includes(e.key)&&!popup){e.preventDefault();e.stopPropagation();open();}});
 return trigger;
}
function accountItems(accounts,valueOf=a=>String(a.id)){const groups=[accounts.filter(a=>!a.closed&&(a.onBudget??a.on_budget)),accounts.filter(a=>!a.closed&&!(a.onBudget??a.on_budget)),accounts.filter(a=>a.closed)];return groups.flatMap((items,i)=>items.map(a=>[valueOf(a),a.name,["On-Budget Accounts","Off-Budget Accounts","Closed Accounts"][i]]));}
window.MFPDropdown={create,accountItems};
})();