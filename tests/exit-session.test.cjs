const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
const src=fs.readFileSync(path.join(__dirname,"../production-integration/production-service.js"),"utf8");
const exit=src.slice(src.indexOf("function exitApplication(){"),src.indexOf("export const api=Object.freeze"));
function scenario(overrides={}){
 const calls=[],timers=[];
 let now=0;
 const c={busy:0,storageBusy:false,guards:0,permissionBusy:false,exiting:false,exitRequested:false,exitJob:null,referenceJob:null,
 sync:{running:false,cancel(){calls.push("cancel");},close(){calls.push("sync");},wake(){calls.push("wake");}},
 backups:{running:false,pauseDaily(value){calls.push("pause:"+value);}},client:{close(){calls.push("worker");}},
 Date:{now:()=>now},setTimeout(fn){timers.push(fn);},...overrides};
 vm.createContext(c);
 vm.runInContext(exit,c);
 return {c,calls,async tick(ms=100){now+=ms;timers.shift()();await Promise.resolve();}};
}
(async()=>{
 for(const [key,value,idle] of [["busy",1,0],["storageBusy",true,false],["guards",1,0],["permissionBusy",true,false],["referenceJob",{},null],["sync.running",true,false],["backups.running",true,false]]){
  const {c,calls,tick}=scenario();
  const [obj,prop]=key.includes(".")?[c[key.split(".")[0]],"running"]:[c,key];
  obj[prop]=value;
  const closing=c.exitApplication();
  assert.equal(c.exitApplication(),closing);
  assert.equal(c.exitRequested,true);assert.equal(c.exiting,false);
  assert.deepEqual(calls,["cancel","pause:true"]);
  await tick();assert.equal(c.exiting,false);
  obj[prop]=idle;await tick();await closing;
  assert.equal(c.exiting,true);assert.deepEqual(calls,["cancel","pause:true","sync","worker"]);
  await c.exitApplication();assert.equal(calls.length,4);
 }
 const timeout=scenario({busy:1});
 const closing=timeout.c.exitApplication();
 const rejected=assert.rejects(closing,/MFP remains open/);
 await timeout.tick(120000);await rejected;
 assert.equal(timeout.c.exiting,false);assert.equal(timeout.c.exitRequested,false);
 assert.deepEqual(timeout.calls,["cancel","pause:true","pause:false","wake"]);
 timeout.c.busy=0;await timeout.c.exitApplication();
 assert.equal(timeout.c.exiting,true);
 const idle=scenario();await idle.c.exitApplication();
 assert.deepEqual(idle.calls,["cancel","pause:true","sync","worker"]);
 const app=fs.readFileSync(path.join(__dirname,"../production-integration/app.js"),"utf8");
 const ui=app.slice(app.indexOf("async function requestExitMFP"),app.indexOf("const undoMenuButton"));
 assert.match(app,/exitLabel.textContent="Exit MFP"/);
 assert.match(ui,/await window.MFPInstalledDatabase.exitApplication\(\)/);
 assert.match(ui,/createElement\("section"\)/);
 assert.doesNotMatch(ui,/showModal\(|createElement\("dialog"\)/);
 assert.match(ui,/display:none !important/);
 assert.match(ui,/MFP is closed/);
 assert.match(app,/popstate",event=>\{if\(exitPending\)return;/);
 console.log("Exit tests passed: background drain, timeout recovery, duplicate requests, and non-dialog closed screen.");
})().catch(e=>{console.error(e);process.exitCode=1;});
