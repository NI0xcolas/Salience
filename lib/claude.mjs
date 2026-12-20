import { findBinary, probe, schema, normalizedUsage } from './cli.mjs'

export async function claudeLogin(runtime,signal,run=probe){
  const {ok,out}=await run(runtime.cmd,['--restricted','auth','status'],signal)
  let auth
  try {auth=JSON.parse(out)} catch {return 'Unconfirmed'}
  if(auth?.loggedIn===false)return 'Signed out'
  if(!ok||auth?.loggedIn!==true)return 'Unconfirmed'
  if(auth.authMethod==='claude.ai')return 'Claude.ai'
  if(auth.authMethod==='api_key')return 'API key'
  return 'Unconfirmed'
}

export async function detectClaude({find=findBinary,run=probe}={}){
  const cmd=find('claude')
  if(!cmd)return null
  const {ok,out}=await run(cmd,['--version'])
  const version=out.trim().match(/^(\d+\.\d+\.\d+)\s+\(Claude Code\)$/i)?.[1]
  if(!ok||!version)return null
  const [major,minor,patch]=version.split('.').map(Number)
  // Older releases cannot enforce --restricted. Never fall back to plain print mode.
  if(major<2||(major===2&&(minor<1||(minor===1&&patch<248))))return null
  return {cmd,version,login:await claudeLogin({cmd},undefined,run)}
}

export const claude={
  id:'claude',name:'Claude Code',
  invocation({input,draft}){
    // --bare would ignore the user's saved Claude login. Restricted mode keeps
    // normal CLI authentication while ignoring user and repository settings.
    const args=['-p','--restricted','--no-session-persistence','--disable-slash-commands',
      '--strict-mcp-config','--disallowedTools','mcp__*','--permission-mode','dontAsk',
      '--settings',JSON.stringify({disableAllHooks:true,autoMemoryEnabled:false}),
      '--tools',draft?'Read,Glob,Grep,Edit,Write':'Read,Glob,Grep',
      '--output-format','json','--json-schema',schema]
    // The (*) rules are scoped to working directories. Bare tool names also
    // preapprove edits outside them.
    if(draft)args.push('--allowedTools','Edit(*)','Write(*)')
    return {args,stdin:input}
  },
  parse(raw){
    let result
    try {result=JSON.parse(raw)} catch {throw new Error('Claude Code returned invalid JSON.')}
    // An API error can still have subtype "success". Never use the prose fallback.
    if(result?.type!=='result'||result.subtype!=='success'||result.is_error!==false||
       !result.structured_output||typeof result.structured_output!=='object'||Array.isArray(result.structured_output)){
      throw new Error('Claude Code did not return a successful structured report.')
    }
    return {report:JSON.stringify(result.structured_output),usage:normalizedUsage(result.usage,'cache_read_input_tokens')}
  }
}
