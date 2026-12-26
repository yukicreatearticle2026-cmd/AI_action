import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Store} from '../src/store.mjs';
import {collaborate,InputError} from '../src/team.mjs';

const owner={TEAM_ID:'T1',CHANNEL_ID:'C1',OWNER_ID:'U1'};
const click=(value,action_id='skill_accept')=>({
  type:'block_actions',team:{id:'T1'},user:{id:'U1'},channel:{id:'C1'},
  message:{thread_ts:'t'},actions:[{action_id,value}]
});
function fixture(t){
  const dir=fs.mkdtempSync('.flow-profiles-');
  const file=dir+'/test.db';
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const open=(time=100,recover=true)=>new Store(owner,()=>time,file,{recover});
  const store=open();
  return {store,skills:store.skills,open};
}
const plan=(...assignments)=>JSON.stringify({assignments});
const task={agent:'gemini',task_type:'comparison',instruction:'違いを表にする',reason:'比較表の作成を登録済み'};

test('SQLiteの11件を初期登録、上書き・削除・停止を維持。管理操作で実行中の依頼を中断しない',t=>{
  const {store,skills,open}=fixture(t);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM agent_skills').get().n,11);
  store.accept('codex','B',{event_id:'E',team_id:'T1',event:{type:'app_mention',user:'U1',channel:'C1',ts:'t',text:'<@B> 依頼'}});
  const running=store.next();
  const admin=open(101,false);
  admin.skills.admin(['set','claude','review','見落としの確認']);
  admin.skills.admin(['remove','gemini','summary']);
  admin.skills.admin(['disable','gemini']);
  admin.close();
  assert.equal(store.db.prepare('SELECT status FROM jobs').get().status,'running');
  assert.equal(skills.profiles().gemini.enabled,false);
  store.finish(running,'既存の回答');store.close();
  const next=open();
  assert.ok(!next.skills.list().includes('・summary'));
  assert.match(next.skills.list(),/見落としの確認（本人指定）/);
  assert.match(next.history('t'),/既存の回答/);next.close();
});
test('承認前は未反映。本人・チャンネル・スレッド・期限・使い回し・公開ボタンとの取り違えを検査',t=>{
  const {store,skills,open}=fixture(t);
  const token=skills.request('t','set gemini glossary 用語集の作成');
  const p=click(token);
  for(const patch of [{team:{id:'X'}},{channel:{id:'X'}},{user:{id:'X'}},{message:{thread_ts:'X'}}]){
    store.consume({...p,...patch});
  }
  store.consume(click(token,'publish'));
  assert.doesNotMatch(skills.list(),/glossary/);
  store.close();
  const next=open(101);
  assert.match(next.consume(p).message,/登録しました/);
  assert.match(next.skills.list(),/glossary/);
  const del=next.skills.request('t','remove gemini glossary');
  next.consume(click(del,'skill_cancel'));next.consume(click(del));
  assert.match(next.skills.list(),/glossary/);
  next.skills.change('remove gemini glossary');
  next.consume(p);
  assert.doesNotMatch(next.skills.list(),/glossary/);
  const late=next.skills.request('t','set gemini glossary 用語集');
  next.close();
  const again=open(600101);
  again.consume(click(late));assert.doesNotMatch(again.skills.list(),/glossary/);again.close();
});
test('不正なAI・分類・モードを拒否し、全AI共通の強みも登録可能',t=>{
  const {store,skills}=fixture(t);
  for(const cmd of ['set other a 未知','set codex a;DELETE x','set gemini test','set claude x a\nb','remove gemini summary text','set gemini a '+'あ'.repeat(201)]){
    assert.throws(()=>skills.request('t',cmd));
  }
  for(const cmd of [['disable','codex'],['mode','codex','brief'],['mode','claude','all']])assert.throws(()=>skills.admin(cmd));
  for(const agent of ['codex','claude','gemini'])skills.change('set '+agent+' glossary 同じ分類');
  assert.equal(skills.list().split('glossary').length-1,3);store.close();
});
test('登録の変更を次回の計画に反映し、要点モードには元の依頼や添付情報を転送しない',async t=>{
  const {store,skills}=fixture(t);
  skills.change('set gemini comparison 料金表の比較');
  const trace=[];
  const call=async(a,p)=>{
    trace.push([a,p]);
    if(trace.length===1)return plan(task);
    return a==='gemini'?'比較表':'完了';
  };
  await collaborate('codex','依頼A',call,async()=>{},{skills,context:()=>'依頼A 履歴B 添付C'});
  assert.match(trace[0][1],/料金表の比較/);
  assert.equal(trace[1][0],'gemini');
  assert.match(trace[1][1],/違いを表にする/);
  assert.doesNotMatch(trace[1][1],/依頼A|履歴B|添付C/);
  assert.match(trace[2][1],/比較表/);
  assert.equal(skills.admin(['runs']).find(x=>x.agent==='gemini').reason,task.reason);
  store.close();
});
test('停止中のAI、未知のAI、自己委任、重複依頼をブロックしCodexが完了',async t=>{
  const {store,skills}=fixture(t);skills.admin(['disable','gemini']);
  const trace=[];
  const call=async(a,p)=>{
    trace.push(a);
    if(trace.length>1)return '対応済み';
    assert.doesNotMatch(p,/箇条書きから手順書/);
    const c={...task,agent:'claude'};
    return plan(task,{...task,agent:'invalid'},{...task,agent:'codex'},c,c);
  };
  await collaborate('codex','依頼',call,async()=>{},{skills});
  await assert.rejects(collaborate('gemini','依頼',call,async()=>{},{skills}),InputError);
  assert.deepEqual(trace,['codex','claude','codex']);store.close();
});
test('要点モードの直接依頼はファイルを開かず、設定次第で別のAIも要点だけに制限できる',async t=>{
  const {store,skills}=fixture(t);
  skills.admin(['mode','claude','brief']);
  const options={skills,context(){throw Error('履歴・添付を参照した')}};
  const call=async(a,p)=>p;
  assert.match(await collaborate('claude','例',call,null,options),/例/);
  for(const q of ['!file=sample.txt','~~~code','字'.repeat(1501)])await assert.rejects(collaborate('claude',q,call,null,options),InputError);
  skills.admin(['mode','gemini','full']);
  assert.match(await collaborate('gemini','例',call,null,{skills,context:()=>'全文'}),/全文/);
  store.close();
});
test('利用上限は品質評価から除外し、モデルごとの実行と採否を区別する',async t=>{
  const {store,skills}=fixture(t);
  const caller=async(a,p,setModel)=>{
    if(a==='gemini'){setModel('sample');throw Error('gemini QUOTA')}
    return p.includes('担当者の回答')?'補完済み':plan(task);
  };
  assert.match(await collaborate('codex','依頼',caller,async()=>{},{skills}),/補完済み/);
  const row=skills.admin(['runs']).find(r=>r.agent==='gemini');
  assert.throws(()=>skills.admin(['rate',String(row.run_id),'rejected']));
  skills.record(null,'gemini','comparison','例','success','other');
  const id=skills.admin(['runs'])[0].run_id;
  skills.admin(['rate',String(id),'accepted']);
  const stats=skills.admin(['stats']).filter(r=>r.agent==='gemini');
  assert.deepEqual(stats.map(r=>[r.model,r.quota_events,r.reviewed,r.accepted]),[['other',0,1,1],['sample',1,0,0]]);
  store.close();
});

