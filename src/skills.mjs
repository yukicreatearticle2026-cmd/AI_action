import {safeCode} from './diagnostics.mjs';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const defaults=JSON.parse(read('profiles.json'));
const schema=read('skills.sql');
export const taskKey=/^[a-z][a-z0-9_-]{0,39}$/;
const usage='!skills で一覧、!skills set claude review 設計レビュー で登録、!skills remove claude review で削除。分類は半角英小文字で始まる英小文字・数字・_・-の40文字以内、説明は1行200文字以内です。';

export class Skills {
  constructor(db,clock=Date.now){
    this.db=db;
    this.clock=clock;
    db.exec(schema);
    // Seed only new profiles. A removed or edited skill must not reappear at startup.
    this.transaction(()=>{
      // Serialize the old-volume migration with seeding and concurrent CLI starts.
      if(!db.prepare('PRAGMA table_info(agent_runs)').all().some(c=>c.name==='error_code')){
        db.exec('ALTER TABLE agent_runs ADD COLUMN error_code TEXT');
      }
      const add=db.prepare('INSERT INTO agent_profiles(agent,enabled,input_mode,preference) VALUES(?,?,?,?) ON CONFLICT(agent) DO NOTHING');
      const skill=db.prepare("INSERT INTO agent_skills(agent,task_type,strength,source) VALUES(?,?,?,'hypothesis')");
      for(const p of defaults){
        if(!add.run(p.agent,Number(p.enabled),p.input_mode,p.preference).changes)continue;
        for(const [key,value] of Object.entries(p.skills))skill.run(p.agent,key,value);
      }
    });
  }
  transaction(fn){
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const value=fn();
      this.db.exec('COMMIT');
      return value;
    }catch(e){this.db.exec('ROLLBACK');throw e}
  }
  profiles(){
    const profiles={};
    for(const row of this.db.prepare(`SELECT agent,enabled,input_mode,preference,task_type,strength,source
      FROM agent_profiles LEFT JOIN agent_skills USING(agent) ORDER BY agent,task_type`).all()){
      const profile=profiles[row.agent]??={enabled:!!row.enabled,input_mode:row.input_mode,preference:row.preference,skills:[]};
      if(row.task_type)profile.skills.push({type:row.task_type,strength:row.strength,source:row.source});
    }
    return profiles;
  }
  list(){
    return Object.entries(this.profiles()).map(([name,p])=>[
      name+' ['+(p.enabled?'有効':'停止')+' / '+p.input_mode+'] '+p.preference,
      ...p.skills.map(s=>'・'+s.type+'  '+s.strength+'（'+(s.source==='owner'?'本人指定':'初期候補')+'）')
    ].join('\n')).join('\n\n');
  }
  parse(command){
    const m=/^(set|remove) +(codex|claude|gemini) +([a-z0-9_-]+)(?: +(.+))?$/u.exec(command.trim());
    if(!m||!taskKey.test(m[3])|| (m[1]==='set')!==!!m[4] || (m[4]&&([...m[4]].length>200||/[\x00-\x1f]/.test(m[4]))))throw Error(usage);
    return m.slice(1);
  }
  change(command){
    const [op,agent,key,value]=this.parse(command);
    if(op==='remove'){
      const result=this.db.prepare('DELETE FROM agent_skills WHERE agent=? AND task_type=?').run(agent,key);
      return result.changes?'削除しました。':'該当する登録はありません。';
    }
    this.db.prepare(`INSERT INTO agent_skills(agent,task_type,strength,source) VALUES(?,?,?,'owner')
      ON CONFLICT(agent,task_type) DO UPDATE SET strength=excluded.strength,source='owner',updated_at=CURRENT_TIMESTAMP`)
      .run(agent,key,value);
    return '登録しました。';
  }
  request(thread,command){
    this.parse(command);
    const token=randomUUID();
    this.db.prepare("INSERT INTO skill_requests VALUES(?,?,?,?,'pending',NULL,NULL)")
      .run(token,thread,command,this.clock()+600000);
    return token;
  }
  // Caller has verified the Slack workspace, owner, channel and application.
  decide(thread,token,actor,approve){
    return this.transaction(()=>{
      const now=this.clock();
      const row=this.db.prepare(`UPDATE skill_requests SET status=?,actor=?,decided=?
        WHERE token=? AND thread=? AND expiry>? AND status='pending' RETURNING command`)
        .get(approve?'approved':'rejected',actor,now,token,thread,now);
      if(!row)return 'この変更依頼は期限切れまたは処理済みです。';
      return approve?row.command+'\n'+this.change(row.command):'得意分野の変更を取り消しました。';
    });
  }
  record(jobId,agent,type,reason,outcome,model='unknown',errorCode=null){
    this.db.prepare('INSERT INTO agent_runs(job_id,agent,model,task_type,reason,outcome,error_code) VALUES(?,?,?,?,?,?,?)')
      .run(jobId,agent,model,type,reason.slice(0,200),outcome,outcome==='success'?null:safeCode(errorCode));
  }
  admin(args){
    const [op='list',name,value,...rest]=args;
    if(op==='list')return this.list();
    if(op==='set'||op==='remove')return this.change(args.join(' '));
    if(op==='runs')return this.db.prepare('SELECT run_id,job_id,agent,model,task_type,outcome,error_code,reason,feedback FROM agent_runs ORDER BY run_id DESC LIMIT 20').all();
    if(op==='stats')return this.db.prepare('SELECT * FROM agent_results ORDER BY agent,task_type,model').all();
    if(op==='rate' && /^\d+$/.test(name) && ['accepted','revised','rejected'].includes(value)&&!rest.length){
      if(!this.db.prepare("UPDATE agent_runs SET feedback=? WHERE run_id=? AND outcome='success'").run(value,name).changes)throw Error('評価できる実行結果がありません。');
      return '評価を記録しました。';
    }
    if(!Object.hasOwn(this.profiles(),name))throw Error('対象AIを確認してください。');
    const text=args.slice(2).join(' ').trim();
    if(op==='preference'&&text&&text.length<=200){
      this.db.prepare('UPDATE agent_profiles SET preference=?,updated_at=CURRENT_TIMESTAMP WHERE agent=?').run(text,name);
    }else if(op==='mode'&&name!=='codex'&&['brief','full'].includes(text)){
      this.db.prepare('UPDATE agent_profiles SET input_mode=?,updated_at=CURRENT_TIMESTAMP WHERE agent=?').run(text,name);
    }else if(['enable','disable'].includes(op)&&name!=='codex'&&!text){
      this.db.prepare('UPDATE agent_profiles SET enabled=?,updated_at=CURRENT_TIMESTAMP WHERE agent=?').run(Number(op==='enable'),name);
    }else throw Error('設定項目と引数を確認してください。Codex は停止・入力モード変更の対象外です。');
    return this.list();
  }
}
