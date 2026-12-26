// Only literal text elements. Model output cannot create Slack mentions or actions.
function inline(s){
  return s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,'$1（$2）')
    .replace(/\*\*([^*]+)\*\*/g,'$1').replace(/\x60([^\x60]+)\x60/g,'$1');
}
function cells(line){
  return line.trim().replace(/^\||(?<!\\)\|$/g,'').split(/(?<!\\)\|/).map(x=>inline(x.trim().replaceAll('\\|','|')));
}
export function slackBlocks(source){
  const lines=source.replace(/\r\n?/g,'\n').split('\n');
  const pages=[];
  let elements=[],size=0,fence='';
  function flush(){
    if(size)pages.push({type:'rich_text',elements:[{type:'rich_text_section',elements}]});
    elements=[];size=0;
  }
  function line(text,style){
    const chars=Array.from(text+'\n');
    if(size+chars.length>2400||elements.length>=80)flush();
    for(let i=0;i<chars.length;i+=2400){
      if(i)flush();
      const part=chars.slice(i,i+2400);
      const last=elements.at(-1);
      if(last&&!style&&!last.style)last.text+=part.join('');
      else elements.push({type:'text',text:part.join(''),...(style?{style}:{})});
      size+=part.length;
    }
  }
  for(let i=0;i<lines.length;i++){
    const raw=lines[i],s=raw.trim();
    if(fence){
      if(s===fence)fence='';
      else line(raw,{code:true});
      continue;
    }
    const start=s.match(/^(\x60{3,}|~{3,})/);
    if(start){fence=start[1];continue}
    if(s.includes('|')&&lines[i+1]?.includes('|')){
      const keys=cells(s),rule=cells(lines[i+1]);
      if(keys.length===rule.length&&rule.every(x=>/^:?-{2,}:?$/.test(x))&&lines[i+2]?.includes('|')&&cells(lines[i+2]).length===keys.length){
        i++;
        while(lines[i+1]?.includes('|')){
          const row=cells(lines[i+1]);
          if(row.length!==keys.length)break;
          i++;
          line('• '+keys[0]+'　'+row[0],{bold:true});
          row.slice(1).forEach((v,j)=>line('　'+keys[j+1]+'　'+v));
          line('');
        }
        continue;
      }
    }
    const body=s.replace(/^(>\s*)+/,'');
    if(/^([-*_])\1{2,}$/.test(body)){line('');continue}
    const title=/^#{1,6}\s+/.test(body)||/^\*\*[^*]+\*\*$/.test(body);
    line(inline(body.replace(/^#{1,6}\s+/,'').replace(/^[-*+]\s+/,'• ')),title?{bold:true}:undefined);
  }
  flush();
  if(!pages.length&&source){line(source);flush()}
  return pages;
}
