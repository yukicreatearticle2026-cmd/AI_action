import {Store,getInput,stateFile} from './store.mjs';
import {names,ask,collaborate} from './team.mjs';
process.umask(0o077);
const env=process.env;
const file=[env.TEAM_ID,env.CHANNEL_ID,env.OWNER_ID].some(Boolean)?stateFile(env):'/state/local.db';
const local=new Store(env,Date.now,file,{recover:false});
try{
  if(process.argv[2]==='skills'){
    const result=local.skills.admin(process.argv.slice(3));
    if(Array.isArray(result))console.table(result);
    else console.log(result);
  }else{
    const [, , ,who,...words]=process.argv;
    if(!names.includes(who)||!words.length)throw Error('local codex|claude|gemini "質問"');
    const q=words.join(' ');
    console.log(await collaborate(who,q,ask,console.error,{skills:local.skills,context:()=>q+getInput(q)}));
  }
}catch(e){console.error(e.message);process.exitCode=1}
finally{local.close()}
