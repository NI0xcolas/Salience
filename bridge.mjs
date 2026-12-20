// Terminal and Codex handoffs use the same local inbox as the browser.
// This interface cannot spend model credits or approve a decision.
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function bridge(base, command, arg, readBody, query='') {
  const get = async path => {
    const res = await fetch(base+'/api/'+path,{redirect:'error',signal:AbortSignal.timeout(6000)})
    if (!res.ok) throw new Error('Salience could not find the requested record.')
    return res.json()
  }
  const state = await get('state')
  if (state.app!=='Salience' || !state.token) throw new Error('Unexpected local service.')
  switch (command) {
    case 'projects': return state.projects
    case 'inbox': return state.missions.filter(m=>!m.archived)
    case 'search':
      if(!/^[1-9]\d*$/.test(arg)) throw new Error('Supply a project number.')
      return get('memory?project='+arg+'&q='+encodeURIComponent(query))
    case 'read': {
      if (!/^(?:(?:sal|orb)-)?\d+$/i.test(arg)) throw new Error('Supply a mission number.')
      return get('missions/'+Number(arg.replace(/^(?:sal|orb)-/i,'')))
    }
    case 'post': {
      const item=JSON.parse(await readBody())
      const {project=1,title,brief,evidence,question,options,requestId=randomUUID()}=item
      const res=await fetch(base+'/api/missions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
        headers:{'Content-Type':'application/json','X-Orbit-Token':state.token},
        body:JSON.stringify({project,title,brief,evidence,question,options,requestId,runner:'handoff'})})
      const result=await res.json()
      if(!res.ok) throw new Error(result.error)
      return {id:result.id,link:base+'/#mission-'+result.id}
    }
    default:throw new Error('Use inbox, projects, read <id>, search <project> [terms], or post with a JSON handoff on stdin.')
  }
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const readBody=async ()=>{
    let raw=''
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) {
      raw+=chunk
      if(raw.length>64000)throw new Error('Handoff too long.')
    }
    return raw
  }
  try {
    console.log(JSON.stringify(await bridge('http://127.0.0.1:4317',process.argv[2]||'inbox',process.argv[3]||'',readBody,process.argv.slice(4).join(' ')),null,2))
  } catch(e) {
    console.error(e.cause?.code==='ECONNREFUSED'?'Open Salience first.':e.message)
    process.exitCode=1
  }
}
