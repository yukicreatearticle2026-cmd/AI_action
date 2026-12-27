import {appCommand,appPrompt,parseFiles,owner,AppError} from './apps.mjs';
import {slackBlocks} from './slack-text.mjs';
import {repo,artifactPath,publish,findPublication} from './github.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {Store,getInput,stateFile} from './store.mjs';
import {names,ask,collaborate,InputError} from './team.mjs';
process.umask(0o077);
const env=process.env;
const store=new Store(env,Date.now,stateFile(env));
setInterval(()=>store.expire(),60000).unref();
const bots={};
async function api(token,method,body={}) {
  const res=await fetch('https://slack.com/api/'+method,{method:'POST',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json; charset=utf-8'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  const r=await res.json();
  if(!r.ok)throw Error('Slack '+method+' '+r.error);
  return r;
}
const plain=text=>({type:'plain_text',text,emoji:false});
// Serialize posts per bot, including parallel instructions and long replies.
function post(who,thread,text,extra=[],recipient=null){
  const b=bots[who];
  const pending=(b.pending||Promise.resolve()).then(async()=>{
    const wait=(b.lastPost||0)+1100-Date.now();
    if(wait>0)await delay(wait);
    return deliver(who,thread,text,extra,recipient);
  });
  b.pending=pending.catch(()=>{});
  return pending;
}
async function deliver(who,thread,text,extra,recipient) {
  const pages=[];
  if(recipient==='source'){
    const chars=Array.from(text);
    for(let i=0;i<chars.length;i+=2400){
      pages.push({type:'rich_text',elements:[{type:'rich_text_preformatted',
        elements:[{type:'text',text:chars.slice(i,i+2400).join('')}]}]});
    }
  }else if(recipient!==null)pages.push(...slackBlocks(text));
  else{
    const chars=Array.from(text);
    for(let i=0;i<chars.length;i+=2500)pages.push({type:'section',text:plain(chars.slice(i,i+2500).join(''))});
  }
  let posted;
  for(const [i,page] of pages.entries()) {
    if(i)await delay(1100);
    const mention=!i&&recipient&&recipient!=='source'?'<@'+recipient+'>':'';
    const prefix=mention?[{type:'section',text:{type:'mrkdwn',text:mention,verbatim:true}}]:[];
    bots[who].lastPost=Date.now();
    posted=await api(bots[who].token,'chat.postMessage',{
      channel:env.CHANNEL_ID,thread_ts:thread,text:mention||'AI チームからの返信',unfurl_links:false,unfurl_media:false,
      blocks:[...prefix,page,...(i===pages.length-1?extra:[])]
    });
  }
  return posted?.ts;
}

// Replace one thread reply, coalescing simultaneous worker events. The calls
// themselves never wait on Slack or race one another to update the same ts.
function progress(who,thread){
  let ts,dirty=false,queue=Promise.resolve(),nextUpdate=0;
  const lines=[];
  function report(line){
    lines.push(line);
    if(dirty)return;
    dirty=true;
    queue=queue.then(async()=>{
      if(Date.now()<nextUpdate)await delay(nextUpdate-Date.now());
      dirty=false;
      const text=lines.join('\n');
      nextUpdate=Date.now()+1100;
      if(!ts)ts=await post(who,thread,text);
      else await api(bots[who].token,'chat.update',{
        channel:env.CHANNEL_ID,ts,text:'AI チームの進捗',
        blocks:[{type:'section',text:plain(text)}]
      });
    }).catch(()=>console.error(who,'Slack progress update failed'));
  }
  return {report,flush:()=>queue};
}
async function run(job){
  const {who,question,thread}=job;
  const say=(s)=>post(who,thread,s);
  try{
    if(who==='codex' && /^!skills(?:\s|$)/.test(question)){
      const command=question.slice('!skills'.length).trim();
      if(!command || command==='list')await say(store.skills.list());
      else{
        let token;
        try{token=store.skills.request(thread,command)}
        catch(e){await say(e.message.startsWith('!skills')?e.message:'設定を保存できませんでした。');store.fail(job);return}
        const button=(action_id,label)=>({type:'button',action_id,text:plain(label),value:token});
        await post('codex',thread,'得意分野の設定を変更しますか？（10分間有効）\n'+command,
          [{type:'actions',elements:[button('skill_accept','変更を承認'),button('skill_cancel','取消')]}]);
      }
      store.managed(job);
      return;
    }
    const app=/(^|\s)!app(\s|$)/.test(question)?appCommand(question):null;
    if(app&&who!=='codex')throw new AppError('アプリの作成は @lead-bot に依頼してください。');
    if(app&&!env.GITHUB_APP_TOKEN)throw new AppError('slack.env に GITHUB_APP_TOKEN を設定して bridge を再作成してください。');
    const previous=app&&store.apps.get(app.name);
    const status=progress(who,thread);
    const dialog=who==='codex'?store.dialog(job,async(from,to,body)=>{
      const id=bots[to].id;
      if(!id||!bots[from].id||id===bots[from].id)throw Error('Slack bot unavailable');
      const ts=await post(from,thread,body,[],id);
      if(!ts)throw Error('Slack missing timestamp');
      return ts;
    }):null;
    const context=()=>app?appPrompt(app.request,previous?.files):'スレッドの過去のやりとり\n'+store.history(thread)+'\n今回の依頼\n'+question+getInput(question);
    const answer=await collaborate(who,question,ask,status.report,{skills:store.skills,jobId:job.id,context,dialog})
      .finally(status.flush);
    await delay(1100);
    if(app){
      const files=parseFiles(answer);
      const full=owner+'/'+app.name;
      const action=previous?.repo_id?'更新':'新規作成';
      await say('非公開アプリ '+full+' の'+action+'案です。コードは未実行です。以下の全ファイルを確認してください。');
      for(const file of files)await post('codex',thread,file.path+'\n'+file.content,[],'source');
      const token=store.apps.offer(thread,app.name,previous?.head??null,files);
      const button=(action_id,label)=>({type:'button',action_id,text:plain(label),value:token});
      await post('codex',thread,'非公開 '+full+' の main に '+files.length+' ファイルを保存しますか？（10分間有効）\n'+files.map(f=>f.path).join('\n'),
        [{type:'actions',elements:[button('app_push',action+'を承認'),button('app_cancel','取消')]}]);
      dialog.finish('アプリ案 '+full+' を提示しました。');
      return;
    }
    if(dialog){
      await post(who,thread,answer,[],env.OWNER_ID);
      dialog.finish(answer);
    }else{
      await post(who,thread,answer,[],'');
      store.finish(job,answer);
    }
    if(/(^|\s)!save(\s|$)/.test(question)){
      if(!env.GITHUB_TOKEN){
        await say('GitHubへの公開は未設定です。slack.env の GITHUB_TOKEN を設定し、bridge を再作成してください。');
        return;
      }
      const token=store.offer(thread,answer,job.id);
      const button=(action_id,label)=>({type:'button',action_id,text:plain(label),value:token});
      await delay(1100);
      await post('codex',thread,'公開リポジトリ '+repo+' の main に '+who+' の回答全文を追加します。\n'+artifactPath(token)+'\n回答の冒頭「'+answer.slice(0,80)+'」\n機密情報や個人情報がないことを確認してください。承認は10分間有効です。',
        [{type:'actions',elements:[button('publish','GitHubで公開する'),button('reject','拒否')]}]);
    }
  }catch(e){
    store.fail(job);
    if(e instanceof AppError||e instanceof InputError){await say(e.message).catch(()=>{});return}
    console.error(who,'job failed',e.message.startsWith('Slack ')?e.message:'worker/input');
    await say('処理を完了できませんでした。入力ファイル、ログイン状態、モデル設定、利用上限、Slack権限をご確認ください。').catch(()=>{});
  }
}
async function decide(row) {
  if(row.decision==='app_cancel')return post('codex',row.thread,'アプリの保存を取り消しました。');
  if(row.decision==='app_push'){
    let text;
    try{
      const url=await store.apps.push(row.token,env.GITHUB_APP_TOKEN);
      text='非公開リポジトリに保存しました。\n'+url;
    }catch(e){
      text=(e instanceof AppError?e.message:'通信エラー。')+' 保存結果を確認できません。自動再送は行いません。\nhttps://github.com/'+owner+'/'+row.name;
    }
    return post('codex',row.thread,text);
  }
  if(row.decision==='settings')return post('codex',row.thread,row.message);
  let text=row.decision==='expired'?'この承認は期限切れまたは処理済みのため無効です。':'公開を取り消しました。';
  if(row.decision==='publish'){
    try{
      const url=await publish(row,env.GITHUB_TOKEN);
      store.record(row.token,url);
      text='GitHubに公開しました。\n'+url;
    }catch{
      store.record(row.token,null);
      text='公開を確認できません。再依頼の前に '+repo+' の '+artifactPath(row.token)+' の有無、トークンの権限とブランチ保護を確認してください。';
    }
  }
  await post('codex',row.thread,text);
}
async function reconcile(rows){
  if(!env.GITHUB_TOKEN)return;
  for(const row of rows){
    const url=await findPublication(row,env.GITHUB_TOKEN).catch(()=>undefined);
    store.record(row.token,url);
    if(url || row.status==='publishing'){
      const text=url?'公開済みの内容を確認しました。\n'+url:
        '前回の公開結果は未確認です。再送していません。GitHubで '+artifactPath(row.token)+' を確認してください。';
      await post('codex',row.thread,text).catch(()=>console.error('recovery notice failed'));
    }
  }
}
async function connect(who){
  const b=bots[who];
  while(true){
    try{
      const auth=await api(b.token,'auth.test');
      if(auth.team_id!==env.TEAM_ID)throw Error('workspace');
      if(!/^[A-Z0-9]+$/.test(auth.user_id||''))throw Error('bot identity');
      b.id=auth.user_id;
      const {url}=await api(b.app,'apps.connections.open');
      await new Promise(resolve=>{
        const ws=new WebSocket(url);
        let timer=setTimeout(()=>{ws.close();resolve()},20000);
        ws.onclose=()=>{clearTimeout(timer);resolve()};
        ws.onerror=()=>ws.close();
        ws.onmessage=({data})=>{
          try{
            const m=JSON.parse(data);
            if(m.type==='hello'){clearTimeout(timer);console.log(who,'connected');return}
            if(m.type==='disconnect'){ws.close();return}
            if(!m.envelope_id)return;
            let decision;
            if(m.type==='events_api')store.accept(who,auth.user_id,m.payload);
            if(who==='codex' && m.type==='interactive')decision=store.consume(m.payload);
            ws.send(JSON.stringify({envelope_id:m.envelope_id}));
            if(decision)decide(decision).catch(()=>console.error('approval notification failed'));
          }catch{console.error(who,'event error')}
        };
      });
    }catch{console.error(who,'Slack connection failed. Check tokens and team ID.')}
    await delay(5000);
  }
}
for(const name of names){
  const k=name.toUpperCase();
  const token=env[k+'_BOT_TOKEN'],app=env[k+'_APP_TOKEN'];
  if(!token?.startsWith('xoxb-')||!app?.startsWith('xapp-'))throw Error('slack.env '+name);
  bots[name]={token,app};
}
void reconcile(store.unresolved()).catch(()=>console.error("recovery failed"));
for(const name of names)void connect(name);
while(true){
  const job=store.next();
  if(job)await run(job);
  await delay(1100);
}
