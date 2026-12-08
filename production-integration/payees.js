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
function render(host){
 const root=el("section",undefined,"panel");root.classList.add("mfp-payees");host.replaceChildren(root);
 root.append(el("h3","Find Similar Payees"),el("p","Review possible matches and assign original payees to a reporting group. No transaction or original payee name is changed."));
 const status=el("p","Loading payees…");status.setAttribute("role","status");root.append(status);
 const search=el("input");search.type="search";search.placeholder="Search original payee or group";search.setAttribute("aria-label","Search payees");
 const mode=el("select");mode.setAttribute("aria-label","Payee view");for(const [v,t] of [["similar","Similar payees"],["ungrouped","All ungrouped payees"],["all","All payees"]])mode.add(new Option(t,v));
 const tools=el("div");tools.style.cssText="display:flex;gap:6px;flex-wrap:wrap;align-items:center";search.style.cssText="flex:1 1 140px;min-width:0";mode.style.cssText="flex:0 1 auto;max-width:100%";tools.append(search,mode);root.append(tools);
 const results=el("div");results.style.cssText="display:grid;gap:8px;margin:8px 0;max-height:46dvh;overflow:auto;overscroll-behavior:contain";root.append(results);
 const selection=el("p","0 payees selected");selection.style.fontWeight="600";root.append(selection);
 const assign=el("div");assign.style.cssText="display:grid;gap:6px";root.append(assign);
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
  finally{busy=false;updateSelection();}
 });
 assign.append(group,name,parent);
 const actions=el("div");actions.style.cssText="display:flex;gap:6px;flex-wrap:wrap";actions.append(clear,save);assign.append(actions);
 const existing=el("details");existing.append(el("summary","Existing payee groups"));const groupList=el("div");existing.append(groupList);root.append(existing);
 let data=null,clusters=[],busy=false,selected=new Set(),limit=80;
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
 async function refresh(){
  data=await api().loadPayeeCatalog();if(!root.isConnected)return;
  clusters=suggestions(data.payees);
  const previousGroup=group.value,previousParent=parent.value;
  group.replaceChildren(new Option("Create a new group",""));parent.replaceChildren(new Option("Top-level group (no parent)",""));groupList.replaceChildren();
  for(const g of data.groups){const path=groupPath(g.id);group.add(new Option(path,g.id));parent.add(new Option(path,g.id));groupList.append(el("p",path+" · "+data.payees.filter(p=>p.groupId===g.id).length+" direct payees"));}
  if(!data.groups.length)groupList.append(el("p","No groups created yet."));
  if(data.groups.some(g=>g.id===previousGroup))group.value=previousGroup;if(data.groups.some(g=>g.id===previousParent))parent.value=previousParent;
  const valid=new Set(data.payees.map(p=>p.id));selected=new Set([...selected].filter(id=>valid.has(id)));
  status.textContent=data.payees.length.toLocaleString()+" original payees · "+clusters.length.toLocaleString()+" possible groups";draw();
 }
 search.oninput=()=>{limit=80;draw();};mode.onchange=()=>{limit=80;draw();};group.onchange=updateSelection;name.oninput=updateSelection;
 refresh().catch(e=>{if(root.isConnected)status.textContent="Could not load payees: "+e.message;});
}
window.MFPPayees=Object.freeze({render});
})();