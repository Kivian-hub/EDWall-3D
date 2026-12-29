import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// A local sidecar, outside the project database and its backups. No account,
// credential, raw project ID, file name or arbitrary message is stored.
const scope=(id,project)=>createHash('sha256').update(JSON.stringify([id,project])).digest('hex');
const valid=id=>typeof id==='string' && /^\d{6}-\d{6}-\d{6}$/.test(id);
const validEvent=row=>row && valid(row.id) && ['model','backup','export'].includes(row.action) &&
  typeof row.time==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(row.time);

export function keepRefusal(file,event,projects){
  if(!validEvent(event)||!projects.includes(event.project))return false;
  const {id,time,action,project}=event;
  const db=new DatabaseSync(file);
  try{
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS refusals (
        id TEXT PRIMARY KEY, time TEXT NOT NULL, action TEXT NOT NULL, scope TEXT NOT NULL
      )`);
    const key=scope(id,project);
    db.prepare('INSERT INTO refusals VALUES (?,?,?,?) ON CONFLICT(id) DO NOTHING').run(id,time,action,key);
    const saved=db.prepare('SELECT * FROM refusals WHERE id=?').get(id);
    if(saved.time!==time||saved.action!==action||saved.scope!==key)return false;
    db.exec('DELETE FROM refusals WHERE rowid IN (SELECT rowid FROM refusals ORDER BY rowid DESC LIMIT -1 OFFSET 500); COMMIT');
    return true;
  }finally{db.close();}
}

export function findRefusal(file,id,projects){
  if(!valid(id)||!existsSync(file))return null;
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    const row=db.prepare('SELECT * FROM refusals WHERE id=?').get(id);
    if(validEvent(row)&&projects.some(project=>scope(id,project)===row.scope))
      return {id:row.id,time:row.time,action:row.action};
    return null;
  }finally{db.close();}
}
