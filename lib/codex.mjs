import { join, relative, resolve } from 'node:path'
import { findBinary, probe, runProcess, normalizedUsage, windows } from './cli.mjs'
import { modelResult } from './reports.mjs'
import { fileURLToPath } from 'node:url'
import { eligiblePath } from './inventory.mjs'

const schema = fileURLToPath(new URL('./result.schema.json', import.meta.url))

function loginMode(ok,message) {
  if (!ok) return /not logged in/i.test(message)?'Signed out':'Unconfirmed'
  if (/logged in using ChatGPT/i.test(message)) return 'ChatGPT'
  return /API key/i.test(message)?'API key':'Unconfirmed'
}

export async function getLogin(runtime,signal) {
  if(!runtime.cmd)return runtime.login
  const {ok,out,err}=await probe(runtime.cmd,['login','status'],signal)
  return loginMode(ok,out+' '+err)
}

export async function detectCodex(){
  if (/onedrive|^[/\\]{2}/i.test(process.env.CODEX_HOME||'')) return null
  const candidates=[]
  if (windows && process.env.APPDATA) {
    const platform = process.arch==='arm64'?'arm64':'x64'
    candidates.push(join(process.env.APPDATA,'npm','node_modules','@openai','codex','node_modules',
      '@openai','codex-win32-'+platform,'vendor', platform==='arm64'?'aarch64-pc-windows-msvc':'x86_64-pc-windows-msvc','bin','codex.exe'))
  }
  const cmd=findBinary('codex',candidates)
  if(!cmd)return null
  const info=await probe(cmd,['--version'])
  if(!info.ok||!/^codex-cli \d/.test(info.out))return null
  return {cmd,version:info.out.trim().slice(10),login:await getLogin({cmd})}
}

// Only persist explicitly labeled progress, relative edit locations and counters.
// Raw commands, process output, CLI thread IDs and reasoning stay out of the ledger.
function progressFor(cwd,onEvent) {
  const point={phase:'started',steps:0,failed:0,edits:0,files:[],planned:0,completed:0,progress:''}
  let events=0
  function publish(title,detail) {
    if (++events<=128) onEvent(title,detail,{...point,files:[...point.files]})
  }
  return (type,item,draft)=>{
    if (type==='turn.started') return publish('Codex started',draft?'Isolated draft · 20 min limit':'Read-only review · 20 min limit')
    if (!item) return
    if (item.type==='todo_list' && Array.isArray(item.items)) {
      point.phase='planning'
      point.planned=item.items.length
      point.completed=item.items.filter(i=>i?.completed).length
      publish('Plan updated',point.completed+' of '+point.planned+' steps completed.')
    } else if (type==='item.completed' && item.type==='command_execution') {
      point.phase='inspection'
      point.steps++
      if (item.exit_code!==0) point.failed++
      if (point.steps<=12 || point.steps%10===0) publish('Inspection progress',point.steps+' commands · '+point.failed+' unconfirmed or failed')
    } else if (type==='item.completed' && item.type==='file_change' && Array.isArray(item.changes)) {
      point.phase='editing'
      for (const change of item.changes) {
        if (typeof change?.path!=='string') continue
        const name=relative(cwd,resolve(cwd,change.path)).replaceAll('\\','/')
        if (!eligiblePath(name)) continue
        point.edits++
        if (point.files.length<20 && !point.files.includes(name)) point.files.push(name)
      }
      publish('Draft progress',point.edits+' file edits reported. Verification pending.')
    } else if (type==='item.completed' && item.type==='agent_message' && typeof item.text==='string') {
      const note=item.text.trim().match(/^Checkpoint:\s*([^\r\n]{1,600})$/i)?.[1]
      if (!note || /[<>$|&@\\]|:\/\/|[\x00-\x1f\x60]|password|secret|credential|token|bearer|api[_ -]?key|[a-z0-9_-]{32,}/i.test(note)) return
      point.phase='progress'
      point.progress=note
      publish('Checkpoint saved',note)
    }
  }
}

export function runCodex(options) {
  const {cwd,input,draft=false,onEvent}=options
  const args=['exec','--ephemeral','--ignore-user-config','--skip-git-repo-check',
    ...(windows?['-c','features.prefer_mxc=true']:[]),
    '--sandbox',draft?'workspace-write':'read-only','-c','approval_policy="never"','-c','web_search="disabled"',
    '-c','sandbox_workspace_write.network_access=false','-c','sandbox_workspace_write.exclude_slash_tmp=true',
    '-c','sandbox_workspace_write.exclude_tmpdir_env_var=true','--json','--output-schema',schema,'-']
  const update=progressFor(cwd,onEvent)
  let last='',completed=false,failed=false,usage
  return runProcess({...options,id:'codex',name:'Codex'},{args,stdin:input},(line,diagnose,stop)=>{
    let event
    try {event=JSON.parse(line)} catch {return}
    if (!event?.type) return
    if(event.type==='turn.completed') {
      completed=true
      usage=normalizedUsage(event.usage)
    }
    if(event.type==='turn.failed' || event.type==='error') {failed=true;diagnose(line)}
    if(event.type==='item.completed' && event.item?.type==='agent_message') {
      last=typeof event.item.text==='string'?event.item.text:''
      if (last.length>250000) return stop('Response exceeded the local limit.')
    }
    update(event.type,event.item,draft)
  },problem=>{
    if(failed||!completed)throw new Error(problem||'Codex did not confirm a completed turn.')
    return {...modelResult(last),usage}
  })
}
