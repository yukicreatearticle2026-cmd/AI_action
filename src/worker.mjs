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

function run(prompt) {
  const model=process.env.GEMINI_MODEL;
  if(agent==='gemini' && !/^gemini-[a-zA-Z0-9._-]+$/.test(model||'')) throw Error('MODEL');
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
    const timer=setTimeout(stop,240000);
    let out='';
    child.stdout.setEncoding('utf8').on('data',s=>{out+=s; if(out.length>500000) stop()});
    child.stderr.resume();
    child.stdin.on('error',()=>{});
    child.stdin.end(agent==='gemini'?'':prompt);
    child.on('error',()=>reject(Error('CLI')));
    child.on('close',code=>{
      clearTimeout(timer);
      try {
        if(code!==0) throw Error();
        let answer=out;
        if(agent!=='codex'){
          const r=JSON.parse(out);
          if(r.is_error || (agent==='gemini' && r.status!=='SUCCESS')) throw Error();
          answer=agent==='claude'?r.result:r.response;
        }
        if(!answer?.trim()) throw Error();
        resolve(answer.trim().slice(0,16000));
      } catch { reject(Error('CLI')); }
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
      res.end(await run(s));
    }catch(e){
      res.writeHead(502).end(['MODEL','SIZE'].includes(e.message)?e.message:'CLI');
    }finally{busy=false}
  }).listen(path,()=>console.log(agent+' ready'));
}
