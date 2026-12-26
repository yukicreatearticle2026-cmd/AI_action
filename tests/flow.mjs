// Offline integration test. Run from the project root. No real network or CLI authentication.
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
const dir=fs.mkdtempSync('./.flow-');
const root=fs.realpathSync(dir);
const children=[];
const appMode=process.argv.includes('--app');
const sample=[{path:'README.md',content:'sample'},{path:'index.html',content:'<p>Hello</p>'}];
if(appMode)Object.assign(process.env,{GITHUB_APP_TOKEN:'mock-app',APP_OUTPUT:JSON.stringify({files:sample})});
const roles=['codex','claude','gemini'];
const fail=setTimeout(()=>{console.error('timeout');process.exit(1)},30000);
process.on('exit',()=>{
 for(const c of children)c.kill();
 fs.rmSync(dir,{recursive:true,force:true});
});
for(const file of ['profiles.json','skills.sql'])fs.copyFileSync('src/'+file,dir+'/'+file);
for(const file of ['apps','slack-text','diagnostics','skills','github','store','team','bridge','worker']){
 let s=fs.readFileSync('src/'+file+'.mjs','utf8')
  .replaceAll('/bus/',root+'/bus/').replaceAll("'/state/'",JSON.stringify(root+'/'))
 .replaceAll("'/state/worker.sock'","process.env.SOCKET");
 fs.writeFileSync(dir+'/'+file+'.mjs',s);
}
Object.assign(process.env,{GITHUB_TOKEN:'mock-token',TEAM_ID:'T1',OWNER_ID:'U1',CHANNEL_ID:'C1'});
fs.mkdirSync(root+'/.gemini/antigravity-cli',{recursive:true});
for(const agent of roles){
 const key=agent.toUpperCase();
 process.env[key+'_BOT_TOKEN']='xoxb-'+agent;
 process.env[key+'_APP_TOKEN']='xapp-'+agent;
 const binary=agent==='gemini'?'agy':agent;
 fs.mkdirSync(root+'/bus/'+agent,{recursive:true});
 const mock=agent==='codex'?'const q=fs.readFileSync(0,"utf8");if(!q.includes("担当者の回答")&&!q.includes("表の作成を担当"))process.exit(3);console.log(q.includes("担当者の回答")&&q.includes("A1")&&q.includes("A2")?(process.env.APP_OUTPUT||"統合OK"):JSON.stringify({assignments:[{agent:"claude",task_type:"review",reason:"仕様確認",instruction:"review"},{agent:"gemini",task_type:"summary",reason:"要点整理",instruction:"check"}]}))':
 agent==='claude'?'console.log(JSON.stringify({result:"A1"}))':'const p=process.argv.at(-1);if(p.includes("!save")||p.includes("スレッド")||!p.includes("check"))process.exit(2);console.log(JSON.stringify({status:"SUCCESS",response:"A2"}))';
 fs.writeFileSync(root+'/'+binary,'#!/usr/bin/env node\nconst fs=require("node:fs");if(process.argv.includes("-p") && process.argv.at(-1)==="test-error"){console.error("authentication_error private-marker");process.exit(1)}'+mock,{mode:0o700});
 const child=spawn(process.execPath,[dir+'/worker.mjs'],{env:{...process.env,AGENT:agent,PATH:root+':'+process.env.PATH,HOME:root,GEMINI_MODEL:'gemini-test',SOCKET:root+'/bus/'+agent+'/worker.sock'},stdio:['ignore','pipe','inherit']});
 children.push(child);
 await once(child.stdout,'data');
}
// Exercise the actual worker error boundary before Slack starts.
const {ask}=await import(root+'/team.mjs');
await assert.rejects(ask('gemini','test-error'),{message:'gemini AUTH'});
let done=false,approved=false,puts=0,updates=0,started=false;
const ids={codex:'B1',claude:'B2',gemini:'B3'},sent=[];
let latest='';
globalThis.fetch=async(url,options)=>{
 if(url.startsWith('https://api.github.com/')){
   assert.ok(approved);
   if(appMode){
     assert.equal(options.headers.Authorization,'Bearer mock-app');
     const info={full_name:'yukicreatearticle2026-cmd/todo',id:77,private:true,default_branch:'main'};
     const reply=data=>({ok:true,json:async()=>data});
     const sha='a'.repeat(40);
     if(url.endsWith('/user'))return reply({login:'yukicreatearticle2026-cmd'});
     if(url.endsWith('/user/repos')){
       assert.deepEqual(JSON.parse(options.body),{name:'todo',private:true,auto_init:true});
       return reply(info);
     }
     assert.ok(url.includes('/repos/'+info.full_name));
     if(url.endsWith('/todo'))return reply(info);
     if(url.endsWith('/commits/main'))return reply({sha,parents:[],commit:{tree:{sha}}});
     if(url.endsWith('/git/trees')){
       assert.deepEqual(JSON.parse(options.body).tree.map(({path,content})=>({path,content})),sample);
       return reply({sha});
     }
     if(url.endsWith('/git/commits'))return reply({sha});
     assert.equal(options.method,'PATCH');
     puts++;
     return reply({object:{sha}});
   }
   assert.equal(options.headers.Authorization,'Bearer mock-token');
   if(!options.method)return {ok:true,json:async()=>({id:1512073868,full_name:'yukicreatearticle2026-cmd/AI_action',default_branch:'main'})};
   assert.equal(options.method,'PUT');
   assert.equal(Buffer.from(JSON.parse(options.body).content,'base64').toString(),'統合OK');
   puts++;
   return {status:201,json:async()=>({content:{path:url.split('/contents/')[1]},commit:{sha:'1'.repeat(40)}})};
 }
 const body=JSON.parse(options.body);
 const role=options.headers.Authorization.split('-').at(-1);
 if(url.endsWith('chat.update')){
   assert.ok(started);
   assert.equal(body.ts,'progress-ts');
   assert.equal(body.channel,'C1');
   latest=body.blocks[0].text.text;
   updates++;
   return {json:async()=>({ok:true})};
 }
 if(url.endsWith('chat.postMessage')){
   assert.equal(body.thread_ts,'123');
   if(body.blocks[0].type==='rich_text'){
     assert.ok(appMode);
     assert.equal(body.blocks[0].elements[0].type,'rich_text_preformatted');
     return {json:async()=>({ok:true})};
   }
   if(body.text.startsWith('<@')){
     assert.equal(body.blocks[0].text.text,body.text);
     assert.equal(body.blocks[0].text.type,'mrkdwn');
     assert.equal(body.blocks[1].type,'rich_text');
     const item=role+' '+body.text+' '+body.blocks[1].elements[0].elements[0].text.trim();
     sent.push(item);
     if(body.text!=='<@U1>')return {json:async()=>({ok:true,ts:String(sent.length)})};
     assert.equal(item,'codex <@U1> 統合OK');
     assert.deepEqual(sent.slice(0,-1).sort(),['claude <@B1> A1','codex <@B2> review','codex <@B3> check','gemini <@B1> A2']);
   }
   const msg=body.text.startsWith('<@')?body.blocks[1].elements[0].elements[0].text.trim():body.blocks[0].text.text;
   console.log(msg);
   if(msg.startsWith('codex 依頼の分析')){
     assert.ok(!started);started=true;
     return {json:async()=>({ok:true,ts:'progress-ts'})};
   }
   if(msg==='統合OK'){
     assert.ok(updates>0);
     assert.match(latest,/claude 回答作成（review） → 完了/);
     assert.match(latest,/gemini 回答作成（summary） → 完了/);
     assert.match(latest,/codex 回答の統合 → 完了/);
     assert.doesNotMatch(latest,/A1|A2/);
     done=true;
   }
   if(body.blocks[1]?.type==="actions"){
     const action=body.blocks[1].elements[0];
     if(action.action_id==='skill_accept'){
       assert.ok(!approved && !done);assert.match(msg,/得意分野/);
     }else if(appMode){
       assert.equal(action.action_id,'app_push');
       assert.match(msg,/非公開 .*todo/);
       approved=true;
     }else{
       assert.ok(done);assert.match(msg,/公開リポジトリ/);approved=true;
     }
     ws.emit({type:'interactive',envelope_id:'ack2',payload:{type:'block_actions',user:{id:'U1'},team:{id:'T1'},channel:{id:'C1'},message:{thread_ts:'123'},actions:[action]}});
   }
   if(appMode&&msg.startsWith('非公開リポジトリに保存しました。')){
     assert.equal(puts,1);assert.ok(msg.includes('/todo/commit/'));
     clearTimeout(fail);console.log('app flow OK');process.exit(0);
   }
   if(msg.startsWith('GitHubに公開しました。')){
     assert.equal(puts,1);assert.match(msg,/AI_action\/blob\/1{40}\/artifacts\//);
     const db=new DatabaseSync(root+'/T1-C1-U1.db',{readOnly:true});
     assert.equal(db.prepare('SELECT count(*) AS n FROM agent_skills').get().n,12);
     const rows=db.prepare("SELECT * FROM agent_runs WHERE job_id='e1'").all();
     assert.equal(rows.length,4);
     assert.equal(db.prepare('SELECT count(*) n FROM exchanges').get().n,4);
     assert.equal(rows.find(r=>r.agent==='gemini').model,'gemini-test');
     assert.equal(rows.find(r=>r.agent==='claude').reason,'仕様確認');
     db.close();
     clearTimeout(fail);console.log('flow OK');process.exit(0);
   }
 }
 return {json:async()=>({ok:true,url:role,team_id:'T1',user_id:ids[role]})};
};
let ws;
globalThis.WebSocket=class {
 constructor(url){queueMicrotask(()=>{
 this.emit({type:'hello'});
 if(url==='codex'){
 ws=this;
 const m={type:'events_api',envelope_id:'ack1',payload:{team_id:'T1',event_id:'e1',event:{channel:'C1',type:'app_mention',user:'U1',text:appMode?'<@B1> !app todo サンプル作成':'<@B1> !save レビュー',ts:'123'}}};
 this.emit({...m,envelope_id:'ack-config1',payload:{...m.payload,event_id:'config',event:{...m.payload.event,text:'<@B1> !skills set gemini table 表の作成を担当'}}});
 this.emit(m);this.emit(m);
 }
 })}
 send(data){assert.match(data,/ack/)}
 emit(m){this.onmessage({data:JSON.stringify(m)})}
};
await import(root+'/bridge.mjs');
