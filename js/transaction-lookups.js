/* Shared demo lookup tables. Replace with imported payee/category records when local database is ready. */
window.TransactionLookups=(()=>{
const payees=["Paycheck","Grocery Store","Utility Company","Supermarket","Deposit","Interest","Gas Station","Sample Contribution","Dividend"];
const groups=[
 {name:"Income",children:["Income","Interest Income","Investment Income"]},
 {name:"Everyday Expenses",children:["Groceries","Household","Utilities","Transportation"]},
 {name:"Other",children:["Transfer"]}
];
const categories=groups.flatMap(g=>g.children.map(name=>({group:g.name,name,key:g.name+" → "+name})));
function payeeMatches(query){const q=query.trim().toLocaleLowerCase();return [...new Set(payees)].filter(p=>!q||p.toLocaleLowerCase().includes(q)).sort((a,b)=>a.localeCompare(b));}
function categoryMatches(query){const q=query.trim().toLocaleLowerCase();return categories.filter(c=>!q||c.key.toLocaleLowerCase().includes(q)||c.name.toLocaleLowerCase().includes(q));}
function addPayee(name){if(name&&!payees.some(p=>p.toLocaleLowerCase()===name.toLocaleLowerCase()))payees.push(name);}
function findCategory(name){return categories.find(c=>c.name===name||c.key===name);}
function categoryProblem(t,accounts){
 const account=accounts.find(a=>a.name===t.account);
 if(!account?.onBudget||t.type==="transfer")return "";
 if(t.splits){const bad=t.splits.filter(s=>s.type!=="transfer"&&!s.transferTo&&!findCategory(s.category));return bad.length?"Invalid split category: "+bad.map(s=>s.category||"(missing)").join(", "):"";}
 return !t.category?"Missing category":!findCategory(t.category)?"Invalid category: "+t.category:"";
}
return {payeeMatches,categoryMatches,addPayee,findCategory,categoryProblem};
})();
