/* Shared demo lookup tables. Replace with imported payee/category records when local database is ready. */
window.TransactionLookups=(()=>{
const payees=["Paycheck","Grocery Store","Utility Company","Supermarket","Deposit","Interest","Gas Station","Sample Contribution","Dividend"];
const groups=[
 {name:"Income",children:["Income","Interest Income","Investment Income"]},
 {name:"Everyday Expenses",children:["Groceries","Household","Utilities","Transportation"]},
 {name:"Other",children:["Transfer"]}
];
const incomeCategories=["Income Available This Month","Income Available Next Month"];
const INCOME_THIS="Category/__ImmediateIncome__",INCOME_NEXT="Category/__DeferredIncome__";
function incomeCode(name){const v=String(name||"").trim();if(v===INCOME_THIS)return INCOME_THIS;if(v===INCOME_NEXT)return INCOME_NEXT;const label=incomeCategory(v);return label===incomeCategories[0]?INCOME_THIS:label===incomeCategories[1]?INCOME_NEXT:null;}
function incomeCategory(name){const raw=String(name||"").trim();if(raw===INCOME_THIS)return incomeCategories[0];if(raw===INCOME_NEXT)return incomeCategories[1];const n=raw.toLowerCase().replace(/[^a-z]/g,"");return /^(?:income)?(?:available)?nextmonth$|^incomeincomenextmonth$|^incomeincomeavailablenextmonth$/.test(n)?incomeCategories[1]:/^(?:income)?(?:available)?thismonth$|^incomeincome(?:available)?thismonth$/.test(n)?incomeCategories[0]:null;}
const categories=groups.flatMap(g=>g.children.map(name=>({group:g.name,name,key:g.name+" → "+name})));
function payeeMatches(query){const q=query.trim().toLocaleLowerCase();return [...new Set(payees)].filter(p=>!q||p.toLocaleLowerCase().includes(q)).sort((a,b)=>a.localeCompare(b));}
function categoryMatches(query){const q=query.trim().toLocaleLowerCase();return [...incomeCategories.map(key=>({key,name:key,group:"Income"})),...(importedVisible?[...importedVisible].map(key=>({key,name:key,group:key.split(" → ")[0]})):categories).filter(c=>!incomeCategory(c.key))].filter(c=>!q||c.key.toLocaleLowerCase().includes(q)||c.name.toLocaleLowerCase().includes(q));}
function addPayee(name){if(name&&!payees.some(p=>p.toLocaleLowerCase()===name.toLocaleLowerCase()))payees.push(name);}
let importedKnown=null,importedVisible=null;
function setImportedPayees(names){payees.splice(0,payees.length,...names);}
function setImportedCategories(all,visible){importedKnown=all?new Set(all):null;importedVisible=visible?new Set(visible):null;}
function isVisibleCategory(name){return !!incomeCategory(name)||!importedVisible||importedVisible.has(name);}
function findCategory(name){const income=incomeCategory(name);if(income)return {name:income,key:income};if(importedKnown)return importedKnown.has(name)?{name,key:name}:undefined;return categories.find(c=>c.name===name||c.key===name);}
function categoryProblem(t,accounts){
 const account=accounts.find(a=>a.name===t.account);
 if(!account?.onBudget||t.type==="transfer")return "";
 if(!t.category&&!t.splits&&Number(t.amount)>0)return "";
 if(t.splits){const bad=t.splits.filter(s=>s.type!=="transfer"&&!s.transferTo&&!findCategory(s.category));return bad.length?"Invalid split category: "+bad.map(s=>s.category||"(missing)").join(", "):"";}
 return !t.category?"Missing category":!findCategory(t.category)?"Invalid category: "+t.category:"";
}
return {incomeCategory,incomeCode,setImportedPayees,payeeMatches,categoryMatches,addPayee,findCategory,categoryProblem,setImportedCategories,isVisibleCategory};
})();
