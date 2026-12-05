/* Shared database integrity checks, identical for live database and immutable snapshots. */
const SCHEMA=6;
function bindArgs(args=[]){return args.map(v=>v===undefined?null:v);}
function execOptions(sql,args=[],extra={}){const bind=bindArgs(args);return bind.length?{sql,...extra,bind}:{sql,...extra};}
function rows(db,sql,bind=[]){return db.exec(execOptions(sql,bind,{rowMode:"object",returnValue:"resultRows"}));}
function one(db,sql,bind=[]){return rows(db,sql,bind)[0];}
export function verify(db,full=true){
 if(![5,SCHEMA].includes(one(db,"PRAGMA user_version").user_version))throw Error("Schema 5 or 6 SQLite file required.");
 for(const t of ["accounts","transactions","categories","payees","category_groups","transaction_splits","monthly_budgets","monthly_allocations","mfp_monthly_activity","mfp_monthly_balances","mfp_monthly_summary"])if(!one(db,"SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?",[t]))throw Error("Missing required table "+t);
 if(full&&Object.values(one(db,"PRAGMA integrity_check"))[0]!=="ok")throw Error("Database integrity check failed.");
 return Object.fromEntries(["accounts","transactions","categories","monthly_allocations"].map(t=>[t,one(db,"SELECT COUNT(*) AS n FROM "+t).n]));
}
export function verifyLinks(db){
 const nr=(sql,bind=[])=>rows(db,sql,bind),no=(sql,bind=[])=>one(db,sql,bind);
 const splitTotals=nr("SELECT t.entity_id FROM transactions t JOIN transaction_splits s ON s.parent_transaction_id=t.entity_id WHERE COALESCE(t.deleted,0)=0 GROUP BY t.entity_id HAVING CAST(ROUND(t.amount_milliunits*100) AS INTEGER)<>SUM(CAST(ROUND(s.amount_milliunits*100) AS INTEGER))").length;
 const transferPairs=no("SELECT COUNT(*) AS n FROM transactions t LEFT JOIN transactions p ON p.entity_id=t.transfer_transaction_id LEFT JOIN mfp_split_transfers x ON x.counterpart_id=t.entity_id WHERE COALESCE(t.deleted,0)=0 AND (COALESCE(t.target_account_id,'')<>'' OR COALESCE(t.transfer_transaction_id,'')<>'') AND x.counterpart_id IS NULL AND (p.entity_id IS NULL OR COALESCE(p.deleted,0)<>0 OR p.transfer_transaction_id IS NOT t.entity_id OR p.account_id IS NOT t.target_account_id OR p.target_account_id IS NOT t.account_id OR ROUND((p.amount_milliunits+t.amount_milliunits)*100)<>0)").n;
 const splitLinks=no("SELECT COUNT(*) AS n FROM mfp_split_transfers x LEFT JOIN transaction_splits s ON s.entity_id=x.split_id LEFT JOIN transactions p ON p.entity_id=s.parent_transaction_id LEFT JOIN transactions t ON t.entity_id=x.counterpart_id WHERE s.entity_id IS NULL OR p.entity_id IS NULL OR t.entity_id IS NULL OR COALESCE(p.deleted,0)<>0 OR COALESCE(t.deleted,0)<>0 OR t.account_id IS NOT x.target_account_id OR ROUND((t.amount_milliunits+s.amount_milliunits)*100)<>0").n;
 return {splitTotals,transferPairs,splitLinks,foreignKeys:nr("PRAGMA foreign_key_check").length};
}

export function verifyBudgetImage(db,revision,progress=()=>{}){if(!db)throw Error("No database");const no=(sql,bind=[])=>one(db,sql,bind);const counts=verify(db);const checks={};for(const [table,view] of [["mfp_monthly_activity","mfp_category_activity"],["mfp_monthly_balances","mfp_bucket_month"],["mfp_monthly_summary","mfp_budget_summary"]]){progress("Compare "+table+" with source view");const sql="WITH expected AS MATERIALIZED (SELECT * FROM "+view+") SELECT (SELECT COUNT(*) FROM (SELECT * FROM "+table+" EXCEPT SELECT * FROM expected))+(SELECT COUNT(*) FROM (SELECT * FROM expected EXCEPT SELECT * FROM "+table+")) AS n";checks[table]=one(db,sql).n;}checks.account_balances=no("SELECT COUNT(*) AS n FROM accounts a LEFT JOIN mfp_s6_account_balance b ON b.account_id=a.entity_id LEFT JOIN (SELECT account_id,SUM(amount_milliunits) AS balance FROM transactions WHERE COALESCE(deleted,0)=0 GROUP BY account_id) t ON t.account_id=a.entity_id WHERE b.account_id IS NULL OR abs(b.balance-COALESCE(t.balance,0))>0.00001").n;checks.orphan_account_balances=no("SELECT COUNT(*) AS n FROM mfp_s6_account_balance b LEFT JOIN accounts a ON a.entity_id=b.account_id WHERE a.entity_id IS NULL").n;return {counts,checks,revision,schema:SCHEMA};}
