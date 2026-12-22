const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'../production-integration/app.js'),'utf8');
const update=app.slice(app.indexOf('let exitPending=false'),app.indexOf('async function requestExitMFP('));
function scenario(overrides={}){
 const results=[],events={},document={hidden:false,querySelector:()=>null,activeElement:{matches:()=>false},createElement:()=>({style:{},setAttribute(){},remove(){}}),body:{append(){}},addEventListener:(name,fn)=>events[name]=fn};
 const window={MFPPwa:{updateURL:'https://example.test/update.html',checkForUpdate:async()=>({ready:true,published:'623'})},addEventListener:(name,fn)=>events[name]=fn};
 const ctx={window,document,URL,Date,console,alert:s=>results.push(s),startupComplete:true,sessionStorage:{getItem:()=>null},requestExitMFP:async(...args)=>results.push(args),...overrides};
 vm.createContext(ctx);vm.runInContext(update,ctx);return {ctx,results,window,document,events};
}
(async()=>{
 let s=scenario();await s.ctx.requestUpdateMFP(true);assert.deepEqual(s.results,[[true,true]]);
 s=scenario();s.document.querySelector=()=>({});await s.ctx.requestUpdateMFP(true);assert.deepEqual(s.results,[]);
 s=scenario();s.window.MFPPlanning={hasUnsavedChanges:()=>true};await s.ctx.requestUpdateMFP(true);assert.deepEqual(s.results,[]);
 s=scenario();s.window.MFPReconciliation={isActive:()=>true};await s.ctx.requestUpdateMFP(true);assert.deepEqual(s.results,[]);
 s=scenario();s.window.MFPPwa.checkForUpdate=async()=>{s.document.querySelector=()=>({});return {ready:true,published:'623'}};await s.ctx.requestUpdateMFP(true);assert.deepEqual(s.results,[]);
 s=scenario();s.document.hidden=true;await s.ctx.requestUpdateMFP(true);assert.deepEqual(s.results,[]);
 s=scenario();await s.ctx.requestUpdateMFP(false);assert.deepEqual(s.results,[[true,false]]);
 s=scenario();s.window.MFPPwa.checkForUpdate=async()=>({ready:false,published:'622'});await s.ctx.requestUpdateMFP(false);assert.deepEqual(s.results,['MFP v622 is up to date.']);
 s=scenario();s.ctx.sessionStorage.getItem=()=>String(Date.now()+300000);await s.ctx.requestUpdateMFP(true);assert.deepEqual(s.results,[]);
 assert.match(app,/location.replace\(appUpdateURL\(\)\)/);
 assert.match(app,/await window.MFPInstalledDatabase.exitApplication\(\)/);
 assert.match(app,/No check-in is needed/);
 console.log('Automatic update tests passed: safe startup/foreground, dirty edits, reconciliation, hidden app, manual check and deferred retry.');
})().catch(e=>{console.error(e);process.exitCode=1;});
