import {classify,safeCode} from './diagnostics.mjs';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';

const agent=process.env.AGENT;
const path='/state/worker.sock';
process.umask(0o077);
if (agent==='gemini') {
  const f=process.env.HOME+'/.gemini/antigravity-cli/settings.json';
  const prefs=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):{};
  prefs.permissions={deny:['command(*)','unsandboxed(*)','read_file(*)','write_file(*)','execute_url(*)','download_url(*)','mcp(*)']};
  fs.writeFileSync(f,JSON.stringify(prefs));
}

function run(prompt,onModel=()=>{}) {
  const model=process.env.GEMINI_MODEL;
  if(agent==='gemini' && !/^gemini-[a-zA-Z0-9._-]+$/.test(model||'')) throw Error('MODEL');
  if(agent==='gemini')onModel(model);
  const cmds={
    codex:['codex','exec','--skip-git-repo-check','--ephemeral','--sandbox','read-only','-c','features.shell_tool=false','-'],
    claude:['claude','-p','--output-format','json','--tools','','--no-session-persistence'],
    gemini:['agy','--model',model,'--mode','default','--output-format','json','-p',prompt]
  };
  const [bin,...args]=cmds[agent];
  if(Buffer.byteLength(prompt)>115000) throw Error('SIZE');
  return new Promise((resolve,reject)=>{
    const child=spawn(bin,args,{detached:true,stdio:['pipe','pipe','pipe']});
    const stop=()=>{try {process.kill(-child.pid,'SIGKILL')}catch{}};
    let stopped,diagnostic,tail='',out='';
    const abort=code=>{if(!stopped){stopped=code;stop()}};
    const timer=setTimeout(()=>abort('TIMEOUT'),240000);
    child.stdout.setEncoding('utf8').on('data',s=>{
      if(stopped)return;
      out+=s;
      if(out.length>500000)abort('OUTPUT_LIMIT');
    });
    // Recognize errors across chunks, never persist or forward stderr.
    child.stderr.setEncoding('utf8').on('data',chunk=>{
      const text=tail+chunk;
      diagnostic=classify(text) || diagnostic;
      tail=text.slice(-80);
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(agent==='gemini'?'':prompt);
    child.on('error',()=>{clearTimeout(timer);reject(Error('START'))});
    child.on('close',code=>{
      clearTimeout(timer);
      if(stopped)return reject(Error(stopped));
      if(code!==0)return reject(Error(classify(out)||diagnostic||'CLI'));
      if(!out.trim())return reject(Error(diagnostic||'EMPTY'));
      let answer=out;
      if(agent!=='codex'){
        let r;
        try{r=JSON.parse(out)}catch{return reject(Error(diagnostic||'FORMAT'))}
        if(!r||typeof r!=='object')return reject(Error('FORMAT'));
        if(r.is_error || (agent==='gemini' && r.status!=='SUCCESS')){
          return reject(Error(classify(out)||diagnostic||'CLI'));
        }
        if(typeof r.model==='string' && /^[a-zA-Z0-9._-]{1,100}$/.test(r.model))onModel(r.model);
        answer=agent==='claude'?r.result:r.response;
      }
      if(typeof answer!=='string')return reject(Error('FORMAT'));
      if(!answer.trim())return reject(Error('EMPTY'));
      resolve(answer.trim().slice(0,16000));
    });
  });
}
if(process.argv[2]==='check'){
  console.log(await run('余計な説明やツール使用をせず、OK とだけ回答してください。'));
} else {
  let busy=false;
  if(fs.existsSync(path)) fs.unlinkSync(path);
  http.createServer(async(req,res)=>{
    if(busy || req.method!=='POST'){res.writeHead(409).end();return}
    busy=true;
    try{
      let s='';
      req.setEncoding('utf8');
      for await(const chunk of req){s+=chunk;if(s.length>115000)throw Error('SIZE')}
      res.end(await run(s,id=>res.setHeader('x-agent-model',id)));
    }catch(e){
      res.writeHead(502).end(safeCode(e.message));
    }finally{busy=false}
  }).listen(path,()=>console.log(agent+' ready'));
}
