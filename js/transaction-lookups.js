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
return {payeeMatches,categoryMatches,addPayee,findCategory};
})();