test('旧DBの履歴・評価を保持し、エラー原因の列を一度だけ追加する',async t=>{
  const {store,skills,open}=fixture(t);
  skills.record(null,'claude','direct','旧履歴','success');
  skills.admin(['rate','1','accepted']);
  store.db.exec('ALTER TABLE agent_runs DROP COLUMN error_code');
  store.close();
  const upgraded=open();
  const call=async()=>{throw Error('claude AUTH')};
  await assert.rejects(collaborate('claude','例',call,null,{skills:upgraded.skills}),/claude AUTH/);
  upgraded.close();
  const next=open();
  const rows=next.skills.admin(['runs']);
  assert.deepEqual(rows.map(r=>[r.outcome,r.error_code,r.feedback]),[
    ['error','AUTH',null],['success',null,'accepted']
  ]);
  next.close();
});

test('並列回答が揃う前から進捗を表示し、失敗した担当を記録して統合に進む',async t=>{
  const {store,skills}=fixture(t);
  const lines=[];
  let release;
  const slow=new Promise(resolve=>{release=resolve});
  const call=async(a,p)=>{
    if(a==='gemini')return slow;
    if(a==='claude')throw Error('claude QUOTA');
    if(p.includes('担当者の回答'))throw Error('codex TIMEOUT');
    return plan(task,{...task,agent:'claude',task_type:'review'});
  };
  const pending=collaborate('codex','例',call,line=>lines.push(line),{skills});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(lines[0],/担当決定/);
  assert.match(lines.join('\n'),/gemini 回答作成（comparison）…/);
  assert.match(lines.at(-1),/claude.*QUOTA/);
  assert.doesNotMatch(lines.join('\n'),/回答の統合/);
  release('非公開の担当回答');
  await assert.rejects(pending,/codex TIMEOUT/);
  assert.match(lines.at(-2),/回答の統合…/);
  assert.match(lines.at(-1),/TIMEOUT/);
  assert.doesNotMatch(lines.join('\n'),/非公開の担当回答/);
  assert.deepEqual(skills.admin(['runs']).map(r=>[r.outcome,r.error_code]),[
    ['timeout','TIMEOUT'],['success',null],['quota','QUOTA'],['success',null]
  ]);
  store.close();
});

