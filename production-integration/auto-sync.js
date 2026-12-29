/* Automatic external persistence. Provider and UI scheduling are injected.
 * Nothing relies on unload completing. OPFS commits are durable independently. */
export class AutoSync extends EventTarget{
 constructor({provider,revision,canRun,execute,clock=()=>Date.now(),delay=4000,maxDelay=15000}){
  super();Object.assign(this,{provider,revision,canRun,execute,clock,delay,maxDelay});this.enabled=false;this.running=false;this.timer=null;this.firstDirty=null;this.error=null;this.verified=false;this.closed=false;this.checkRequested=false;this.verifyGeneration=0;
 }
 state(){
  const s=this.provider.status(this.revision());
  if(this.closed)return {kind:"warning",text:"Database connection closed — reopen to verify saved changes"};
  if(!s.connected)return {kind:"closed",text:"No database open"};
  if(!s.bound)return {kind:"warning",text:"Working copy retained — file association requires recovery"};
  if(s.recovery)return {kind:"warning",text:"Recovery incomplete — connect recovered file"};
  if(s.awaitingAttachment)return {kind:"pending",text:"Saved on this device — connect downloaded budget for check-in"};
  if(this.error?.code==="MFP_EXTERNAL_MISSING")return {kind:"warning",text:"External file missing — working database retained. Recover to new file."};
  if(s.simulation||s.conflict||this.error?.code==="MFP_EXTERNAL_CONFLICT")return {kind:"conflict",text:"Database conflict — both versions retained"};
  if(this.running)return {kind:"saving",text:"Saving to external database…"};
  if(this.error?.code==="MFP_EXTERNAL_PERMISSION")return s.clean?{kind:"pending",text:"Last check-in recorded — use Check In Now to verify the external file"}:{kind:"pending",text:"Saved locally in OPFS — Check In Now to update the external file"};
  if(this.error)return {kind:"warning",text:"Saved locally — "+this.error.message};
  if(s.clean&&this.verified)return {kind:"saved",text:"All changes saved to "+s.name};
  if(s.clean)return {kind:"pending",text:"Last check-in recorded — external verification pending"};
  return {kind:"pending",text:"Saved locally — "+(this.enabled?"automatic save pending":"check-in required")};
 }
 notify(){this.dispatchEvent(new Event("state"));}
 setEnabled(value){this.enabled=!!value;this.cancel();this.notify();if(this.enabled)this.wake({verify:true,retry:true});}
 cancel(){if(this.timer!==null)clearTimeout(this.timer);this.timer=null;}
 close(){this.closed=true;this.cancel();}
 revisionChanged(){this.verified=false;this.notify();this.wake();}
 wake({verify=false,retry=false}={}){
  if(this.closed)return;const s=this.provider.status(this.revision());if(verify){this.verified=false;this.checkRequested=true;this.verifyGeneration++;}
  if(retry)this.error=null;
  this.notify();if(!this.enabled||!s.bound||s.awaitingAttachment||s.recovery||s.simulation||s.conflict||this.error||this.running)return;
  if(s.clean&&!this.checkRequested){this.firstDirty=null;return;}
  const now=this.clock();this.firstDirty??=now;
  this.cancel();const wait=Math.max(0,Math.min(this.delay,this.maxDelay-(now-this.firstDirty)));
  this.timer=setTimeout(()=>{this.timer=null;this.tick();},wait);
 }
 async tick(){
  if(this.closed||!this.enabled||this.running||this.error)return;
  const s=this.provider.status(this.revision());
  if(!s.bound||s.awaitingAttachment||s.recovery||s.simulation||s.conflict||s.clean&&!this.checkRequested)return;
  if(!this.canRun()){this.timer=setTimeout(()=>{this.timer=null;this.tick();},1000);return;}
  try{await this.runSave();}catch{}
 }
 async runNow(){
  if(this.closed||this.running||!this.canRun())throw Error("Database storage busy; try again.");
  const s=this.provider.status(this.revision());
  if(!s.bound||s.awaitingAttachment||s.recovery)throw Error("Complete database connection or recovery first.");
  this.error=null;this.cancel();return this.runSave();
 }
 async runSave(){
  this.running=true;this.cancel();const generation=this.verifyGeneration;this.notify();
  try{
   await this.execute(()=>this.provider.checkIn());
   this.error=null;this.checkRequested=this.verifyGeneration!==generation;
   this.verified=!this.checkRequested;this.firstDirty=null;
  }catch(e){this.error=(e.name==="NotAllowedError"||e.name==="SecurityError")?Object.assign(Error("External file permission unavailable. Use Check In Now."),{code:"MFP_EXTERNAL_PERMISSION"}):e;this.verified=false;throw this.error;}
  finally{
   this.running=false;this.notify();
   if(!this.error&&(!this.provider.status(this.revision()).clean||this.checkRequested))this.wake();
  }
 }
 manualSuccess(){this.error=null;this.verified=true;this.checkRequested=false;this.firstDirty=null;this.cancel();this.notify();if(!this.provider.status(this.revision()).clean)this.wake();}
 manualFailure(e){this.error=e;this.verified=false;this.cancel();this.notify();}
 contextChanged(){this.error=null;this.verified=false;this.firstDirty=null;this.checkRequested=false;this.cancel();this.notify();this.wake({verify:true});}
}
