const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const ctx=vm.createContext({window:{},MFPEmpowerPreviewCore:{normalize:s=>s,similarity:()=>0}});
const read=f=>fs.readFileSync(path.join(__dirname,'..','production-integration',f),'utf8');
for(const f of ['net-worth-report.js','budget-reserve-report.js','payees.js'])vm.runInContext(read(f),ctx);
assert.equal(ctx.window.MFPNetWorthReport.pointLabel('2026-12',12345678),'2026-12 Net Worth: $123,457');
const reserve=ctx.window.MFPBudgetReserveReport;
const groups=[{kind:'group',name:'Living',months:6,children:[{kind:'category',name:'Utilities',months:5},{kind:'category',name:'Groceries',months:7}]}];
assert.equal(Array.from(reserve.rankedChartRows({groups,total:{kind:'total',name:'Total',months:6}}),r=>r.name).join(','),'Groceries,Total,Utilities');
const payees=[{id:'recent',lastDate:'2024-12-22'},{id:'old',lastDate:'2024-12-21'},{id:'unused'}];
const filter=ctx.window.MFPPayees.filterHistory;
assert.equal(Array.from(filter(payees,'24',new Date(2026,11,22)),p=>p.id).join(','),'recent');
assert.equal(filter(payees,'all').length,3);
assert.equal(filter([{lastDate:'2022-02-28'}],'24',new Date(2024,1,29)).length,1);
console.log('Net worth, reserve and payee history regression tests passed.');

// Projected chart footer: notes stay out of the visible chart until requested.
function fakeElement(tag){return {tag,children:[],style:{},isConnected:true,attributes:{},listeners:{},append(...nodes){this.children.push(...nodes);},setAttribute(k,v){this.attributes[k]=v;},addEventListener(k,fn){this.listeners[k]=fn;},showModal(){this.open=true;},close(){this.open=false;this.listeners.close?.();},focus(){this.focused=true;}};}
ctx.document={createElement:fakeElement};
const chartFooter=ctx.window.MFPNetWorthReport.chartFooter;
const footer=chartFooter(12345678,true,true,false),[line,dialog]=footer.children;
assert.equal(line.children[0].textContent,'Projected ending net worth: $123,456.78');
assert.equal(line.children[1].textContent,'Note');
assert.equal(dialog.tag,'dialog');assert(!dialog.open);
assert.match(dialog.children[1].textContent,/Forecast assumes/);
assert.match(dialog.children[2].textContent,/Select a bar/);
line.children[1].onclick();assert.equal(dialog.open,true);
dialog.children[3].onclick();assert.equal(dialog.open,false);assert.equal(line.children[1].focused,true);
const printed=chartFooter(12345678,true,false,true);assert.equal(printed.children[1].tag,'small');assert.match(printed.children[1].textContent,/Forecast assumes/);
const actual=chartFooter(12345678,false,true,false);assert.equal(actual.children[0].children.length,1);assert.match(actual.children[1].textContent,/Select a bar/);
console.log('Net worth Note popup and printed notes tests passed.');

// Net worth plot fills available viewport space, preserves readable periods and print sizing.
const chartDimensions=ctx.window.MFPNetWorthReport.chartDimensions;
const portrait=chartDimensions(6,false,false,390,580);
assert.equal(portrait.W,390);assert.equal(portrait.H,580);assert.equal(portrait.ih,545);
const landscape=chartDimensions(6,false,false,840,225);
assert.equal(landscape.W,840);assert.equal(landscape.H,225);assert.equal(landscape.ih,190);
const long=chartDimensions(48,true,false,390,580);
assert.ok(long.W>390);assert.equal(long.H,580);assert.ok(long.iw/48>=48);
const printSize=chartDimensions(12,true,true,390,580);
assert.equal(printSize.W,858);assert.equal(printSize.H,270);
console.log('Responsive Net Worth plot sizing tests passed.');
