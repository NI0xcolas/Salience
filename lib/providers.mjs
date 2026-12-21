import { runProcess, windows } from './cli.mjs'
import { modelResult } from './reports.mjs'
import { detectCodex, getLogin, runCodex } from './codex.mjs'
import { claude, claudeLogin, detectClaude } from './claude.mjs'
import { antigravity, antigravityLogin, detectAntigravity } from './antigravity.mjs'

export const providerNames={codex:'Codex',claude:claude.name,antigravity:antigravity.name}
export const isProvider=id=>typeof id==='string'&&Object.hasOwn(providerNames,id)
export const providerOf=m=>m.runner==='draft'?(m.provider||'codex'):isProvider(m.runner)?m.runner:null
export function canSchedule(id,runtime){
  if(!runtime||!isProvider(id))return false
  if(id==='antigravity')return runtime.login==='Google account'&&Boolean(runtime.model)
  return runtime.login==='API key'||runtime.login===(id==='codex'?'ChatGPT':'Claude.ai')
}

export function canRun(id,runtime){
  return canSchedule(id,runtime)||Boolean(id==='codex'&&runtime&&!runtime.login)
}

export async function detectProviders(){
  const [codex,claude,antigravity]=await Promise.all([detectCodex(),detectClaude(),detectAntigravity()])
  return {codex,claude,antigravity}
}

export function describe(providers){
  return Object.fromEntries(Object.entries(providerNames).map(([id,name])=>{
    const r=providers[id]
    const local=r?.cmd?.replaceAll('\\','/').includes('/.orbit/cli/')
    const cmd={codex:'codex',claude:'claude',antigravity:'agy'}[id]
    const executable=local?(windows?'.\\.orbit\\cli\\'+cmd+'.exe':'./.orbit/cli/'+cmd):cmd
    const auth=id==='claude'?' auth login':' login'
    const setup=!r?'Install '+name+' CLI and refresh.':id==='antigravity'&&r.login==='Google account'&&!r.model?
      'Select a Gemini model with SALIENCE_AGY_MODEL.':executable+auth
    return [id,{name,setup,version:r?.version||null,login:r?.login||'Unconfirmed',model:r?.model||null,
      ready:canRun(id,r),schedule:canSchedule(id,r)}]
  }))
}

export async function freshLogin(id,runtime,signal){
  if(!runtime.cmd)return runtime.login
  return {codex:getLogin,claude:claudeLogin,antigravity:antigravityLogin}[id](runtime,signal)
}

export function executeProvider(options){
  const {provider:id,onEvent}=options
  if(id==='codex')return runCodex(options)
  const adapter=id==='claude'?claude:id==='antigravity'?antigravity:null
  if(!adapter)throw new Error('Unknown provider.')
  const spec=adapter.invocation(options)
  const lines=[]
  onEvent(adapter.name+' started',options.draft?'Isolated draft':'Source review')
  return runProcess({...options,id,name:adapter.name},spec,line=>lines.push(line),()=>{
    const {report,usage}=adapter.parse(lines.join('\n'))
    if(report.length>250000)throw new Error('Response exceeded the local limit.')
    return {...modelResult(report),usage}
  })
}
