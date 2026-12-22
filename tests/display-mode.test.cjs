const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const code=fs.readFileSync("display-mode.js","utf8");
const values=new Map();
let viewport, resizeCount=0;
function load(){
 const ctx={
  document:{documentElement:{dataset:{}},querySelector:()=>({setAttribute:(name,value)=>{assert.equal(name,"content");viewport=value;}})},
  localStorage:{getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)},
  window:{dispatchEvent:e=>{assert.equal(e.type,"resize");resizeCount++;}},
  requestAnimationFrame:fn=>fn(),Event
 };
 vm.runInNewContext(code,ctx);return ctx;
}
let ctx=load();assert.equal(ctx.window.MFPDisplayMode.get(),"mobile");assert.equal(viewport,"width=device-width,initial-scale=1");
ctx.window.MFPDisplayMode.set("desktop");assert.equal(viewport,"width=1280");assert.equal(ctx.document.documentElement.dataset.mfpDisplay,"desktop");
ctx=load();assert.equal(ctx.window.MFPDisplayMode.get(),"desktop");assert.equal(viewport,"width=1280");
ctx.window.MFPDisplayMode.set("mobile");assert.equal(viewport,"width=device-width,initial-scale=1");assert.equal(ctx.document.documentElement.dataset.mfpDisplay,"mobile");
ctx=load();assert.equal(ctx.window.MFPDisplayMode.get(),"mobile");assert.equal(resizeCount,2);
ctx.window.MFPDisplayMode.set("invalid");assert.equal(ctx.window.MFPDisplayMode.get(),"mobile");
console.log("Display mode tests passed: desktop/mobile viewport, persistence and resize.");
