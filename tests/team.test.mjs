import test from 'node:test';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {collaborate as runWithSkills} from '../src/team.mjs';
import {Store,getInput} from '../src/store.mjs';
import {artifactPath,publish,repo,findPublication} from '../src/github.mjs';
const make=clock=>new Store({TEAM_ID:'T1',CHANNEL_ID:'C1',OWNER_ID:'U1'},clock);
const collaborate=async(who,q,call,report)=>{
 const store=make();
 try{return await runWithSkills(who,q,call,report,{skills:store.skills})}
 finally{store.close()}
};
const event={team_id:'T1',event_id:'Ev1',event:{type:'app_mention',channel:'C1',user:'U1',text:'<@B1> 設計を検証',ts:'1'}};
const accept=(s,over={})=>s.accept('codex','B1',{...event,event:{...event.event,...over}});
test('本人、チャンネル、ワークスペース、メンションの検査と再配信',()=>{
 const s=make();
 for(const item of [{channel:'C2'},{user:'U2'},{text:'<@B2> <@B1> 依頼'},{bot_id:'B2'}])assert.ok(!accept(s,item));
 assert.ok(!s.accept('codex','B1',{...event,team_id:'T2'}));
 assert.ok(accept(s));assert.ok(!accept(s));
 assert.equal(s.next().question,'設計を検証');assert.equal(s.next(),undefined);
});
test('スレッドの分離',()=>{
 const s=make();accept(s,{thread_ts:'root'});
 s.finish(s.next(),'内容');
 assert.match(s.history('root'),/内容/);assert.equal(s.history('1'),'');
});
test('保存の承認は本人とスレッドを照合し一度だけ',()=>{
 let now=100;const s=make(()=>now),token=s.offer('root','回答');
 const p={type:'block_actions',team:{id:'T1'},channel:{id:'C1'},user:{id:'U1'},message:{thread_ts:'root'},actions:[{action_id:'publish',value:token}]};
 assert.ok(!s.consume({...p,user:{id:'U2'}}));assert.ok(!s.consume({...p,message:{thread_ts:'bad'}}));
 assert.equal(s.consume(p).content,'回答');assert.equal(s.consume(p).decision,'expired');
 p.actions[0].value=s.offer('root','他');now+=600000;
 assert.equal(s.consume(p).decision,'expired');
 p.actions=[{action_id:'reject',value:s.offer('root','別件')}];assert.equal(s.consume(p).decision,'reject');
});
test('Codexが委任と統合を行う',async()=>{
 const trace=[];
 const r=await collaborate('codex','例',async (a,p)=>{
  trace.push(a);if(a!=='codex')return a+'結果';
  if(trace.length===1)return '{"assignments":[{"agent":"claude","instruction":"レビュー"},{"agent":"gemini","instruction":"調査"}]}';
  assert.match(p,/claude結果/);assert.match(p,/gemini結果/);return '完了';
 },async()=>{});
 assert.equal(r,'完了');assert.deepEqual(trace,['codex','claude','gemini','codex']);
});
test('直接依頼は再委任しない',async()=>{
 const trace=[];await collaborate('claude','例',async a=>{trace.push(a);return '{"gemini":"別件"}'});assert.deepEqual(trace,['claude']);
});
test('失敗した担当を明示する',async()=>{
 const out=await collaborate('codex','例',async(a,p)=>{
 if(a==='claude')throw Error();return p.includes('担当者の回答')?'未確認':'{"assignments":[{"agent":"claude","instruction":"例"}]}'
 },async()=>{});assert.match(out,/claude/);
});
test('入力ディレクトリ外を読まない',()=>{
 assert.throws(()=>getInput('!file=../slack.env'));assert.throws(()=>getInput('!file=.env'));
 assert.match(getInput('!file=sample.txt','input'),/テスト/);
});
const click=value=>({type:'block_actions',team:{id:'T1'},channel:{id:'C1'},user:{id:'U1'},message:{thread_ts:'1'},actions:[{action_id:'publish',value}]});
function fixture(t){
 const dir=fs.mkdtempSync('.flow-db-');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=dir+'/state.db';
 const open=(time=100)=>new Store({TEAM_ID:'T1',CHANNEL_ID:'C1',OWNER_ID:'U1'},()=>time,file);
 return {file,open};
}
test('実ファイルで会話、未着手の依頼、承認待ち、公開済みの記録を再起動後も保持',t=>{
 const {open}=fixture(t);
 let s=open();accept(s);
 const job=s.next();
 s.finish(job,'過去の回答');
 const token=s.offer('1','過去の回答',job.id);
 s.accept('claude','B1',{...event,event_id:'Ev2'});
 s.close();s=open(200);
 assert.match(s.history('1'),/過去の回答/);assert.equal(accept(s),false);
 assert.equal(s.next().id,'Ev2');
 assert.equal(s.consume(click(token)).decision,'publish');
 s.close();s=open(300);
 assert.equal(s.next(),undefined);
 assert.equal(s.db.prepare("SELECT status FROM jobs WHERE id='Ev2'").get().status,'interrupted');
 assert.equal(s.consume(click(token)).decision,'expired');
 assert.equal(s.unresolved()[0].content,'過去の回答');
 s.record(token,'https://github.com/example');s.close();s=open(400);
 assert.equal(s.unresolved().length,0);
 assert.deepEqual({...s.db.prepare('SELECT actor,decided,status,url FROM publications').get()},
   {actor:'U1',decided:200,status:'published',url:'https://github.com/example'});
 s.close();
});
test('拒否と有効期限を再起動でリセットしない',t=>{
 const {open}=fixture(t);
 const s=open();const token=s.offer('1','期限');const rejected=s.offer('1','拒否');
 const p=click(rejected);p.actions[0].action_id='reject';s.consume(p);s.close();
 const r=open(600101);
 assert.equal(r.consume(click(token)).decision,'expired');
 assert.equal(r.consume(click(rejected)).decision,'expired');
 assert.deepEqual(r.db.prepare('SELECT status FROM publications ORDER BY rowid').all().map(x=>x.status),['expired','rejected']);
 r.close();
});
test('旧版の会話履歴は使えるがローカル保存ボタンからの公開は不可',t=>{
 const {file,open}=fixture(t);
 const old=new DatabaseSync(file);
 old.exec(`CREATE TABLE jobs(id TEXT PRIMARY KEY,thread TEXT,who TEXT,question TEXT,status TEXT,result TEXT);
 CREATE TABLE approvals(token TEXT PRIMARY KEY,thread TEXT,content TEXT,expiry INTEGER);
 INSERT INTO jobs VALUES ('a','1','claude','相談','done','旧回答');
 INSERT INTO approvals VALUES ('old','1','下書き',999999);`);
 old.close();
 const s=open();assert.match(s.history('1'),/旧回答/);
 assert.equal(s.consume(click('old')),undefined);s.close();
});
const approved={decision:'publish',token:'11111111-1111-4111-8111-111111111111',content:'本文のみ'};
test('公開は固定リポジトリへ新規作成のみ。Slackの履歴は含めない',async()=>{
 const base='https://api.github.com/repos/yukicreatearticle2026-cmd/AI_action';
 const path=artifactPath(approved.token);let calls=0;
 const link=await publish({...approved,thread:'秘密'},'dummy',async(url,opts)=>{
  calls++;assert.equal(opts.redirect,'error');
  if(calls===1){assert.equal(url,base);return {ok:true,json:async()=>({id:1512073868,full_name:repo,default_branch:'main'})}}
  assert.equal(url,base+'/contents/'+path);assert.equal(opts.method,'PUT');
  const b=JSON.parse(opts.body);
  assert.deepEqual(Object.keys(b).sort(),['branch','content','message']);
  assert.equal(b.branch,'main');assert.equal(Buffer.from(b.content,'base64').toString(),'本文のみ');
  assert.ok(!opts.body.includes('秘密'));
  return {status:201,json:async()=>({content:{path},commit:{sha:'a'.repeat(40)}})};
 });
 assert.equal(calls,2);assert.ok(link.endsWith('/'+path));
});
test('未承認・トークンなし・想定外のパスは送信しない',async()=>{
 let n=0;const mock=async()=>{n++};
 for(const decision of ['reject','expired',undefined])await assert.rejects(publish({...approved,decision},'dummy',mock));
 await assert.rejects(publish(approved,'',mock));
 await assert.rejects(publish({...approved,token:'../README'},'dummy',mock));assert.equal(n,0);
});
test('別リポジトリや既存ファイルに書き込まず、失敗時に自動で再送しない',async()=>{
 for(const id of [1,1512073868]){
  let writes=0;
  await assert.rejects(publish(approved,'dummy',async(url,opts)=>{
   if(opts.method==='PUT'){writes++;return {status:422}}
   return {ok:true,json:async()=>({id,full_name:repo,default_branch:'main'})};
  }));
  assert.equal(writes,id===1?0:1);
 }
});
test('再起動時の公開確認はGETだけで、内容不一致を成功としない',async()=>{
 for(const content of [approved.content,'違う']){
  const path=artifactPath(approved.token);
  const link=await findPublication(approved,'dummy',async(url,options)=>{
   assert.equal(options.method,'GET');assert.ok(url.endsWith('/'+path+'?ref=main'));
   return {ok:true,json:async()=>({path,encoding:'base64',content:Buffer.from(content).toString('base64')})};
  });
  assert.equal(!!link,content===approved.content);
 }
});