test('想定外のエラー本文を履歴、画面、例外に流さない',async t=>{
  const {store,skills}=fixture(t);
  const lines=[];
  const call=async()=>{throw Error('gemini AUTH private-marker')};
  await assert.rejects(collaborate('gemini','例',call,s=>lines.push(s),{skills}),{message:'gemini UNKNOWN'});
  assert.equal(skills.admin(['runs'])[0].error_code,'UNKNOWN');
  assert.doesNotMatch(JSON.stringify([lines,skills.admin(['runs'])]),/private-marker/);
  store.close();
});

test('診断コードの分類とホワイトリスト',async()=>{
  const {classify,safeCode}=await import('../src/diagnostics.mjs');
  assert.equal(classify('rate_limit_error'),'QUOTA');
  assert.equal(classify('invalid_grant'),'AUTH');
  assert.equal(classify('ENOTFOUND'),'NETWORK');
  assert.equal(classify('model_not_found'),'MODEL');
  assert.equal(classify('other'),null);
  assert.equal(safeCode('constructor'),'UNKNOWN');
  assert.equal(safeCode('AUTH extra'),'UNKNOWN');
  assert.equal(safeCode('BUSY'),'BUSY');
});

test('Slack は本人の途中指示を統合し、再依頼は回答済みの担当に一巡だけ',async t=>{
  const {store,skills}=fixture(t);
  const add=(id,text,thread_ts='root')=>store.accept('codex','B1',{event_id:id,team_id:'T1',
    event:{type:'app_mention',user:'U1',channel:'C1',ts:id,thread_ts,text:'<@B1> '+text}});
  add('a','要約');
  const job=store.next();
  const sent=[];
  const dialog=store.dialog(job,async(from,to,text)=>{
    sent.push([from,to,text]);return String(sent.length);
  });
  let rounds=0;
  const call=async(a,p)=>{
    if(a==='gemini'){
      assert.doesNotMatch(p,/本人追記|別スレッド/);
      if(sent.length===1){
        add('b','本人追記');
        add('c','別スレッド','other');
        add('d','!save 重要');
      }
      return '資料案';
    }
    if(a!=='codex')throw Error('unexpected');
    rounds++;
    if(rounds===1)return plan(task);
    assert.match(p,/本人追記/);assert.doesNotMatch(p,/別スレッド|!save 重要/);
    if(rounds===2)return plan({...task,instruction:'追加作業'},task,{...task,agent:'claude'});
    return '報告';
  };
  const result=await collaborate('codex','要約',call,null,{skills,dialog,jobId:job.id});
  dialog.finish(result);
  assert.equal(result,'報告');
  assert.deepEqual(sent,[['codex','gemini',task.instruction],['gemini','codex','資料案'],
    ['codex','gemini','追加作業'],['gemini','codex','資料案']]);
  assert.equal(store.next().id,'c');assert.equal(store.next().id,'d');assert.equal(store.next(),undefined);
  store.close();
});

test('Slack の指示投稿に失敗した場合は委任を実行しない',async t=>{
  const {store,skills}=fixture(t);
  const agents=[];
  const dialog={send:async()=>{throw Error('Slack unavailable')}};
  await assert.rejects(collaborate('codex','例',async a=>{agents.push(a);return plan(task)},null,{skills,dialog}),/Slack unavailable/);
  assert.deepEqual(agents,['codex']);store.close();
});
