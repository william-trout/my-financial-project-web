/* Browser smoke tests using mocked read/save services; no user database required. */
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
 const page=await browser.newPage({viewport:{width:420,height:850}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('http://mfp.test/',r=>r.fulfill({contentType:'text/html',body:'<html><body><main><div id="detail"><div id="pageTitle">Net Worth</div><div id="host"></div></div></main></body></html>'}));
 await page.goto('http://mfp.test/');
 const add=f=>page.addScriptTag({path:path.join(root,f)});
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 for(const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g))await page.addStyleTag({content:m[1]});
 for(const f of ['ag-grid.css','ag-theme-quartz.css'])await page.addStyleTag({path:path.join(root,'vendor/ag-grid',f)});
 await add('vendor/ag-grid/ag-grid-community.min.js');
 for(const f of ['js/transaction-lookups.js','production-integration/dropdown.js','production-integration/grid-resize.js','production-integration/schedule-core.js','production-integration/report-filter.js','production-integration/income-expense-report.js','production-integration/net-worth-report.js','production-integration/transaction-editor.js','production-integration/scheduled-transactions.js','production-integration/empower-preview-core.js','production-integration/payees.js'])await add(f);
 await page.evaluate(()=>{
  const account={id:'1',name:'Checking',type:'checking',onBudget:true};
  window.MFPAccountType={classify:()=> 'checking',isRevolving:()=>false};
  window.MFPAccountsInDisplayOrder=()=>[account];
  window.MFPBeginBudgetActivity=()=>true;window.MFPDrillBudgetActivity=()=>true;
  window.MFPCloseBudgetActivity=()=>{window.MFPNetWorthReport.closeActivity();return true;};
  window.openPrototypeModal=()=>{};window.closePrototypeModal=e=>e.remove();
  window.MFPInstalledDatabase={
   loadReportCatalog:async()=>({accounts:[account],categories:[{id:'c',name:'Food',group:'Living'}]}),
   loadNetWorth:async()=>({opening:[{accountId:'1',cents:100000}],periods:[]}),
   loadReportPostings:async()=>[{id:'t',lineId:'l',date:'2026-12-01',account:'Checking',categoryId:'c',payee:'Grocery',cents:-1000}],
   loadScheduledTransactions:async()=>({revision:'r',rows:[{entity_id:'s',txn_date:'2027-01-01',frequency:'Monthly',template:{account:'Checking',payee:'Grocery',amount:-10,category:'Food'}}]}),
   loadPayeeCatalog:async()=>({revision:'r',groups:[],payees:[{id:'recent',name:'Recent merchant',lastDate:window.MFPScheduleCore.today(),count:1},{id:'old',name:'Old merchant',lastDate:'2001-01-01',count:1}]})
  };
  window.MFPNetWorthReport.render(document.getElementById('host'),{from:'2026-12-01',to:'2026-12-22',viewMode:'chart'});
 });
 const point=page.locator('[data-chart-mark]').filter({has:page.locator('circle')}).last();
 await point.click();await page.getByText('2026-12 Net Worth: $1,000',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Close',exact:true}).click();
 await page.locator('[data-chart-mark]').filter({has:page.locator('rect')}).first().click();
 await page.getByRole('button',{name:/Living.*view transactions/}).first().click();
 await page.getByText('Grocery',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Back',exact:true}).click();
 await page.evaluate(()=>{document.getElementById('host').replaceChildren();window.TransactionEditor.open({accounts:window.MFPAccountsInDisplayOrder(),transactions:[],scheduledSettings:{},onSave:t=>{window.savedSchedule=t;}});});
 await page.getByLabel('Split',{exact:true}).check();
 await page.getByLabel('Split category or account').fill('Food');
 await page.getByLabel('Split amount',{exact:true}).fill('10');
 await page.getByRole('button',{name:'+ Add split',exact:true}).click();
 await page.getByLabel('Split category or account').last().fill('Other');
 await page.getByLabel('Split amount',{exact:true}).last().fill('5');
 await page.getByRole('button',{name:'Recalculate Total'}).click();
 await page.getByRole('button',{name:'Save Schedule'}).click();
 await page.waitForFunction(()=>window.savedSchedule?.splits?.length===2);
 assert.equal(await page.evaluate(()=>Math.abs(window.savedSchedule.amount)),15);
 await page.evaluate(()=>window.MFPScheduled.render(document.getElementById('host')));
 await page.getByRole('button',{name:'More actions'}).waitFor();
 for(const name of ['More actions','Edit']){
  const rect=await page.getByRole('button',{name,exact:true}).locator('svg').boundingBox();
  assert(rect&&rect.width>=18&&rect.height>=18);
 }
 await page.evaluate(()=>{document.getElementById('pageTitle').textContent='Payees';window.MFPPayees.render(document.getElementById('host'));});
 await page.getByText(/1 of 2 original payees/).waitFor();
 await page.getByText('Find New Payee Groups',{exact:true}).click();
 await page.getByLabel('Payee view').selectOption('all');
 await page.getByText('Recent merchant',{exact:false}).waitFor();
 assert.equal(await page.getByText('Old merchant',{exact:false}).count(),0);
 await page.getByLabel('Payee transaction history').selectOption('all');
 await page.getByText('Old merchant',{exact:false}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('Reports and schedules browser smoke tests passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
