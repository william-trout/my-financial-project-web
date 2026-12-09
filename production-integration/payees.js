/* Payee grouping is independent of transaction and original payee records. */
(function(){
"use strict";
const api=()=>window.MFPInstalledDatabase;
const aliases={amzn:"amazon",amazn:"amazon",mkt:"marketplace",mktp:"marketplace",mkpl:"marketplace",mktplace:"marketplace",mkp:"marketplace",marketplace:"marketplace",wm:"walmart",wal:"wal"};
const noise=new Set(["pos","debit","credit","purchase","payment","checkcard","visa","mastercard","inc","llc","ltd","corp","co","the","www","com","us"]);
function normalize(name){
 return String(name??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
 .replace(/['’]/g,"").replace(/\b(?:ref|reference|auth|order|txn|transaction|store|terminal)\s*[:#-]?\s*[a-z0-9-]*\d[a-z0-9-]*/g," ")
 .replace(/\b[a-z0-9]*\d[a-z0-9]*\b/g,t=>/^\d+$/.test(t)||t.length>=7?" ":t)
 .split(/[^a-z0-9]+/).filter(Boolean).map(t=>aliases[t]||t).filter(t=>!noise.has(t)).join(" ").trim();
}
function distance(a,b){
 let prev=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){const row=[i];for(let j=1;j<=b.length;j++)row[j]=Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+Number(a[i-1]!==b[j-1]));prev=row;}
 return prev[b.length];
}
function similarity(a,b){
 if(!a||!b)return 0;if(a===b)return 1;
 const aa=a.split(" "),bb=b.split(" "),first=aa[0],other=bb[0];
 if(first.length>=4&&first===other)return .90;
 if(Math.min(a.length,b.length)>=5&&(a.startsWith(b+" ")||b.startsWith(a+" ")))return .94;
 const x=a.replace(/ /g,""),y=b.replace(/ /g,"");
 if(Math.min(x.length,y.length)<5||Math.abs(x.length-y.length)>Math.max(x.length,y.length)*.3)return 0;
 return 1-distance(x.slice(0,100),y.slice(0,100))/Math.max(x.length,y.length);
}
function suggestions(payees){
 const rows=payees.filter(p=>!p.groupId).map(p=>({...p,normalized:normalize(p.name)})).filter(p=>p.normalized.length>=3);
 const buckets=new Map(),used=new Set(),result=[];
 for(const p of rows){const first=p.normalized.split(" ")[0],key=first.slice(0,3);if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(p);}
 for(const candidates of buckets.values()){
  // Exact normalized matches first; then compare by merchant prefix / edit distance.
  candidates.sort((a,b)=>a.normalized.length-b.normalized.length||a.name.localeCompare(b.name));
  for(let i=0;i<candidates.length;i++){
   const a=candidates[i];if(used.has(a.id))continue;
   const group=[a];
   for(let j=i+1;j<candidates.length;j++){
    const b=candidates[j];if(!used.has(b.id)&&similarity(a.normalized,b.normalized)>=.83)group.push(b);
   }
   if(group.length>1){
    group.forEach(p=>used.add(p.id));
    const words=a.normalized.split(" ");while(words.length>1&&!group.every(p=>p.normalized===words.join(" ")||p.normalized.startsWith(words.join(" ")+" ")))words.pop();const common=group.every(p=>p.normalized===words.join(" ")||p.normalized.startsWith(words.join(" ")+" "))?words.join(" "):a.normalized;
    result.push({name:common.replace(/\b\w/g,c=>c.toUpperCase()),payees:group,count:group.reduce((n,p)=>n+Number(p.count||0),0)});
   }
  }
 }
 return result.sort((a,b)=>b.payees.length-a.payees.length||b.count-a.count||a.name.localeCompare(b.name));
}
function el(tag,text,cls){const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x;}
function button(label,fn){const b=el("button",label,"mfp-settings-action");b.type="button";b.onclick=fn;return b;}
function payeeAccordion(title){
 const details=el("details",undefined,"mfp-settings-accordion");
 details.setAttribute("name","mfp-payees-accordion");
 details.style.cssText="border:1px solid #b9c7d5;border-radius:9px;margin:8px 0;background:var(--panel-bg,#fff);overflow:hidden";
 const summary=el("summary",title);
 summary.style.cssText="padding:14px 16px;font-weight:700;cursor:pointer;min-height:20px";
 const content=el("div",undefined,"panel");content.style.margin="0";
 details.append(summary,content);return {details,content};
}
function exclusivePayeeAccordions(panels){
 for(const panel of panels)panel.addEventListener("toggle",()=>{
  if(panel.open)for(const other of panels)if(other!==panel)other.open=false;
 });
}
function treeName(value){
 const name=el("span",value,"mfp-payee-tree-name");return name;
}
function handleKey(e,host){
 if(e.defaultPrevented||e.isComposing||e.altKey||e.metaKey)return false;
 const active=document.activeElement;
 if(!active||!host.contains(active))return false;
 const node=active.closest("details"),summary=node?.querySelector(":scope > summary");
 const isVertical=e.key==="ArrowUp"||e.key==="ArrowDown";
 const visible=el=>!el.disabled&&el.getClientRects().length>0&&!el.closest("[hidden]");
 if(e.ctrlKey&&isVertical&&node&&summary){
  const expand=e.key==="ArrowDown";node.open=expand;
  summary.focus();return true;
 }
 if(e.ctrlKey)return false;
 if(active.matches("summary")&&(e.key==="ArrowLeft"||e.key==="ArrowRight")){
  node.open=e.key==="ArrowRight";return true;
 }
 if(!isVertical||active.matches("select,textarea"))return false;
 const treeItem=active.matches("summary,input[data-tree-payee]");
 const selector=treeItem?"summary,input[data-tree-payee]":"summary,button,input:not([type=hidden]),select,textarea";
 const items=[...host.querySelectorAll(selector)].filter(visible);
 const i=items.indexOf(active);if(i<0)return false;
 const target=items[Math.max(0,Math.min(items.length-1,i+(e.key==="ArrowDown"?1:-1)))];
 target?.focus();return true;
}
const paint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
function render(host){
 const root=el("section",undefined,"mfp-payees");host.replaceChildren(root);
 root.append(el("p","Group original payees for reporting without changing transactions or original payee names."));
 const status=el("p","Loading payees…");status.setAttribute("role","status");root.append(status);
 const {details:existing,content:groupList}=payeeAccordion("Existing Payee Groups");
 const {details:discover,content:findPanel}=payeeAccordion("Find New Payee Groups");
 root.append(existing,discover);exclusivePayeeAccordions([existing,discover]);
 const search=el("input");search.type="search";search.placeholder="Search original payee or group";search.setAttribute("aria-label","Search payees");
 const mode=el("select");mode.setAttribute("aria-label","Payee view");for(const [v,t] of [["similar","Similar payees"],["ungrouped","All ungrouped payees"],["all","All payees"]])mode.add(new Option(t,v));
 const tools=el("div");tools.style.cssText="display:flex;gap:6px;flex-wrap:wrap;align-items:center";search.style.cssText="flex:1 1 140px;min-width:0";mode.style.cssText="flex:0 1 auto;max-width:100%";tools.append(search,mode);findPanel.append(tools);
 const results=el("div");results.style.cssText="display:grid;gap:8px;margin:8px 0;min-width:0";
 const selection=el("p","0 payees selected");selection.style.fontWeight="600";
 const assign=el("div");assign.style.cssText="display:grid;gap:6px";findPanel.append(assign);
 const action=el("select");action.setAttribute("aria-label","Group action");action.add(new Option("Create a new group","create"));action.add(new Option("Add to an existing group","link"));
 const group=el("select");group.setAttribute("aria-label","Existing payee group");
 const name=el("input");name.placeholder="New group name";name.setAttribute("aria-label","New group name");name.maxLength=200;name.classList.add("mfp-payee-name-input");
 const parent=el("select");parent.setAttribute("aria-label","Parent group (optional)");
 const clear=button("Clear Selection",()=>{selected.clear();syncChecks();});
 const save=button("Assign Selected Payees",async()=>{
  if(busy||!data||!selected.size)return;
  const target=action.value==="link"?group.value:"",groupName=name.value.trim();if(action.value==="link"&&!target){status.textContent="Choose an existing group.";group.focus();return;}if(action.value!=="link"&&!groupName){status.textContent="Enter a group name.";name.focus();return;}
  const moving=data.payees.filter(p=>selected.has(p.id)&&p.groupId&&p.groupId!==target).length;
  const targetLabel=target?groupPath(target):groupName;
  if(!confirm("Assign "+selected.size+" original payee(s) to "+targetLabel+"?"+(moving?" "+moving+" will move from their current groups.":"")+"\n\nTransactions and original names will remain unchanged."))return;
  busy=true;save.disabled=true;
  try{await api().assignPayeeGroup({payeeIds:[...selected],groupId:target||null,name:groupName,parentId:parent.value||null},{revision:data.revision});selected.clear();name.value="";await refresh();status.textContent=target?"Payees added to "+targetLabel+".":"Created "+targetLabel+". Original records unchanged.";}
  catch(e){status.textContent="Assignment failed: "+e.message; if(e.code==="MFP_OCC")await refresh().catch(()=>{});}
  finally{busy=false;updateSelection();drawExisting();draw();}
 });
 function field(label,control){const wrapper=el("label",label,"mfp-payee-field");wrapper.append(control);return wrapper;}
 const groupField=field("Existing group",group),nameField=field("Group name",name),parentField=field("Parent group",parent);
 const actions=el("div",undefined,"mfp-payee-actions");actions.append(clear,save);
 assign.append(field("Action",action),groupField,nameField,parentField,selection,actions);
 findPanel.append(results);
 let data=null,clusters=[],busy=false,selected=new Set(),limit=80,groupMap=new Map();
 const expanded=new Set(),suggestionDrafts=new Map(),suggestionExpanded=new Set();
 function groupPath(id){const map=groupMap,parts=[],seen=new Set();while(id&&map.has(id)&&!seen.has(id)){seen.add(id);const g=map.get(id);parts.unshift(g.name);id=g.parentId;}return parts.join(" → ");}
 function updateSelection(){
  const similar=mode.value==="similar",linking=action.value==="link";
  assign.hidden=similar;assign.style.display=similar?"none":"grid";
  groupField.hidden=!linking;nameField.hidden=parentField.hidden=linking;
  selection.textContent=selected.size.toLocaleString()+" payee(s) selected";
  save.textContent=(linking?"Add to Existing Group":"Create Group")+" ("+selected.size+")";
  save.disabled=busy||!selected.size||(linking?!group.value:!name.value.trim());clear.disabled=busy||!selected.size;
 }
 function syncChecks(){for(const check of results.querySelectorAll("input[data-payee-id]"))check.checked=selected.has(check.dataset.payeeId);updateSelection();}
 function row(p){const label=el("label");label.style.cssText="display:flex;gap:8px;align-items:center;padding:5px 3px;border-bottom:1px solid #d9e3eb;cursor:pointer";const check=el("input");check.type="checkbox";check.dataset.payeeId=p.id;check.dataset.treePayee="1";check.checked=selected.has(p.id);check.onchange=()=>{if(check.checked)selected.add(p.id);else selected.delete(p.id);updateSelection();};const text=el("span",p.name);text.style.cssText="flex:1;min-width:0;overflow-wrap:anywhere";const meta=el("small",Number(p.count||0).toLocaleString()+" txn"+(Number(p.count)===1?"":"s")+(p.groupId?" · "+groupPath(p.groupId):"")+(p.lastDate?" · "+(p.firstDate&&p.firstDate!==p.lastDate?String(p.firstDate).slice(0,10)+" to ":"")+String(p.lastDate).slice(0,10):""));meta.style.cssText="display:block;opacity:.75";text.append(meta);label.append(check,text);return label;}
 function matches(p,q){return !q||String(p.name).toLowerCase().includes(q)||normalize(p.name).includes(q)||groupPath(p.groupId).toLowerCase().includes(q);}
 function draw(){
  if(!data||!root.isConnected)return;
  results.replaceChildren();const q=search.value.trim().toLowerCase();
  if(mode.value==="similar"){
   const shown=clusters.filter(c=>c.name.toLowerCase().includes(q)||c.payees.some(p=>matches(p,q)));
   for(const c of shown.slice(0,limit)){
    const section=el("details");section.style.cssText="border:1px solid #b9cbd8;border-radius:7px;padding:6px";
    const key=JSON.stringify(c.payees.map(p=>p.id).sort()),draft=suggestionDrafts.get(key)||{name:c.name,ids:new Set(),parentId:""};
    suggestionDrafts.set(key,draft);
    const heading=el("summary"),body=el("div");let loaded=false,editName=null;
    const title=treeName(draft.name);
    heading.append(title,document.createTextNode(" · "+c.payees.length+" names · "+c.count+" transactions"));section.append(heading,body);
    function populate(){
     if(loaded)return;loaded=true;
     const controls=el("div");controls.style.cssText="display:grid;gap:6px;margin:8px 0";
     editName=el("input");editName.type="text";editName.maxLength=200;editName.value=draft.name;editName.setAttribute("aria-label","Suggested group name");editName.classList.add("mfp-payee-name-input");
     const nameLabel=field("Group name",editName);
     const parentPick=el("select");parentPick.setAttribute("aria-label","Parent group (optional)");parentPick.add(new Option("Top-level group (no parent)",""));
     for(const g of data.groups)parentPick.add(new Option(groupPath(g.id),g.id));
     parentPick.value=draft.parentId;parentPick.onchange=()=>{draft.parentId=parentPick.value;};
     const count=el("p"),list=el("div");list.style.cssText="max-height:36dvh;overflow:auto;overscroll-behavior:contain;border:1px solid #d9e3eb;border-radius:6px";
     const notice=el("p");notice.setAttribute("role","status");
     const all=button("Select All Matches",()=>{c.payees.forEach(p=>draft.ids.add(p.id));sync();});
     const none=button("Clear Selection",()=>{draft.ids.clear();sync();});
     const create=button("Create Group",async()=>{
      if(busy||!draft.ids.size||!draft.name.trim())return;
      busy=true;sync();let created=false;
      try{
       await api().assignPayeeGroup({payeeIds:[...draft.ids],groupId:null,name:draft.name.trim(),parentId:draft.parentId||null},{revision:data.revision});
       created=true;const label=draft.name.trim();suggestionDrafts.delete(key);suggestionExpanded.delete(key);await refresh();status.textContent="Created "+label+". Find it under Existing Payee Groups."; 
      }catch(e){if(e.code==="MFP_OCC")await refresh().catch(()=>{});const msg="Could not create group: "+e.message;status.textContent=msg;notice.textContent=msg;if(!notice.isConnected)alert(msg);}
      finally{busy=false;sync();if(created){drawExisting();draw();}}
     });
     function update(){count.textContent=draft.ids.size.toLocaleString()+" of "+c.payees.length.toLocaleString()+" payees selected";create.disabled=busy||!draft.ids.size||!draft.name.trim();none.disabled=busy||!draft.ids.size;all.disabled=busy||draft.ids.size===c.payees.length;create.textContent="Create Group ("+draft.ids.size+")";}
     function sync(){for(const check of list.querySelectorAll("input[data-suggestion-id]"))check.checked=draft.ids.has(check.dataset.suggestionId);update();}
     editName.oninput=()=>{draft.name=editName.value;title.textContent=draft.name||"Unnamed group";update();};
     const actions=el("div",undefined,"mfp-payee-actions");actions.append(all,none,create);
     controls.append(nameLabel,field("Parent group",parentPick),count,actions,notice);
     for(const payee of c.payees){
      const label=el("label");label.style.cssText="display:flex;gap:8px;align-items:center;padding:5px 3px;border-bottom:1px solid #d9e3eb;cursor:pointer";
      const check=el("input");check.type="checkbox";check.dataset.suggestionId=payee.id;check.dataset.treePayee="1";check.checked=draft.ids.has(payee.id);check.onchange=()=>{if(check.checked)draft.ids.add(payee.id);else draft.ids.delete(payee.id);update();};
      const caption=el("span",payee.name);caption.style.cssText="flex:1;min-width:0;overflow-wrap:anywhere";
      const meta=el("small",Number(payee.count||0).toLocaleString()+" txn"+(Number(payee.count)===1?"":"s"));meta.style.cssText="display:block;opacity:.75";caption.append(meta);label.append(check,caption);list.append(label);
     }
     body.append(controls,list);update();
    }
    section.open=suggestionExpanded.has(key);if(section.open)populate();
    section.addEventListener("toggle",()=>{if(section.open){suggestionExpanded.add(key);populate();}else suggestionExpanded.delete(key);});
    results.append(section);
   }
   if(!shown.length)results.append(el("p","No similar ungrouped payees found. Use All payees to select names manually."));
   if(shown.length>limit)results.append(button("Show More",()=>{limit+=80;draw();}));
  }else{
   const shown=data.payees.filter(p=>(mode.value==="all"||!p.groupId)&&matches(p,q));
   for(const p of shown.slice(0,limit))results.append(row(p));
   if(!shown.length)results.append(el("p","No matching payees."));
   if(shown.length>limit)results.append(button("Show More",()=>{limit+=80;draw();}));
  }
  updateSelection();
 }

 function drawExisting(){
  groupList.replaceChildren();
  if(!data.groups.length){groupList.append(el("p","No groups created yet. Open Find New Payee Groups to create one."));return;}
  const members=new Map();
  for(const p of data.payees)if(p.groupId){if(!members.has(p.groupId))members.set(p.groupId,[]);members.get(p.groupId).push(p);}
  const sorted=[...data.groups].sort((a,b)=>groupPath(a.id).localeCompare(groupPath(b.id)));
  for(const g of sorted){
   const direct=members.get(g.id)||[],section=el("details");
   section.style.cssText="border:1px solid #b9cbd8;border-radius:7px;padding:6px;margin:6px 0";
   let renameInput=null;
   const heading=el("summary");
   heading.append(treeName(groupPath(g.id)),document.createTextNode(" · "+direct.length.toLocaleString()+" direct payee(s)"));
   section.append(heading);
   const body=el("div");section.append(body);groupList.append(section);
   let rendered=false;
   function populate(){
    if(rendered)return;rendered=true;
    const renameRow=el("div",undefined,"mfp-payee-rename");
    renameInput=el("input");renameInput.type="text";renameInput.maxLength=200;renameInput.value=g.name;renameInput.setAttribute("aria-label","Group name");renameInput.classList.add("mfp-payee-name-input");
    const renameNotice=el("p");renameNotice.setAttribute("role","status");
    const renameSave=button("Save Name",async()=>{
     const next=renameInput.value.trim();if(busy||!next||next===g.name)return;
     busy=true;renameSave.disabled=true;
     try{await api().assignPayeeGroup({groupId:g.id,name:next,rename:true},{revision:data.revision});await refresh();status.textContent="Renamed group to "+next+".";}
     catch(e){if(e.code==="MFP_OCC")await refresh().catch(()=>{});const msg="Could not rename group: "+e.message;status.textContent=msg;renameNotice.textContent=msg;if(!renameNotice.isConnected)alert(msg);}
     finally{busy=false;renameSave.disabled=!renameInput.value.trim()||renameInput.value.trim()===g.name;drawExisting();}
    });
    renameInput.oninput=()=>{renameSave.disabled=busy||!renameInput.value.trim()||renameInput.value.trim()===g.name;};renameSave.disabled=true;
    renameInput.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();e.stopPropagation();renameSave.click();}});
    renameRow.append(field("Group name",renameInput),renameSave);body.append(renameRow,renameNotice);
    const unlinkIds=new Set();
    const memberRows=el("div");memberRows.style.cssText="max-height:36dvh;overflow:auto;overscroll-behavior:contain;margin:6px 0";
    const memberTitle=el("p","Linked Payees (original names)");memberTitle.style.fontWeight="600";
    const unlink=button("Unlink Selected Payees",()=>changeMembership(g,unlinkIds,true));
    function update(){unlink.disabled=busy||!unlinkIds.size;unlink.textContent="Unlink Selected ("+unlinkIds.size+")";}
    function memberRow(p,ids){
     const label=el("label");label.style.cssText="display:flex;gap:8px;align-items:center;padding:5px 3px;border-bottom:1px solid #d9e3eb;cursor:pointer";
     const check=el("input");check.type="checkbox";check.dataset.treePayee="1";check.checked=ids.has(p.id);check.onchange=()=>{if(check.checked)ids.add(p.id);else ids.delete(p.id);update();};
     const name=el("span",p.name);name.style.cssText="flex:1;min-width:0;overflow-wrap:anywhere";
     const note=el("small",Number(p.count||0).toLocaleString()+" txn"+(p.groupId&&p.groupId!==g.id?" · "+groupPath(p.groupId):""));note.style.cssText="display:block;opacity:.75";
     name.append(note);label.append(check,name);return label;
    }
    const memberSearch=el("input");memberSearch.type="search";memberSearch.placeholder="Search linked payees";memberSearch.setAttribute("aria-label","Search linked payees in "+g.name);
    let memberLimit=80;
    function drawMembers(){
     memberRows.replaceChildren();const q=memberSearch.value.trim().toLowerCase(),shown=direct.filter(p=>matches(p,q));
     for(const p of shown.slice(0,memberLimit))memberRows.append(memberRow(p,unlinkIds));
     if(!shown.length)memberRows.append(el("p",direct.length?"No matching linked payees.":"No payees linked directly to this group."));
     if(shown.length>memberLimit)memberRows.append(button("Show More",()=>{memberLimit+=80;drawMembers();}));
    }
    memberSearch.oninput=()=>{memberLimit=80;drawMembers();};
    body.append(memberTitle,memberSearch,unlink,memberRows);drawMembers();update();
   }
   section.open=expanded.has(g.id);if(section.open)populate();
   section.addEventListener("toggle",()=>{if(section.open){expanded.add(g.id);populate();}else expanded.delete(g.id);});
  }
 }
 async function changeMembership(g,ids,unlink){
  if(busy||!data||!ids.size)return;
  const payeeIds=[...ids],moving=unlink?0:data.payees.filter(p=>ids.has(p.id)&&p.groupId&&p.groupId!==g.id).length;
  const prompt=(unlink?"Unlink ":"Link ")+payeeIds.length+" payee(s) "+(unlink?"from ":"to ")+groupPath(g.id)+"?"+(moving?" "+moving+" will move from another group.":"")+"\n\nOriginal payee names and transactions remain unchanged.";
  if(!confirm(prompt))return;
  busy=true;updateSelection();
  try{await api().assignPayeeGroup({groupId:g.id,payeeIds,unlink},{revision:data.revision});await refresh();status.textContent=unlink?"Payees unlinked. Original records unchanged.":"Payees linked. Original records unchanged.";}
  catch(e){if(e.code==="MFP_OCC")await refresh().catch(()=>{});status.textContent="Membership change failed: "+e.message;}
  finally{busy=false;updateSelection();drawExisting();}
 }

 async function refresh(stage=()=>{}){
  stage("Reading payees and transaction counts…");
  data=await api().loadPayeeCatalog();if(!root.isConnected)return;
  groupMap=new Map(data.groups.map(g=>[g.id,g]));
  stage("Finding similar payees…");await paint();if(!root.isConnected)return;
  clusters=suggestions(data.payees);
  const validKeys=new Set(clusters.map(c=>JSON.stringify(c.payees.map(p=>p.id).sort())));
  for(const key of suggestionDrafts.keys())if(!validKeys.has(key))suggestionDrafts.delete(key);
  for(const key of suggestionExpanded)if(!validKeys.has(key))suggestionExpanded.delete(key);
  stage("Preparing payee groups…");await paint();if(!root.isConnected)return;
  const previousGroup=group.value,previousParent=parent.value;
  group.replaceChildren(new Option("Choose existing group…",""));parent.replaceChildren(new Option("Top-level group (no parent)",""));
  for(const g of data.groups){const path=groupPath(g.id);group.add(new Option(path,g.id));parent.add(new Option(path,g.id));}
  drawExisting();
  if(data.groups.some(g=>g.id===previousGroup))group.value=previousGroup;if(data.groups.some(g=>g.id===previousParent))parent.value=previousParent;
  const valid=new Set(data.payees.map(p=>p.id));selected=new Set([...selected].filter(id=>valid.has(id)));
  status.textContent=data.payees.length.toLocaleString()+" original payees · "+clusters.length.toLocaleString()+" possible groups";draw();
 }
 search.oninput=()=>{limit=80;draw();};mode.onchange=()=>{limit=80;draw();};action.onchange=updateSelection;group.onchange=updateSelection;name.oninput=updateSelection;updateSelection();
 const loading=el("dialog");loading.setAttribute("aria-label","Loading payees");loading.style.cssText="width:min(85vw,340px);box-sizing:border-box;padding:18px;border:1px solid #aab8c5;border-radius:10px;background:var(--panel-bg,#fff);color:inherit";
 const loadMessage=el("p","Reading payees and transaction counts…");loadMessage.setAttribute("role","status");
 const progress=el("progress");progress.style.width="100%";progress.setAttribute("aria-label","Loading payee information");
 loading.append(el("h3","Loading Payees…"),loadMessage,progress);root.append(loading);
 loading.addEventListener("cancel",e=>e.preventDefault());loading.showModal();
 (async()=>{try{await paint();await refresh(message=>{loadMessage.textContent=message;status.textContent=message;});}catch(e){if(root.isConnected)status.textContent="Could not load payees: "+e.message;}finally{loading.close();loading.remove();if(root.isConnected)existing.querySelector("summary")?.focus({preventScroll:true});}})();
}
window.MFPPayees=Object.freeze({render,handleKey});
})();