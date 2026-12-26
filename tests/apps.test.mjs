import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.mjs';
import {appCommand,validate,parseFiles,owner} from '../src/apps.mjs';

const files=[{path:'README.md',content:'説明'},{path:'src/main.js',content:'console.log(1)'}];
const store=clock=>new Store({TEAM_ID:'T',OWNER_ID:'U',CHANNEL_ID:'C'},clock);
function click(s,token,action_id='app_push',id='U',thread_ts='123'){
  return s.consume({type:'block_actions',team:{id:'T'},channel:{id:'C'},user:{id},message:{thread_ts},actions:[{action_id,value:token}]});
}
function github(){
  const repos=new Map(),calls=[];
  const request=async(url,opts)=>{
    assert.equal(opts.redirect,'error');
    const path=url.slice('https://api.github.com'.length);
    const body=opts.body&&JSON.parse(opts.body);
    calls.push({path,body});
    const ok=data=>({ok:true,json:async()=>data});
    if(path==='/user')return ok({login:owner});
    if(path==='/user/repos'){
      assert.equal(body.private,true);
      assert.equal(body.auto_init,true);
      if(repos.has(body.name))return {ok:false,status:422};
      const info={id:repos.size+1,full_name:owner+'/'+body.name,private:true,default_branch:'main'};
      repos.set(body.name,{info,head:'a'.repeat(40)});
      return ok(info);
    }
    const r=repos.get(path.split('/')[3]);
    if(path.endsWith('/commits/main'))return ok({sha:r.head,parents:[],commit:{tree:{sha:'b'.repeat(40)}}});
    if(path.endsWith('/git/trees')){
      assert.deepEqual(body.tree.map(f=>f.content),files.map(f=>f.content));
      return ok({sha:'c'.repeat(40)});
    }
    if(path.endsWith('/git/commits')){
      assert.deepEqual(body.parents,[r.head]);
      return ok({sha:(r.head==='a'.repeat(40)?'d':'e').repeat(40)});
    }
    if(opts.method==='PATCH'){
      assert.equal(body.force,false);r.head=body.sha;
      return ok({object:{sha:r.head}});
    }
    return ok(r.info);
  };
  return {repos,calls,request};
}
test('名前、パス、機密情報、公開コマンドの混在を検査',()=>{
  assert.equal(appCommand('!app notes 日本語').name,'notes');
  for(const q of ['!app ai_action a','!app a/b q','!app abc a !save','!app ABC a','!app a'])assert.throws(()=>appCommand(q));
  for(const path of ['.env','src/../file','/etc/test','.github/workflows/test.yml','README.md','src/key.pem']){
    assert.throws(()=>validate([files[0],{path,content:'a'}]));
  }
  assert.throws(()=>validate([files[0],{path:'x',content:'github_pat_example'}]));
  assert.deepEqual(parseFiles(JSON.stringify({files})),files);
  assert.throws(()=>parseFiles('一部のみ'));
});
test('本人、スレッド、承認種別、期限、拒否を確認',async()=>{
  let now=0;
  const s=store(()=>now),a=s.apps;
  const token=a.offer('123','todo',null,files);
  assert.ok(!click(s,token,'app_push','X'));
  assert.equal(click(s,token,'app_push','U','else').decision,'expired');
  assert.ok(!click(s,token,'publish'));
  assert.equal(click(s,token,'app_cancel').decision,'app_cancel');
  await assert.rejects(a.push(token,'key'),/承認/);
  const late=a.offer('123','todo',null,files);
  now=600000;assert.equal(click(s,late).decision,'expired');
  s.close();
});
test('2アプリの新規作成、同一リポジトリの更新、二重送信と古い承認を拒否',async()=>{
  const s=store(),a=s.apps,g=github();
  for(const name of ['todo','timer','todo']){
    const base=a.get(name)?.head??null;
    const token=a.offer('123',name,base,files);
    const stale=a.offer('123',name,base,files);
    assert.equal(click(s,token).decision,'app_push');
    assert.equal(click(s,token).decision,'expired');
    assert.ok((await a.push(token,'key',g.request)).includes('/'+name+'/commit/'));
    await assert.rejects(a.push(token,'key',g.request),/承認/);
    click(s,stale);await assert.rejects(a.push(stale,'key',g.request),/古く/);
  }
  assert.equal(g.calls.filter(x=>x.path==='/user/repos').length,2);
  assert.equal(g.calls.filter(x=>x.path.endsWith('/git/refs/heads/main')).length,3);
  assert.notEqual(a.get('todo').repo_id,a.get('timer').repo_id);
  s.close();
});
test('無関係な同名リポジトリ、公開化、ID変更、外部更新を拒否',async()=>{
  const s=store(),a=s.apps,g=github();
  function push(name){
    const token=a.offer('123',name,a.get(name)?.head??null,files);
    click(s,token);return a.push(token,'key',g.request);
  }
  g.repos.set('other',{});
  await assert.rejects(push('other'),/同名/);
  await push('app');
  const r=g.repos.get('app');
  r.info.private=false;await assert.rejects(push('app'));
  r.info.private=true;r.info.id++;await assert.rejects(push('app'));
  r.info.id--;r.head='f'.repeat(40);await assert.rejects(push('app'),/変更/);
  assert.equal(g.calls.filter(x=>x.path.endsWith('/git/trees')).length,1);
  s.close();
});
