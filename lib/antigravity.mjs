import { findBinary, normalizedUsage, probe, schema } from './cli.mjs'

const requiredFlags=['--input-format','--output-format','--json-schema','--settings','--disable-slash-commands','--model','--no-server']
const gemini=slug=>typeof slug==='string' && /^gemini-[a-z0-9][a-z0-9.-]{0,108}$/.test(slug) && !slug.includes('orchestrator')

export async function antigravityLogin(runtime,signal,run=probe){
  const {ok,code}=await run(runtime.cmd,['login','--status'],signal)
  return ok?'Google account':code===1?'Signed out':'Unconfirmed'
}

async function selectModel(cmd,requested,run){
  if(requested)return gemini(requested)?requested:null
  // Pin a specific Gemini model rather than inheriting another provider
  // from the interactive model picker. Never fall back after a failed run.
  const {ok,out,err}=await run(cmd,['models'])
  if(!ok)return null
  const models=(out+'\n'+err).split(/\r?\n/).map(line=>line.trim().split(/\s+/,1)[0]).filter(gemini)
  const [first]=models
  if(!first)return null
  const medium=first.replace(/-(?:low|high|xhigh|max)$/,'-medium')
  return models.includes(medium)?medium:first
}

export async function detectAntigravity({find=findBinary,run=probe,model=process.env.SALIENCE_AGY_MODEL}={}){
  const cmd=find('agy')
  if(!cmd)return null
  const [info,help]=await Promise.all([run(cmd,['--version']),run(cmd,['--help'])])
  const version=(info.out+' '+info.err).match(/\bv?(\d+\.\d+\.\d+)\b/)?.[1]
  if(!info.ok||!version||!help.ok||!requiredFlags.every(flag=>(help.out+' '+help.err).includes(flag)))return null
  const login=await antigravityLogin({cmd},undefined,run)
  return {cmd,version,login,model:login==='Google account'?await selectModel(cmd,model,run):null}
}

function invocation({input,draft=false,runtime}){
  if(!gemini(runtime.model))throw new Error('Run agy models and set SALIENCE_AGY_MODEL to an available Gemini slug. Restart Salience.')
  const deny=['command(*)','mcp(*)','read_url(*)','execute_url(*)']
  if(!draft)deny.push('write_file(*)')
  const settings={
    agentMode:draft?'accept-edits':'',toolPermission:'request-review',
    enableTerminalSandbox:true,allowNonWorkspaceAccess:false,useG1Credits:false,
    permissions:{allow:[],ask:[],deny}
  }
  // One turn over stdin. No prompt, file content or previous report in argv.
  return {
    args:['--no-server','--input-format','stream-json','--output-format','stream-json','--disable-slash-commands',
      '--json-schema',schema,'--settings',JSON.stringify(settings),'--model',runtime.model],
    stdin:JSON.stringify({event:'user',message:{content:input}})+'\n'
  }
}

function parse(raw){
  let result
  for(const line of raw.split('\n')){
    if(!line.trim())continue
    let item
    try {item=JSON.parse(line)} catch {throw new Error('Invalid Antigravity event stream.')}
    if(result||item?.event==='error')throw new Error('Unexpected Antigravity event sequence.')
    if(item?.event==='init'&&item.init?.permission_mode==='always-proceed')
      throw new Error('Antigravity reported an unsafe permission mode.')
    if(item?.event!=='result')continue
    result=item.result
    if(result?.status!=='SUCCESS'||result.error)throw new Error('Antigravity did not complete the requested task.')
  }
  const value=result?.structured_output
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Missing structured Antigravity result.')
  return {report:JSON.stringify(value),usage:normalizedUsage(result.usage,'cache_read_tokens')}
}

export const antigravity={name:'Google Antigravity',id:'antigravity',invocation,parse}
