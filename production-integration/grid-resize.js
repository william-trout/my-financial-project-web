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
 return Object.freeze({createGrid,widthFor});
})();
