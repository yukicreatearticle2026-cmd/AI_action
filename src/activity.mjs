import {DatabaseSync} from 'node:sqlite';
import {stateFile} from './store.mjs';
const db=new DatabaseSync(stateFile(process.env),{readOnly:true});
console.table(db.prepare('SELECT status, count(*) AS jobs FROM jobs GROUP BY status').all());
console.table(db.prepare(`SELECT token,thread,
  CASE WHEN status='pending' AND expiry<=? THEN 'expired' ELSE status END AS status,
  datetime(created/1000,'unixepoch') AS created_utc,actor,
  datetime(decided/1000,'unixepoch') AS decision_utc,url
  FROM publications ORDER BY rowid DESC LIMIT 20`).all(Date.now()));
db.close();
