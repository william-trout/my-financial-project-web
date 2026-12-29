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
 // Test immediate opening with the actual checkout provider, using an
 // in-memory journal and mock external file handles. No browser permission
 // is granted implicitly; the original download must match by SHA-256.
 await worker.checkoutRelease(id,worker.checkoutIdentity().revision);
 const journal=new Map(),context=vm.createContext({
  window:{showOpenFilePicker(){},confirm:()=>true},crypto:require('node:crypto').webcrypto,Uint8Array,ArrayBuffer,DataView,journal
 });
 vm.runInContext(read('production-integration/checkout.js').replace(/export /g,'')+
  '\nstore=async(value,read=false,key="session")=>{if(read)return journal.get(key)??null;if(value===null)journal.delete(key);else journal.set(key,value);};',context);
 const LocalCheckout=vm.runInContext('LocalCheckout',context),fingerprint=context.fingerprint;
 const rpc=(method,...args)=>worker[method](...args),log=()=>{};
 const external=(name,bytes)=>({name,bytes:new Uint8Array(bytes),async getFile(){return new Blob([this.bytes]);},async queryPermission(){return "granted";}});
 let pending;
 const background={
  async externalFingerprint(handle){return fingerprint(handle.bytes);},
  async prepare(bytes,revision,id){pending={bytes:new Uint8Array(bytes),revision,id,fingerprint:await fingerprint(bytes)};return {...pending,token:"prepared"};},
  async write(handle,token,baseline,expected){assert.equal(token,"prepared");assert.equal((await fingerprint(handle.bytes)).hash,baseline.hash);assert.equal(pending.fingerprint.hash,expected.hash);handle.bytes=pending.bytes;return fingerprint(handle.bytes);},
  async discard(){pending=null;}
 };
 let provider=new LocalCheckout(rpc,log,background);
 const service=read('production-integration/production-service.js');
 const create=service.slice(service.indexOf('async function createAndOpenBudget('),service.indexOf('function createBudgetDialog('));
 const notices=[],downloaded=[],changes=[],svc=vm.createContext({
  active:false,provider,client:{revision:null},rpc,fingerprint,window:{MFPCreateStarterImage:window.MFPCreateStarterImage},
  stage(){},loadStage:m=>notices.push(m),download:(bytes,name)=>downloaded.push({bytes,name}),
  confirmSwitch:async()=>false,sync:{setEnabled(){},contextChanged(){}},autoAllowed:()=>false,refreshPermission:async()=>{},changed:detail=>changes.push(detail),backups:{daily(){}}
 });
 vm.runInContext(create,svc);
 assert.equal(await svc.createAndOpenBudget("New Budget.sqlite",{}),true);
 assert.equal(downloaded.length,1);assert.equal(changes[0].newBudget,true);assert.equal(svc.active,true);
 const created=worker.checkoutIdentity();assert.equal(provider.record.handle,null);
 assert.equal(provider.status(created.revision).awaitingAttachment,true);
 assert.equal(provider.status(created.revision).clean,false);
 assert.equal(provider.status(created.revision).bound,true);
 await assert.rejects(provider.checkIn(),/External file access required/);
 const autosync=vm.createContext({EventTarget,Event,setTimeout,clearTimeout});
 vm.runInContext(read('production-integration/auto-sync.js').replace('export class','class')+'\nglobalThis.AutoSync=AutoSync;',autosync);
 const sync=new autosync.AutoSync({provider,revision:()=>worker.checkoutIdentity().revision,canRun:()=>true,execute:()=>{throw Error("Must not attempt external write before attachment");}});
 sync.setEnabled(true);assert.equal(sync.timer,null);assert.match(sync.state().text,/connect downloaded budget/);
 await assert.rejects(sync.runNow(),/Complete database connection/);sync.close();
 await assert.rejects(provider.attachCreated(external("Wrong.sqlite",preparedBlank)),/not the original downloaded budget/);
 assert.equal(provider.status(created.revision).awaitingAttachment,true);
 // A real account edit before connection must survive the subsequent attach.
 worker.maintainAccount(null,{name:"Savings",type:"checking",onBudget:true},{revision:created.revision});
 const edited=worker.checkoutIdentity();assert.notEqual(edited.revision,created.revision);
 worker.closeDb();await worker.initializeStorage();
 provider=new LocalCheckout(rpc,log,background);await provider.load();
 assert.equal(provider.status(edited.revision).awaitingAttachment,true);
 assert.equal(worker.checkoutIdentity().revision,edited.revision);
 const handle=external("New Budget (1).sqlite",downloaded[0].bytes);
 await provider.attachCreated(handle);
 assert.equal(provider.status(edited.revision).awaitingAttachment,false);
 assert.equal(provider.status(edited.revision).clean,false);
 assert.equal(provider.record.lastCheckedRevision,created.revision);
 assert.equal(worker.checkoutIdentity().id,created.id);
 assert.equal((await worker.loadRecords(null,{metadataOnly:true})).accounts.length,2);
 // The first real check-in updates the exact connected file, including edits.
 await provider.checkIn();
 assert.equal(provider.status(edited.revision).clean,true);
 const checkedIn=new SQL.Database(handle.bytes);
 assert.deepEqual(checkedIn.exec("SELECT name FROM accounts ORDER BY name")[0].values,[["Checking"],["Savings"]]);checkedIn.close();
 const externalBefore=await fingerprint(handle.bytes);
 // Creating a second budget switches safely and does not write to the first.
 svc.provider=provider;svc.client.revision=edited.revision;
 assert.equal(await svc.createAndOpenBudget("Empty.sqlite",{categories:false,account:false}),true);
 assert.equal(downloaded.length,2);assert.equal(changes[1].newBudget,true);
 assert.equal((await fingerprint(handle.bytes)).hash,externalBefore.hash);
 const current=worker.checkoutIdentity();assert.equal(provider.status(current.revision).awaitingAttachment,true);
 assert.equal((await worker.loadRecords(null,{metadataOnly:true})).accounts.length,0);
 // Switching an unconnected current budget must ask before replacing it.
 svc.client.revision=current.revision;assert.equal(await svc.createAndOpenBudget("Cancelled.sqlite",{}),false);
 assert.equal(downloaded.length,2);assert.equal(worker.checkoutIdentity().id,current.id);
 assert.match(read('production-integration/app.js'),/event\?\.detail\?\.newBudget\)\{history\.replaceState\(\{screen:"home"\}/);
 console.log('New budget tests passed: default and empty DS10 images, instant checkout, reopen, edits before attachment, original-download verification, check-in and safe switching.');
})().catch(e=>{console.error(e);process.exitCode=1;});
