/* Classic deferred bootstrap exposes the named API before the existing UI runs.
 * No legacy database implementation or callback-based SQL interface is loaded. */
(function(){
 const ready=import(new URL("./production-service.js?v=20261207-374",document.currentScript.src).href);
 const names=["loadReconciliation","finishReconciliation","setReconciliationCleared","initializeStorage","prepareBudgetFile","loadMetadata","queryGridBlock","queryTransactionBlock","locateTransaction","captureConcurrency","getTransactionForEdit","ordinaryTransaction","deleteSelectedTransactions","changeSelectedTransactionCategory","moveSelectedTransactions","setSelectedTransactionStatus","saveAccount","saveAccountOrder","readImportConfiguration","readImportPreviewData","commitEmpowerImport","saveImportConfiguration","loadCategoryCatalog","loadBudgetWindow","loadBudgetSummary","loadBudgetMonth","loadBudgetActivityTransactions","saveBudgetAssignment","saveOverspendingHandling","saveBudgetOrder","saveBudgetCategory","copyBudgetForward","historyInfo","historyDetails","clearHistory","undo","redo"];
 window.MFPInstalledDatabase=Object.freeze(Object.fromEntries([...names.map(name=>[name,(...args)=>ready.then(m=>m.api[name](...args))]),["holdStorageGuard",()=>{let release,cancelled=false;ready.then(m=>{if(!cancelled)release=m.holdStorageGuard();});return ()=>{cancelled=true;release?.();};}]]));
 window.MFPEnsureSettingsPanel=()=>ready.then(m=>m.installPanel()).catch(e=>{const host=document.getElementById("accountContent");if(host)host.textContent="Database service unavailable: "+e.message;});
})();
