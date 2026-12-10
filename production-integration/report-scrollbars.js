/* Pointer-operated scrollbars over native scroll positions. Opt-in, no change to AG Grid's row model. */
(function(){
"use strict";
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const VERTICAL=8,HORIZONTAL=6,PAGE=10,GAP=4;
function thumbGeometry(length,viewport,extent,position){const max=Math.max(0,extent-viewport),size=max?Math.min(length,Math.max(24,length*viewport/extent)):length,travel=Math.max(0,length-size);return {max,size,travel,offset:max?clamp(position,0,max)/max*travel:0};}
function mount(host,{grid=false}={}){
 const parent=host.parentElement;if(!parent)throw Error("Scroll host must be attached");
 const frame=document.createElement("div");frame.className="mfp-scroll-frame";frame.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) 8px;grid-template-rows:minmax(0,1fr) 6px;min-width:0;min-height:140px;width:100%;height:50vh;flex:none;box-sizing:border-box;gap:4px";
 parent.insertBefore(frame,host);frame.append(host);host.classList.add("mfp-scroll-content");host.style.width="100%";host.style.height="100%";host.style.minHeight="0";host.style.minWidth="0";host.style.gridArea="1 / 1";
 const style=document.createElement("style");style.textContent=".mfp-scroll-frame .mfp-scroll-content:not(.ag-theme-quartz),.mfp-scroll-frame .ag-body-viewport,.mfp-scroll-frame .ag-body-horizontal-scroll-viewport,.mfp-scroll-frame .ag-body-vertical-scroll-viewport,.mfp-scroll-frame .ag-center-cols-viewport{scrollbar-width:none!important}.mfp-scroll-frame .mfp-scroll-content:not(.ag-theme-quartz)::-webkit-scrollbar,.mfp-scroll-frame .ag-body-viewport::-webkit-scrollbar,.mfp-scroll-frame .ag-body-horizontal-scroll-viewport::-webkit-scrollbar,.mfp-scroll-frame .ag-body-vertical-scroll-viewport::-webkit-scrollbar,.mfp-scroll-frame .ag-center-cols-viewport::-webkit-scrollbar{display:none!important}.mfp-scroll-frame .ag-body-horizontal-scroll,.mfp-scroll-frame .ag-body-vertical-scroll{opacity:0;pointer-events:none}.mfp-scroll-rail:focus-visible{outline:2px solid #3269a8;outline-offset:-2px}";frame.append(style);
 let stopped=false,raf=0;const rails=[];
 function target(axis){if(!grid)return host;if(axis==="y")return host.querySelector(".ag-body-viewport");const fake=host.querySelector(".ag-body-horizontal-scroll-viewport"),center=host.querySelector(".ag-center-cols-viewport");return fake&&fake.scrollWidth>fake.clientWidth?fake:center||fake;}
 function metrics(axis,rail){const t=target(axis);if(!t)return {t:null,length:0,max:0,size:0,travel:0,offset:0,position:0,viewport:0};const y=axis==="y",length=y?rail.clientHeight:rail.clientWidth,viewport=y?t.clientHeight:t.clientWidth,extent=y?t.scrollHeight:t.scrollWidth,position=y?t.scrollTop:t.scrollLeft;return {t,length,position,viewport,...thumbGeometry(length,viewport,extent,position)};}
 function write(axis,t,v){if(!t)return;if(axis==="y")t.scrollTop=v;else t.scrollLeft=v;schedule();}
 function schedule(){if(stopped||raf)return;raf=requestAnimationFrame(()=>{raf=0;update();});}
 function update(){if(stopped)return;if(!frame.isConnected){dispose();return;}for(const r of rails){const m=metrics(r.axis,r.rail),y=r.axis==="y";r.rail.style.visibility=m.max>0&&m.length>0?"visible":"hidden";r.rail.setAttribute("aria-valuemax",String(Math.round(m.max)));r.rail.setAttribute("aria-valuenow",String(Math.round(clamp(m.position,0,m.max))));r.rail.tabIndex=m.max>0?0:-1;r.thumb.style[y?"height":"width"]=m.size+"px";r.thumb.style.transform=y?"translateY("+m.offset+"px)":"translateX("+m.offset+"px)";}}
 function make(axis){const y=axis==="y",rail=document.createElement("div"),thumb=document.createElement("div");rail.className="mfp-scroll-rail";rail.style.cssText="position:relative;overflow:hidden;background:#dce5ed;border-radius:3px;touch-action:none;user-select:none;cursor:default;grid-area:"+(y?"1 / 2":"2 / 1");rail.setAttribute("role","scrollbar");rail.setAttribute("aria-orientation",y?"vertical":"horizontal");rail.setAttribute("aria-label",y?"Vertical scrolling":"Horizontal scrolling");rail.setAttribute("aria-valuemin","0");rail.tabIndex=-1;thumb.style.cssText="position:absolute;top:0;left:0;background:#67839b;border-radius:3px;cursor:default;"+(y?"width:100%;":"height:100%;");rail.append(thumb);frame.append(rail);let drag=null;
  const coord=e=>y?e.clientY:e.clientX;
  rail.addEventListener("pointerdown",e=>{if(e.button!==0)return;const m=metrics(axis,rail);if(!m.max||!m.travel)return;e.preventDefault();e.stopPropagation();const rect=rail.getBoundingClientRect(),at=coord(e)-(y?rect.top:rect.left);if(e.target===thumb){drag={id:e.pointerId,start:coord(e),position:m.position};rail.setPointerCapture(e.pointerId);rail.style.cursor=thumb.style.cursor="grabbing";}else{write(axis,m.t,clamp(m.position+(at<m.offset?-1:1)*m.viewport,0,m.max));}});
  rail.addEventListener("pointermove",e=>{if(!drag||e.pointerId!==drag.id)return;if(e.pointerType==="mouse"&&!(e.buttons&1)){release(e);return;}e.preventDefault();const m=metrics(axis,rail);if(m.travel)write(axis,m.t,clamp(drag.position+(coord(e)-drag.start)*m.max/m.travel,0,m.max));});
  const release=e=>{if(drag&&e.pointerId===drag.id){drag=null;rail.style.cursor=thumb.style.cursor="default";if(rail.hasPointerCapture(e.pointerId))rail.releasePointerCapture(e.pointerId);}};for(const name of ["pointerup","pointercancel","lostpointercapture"])rail.addEventListener(name,release);
  rail.addEventListener("keydown",e=>{if(e.ctrlKey||e.altKey||e.metaKey)return;const m=metrics(axis,rail);let value=m.position;if(e.key===(y?"ArrowUp":"ArrowLeft"))value-=40;else if(e.key===(y?"ArrowDown":"ArrowRight"))value+=40;else if(e.key==="PageUp")value-=m.viewport;else if(e.key==="PageDown")value+=m.viewport;else if(e.key==="Home")value=0;else if(e.key==="End")value=m.max;else return;e.preventDefault();e.stopPropagation();write(axis,m.t,clamp(value,0,m.max));});
  rails.push({axis,rail,thumb});
 }
 make("y");make("x");host.addEventListener("scroll",schedule,true);window.addEventListener("resize",schedule);
 const ro=new ResizeObserver(schedule);ro.observe(host);ro.observe(frame);
 const mo=new MutationObserver(schedule);mo.observe(host,{childList:true,subtree:true,attributes:true,attributeFilter:["style","class"]});
 const removal=new MutationObserver(()=>{if(!frame.isConnected)dispose();});removal.observe(parent,{childList:true});removal.observe(document.body,{childList:true,subtree:true});
 function dispose(){if(stopped)return;stopped=true;cancelAnimationFrame(raf);ro.disconnect();mo.disconnect();removal.disconnect();host.removeEventListener("scroll",schedule,true);window.removeEventListener("resize",schedule);}
 schedule();return {frame,refresh:schedule,dispose};
}

// App-wide rails are overlays rather than wrappers: existing grid heights, parent
// relationships, scroll restoration, dialogs and virtualized row layouts stay intact.
// The previously tested report wrappers remain in place and are not mounted twice.
const managed=new Map(),gridHosts=new Set();
let globalFrame=0,needsScan=true;
function globalSchedule(scan=false){needsScan=needsScan||scan;if(globalFrame)return;globalFrame=requestAnimationFrame(globalUpdate);}
function registerGrid(host,api){
 if(host.closest(".mfp-scroll-frame"))return;
 if(managed.has(host)&&!managed.get(host).grid)removeOverlay(host);
 gridHosts.add(host);globalSchedule(true);
 for(const event of ["bodyScroll","gridSizeChanged","modelUpdated","displayedColumnsChanged","columnResized","firstDataRendered"])api.addEventListener?.(event,()=>globalSchedule());
 api.addEventListener?.("gridPreDestroyed",()=>{gridHosts.delete(host);removeOverlay(host);globalSchedule(true);});
}
function portalFor(host){return host.closest("dialog[open], [popover]:popover-open,.editor-overlay,.amount-calculator-overlay")||document.body;}
function clipRect(host){
 const r=host.getBoundingClientRect();let l=Math.max(0,r.left),t=Math.max(0,r.top),right=Math.min(innerWidth,r.right),bottom=Math.min(innerHeight,r.bottom);
 for(let a=host.parentElement;a&&a!==document.body;a=a.parentElement){const s=getComputedStyle(a),ar=a.getBoundingClientRect();if(/auto|scroll|hidden|clip/.test(s.overflowX)){l=Math.max(l,ar.left+a.clientLeft);right=Math.min(right,ar.left+a.clientLeft+a.clientWidth);}if(/auto|scroll|hidden|clip/.test(s.overflowY)){t=Math.max(t,ar.top+a.clientTop);bottom=Math.min(bottom,ar.top+a.clientTop+a.clientHeight);}}
 return {left:l,top:t,right,bottom,width:Math.max(0,right-l),height:Math.max(0,bottom-t)};
}
function gridTarget(host,axis){if(axis==="y")return host.querySelector(".ag-body-viewport");const fake=host.querySelector(".ag-body-horizontal-scroll-viewport"),center=host.querySelector(".ag-center-cols-viewport");return fake&&fake.scrollWidth>fake.clientWidth?fake:center||fake;}
function canScroll(host,axis){const s=getComputedStyle(host),v=axis==="y"?s.overflowY:s.overflowX;return /^(auto|scroll|overlay)$/.test(v);}
function scrollTarget(host,grid,axis){return grid?gridTarget(host,axis):canScroll(host,axis)?host:null;}
function isGridInternal(host){return !!host.closest(".ag-root-wrapper,.ag-root,.ag-theme-quartz,.mfp-global-scroll-grid")||[...gridHosts].some(g=>g===host||g.contains(host));}
function railSize(host,axis){return host.matches("main,dialog,.mfp-config-form-scroll")?PAGE:axis==="y"?VERTICAL:HORIZONTAL;}
function separatedEdge(edge,parentEdge,parentSize){return Math.min(edge,parentEdge-parentSize-GAP);}
function scrollExtent(t,axis){return !t?0:axis==="y"?Math.max(0,t.scrollHeight-t.clientHeight):Math.max(0,t.scrollWidth-t.clientWidth);}
function removeOverlay(host){const a=managed.get(host);if(!a)return;managed.delete(host);resizeObserver?.unobserve(host);host.classList.remove("mfp-global-scroll-host","mfp-global-scroll-grid");a.rails.forEach(r=>r.rail.remove());}
function createOverlay(host,grid){
 const a={host,grid,rails:[],portal:null};
 for(const axis of ["y","x"]){
  const y=axis==="y",rail=document.createElement("div"),thumb=document.createElement("div");
  rail.className="mfp-global-scroll-rail mfp-scroll-rail";rail.style.cssText="position:fixed;display:none;z-index:2147483000;overflow:hidden;background:#dce5ed;border-radius:3px;touch-action:none;user-select:none;cursor:default;box-sizing:border-box;";
  rail.setAttribute("role","scrollbar");rail.setAttribute("aria-orientation",y?"vertical":"horizontal");rail.setAttribute("aria-label",y?"Vertical scrolling":"Horizontal scrolling");rail.setAttribute("aria-valuemin","0");rail.tabIndex=-1;
  thumb.style.cssText="position:absolute;top:0;left:0;background:#67839b;border-radius:3px;cursor:default;"+(y?"width:100%;":"height:100%;");rail.append(thumb);
  const r={axis,rail,thumb,drag:null};a.rails.push(r);
  const metrics=()=>{const t=scrollTarget(host,grid,axis),length=y?rail.clientHeight:rail.clientWidth,viewport=t?(y?t.clientHeight:t.clientWidth):0,extent=t?(y?t.scrollHeight:t.scrollWidth):0,position=t?(y?t.scrollTop:t.scrollLeft):0;return {t,position,viewport,...thumbGeometry(length,viewport,extent,position)};};
  const write=(m,v)=>{if(m.t){if(y)m.t.scrollTop=clamp(v,0,m.max);else m.t.scrollLeft=clamp(v,0,m.max);}globalSchedule();};
  const coord=e=>y?e.clientY:e.clientX;
  rail.addEventListener("pointerdown",e=>{if(e.button!==0)return;const m=metrics();if(!m.max||!m.travel)return;e.preventDefault();e.stopPropagation();const rect=rail.getBoundingClientRect(),at=coord(e)-(y?rect.top:rect.left);if(e.target===thumb){r.drag={id:e.pointerId,start:coord(e),position:m.position};rail.setPointerCapture(e.pointerId);rail.style.cursor=thumb.style.cursor="grabbing";}else write(m,m.position+(at<m.offset?-1:1)*m.viewport);});
  rail.addEventListener("pointermove",e=>{if(!r.drag||r.drag.id!==e.pointerId)return;if(e.pointerType==="mouse"&&!(e.buttons&1)){release(e);return;}e.preventDefault();const m=metrics();if(m.travel)write(m,r.drag.position+(coord(e)-r.drag.start)*m.max/m.travel);});
  const release=e=>{if(r.drag?.id!==e.pointerId)return;r.drag=null;rail.style.cursor=thumb.style.cursor="default";if(rail.hasPointerCapture(e.pointerId))rail.releasePointerCapture(e.pointerId);};for(const event of ["pointerup","pointercancel","lostpointercapture"])rail.addEventListener(event,release);
  rail.addEventListener("keydown",e=>{if(e.ctrlKey||e.altKey||e.metaKey)return;const m=metrics();let v=m.position;if(e.key===(y?"ArrowUp":"ArrowLeft"))v-=40;else if(e.key===(y?"ArrowDown":"ArrowRight"))v+=40;else if(e.key==="PageUp")v-=m.viewport;else if(e.key==="PageDown")v+=m.viewport;else if(e.key==="Home")v=0;else if(e.key==="End")v=m.max;else return;e.preventDefault();e.stopPropagation();write(m,v);});
 }
 managed.set(host,a);host.classList.add("mfp-global-scroll-host");if(grid)host.classList.add("mfp-global-scroll-grid");resizeObserver?.observe(host);return a;
}
function updateOverlay(a){
 const {host,grid}=a,rect=clipRect(host),portal=portalFor(host),dialogs=[...document.querySelectorAll("dialog[open]")],modal=dialogs.filter(d=>{try{return d.matches(":modal");}catch{return true;}}).at(-1);
 if(a.portal!==portal){a.portal=portal;for(const r of a.rails)portal.append(r.rail);}
 const overlay=[...document.querySelectorAll(".editor-overlay,.amount-calculator-overlay")].filter(e=>e.getClientRects().length&&!e.hidden).at(-1);
 const visible=(!overlay||overlay===host||overlay.contains(host)||modal&&modal.contains(host))&&host.isConnected&&host.getClientRects().length>0&&rect.width>20&&rect.height>20&&!host.closest("[hidden]")&&(!modal||modal===host||modal.contains(host));
 const x=scrollTarget(host,grid,"x"),y=scrollTarget(host,grid,"y"),hasX=scrollExtent(x,"x")>1,hasY=scrollExtent(y,"y")>1,vSize=railSize(host,"y"),hSize=railSize(host,"x");
 let right=rect.right,bottom=rect.bottom;
 // A nested rail must never occupy the parent rail or its four-pixel gutter.
 for(let parent=host.parentElement;parent;parent=parent.parentElement){const outer=managed.get(parent);if(!outer||outer.portal!==portal)continue;const v=outer.rails.find(r=>r.axis==="y"),h=outer.rails.find(r=>r.axis==="x");if(v&&v.rail.style.display==="block"){const rr=v.rail.getBoundingClientRect();if(rect.top<rr.bottom&&rect.bottom>rr.top)right=separatedEdge(right,rr.right,rr.width);}if(h&&h.rail.style.display==="block"){const rr=h.rail.getBoundingClientRect();if(rect.left<rr.right&&rect.right>rr.left)bottom=separatedEdge(bottom,rr.bottom,rr.height);}}
 const width=Math.max(0,right-rect.left),height=Math.max(0,bottom-rect.top);
 for(const r of a.rails){const vertical=r.axis==="y",t=vertical?y:x,show=visible&&(vertical?hasY:hasX);
  if(!show){r.rail.style.display="none";r.rail.tabIndex=-1;continue;}
  const length=vertical?Math.max(0,height-(hasX?hSize+GAP:0)):Math.max(0,width-(hasY?vSize+GAP:0));if(length<24){r.rail.style.display="none";r.rail.tabIndex=-1;continue;}const viewport=vertical?t.clientHeight:t.clientWidth,extent=vertical?t.scrollHeight:t.scrollWidth,position=vertical?t.scrollTop:t.scrollLeft,m=thumbGeometry(length,viewport,extent,position);
  // Fixed rails track the clipped viewport without altering scrollTop/scrollLeft.
  Object.assign(r.rail.style,{display:"block",left:(vertical?right-vSize:rect.left)+"px",top:(vertical?rect.top:bottom-hSize)+"px",width:(vertical?vSize:length)+"px",height:(vertical?length:hSize)+"px"});
  r.rail.tabIndex=0;r.rail.setAttribute("aria-valuemax",String(Math.round(m.max)));r.rail.setAttribute("aria-valuenow",String(Math.round(clamp(position,0,m.max))));r.thumb.style[vertical?"height":"width"]=m.size+"px";r.thumb.style.transform=vertical?"translateY("+m.offset+"px)":"translateX("+m.offset+"px)";
 }
}
let resizeObserver=null;
function globalUpdate(){
 globalFrame=0;
 if(needsScan){
  needsScan=false;
  for(const host of [...gridHosts]){if(!host.isConnected){gridHosts.delete(host);removeOverlay(host);}else if(!managed.has(host)||!managed.get(host).grid){removeOverlay(host);createOverlay(host,true);}}
  // Explicit overflow containers include main, settings, import tables, dropdowns,
  // report charts and dialog lists. Skip browser-native form controls and AG internals.
  for(const host of document.querySelectorAll('main,dialog[open],[popover]:popover-open,.editor-overlay,.editor-dialog,.floating-search-panel,.report-filter-scroll,.mfp-config-form-scroll,[style*="overflow"],.autocomplete-results')){
   if(host.matches("input,textarea,select,style,script,.mfp-scroll-rail,.mfp-scroll-content")||host.closest(".mfp-global-scroll-rail,#mfp-report-print")||isGridInternal(host)||host.classList.contains("mfp-scroll-frame"))continue;
   if(!host.getClientRects().length)continue;
   if(!managed.has(host)&&(host.matches(".mfp-config-form-scroll")||canScroll(host,"x")&&scrollExtent(host,"x")>1||canScroll(host,"y")&&scrollExtent(host,"y")>1))createOverlay(host,false);
  }
 }
 for(const [host,a] of managed){if(!host.isConnected||a.grid&&!gridHosts.has(host)||!a.grid&&isGridInternal(host)){removeOverlay(host);}}
 // Position outer scrollbars first, so nested rails can reserve their gutter.
 const depth=host=>{let n=0;for(let e=host;e;e=e.parentElement)n++;return n;};
 for(const a of [...managed.values()].sort((a,b)=>depth(a.host)-depth(b.host)))updateOverlay(a);
}
function startGlobal(){
 const css=document.createElement("style");css.textContent=".mfp-global-scroll-host:not(.mfp-global-scroll-grid),.mfp-global-scroll-grid .ag-body-viewport,.mfp-global-scroll-grid .ag-body-horizontal-scroll-viewport,.mfp-global-scroll-grid .ag-body-vertical-scroll-viewport,.mfp-global-scroll-grid .ag-center-cols-viewport{scrollbar-width:none!important}.mfp-global-scroll-host:not(.mfp-global-scroll-grid)::-webkit-scrollbar,.mfp-global-scroll-grid .ag-body-viewport::-webkit-scrollbar,.mfp-global-scroll-grid .ag-body-horizontal-scroll-viewport::-webkit-scrollbar,.mfp-global-scroll-grid .ag-body-vertical-scroll-viewport::-webkit-scrollbar,.mfp-global-scroll-grid .ag-center-cols-viewport::-webkit-scrollbar{display:none!important}.mfp-global-scroll-grid{box-sizing:border-box!important;padding-right:12px!important;padding-bottom:10px!important}.mfp-global-scroll-grid .ag-body-horizontal-scroll,.mfp-global-scroll-grid .ag-body-vertical-scroll{opacity:0!important;pointer-events:none!important}.mfp-global-scroll-grid .ag-body-viewport,.mfp-scroll-frame .ag-body-viewport{scrollbar-gutter:auto!important}.mfp-global-scroll-grid .ag-root-wrapper *:not(input):not(textarea):not(select){scrollbar-width:none!important}.mfp-global-scroll-grid .ag-root-wrapper *:not(input):not(textarea):not(select)::-webkit-scrollbar{display:none!important}body>main.mfp-global-scroll-host{padding-right:max(14px, env(safe-area-inset-right))!important}.mfp-global-scroll-rail:focus-visible{outline:2px solid #3269a8;outline-offset:-2px}@media print{.mfp-global-scroll-rail{display:none!important}}";document.head.append(css);
 resizeObserver=new ResizeObserver(()=>globalSchedule(true));resizeObserver.observe(document.body);const main=document.querySelector("main");if(main)resizeObserver.observe(main);
 const observer=new MutationObserver(records=>{if(records.some(r=>{const e=r.target.nodeType===1?r.target:r.target.parentElement;return e&&!e.closest(".mfp-global-scroll-rail,.mfp-scroll-rail,.ag-root-wrapper")&&!(r.type==="childList"&&[...r.addedNodes,...r.removedNodes].every(n=>n.nodeType===1&&n.classList.contains("mfp-global-scroll-rail")));}))globalSchedule(true);});
 observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["style","class","hidden","open"]});
 document.addEventListener("scroll",()=>globalSchedule(),true);window.addEventListener("resize",()=>globalSchedule(true));window.visualViewport?.addEventListener("resize",()=>globalSchedule(true));window.visualViewport?.addEventListener("scroll",()=>globalSchedule());document.addEventListener("toggle",()=>globalSchedule(true),true);document.addEventListener("close",()=>globalSchedule(true),true);globalSchedule(true);
}

window.MFPScrollbars=Object.freeze({mount,thumbGeometry,registerGrid,separatedEdge});
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",startGlobal,{once:true});else startGlobal();
})();