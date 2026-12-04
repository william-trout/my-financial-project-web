// SQLite OPFS benchmark. Never opens the financial application database.
const CDN="https://cdn.jsdelivr.net/npm/@sqlite.org/sqlite-wasm@3.53.4-build1/dist/";
const DB="/synthetic-budget.sqlite",N=16852,ROW=8426,EXTRA=900001,MARKER="mfp-opfs-lab-1";
let sqlite3,pool,db,releaseLock,locked=false,active=false;
const progress=stage=>postMessage({type:"progress",stage});
function timed(name,fn,results){progress(name);const start=performance.now();const value=fn();results.push({name,ms:performance.now()-start});return value;}
function query(sql,bind=[]){return db.exec({sql,bind,rowMode:"object",returnValue:"resultRows"});}
function one(sql,bind=[]){const r=query(sql,bind);if(r.length!==1)throw Error("Expected one row: "+sql);return r[0];}
function exec(sql,bind=[]){db.exec({sql,bind});}
function assert(ok,message){if(!ok)throw Error(message);}
function atomic(fn){exec("BEGIN IMMEDIATE");try{const value=fn();exec("COMMIT");return value;}catch(e){try{exec("ROLLBACK");}catch{}throw e;}}
function lock(){if(!navigator.locks)throw Error("Web Locks unavailable; cannot safely open this exclusive test database.");return new Promise((resolve,reject)=>{
 navigator.locks.request("mfp-opfs-lab-1-exclusive",{mode:"exclusive",ifAvailable:true},async l=>{if(!l){reject(Error("Test database already open in another tab of this browser. Close that tab and retry."));return;}locked=true;await new Promise(r=>{releaseLock=r;resolve();});}).catch(reject);
});}
function close(){if(db){db.close();db=null;}}
function connect(){db=new pool.OpfsSAHPoolDb(DB,"c");exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-2048;");}
const schema=String.raw`
CREATE TABLE lab_state(marker TEXT PRIMARY KEY, last_amount INTEGER NOT NULL,last_revision INTEGER NOT NULL);
CREATE TABLE accounts(id INTEGER PRIMARY KEY,on_budget INTEGER NOT NULL,balance_cents INTEGER NOT NULL DEFAULT 0);
CREATE TABLE categories(id INTEGER PRIMARY KEY);
CREATE TABLE budget_activity(month INTEGER NOT NULL,category_id INTEGER NOT NULL REFERENCES categories(id),activity_cents INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(month,category_id)) WITHOUT ROWID;
CREATE TABLE transactions(id INTEGER PRIMARY KEY,account_id INTEGER NOT NULL REFERENCES accounts(id),category_id INTEGER NOT NULL REFERENCES categories(id),month INTEGER NOT NULL CHECK(month BETWEEN 0 AND 119),amount_cents INTEGER NOT NULL,revision INTEGER NOT NULL DEFAULT 0,payee TEXT NOT NULL,notes TEXT NOT NULL DEFAULT '');
CREATE INDEX tx_account_month ON transactions(account_id,month);
CREATE INDEX tx_category_month ON transactions(category_id,month);
CREATE TRIGGER tx_insert AFTER INSERT ON transactions BEGIN
 UPDATE accounts SET balance_cents=balance_cents+NEW.amount_cents WHERE id=NEW.account_id;
 UPDATE budget_activity SET activity_cents=activity_cents+NEW.amount_cents WHERE month=NEW.month AND category_id=NEW.category_id AND (SELECT on_budget FROM accounts WHERE id=NEW.account_id)=1;
END;
CREATE TRIGGER tx_delete AFTER DELETE ON transactions BEGIN
 UPDATE accounts SET balance_cents=balance_cents-OLD.amount_cents WHERE id=OLD.account_id;
 UPDATE budget_activity SET activity_cents=activity_cents-OLD.amount_cents WHERE month=OLD.month AND category_id=OLD.category_id AND (SELECT on_budget FROM accounts WHERE id=OLD.account_id)=1;
END;
CREATE TRIGGER tx_update AFTER UPDATE OF amount_cents,account_id,category_id,month ON transactions BEGIN
 UPDATE accounts SET balance_cents=balance_cents-OLD.amount_cents WHERE id=OLD.account_id;
 UPDATE accounts SET balance_cents=balance_cents+NEW.amount_cents WHERE id=NEW.account_id;
 UPDATE budget_activity SET activity_cents=activity_cents-OLD.amount_cents WHERE month=OLD.month AND category_id=OLD.category_id AND (SELECT on_budget FROM accounts WHERE id=OLD.account_id)=1;
 UPDATE budget_activity SET activity_cents=activity_cents+NEW.amount_cents WHERE month=NEW.month AND category_id=NEW.category_id AND (SELECT on_budget FROM accounts WHERE id=NEW.account_id)=1;
END;
CREATE TRIGGER tx_checkpoint AFTER UPDATE ON transactions WHEN NEW.id=8426 BEGIN
 UPDATE lab_state SET last_amount=NEW.amount_cents,last_revision=NEW.revision;
END;
WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<80) INSERT INTO accounts(id,on_budget) SELECT n,CASE WHEN n<=60 THEN 1 ELSE 0 END FROM seq;
WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<40) INSERT INTO categories SELECT n FROM seq;
WITH RECURSIVE months(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM months WHERE n<119) INSERT INTO budget_activity(month,category_id) SELECT n,id FROM months CROSS JOIN categories;
WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<16852) INSERT INTO transactions(id,account_id,category_id,month,amount_cents,revision,payee,notes)
 SELECT n,1+(n%80),1+((n*7+n/80)%40), (n/40)%120, -100-(n%17000),0, 'Synthetic payee '||(n%500),printf('%0450d',n) FROM seq;
INSERT INTO lab_state SELECT 'mfp-opfs-lab-1',amount_cents,revision FROM transactions WHERE id=8426;
`;
function row(){return one("SELECT id,account_id,category_id,month,amount_cents,revision,payee FROM transactions WHERE id=?",[ROW]);}
function checkpoint(){const r=row(),s=one("SELECT * FROM lab_state");assert(s.marker===MARKER&&r.amount_cents===s.last_amount&&r.revision===s.last_revision,"Persisted checkpoint mismatch.");return r;}
function totals(r){return one("SELECT a.balance_cents,a.on_budget,b.activity_cents FROM accounts a CROSS JOIN budget_activity b WHERE a.id=? AND b.month=? AND b.category_id=?",[r.account_id,r.month,r.category_id]);}
function checkDelta(r,b,delta){const a=totals(r);assert(a.balance_cents===b.balance_cents+delta,"Account trigger mismatch.");assert(a.activity_cents===b.activity_cents+(b.on_budget?delta:0),"Budget trigger mismatch.");}
function validateAll(results){return timed("Full integrity and balance verification (not part of save)",()=>{
 const ic=one("PRAGMA integrity_check");assert(Object.values(ic)[0]==="ok","Integrity check failed.");
 const ac=one("SELECT COUNT(*) AS n FROM accounts a LEFT JOIN (SELECT account_id,SUM(amount_cents) AS s FROM transactions GROUP BY account_id) t ON t.account_id=a.id WHERE a.balance_cents<>COALESCE(t.s,0)");
 const bc=one("SELECT COUNT(*) AS n FROM budget_activity b LEFT JOIN (SELECT t.month,t.category_id,SUM(t.amount_cents) AS s FROM transactions t JOIN accounts a ON a.id=t.account_id WHERE a.on_budget=1 GROUP BY t.month,t.category_id) t ON t.month=b.month AND t.category_id=b.category_id WHERE b.activity_cents<>COALESCE(t.s,0)");
 assert(ac.n===0&&bc.n===0,"Cached balances differ from actual transactions.");
 assert(one("SELECT COUNT(*) AS n FROM transactions").n===N,"Unexpected transaction count.");
 return checkpoint();
 },results);}
function update(results){
 const r=timed("Read indexed transaction",row,results),b=totals(r);
 timed("UPDATE + triggers + durable COMMIT",()=>atomic(()=>{
  exec("UPDATE transactions SET amount_cents=amount_cents+1,revision=revision+1 WHERE id=? AND revision=?",[ROW,r.revision]);
  assert(one("SELECT changes() AS n").n===1,"Optimistic concurrency conflict.");
 }),results);
 return timed("Verify updated row and trigger totals",()=>{const a=checkpoint();assert(a.amount_cents===r.amount_cents+1&&a.revision===r.revision+1,"Update readback mismatch.");checkDelta(r,b,1);return a;},results);
}
function insertDelete(results){
 const r={account_id:1,category_id:1,month:0},b=totals(r);
 timed("INSERT + triggers + durable COMMIT",()=>atomic(()=>exec("INSERT INTO transactions(id,account_id,category_id,month,amount_cents,payee) VALUES (?,?,?,?,?,?)",[EXTRA,1,1,0,-123,"Temporary test"])),results);
 checkDelta(r,b,-123);
 timed("DELETE + triggers + durable COMMIT",()=>atomic(()=>exec("DELETE FROM transactions WHERE id=?",[EXTRA])),results);
 checkDelta(r,b,0);assert(one("SELECT COUNT(*) AS n FROM transactions WHERE id=?",[EXTRA]).n===0,"Delete failed.");
 return checkpoint();
}
function rollback(results){const r=row(),b=totals(r);timed("UPDATE + ROLLBACK",()=>{exec("BEGIN IMMEDIATE");try{exec("UPDATE transactions SET amount_cents=amount_cents+999,revision=revision+1 WHERE id=?",[ROW]);}finally{exec("ROLLBACK");}},results);
 const a=checkpoint();assert(a.revision===r.revision&&a.amount_cents===r.amount_cents,"Rollback changed the transaction.");checkDelta(r,b,0);return a;}
async function open(results){
 if(db)return checkpoint();
 progress("Acquire exclusive browser lock");await lock();
 progress("Load official SQLite WASM");let t=performance.now();const mod=await import(CDN+"index.mjs");sqlite3=await mod.default({locateFile:f=>CDN+f,print:()=>{},printErr:m=>postMessage({type:"log",text:String(m)})});results.push({name:"Load SQLite WASM",ms:performance.now()-t});
 progress("Open OPFS access-handle pool");t=performance.now();
 pool=await sqlite3.installOpfsSAHPoolVfs({name:"mfp-opfs-lab-v1",directory:".mfp-opfs-lab-v1",initialCapacity:6,clearOnInit:false,preserveOnInitFailure:true});
 results.push({name:"Open OPFS pool",ms:performance.now()-t});
 timed("Open persistent SQLite connection",connect,results);
 const exists=one("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='lab_state'").n;
 if(!exists){assert(one("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").n===0,"Unexpected database; not modifying it.");timed("Create 16,852 synthetic transactions (first run only)",()=>atomic(()=>exec(schema)),results);}
 // Recover only the test row if an interruption occurred between the separate INSERT/DELETE commits.
 assert(one("SELECT marker FROM lab_state").marker===MARKER,"Not the lab database.");
 if(one("SELECT COUNT(*) AS n FROM transactions WHERE id=? AND payee='Temporary test'",[EXTRA]).n)timed("Recover interrupted synthetic insert/delete test",()=>atomic(()=>exec("DELETE FROM transactions WHERE id=?",[EXTRA])),results);
 const r=timed("Verify persisted revision and row count",()=>{assert(one("SELECT COUNT(*) AS n FROM transactions").n===N,"Unexpected transaction count.");return checkpoint();},results);
 return r;
}
function stats(){return {engine:sqlite3.version.libVersion,vfs:pool.vfsName,rows:N,bytes:one("PRAGMA page_count").page_count*one("PRAGMA page_size").page_size,synchronous:one("PRAGMA synchronous").synchronous,journal:one("PRAGMA journal_mode").journal_mode};}
self.onmessage=async e=>{if(active)return;active=true;const {id,action}=e.data,results=[];try{
 let value,info;
 if(action==="open")value=await open(results);
 else {assert(db,"Open the test database first.");if(action==="read")value=timed("Read indexed transaction",row,results);else if(action==="update")value=update(results);else if(action==="bench"){for(let i=0;i<10;i++)value=update(results);}else if(action==="insertDelete")value=insertDelete(results);else if(action==="rollback")value=rollback(results);else if(action==="verify"){const before=checkpoint();timed("Close database connection",close,results);timed("Reopen persistent SQLite connection",connect,results);value=validateAll(results);assert(before.revision===value.revision&&before.amount_cents===value.amount_cents,"Reopen changed committed values.");}else if(action==="close"){timed("Close database connection",close,results);}else throw Error("Unknown action.");}
 if(db)info=stats();postMessage({type:"result",id,results,value,info});
 }catch(e){postMessage({type:"error",id,results,error:e.message||String(e)});}finally{active=false;}
};
