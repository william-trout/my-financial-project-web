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
 const results=el("div");results.style.cssText="display:grid;gap:8px;margin:8px 0;max-height:46dvh;overflow:auto;overscroll-behavior:contain";findPanel.append(results);
 const selection=el("p","0 payees selected");selection.style.fontWeight="600";findPanel.append(selection);
 const assign=el("div");assign.style.cssText="display:grid;gap:6px";findPanel.append(assign);
 const group=el("select");group.setAttribute("aria-label","Destination payee group");
 const name=el("input");name.placeholder="New group name";name.setAttribute("aria-label","New group name");name.maxLength=200;
 const parent=el("select");parent.setAttribute("aria-label","Parent group (optional)");
 const clear=button("Clear Selection",()=>{selected.clear();syncChecks();});
 const save=button("Assign Selected Payees",async()=>{
  if(busy||!data||!selected.size)return;
  const target=group.value,groupName=name.value.trim();if(!target&&!groupName){status.textContent="Enter a group name or select an existing group.";name.focus();return;}
  const moving=data.payees.filter(p=>selected.has(p.id)&&p.groupId&&p.groupId!==target).length;
  const targetLabel=target?groupPath(target):groupName;
  if(!confirm("Assign "+selected.size+" original payee(s) to "+targetLabel+"?"+(moving?" "+moving+" will move from their current groups.":"")+"\n\nTransactions and original names will remain unchanged."))return;
  busy=true;save.disabled=true;
  try{await api().assignPayeeGroup({payeeIds:[...selected],groupId:target||null,name:groupName,parentId:parent.value||null},{revision:data.revision});selected.clear();name.value="";await refresh();status.textContent="Payees assigned. Original records unchanged.";}
  catch(e){status.textContent="Assignment failed: "+e.message; if(e.code==="MFP_OCC")await refresh().catch(()=>{});}
  finally{busy=false;updateSelection();drawExisting();}
 });
 assign.append(group,name,parent);
 const actions=el("div");actions.style.cssText="display:flex;gap:6px;flex-wrap:wrap";actions.append(clear,save);assign.append(actions);
 let data=null,clusters=[],busy=false,selected=new Set(),limit=80;
 const expanded=new Set();
 function groupPath(id){const map=new Map((data?.groups||[]).map(g=>[g.id,g])),parts=[],seen=new Set();while(id&&map.has(id)&&!seen.has(id)){seen.add(id);const g=map.get(id);parts.unshift(g.name);id=g.parentId;}return parts.join(" → ");}
 function updateSelection(){selection.textContent=selected.size.toLocaleString()+" payee(s) selected";save.disabled=busy||!selected.size||(!group.value&&!name.value.trim());clear.disabled=!selected.size;name.hidden=parent.hidden=!!group.value;}
 function syncChecks(){for(const check of results.querySelectorAll("input[data-payee-id]"))check.checked=selected.has(check.dataset.payeeId);updateSelection();}
 function row(p){const label=el("label");label.style.cssText="display:flex;gap:8px;align-items:center;padding:5px 3px;border-bottom:1px solid #d9e3eb;cursor:pointer";const check=el("input");check.type="checkbox";check.dataset.payeeId=p.id;check.checked=selected.has(p.id);check.onchange=()=>{if(check.checked)selected.add(p.id);else selected.delete(p.id);updateSelection();};const text=el("span",p.name);text.style.cssText="flex:1;min-width:0;overflow-wrap:anywhere";const meta=el("small",Number(p.count||0).toLocaleString()+" txn"+(Number(p.count)===1?"":"s")+(p.groupId?" · "+groupPath(p.groupId):"")+(p.lastDate?" · "+(p.firstDate&&p.firstDate!==p.lastDate?String(p.firstDate).slice(0,10)+" to ":"")+String(p.lastDate).slice(0,10):""));meta.style.cssText="display:block;opacity:.75";text.append(meta);label.append(check,text);return label;}
 function matches(p,q){return !q||String(p.name).toLowerCase().includes(q)||normalize(p.name).includes(q)||groupPath(p.groupId).toLowerCase().includes(q);}
 function draw(){
  if(!data||!root.isConnected)return;
  results.replaceChildren();const q=search.value.trim().toLowerCase();
  if(mode.value==="similar"){
   const shown=clusters.filter(c=>c.name.toLowerCase().includes(q)||c.payees.some(p=>matches(p,q)));
   for(const c of shown.slice(0,limit)){
    const section=el("details");section.style.cssText="border:1px solid #b9cbd8;border-radius:7px;padding:6px";
    const heading=el("summary",c.name+" · "+c.payees.length+" names · "+c.count+" transactions");section.append(heading);
    section.append(button("Select This Match",()=>{selected.clear();c.payees.forEach(p=>selected.add(p.id));group.value="";name.value=c.name;syncChecks();}));for(const p of c.payees)section.append(row(p));results.append(section);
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
   section.append(el("summary",groupPath(g.id)+" · "+direct.length.toLocaleString()+" direct payee(s)"));
   const body=el("div");section.append(body);groupList.append(section);
   let rendered=false;
   function populate(){
    if(rendered)return;rendered=true;
    const unlinkIds=new Set(),linkIds=new Set();
    const memberRows=el("div"),linkRows=el("div");
    for(const box of [memberRows,linkRows])box.style.cssText="max-height:36dvh;overflow:auto;overscroll-behavior:contain;margin:6px 0";
    const memberTitle=el("p","Linked Payees");memberTitle.style.fontWeight="600";
    const unlink=button("Unlink Selected Payees",()=>changeMembership(g,unlinkIds,true));
    const link=button("Link Selected Payees",()=>changeMembership(g,linkIds,false));
    function update(){unlink.disabled=busy||!unlinkIds.size;link.disabled=busy||!linkIds.size;unlink.textContent="Unlink Selected ("+unlinkIds.size+")";link.textContent="Link Selected ("+linkIds.size+")";}
    function memberRow(p,ids){
     const label=el("label");label.style.cssText="display:flex;gap:8px;align-items:center;padding:5px 3px;border-bottom:1px solid #d9e3eb;cursor:pointer";
     const check=el("input");check.type="checkbox";check.checked=ids.has(p.id);check.onchange=()=>{if(check.checked)ids.add(p.id);else ids.delete(p.id);update();};
     const name=el("span",p.name);name.style.cssText="flex:1;min-width:0;overflow-wrap:anywhere";
     const note=el("small",Number(p.count||0).toLocaleString()+" txn"+(p.groupId&&p.groupId!==g.id?" · "+groupPath(p.groupId):""));note.style.cssText="display:block;opacity:.75";
     name.append(note);label.append(check,name);return label;
    }
    const memberSearch=el("input");memberSearch.type="search";memberSearch.placeholder="Search linked payees";memberSearch.setAttribute("aria-label","Search linked payees in "+g.name);
    let memberLimit=80,linkLimit=80;
    function drawMembers(){
     memberRows.replaceChildren();const q=memberSearch.value.trim().toLowerCase(),shown=direct.filter(p=>matches(p,q));
     for(const p of shown.slice(0,memberLimit))memberRows.append(memberRow(p,unlinkIds));
     if(!shown.length)memberRows.append(el("p",direct.length?"No matching linked payees.":"No payees linked directly to this group."));
     if(shown.length>memberLimit)memberRows.append(button("Show More",()=>{memberLimit+=80;drawMembers();}));
    }
    memberSearch.oninput=()=>{memberLimit=80;drawMembers();};
    const picker=el("details");picker.append(el("summary","Link Payees"));
    const searchBox=el("input");searchBox.type="search";searchBox.placeholder="Search payees to link";searchBox.setAttribute("aria-label","Find payees to link to "+g.name);
    const include=el("input");include.type="checkbox";const includeLabel=el("label");includeLabel.append(include,document.createTextNode(" Include payees in other groups"));
    function drawCandidates(){
     linkRows.replaceChildren();const q=searchBox.value.trim().toLowerCase();
     if(!q){linkRows.append(el("p","Enter a payee name to search."));return;}
     const shown=data.payees.filter(p=>p.groupId!==g.id&&(include.checked||!p.groupId)&&matches(p,q));
     for(const p of shown.slice(0,linkLimit))linkRows.append(memberRow(p,linkIds));
     if(!shown.length)linkRows.append(el("p","No matching payees available to link."));
     if(shown.length>linkLimit)linkRows.append(button("Show More",()=>{linkLimit+=80;drawCandidates();}));
    }
    searchBox.oninput=()=>{linkLimit=80;drawCandidates();};include.onchange=()=>{linkIds.clear();linkLimit=80;drawCandidates();update();};
    picker.append(searchBox,includeLabel,linkRows,link);
    body.append(memberTitle,memberSearch,memberRows,unlink,picker);drawMembers();drawCandidates();update();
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

 async function refresh(){
  data=await api().loadPayeeCatalog();if(!root.isConnected)return;
  clusters=suggestions(data.payees);
  const previousGroup=group.value,previousParent=parent.value;
  group.replaceChildren(new Option("Create a new group",""));parent.replaceChildren(new Option("Top-level group (no parent)",""));
  for(const g of data.groups){const path=groupPath(g.id);group.add(new Option(path,g.id));parent.add(new Option(path,g.id));}
  drawExisting();
  if(data.groups.some(g=>g.id===previousGroup))group.value=previousGroup;if(data.groups.some(g=>g.id===previousParent))parent.value=previousParent;
  const valid=new Set(data.payees.map(p=>p.id));selected=new Set([...selected].filter(id=>valid.has(id)));
  status.textContent=data.payees.length.toLocaleString()+" original payees · "+clusters.length.toLocaleString()+" possible groups";draw();
 }
 search.oninput=()=>{limit=80;draw();};mode.onchange=()=>{limit=80;draw();};group.onchange=updateSelection;name.oninput=updateSelection;
 refresh().catch(e=>{if(root.isConnected)status.textContent="Could not load payees: "+e.message;});
}
window.MFPPayees=Object.freeze({render});
})();