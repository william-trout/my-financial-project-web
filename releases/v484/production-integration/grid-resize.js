/* Shared keyboard column resizing for every production AG Grid. */
window.MFPGridResize=(()=>{
 const registered=new WeakMap();
 function widthFor(column,delta){
  const def=column.getColDef(),min=def.minWidth??25,max=def.maxWidth??Number.MAX_SAFE_INTEGER;
  if(def.resizable===false||min===max)return null;
  return Math.max(min,Math.min(max,column.getActualWidth()+delta));
 }
 function createGrid(host,options){
  const api=window.agGrid.createGrid(host,options);registered.set(host,api);window.MFPScrollbars?.registerGrid(host,api);return api;
 }
 // Flat report drill-downs share persistent layout and sort behavior.
 function createReportDetailGrid(host,key,options){
  let api,ready=false;
  const persist=()=>{if(!ready||!api||api.isDestroyed?.())return;try{localStorage.setItem(key,JSON.stringify(api.getColumnState().map(c=>({colId:c.colId,width:c.width,flex:null,sort:c.sort??null,sortIndex:c.sortIndex??null}))));}catch{}};
  api=createGrid(host,{...options,suppressDragLeaveHidesColumns:true,onColumnMoved:p=>{options.onColumnMoved?.(p);if(p.finished!==false)persist();},onColumnResized:p=>{options.onColumnResized?.(p);if(p.finished)persist();},onSortChanged:p=>{options.onSortChanged?.(p);persist();}});
  try{const state=JSON.parse(localStorage.getItem(key)||"null");if(Array.isArray(state))api.applyColumnState({state:state.filter(c=>api.getColumn(c.colId)&&Number.isFinite(c.width)&&c.width>0),applyOrder:true});}catch{}ready=true;return api;
 }
 function onKey(e){
  if(e.defaultPrevented||e.isComposing||!e.ctrlKey||e.shiftKey||e.altKey||e.metaKey||!["ArrowLeft","ArrowRight"].includes(e.key))return;
  const target=e.composedPath?.()[0]||e.target;
  const cell=target?.closest?.(".ag-header-cell[col-id],.ag-cell[col-id]");
  if(!cell)return;
  let host=cell;while(host&&!registered.has(host))host=host.parentElement;
  const api=host&&registered.get(host);if(!api||api.isDestroyed?.())return;
  const col=api.getColumn(cell.getAttribute("col-id"));if(!col)return;
  const width=widthFor(col,e.key==="ArrowLeft"?-12:12);
  // Fixed-width action columns stay fixed; never let this shortcut trigger
  // another grid action or browser word navigation.
  e.preventDefault();e.stopImmediatePropagation();
  if(width===null||width===col.getActualWidth())return;
  api.applyColumnState({state:[{colId:col.getColId(),width,flex:null}],applyOrder:false});
 }
 window.addEventListener("keydown",onKey,true);
 return Object.freeze({createGrid,createReportDetailGrid,widthFor});
})();
