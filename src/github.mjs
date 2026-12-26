// Keep the client restricted to this repository and create-only paths.
export const repo='yukicreatearticle2026-cmd/AI_action';
const repositoryId=1512073868;
const api='https://api.github.com/repos/'+repo;
export function artifactPath(id){
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))throw Error('Invalid artifact ID');
  return 'artifacts/'+id+'.md';
}
export async function publish(row,token,request=fetch){
  if(row.decision!=='publish'||!token||!row.content)throw Error('Not authorized');
  const path=artifactPath(row.token);
  const headers={
    Authorization:'Bearer '+token, Accept:'application/vnd.github+json',
    'Content-Type':'application/json', 'User-Agent':'AI-action-slack-bridge'
  };
  const options=()=>({headers,redirect:'error',signal:AbortSignal.timeout(15000)});
  const check=await request(api,options());
  if(!check.ok)throw Error('Repository unavailable');
  const info=await check.json();
  if(info.id!==repositoryId || info.full_name!==repo || info.default_branch!=='main' || info.archived)
    throw Error('Repository changed');
  // No SHA means that an existing file can never be overwritten.
  const res=await request(api+'/contents/'+path,{...options(),method:'PUT',
    body:JSON.stringify({branch:'main',message:'Add approved artifact '+row.token,
      content:Buffer.from(row.content,'utf8').toString('base64')})});
  if(res.status!==201)throw Error('Creation not confirmed');
  const data=await res.json();
  if(data.content?.path!==path || !/^[0-9a-f]{40}$/.test(data.commit?.sha))throw Error('Unexpected response');
  return 'https://github.com/'+repo+'/blob/'+data.commit.sha+'/'+path;
}

// Recovery is read-only, even when a previous PUT timed out.
export async function findPublication(row,token,request=fetch){
  if(!token)return;
  const path=artifactPath(row.token);
  const res=await request(api+'/contents/'+path+'?ref=main',{
    method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','User-Agent':'AI-action-slack-bridge'}
  });
  if(!res.ok)return;
  const data=await res.json();
  if(data.path===path && data.encoding==='base64' &&
     Buffer.from(data.content,'base64').equals(Buffer.from(row.content,'utf8')))
    return 'https://github.com/'+repo+'/blob/main/'+path;
}
