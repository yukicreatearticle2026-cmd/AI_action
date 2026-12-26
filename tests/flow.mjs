// Offline integration test. Run from the project root. No real network or CLI authentication.
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const dir=fs.mkdtempSync('./.flow-');
const root=fs.realpathSync(dir);
const children=[];
const roles=['codex','claude','gemini'];
const fail=setTimeout(()=>{console.error('timeout');process.exit(1)},18000);
process.on('exit',()=>{
 for(const c of children)c.kill();
 fs.rmSync(dir,{recursive:true,force:true});
});
for(const file of ['github','store','team','bridge','worker']){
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
 const mock=agent==='codex'?'const q=fs.readFileSync(0,"utf8");console.log(q.includes("担当者の回答")&&q.includes("A1")&&q.includes("A2")?"統合OK":JSON.stringify({claude:"review",gemini:"check"}))':
 agent==='claude'?'console.log(JSON.stringify({result:"A1"}))':'console.log(JSON.stringify({status:"SUCCESS",response:"A2"}))';
 fs.writeFileSync(root+'/'+binary,'#!/usr/bin/env node\nconst fs=require("node:fs");'+mock,{mode:0o700});
 const child=spawn(process.execPath,[dir+'/worker.mjs'],{env:{...process.env,AGENT:agent,PATH:root+':'+process.env.PATH,HOME:root,GEMINI_MODEL:'gemini-test',SOCKET:root+'/bus/'+agent+'/worker.sock'},stdio:['ignore','pipe','inherit']});
 children.push(child);
 await once(child.stdout,'data');
}
let done=false,approved=false,puts=0;
globalThis.fetch=async(url,options)=>{
 if(url.startsWith('https://api.github.com/')){
   assert.ok(approved);
   assert.equal(options.headers.Authorization,'Bearer mock-token');
   if(!options.method)return {ok:true,json:async()=>({id:1512073868,full_name:'yukicreatearticle2026-cmd/AI_action',default_branch:'main'})};
   assert.equal(options.method,'PUT');
   assert.equal(Buffer.from(JSON.parse(options.body).content,'base64').toString(),'統合OK');
   puts++;
   return {status:201,json:async()=>({content:{path:url.split('/contents/')[1]},commit:{sha:'1'.repeat(40)}})};
 }
 const body=JSON.parse(options.body);
 const role=options.headers.Authorization.split('-').at(-1);
 if(url.endsWith('chat.postMessage')){
   assert.equal(body.thread_ts,'123');
   const msg=body.blocks[0].text.text;
   console.log(msg);
   if(msg==='統合OK')done=true;
   if(body.blocks[1]){
     assert.ok(done);
     assert.match(msg,/公開リポジトリ/);
     approved=true;
     const action=body.blocks[1].elements[0];
     ws.emit({type:'interactive',envelope_id:'ack2',payload:{type:'block_actions',user:{id:'U1'},team:{id:'T1'},channel:{id:'C1'},message:{thread_ts:'123'},actions:[action]}});
   }
   if(msg.startsWith('GitHubに公開しました。')){
     assert.equal(puts,1);assert.match(msg,/AI_action\/blob\/1{40}\/artifacts\//);
     clearTimeout(fail);console.log('flow OK');process.exit(0);
   }
 }
 return {json:async()=>({ok:true,url:role,team_id:'T1',user_id:'B1'})};
};
let ws;
globalThis.WebSocket=class {
 constructor(url){queueMicrotask(()=>{
 this.emit({type:'hello'});
 if(url==='codex'){
 ws=this;
 const m={type:'events_api',envelope_id:'ack1',payload:{team_id:'T1',event_id:'e1',event:{channel:'C1',type:'app_mention',user:'U1',text:'<@B1> !save レビュー',ts:'123'}}};
 this.emit(m);this.emit(m);
 }
 })}
 send(data){assert.match(data,/ack/)}
 emit(m){this.onmessage({data:JSON.stringify(m)})}
};
await import(root+'/bridge.mjs');
