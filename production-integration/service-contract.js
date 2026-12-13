/* Versioned domain contract. No browser or SQL dependency. A server transport
 * must implement this contract, not expose arbitrary SQL to the UI. */
export const SERVICE_VERSION=1;
export const groups=Object.freeze({
 lifecycle:Object.freeze(["initializeStorage","importCopy","exportCopy","discardCopy","validateCheckoutFile","prepareBudgetFile","checkoutIdentity","checkoutImport","checkoutExport","checkoutSnapshot","checkoutRelease","restoreCheckout"]),
 read:Object.freeze(["loadPlanningReference","loadPlanning","loadPlanningPreparation","loadScheduledTransactions","matchScheduledTransaction","loadNetWorth","loadNetWorthActivity","loadReportCatalog","loadReportPostings","loadPayeeCatalog","loadBudgetReconciliation","loadReconciliation","readImportConfiguration","readImportPreviewData","loadMetadata","queryGridBlock","queryTransactionBlock","locateTransaction","getTransactionForEdit","fullEditorRecord","loadCategoryCatalog","loadBudgetWindow","loadBudgetMonth","loadBudgetSummary","loadBudgetActivityTransactions","budgetTestWindow","captureConcurrency","historyInfo","historyList","historyDetails","verifyBudget","verifyTransactionLinks"]),
 write:Object.freeze(["savePlanningReference","savePlanningGeneral","saveActualIncomeTypes","saveIncomeScenario","deleteIncomeScenario","saveExpenseScenario","deleteExpenseScenario","saveAssumptionScenario","deleteAssumptionScenario","saveStrategyScenario","deleteStrategyScenario","saveHouseholdScenario","deleteHouseholdScenario","saveAssetsScenario","deleteAssetsScenario","savePlanningPlan","deletePlanningPlan","maintainScheduled","assignPayeeGroup","finishReconciliation","setReconciliationCleared","commitEmpowerImport","saveImportConfiguration","maintainAccount","saveAccountOrder","reorderAccount","saveBudgetAssignment","saveBudgetOrder","saveBudgetCategory","clearHistory","copyBudgetForward","saveBudgetAllocation","maintainCatalog","reorderCatalog","saveFullTransaction","removeFullTransaction","changeTestStatus","editTestTransaction","ordinaryTransaction","deleteSelectedTransactions","changeSelectedTransactionCategory","moveSelectedTransactions","setSelectedTransactionStatus","saveOverspendingHandling","undo","redo"])
});
export const METHODS=Object.freeze(Object.values(groups).flat());
export function assertMethod(method){if(!METHODS.includes(method))throw Error("Unsupported database service method: "+method);}
export function createDispatcher(operations,{getRevision=()=>null,guard=()=>{},clock=()=>performance.now()}={}){
 let queue=Promise.resolve();
 for(const method of METHODS)if(typeof operations[method]!=="function")throw Error("Missing service method: "+method);
 return request=>{
  const work=queue.then(async()=>{
   const start=clock(),{id,method,args=[],version,session}=request||{};
   const before=getRevision();
   try{
    if(version!==SERVICE_VERSION||typeof session!=="string"||!session)throw Error("Incompatible database service session.");
    assertMethod(method);if(!Array.isArray(args))throw Error("Invalid service arguments.");guard(method);
    const value=await operations[method](...args),revision=getRevision();
    return {id,ok:true,value,ms:clock()-start,revision,changed:before!==revision,version:SERVICE_VERSION,session};
   }catch(e){const revision=getRevision();return {id,ok:false,error:e.message||String(e),code:e.code,ms:clock()-start,revision,changed:before!==revision,version:SERVICE_VERSION,session};}
  });
  queue=work.catch(()=>{});return work;
 };
}
