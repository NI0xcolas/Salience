import { execFile, spawn } from 'node:child_process'
import { delimiter, isAbsolute, join } from 'node:path'
import { accessSync, constants, readFileSync, realpathSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const schema=readFileSync(new URL('./result.schema.json',import.meta.url),'utf8').trim()
export const windows=process.platform==='win32'
const local=p=>p&&isAbsolute(p)&&!/onedrive|^[/\\]{2}/i.test(p)
const tools=fileURLToPath(new URL('../.orbit/cli/',import.meta.url))
export function findBinary(name,extraPaths=[]) {
  const override=process.env['SALIENCE_'+name.toUpperCase()+'_BIN']
  const home=process.env.USERPROFILE||process.env.HOME
  const folders=[...String(process.env.PATH||'').split(delimiter),
    home&&join(home,'.local','bin'),home&&join(home,'.antigravity','bin'),
    windows&&process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,'agy','bin'),tools]
  const candidates=override?[override]:[...extraPaths,...folders.filter(local).map(dir=>join(dir,name+(windows?'.exe':'')))]
  for(const path of candidates){
    if(!local(path)||(windows&&!/\.exe$/i.test(path)))continue
    try {
      const exec=realpathSync.native(path)
      if(!local(exec)||!statSync(exec).isFile())continue
      accessSync(exec,constants.X_OK)
      return exec
    } catch {continue}
  }
  return null
}

export function normalizedUsage(usage,cacheKey='cached_input_tokens'){
  const result={}
  for(const [key,src] of [['input_tokens','input_tokens'],['output_tokens','output_tokens'],['cached_input_tokens',cacheKey]]){
    const n=usage?.[src]
    if(Number.isSafeInteger(n)&&n>=0)result[key]=n
  }
  return Object.keys(result).length?result:undefined
}

// Inherit CLI logins, never unrelated providers' API keys or injected startup flags.
export function workerEnv(provider){
  const safe=/^(PATH|PATHEXT|USERPROFILE|HOME|USERNAME|USER|LOCALAPPDATA|APPDATA|SYSTEMROOT|WINDIR|COMSPEC|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|TEMP|TMP|TMPDIR|LANG|LC_ALL|TERM)$/i
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>safe.test(key)))
  if(provider==='codex'&&local(process.env.CODEX_HOME))env.CODEX_HOME=process.env.CODEX_HOME
  if(provider==='claude'){
    env.DISABLE_UPDATES='1'
    env.CLAUDE_CODE_DISABLE_CLAUDE_MDS='1'
  }
  if(provider==='antigravity')env.AGY_CLI_DISABLE_AUTO_UPDATE='true'
  return env
}

export function probe(cmd,args,signal){
  const provider=/claude(?:\.exe)?$/i.test(cmd)?'claude':/agy(?:\.exe)?$/i.test(cmd)?'antigravity':'codex'
  return new Promise(resolve=>{
    execFile(cmd,args,{signal,encoding:'utf8',windowsHide:true,timeout:6500,maxBuffer:512*1024,env:workerEnv(provider)},
      (error,out,err)=>resolve({ok:!error,code:error?.code??0,out:out||'',err:err||''}))
  })
}

export function runProcess({runtime,cwd,id,name,start=spawn,onDone}, {args,stdin}, receive,complete){
  if(!runtime?.cmd||[runtime.cmd,cwd].some(p=>/onedrive|^[/\\]{2}/i.test(p)))throw new Error('Choose a local, installed CLI.')
  const child=start(runtime.cmd,args,{cwd,env:workerEnv(id),windowsHide:true,detached:!windows,stdio:['pipe','pipe','pipe'],shell:false})
  let problem='', done=false, messages=0, cause='', grace, timedOut=false
  const finish = state => {
    if (done) return
    done=true
    clearTimeout(timer)
    clearTimeout(grace)
    onDone(timedOut?{...state,timedOut:true}:state)
  }
  const stop = (reason='Cancelled by operator.') => {
    if (done || cause) return
    cause=reason
    const kill=()=>{if (!done && child.exitCode===null) child.kill('SIGKILL')}
    grace=setTimeout(()=>{
      kill()
      child.stdout.destroy()
      child.stderr.destroy()
      finish({status:'stopped',summary:cause})
    },5000)
    if (!child.pid || start!==spawn) return kill()
    if (windows) {
      const killer=spawn(join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),
        ['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:4000,stdio:'ignore'})
      killer.once('error',kill)
      killer.once('close',kill)
    } else {
      try {process.kill(-child.pid,'SIGKILL')} catch {kill()}
    }
  }
  const timer=setTimeout(()=>{
    if(done || cause)return
    timedOut=true
    stop('Stopped at the 20-minute time limit.')
  },20*60*1000)
  const diagnose = data => {
    if (/not logged in|sign in|authentication|unauthorized|401|login required|invalid_api_key/i.test(data)) {
      problem='Sign in to '+name+' in a terminal, then retry.'
    } else if (/quota|rate limit|usage limit|429/i.test(data)) {
      problem=name+' reported a usage limit. Check your account before retrying.'
    } else if (/sandbox|access denied|untrusted/i.test(data)) {
      problem=name+' could not use the requested sandbox. Check the project and CLI sandbox settings.'
    }
  }
  child.stderr.on('data',diagnose)
  for(const pipe of [child.stdin,child.stdout,child.stderr]) {
    pipe.on('error',()=>stop('Lost communication with '+name+'.'))
  }
  child.on('error',()=>finish({status:'failed',summary:'Could not launch '+name+'.'}))
  // Bound data before parsing, including a malformed stream with no newlines.
  let partial='', bytes=0
  child.stdout.setEncoding('utf8').on('data',chunk=>{
    if (done || cause) return
    bytes+=Buffer.byteLength(chunk)
    if (bytes>16*1024*1024) return stop(name+' output exceeded the local limit.')
    const lines=(partial+chunk).split('\n')
    partial=lines.pop()
    if (partial.length>1024*1024) return stop(name+' event exceeded the local limit.')
    for (const line of lines) consume(line)
  })
  function consume(line) {
    if (done || cause || !line) return
    if (++messages>5000 || line.length>1024*1024) return stop('Response exceeded the local limit.')
    try {receive(line,diagnose,stop)} catch {stop('Could not save mission progress.')}
  }
  child.once('close',code=>{
    if (done) return
    if (partial) consume(partial)
    if (cause) return finish({status:'stopped',summary:cause})
    if (code!==0) return finish({status:'failed',summary:problem ||
      name+' exited without a result (exit '+code+'). Check sign-in and CLI support.'})
    let result
    try {result=complete(problem)} catch(e) {return finish({status:'failed',summary:e.message})}
    finish(result)
  })
  child.stdin.end(stdin)
  return ()=>stop()
}
