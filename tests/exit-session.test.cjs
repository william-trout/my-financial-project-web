const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
const src=fs.readFileSync(path.join(__dirname,"../production-integration/production-service.js"),"utf8");
const exit=src.slice(src.indexOf("function exitApplication(){"),src.indexOf("export const api=Object.freeze"));
function scenario(overrides={}){
 const calls=[];
 const c={busy:0,storageBusy:false,guards:0,permissionBusy:false,exiting:false,referenceJob:null,
 sync:{running:false,close(){calls.push("sync");}},backups:{running:false},client:{close(){calls.push("worker");}},...overrides};
 vm.createContext(c);
 vm.runInContext(exit,c);
 return {c,calls};
}
for(const state of [{busy:1},{storageBusy:true},{guards:1},{permissionBusy:true},{sync:{running:true}},{backups:{running:true}},{referenceJob:{}}]){
 const {c,calls}=scenario(state);
 assert.throws(()=>c.exitApplication(),/operation is running/);
 assert.equal(c.exiting,false);assert.deepEqual(calls,[]);
}
const {c,calls}=scenario();
c.exitApplication();assert.equal(c.exiting,true);assert.deepEqual(calls,["sync","worker"]);
c.exitApplication();assert.deepEqual(calls,["sync","worker"]);
const app=fs.readFileSync(path.join(__dirname,"../production-integration/app.js"),"utf8");
assert.match(app,/exitLabel.textContent="Exit MFP"/);
assert.match(app,/await window.MFPInstalledDatabase.exitApplication\(\)/);
assert.match(app,/MFP is closed/);
console.log("Exit tests passed: guarded shutdown, idempotence, and menu wiring.");
