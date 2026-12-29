const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {randomUUID}=require('node:crypto');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const initSqlJs=require('../vendor/sql-js/sql-wasm.js');
(async()=>{
 const SQL=await initSqlJs({locateFile:f=>path.join(root,'vendor/sql-js',f)});
 // Execute the actual browser-side image builder using the bundled SQLite.
 const window={initSqlJs:async()=>SQL};
 const document={currentScript:{src:'https://example.test/production-integration/ynab4-import.js'},getElementById:()=>({}),addEventListener(){}};
 const sandbox=vm.createContext({window,document,MutationObserver:class{observe(){}},crypto:{randomUUID},setTimeout,URL});
 vm.runInContext(read('production-integration/ynab-schema.js'),sandbox);
 vm.runInContext(read('production-integration/ynab4-import.js'),sandbox);
 const initial=await window.MFPCreateStarterImage({});
 const blank=await window.MFPCreateStarterImage({categories:false,account:false});
 const assertZero=(db,tables)=>tables.forEach(t=>assert.equal(db.exec('SELECT COUNT(*) FROM '+t)[0].values[0][0],0,t));
 const verifyStarter=(bytes,expectedAccounts,expectedCategories,version)=>{
  const db=new SQL.Database(bytes);
  assert.equal(db.exec('PRAGMA user_version')[0].values[0][0],version);
  assert.equal(db.exec('PRAGMA integrity_check')[0].values[0][0],'ok');
  assert.equal(db.exec('SELECT COUNT(*) FROM accounts')[0].values[0][0],expectedAccounts);
  assert.equal(db.exec('SELECT COUNT(*) FROM categories')[0].values[0][0],expectedCategories);
  assertZero(db,['transactions','payees','monthly_allocations','transaction_splits','monthly_budgets']);
  if(expectedAccounts)assert.deepEqual(db.exec('SELECT name,account_type,on_budget FROM accounts')[0].values,[['Checking','checking',1]]);
  if(version===10){
   assertZero(db,['scheduled_transactions','mfp_planning_plans','mfp_planning_general','mfp_planning_scenarios','mfp_s6_history']);
   assert.equal(db.exec('SELECT COALESCE(SUM(balance),0) FROM mfp_s6_account_balance')[0].values[0][0],0);
  }
  db.close();
 };
 verifyStarter(initial,1,23,5);verifyStarter(blank,0,0,5);
 // Run the actual worker's migration/checkout and verification code using
 // an in-memory file-pool adapter (no browser OPFS in Node).
 const files=new Map();
 class PoolDb{
  constructor(name,mode){this.name=name;this.mode=mode;this.db=new SQL.Database(files.get(name));this.pointer=this;}
  exec(options){if(typeof options==='string'){this.db.run(options);return;}
   const {sql,bind=[],rowMode,resultRows,columnNames,returnValue}=options;
   const result=this.db.exec(sql,bind);
   const values=result.flatMap(r=>r.values.map(v=>rowMode==='object'?Object.fromEntries(r.columns.map((c,i)=>[c,v[i]])):v));
   if(columnNames&&result.length)columnNames.push(...result[0].columns);
   if(resultRows)resultRows.push(...values);
   return returnValue==='resultRows'?values:undefined;
  }
  prepare(sql){const st=this.db.prepare(sql);return {bind:args=>st.bind(args),step:()=>st.step(),get:()=>st.getAsObject(),reset:()=>st.reset(),finalize:()=>st.free()};}
  close(){if(this.mode==='w')files.set(this.name,this.db.export());this.db.close();}
 }
 const pool={OpfsSAHPoolDb:PoolDb,importDb:async(name,bytes)=>files.set(name,new Uint8Array(bytes)),getFileNames:()=>[...files.keys()],unlink:name=>files.delete(name),exportFile:name=>files.get(name)};
 const worker=vm.createContext({URL,Uint8Array,ArrayBuffer,DataView,crypto:{randomUUID},performance,postMessage(){},self:{location:{href:'https://example.test/worker.js?slot=checkout'}},poolMock:pool,sqliteMock:{capi:{sqlite3_js_db_export:p=>p.db.export()}}});
 const integrity=read('production-integration/snapshot-integrity.js').replace(/export function /g,'function ');
 // Keep integrity helpers in a separate lexical scope, as in the actual module.
 vm.runInContext('{'+integrity+'\nglobalThis.verify=verify;globalThis.verifyLinks=verifyLinks;globalThis.verifyBudgetImage=verifyBudgetImage;}',worker);
 const code=read('production-integration/worker.js').replace(/^import .*;\n/gm,'').replace('import.meta.url','self.location.href').split('const operations=')[0];
 vm.runInContext(code+'\npool=poolMock;sqlite=sqliteMock;',worker);
 const prepared=await worker.prepareBudgetFile(initial),preparedBlank=await worker.prepareBudgetFile(blank);
 verifyStarter(prepared,1,23,10);verifyStarter(preparedBlank,0,0,10);
 assert.equal(files.size,0,'temporary database files cleaned up');
 await worker.validateCheckoutFile(prepared);
 const id=randomUUID();await worker.checkoutImport(prepared,id);
 const record=await worker.loadRecords(null,{metadataOnly:true});assert.equal(record.accounts[0].balance,0);assert.equal(record.visibleCategoryNames.length,23);
 const initialIdentity=worker.checkoutIdentity();
 // Making a different budget must leave the current working database alone.
 await worker.prepareBudgetFile(blank);
 assert.deepEqual(worker.checkoutIdentity(),initialIdentity);
 assert.equal((await worker.loadRecords(null,{metadataOnly:true})).accounts[0].name,'Checking');
 worker.closeDb();
 await worker.initializeStorage();
 assert.equal(worker.checkoutIdentity().id,id);
 console.log('New budget tests passed: default and empty DS10 images, integrity checks, checkout, and reopen; existing checkout preserved.');
})().catch(e=>{console.error(e);process.exitCode=1;});
