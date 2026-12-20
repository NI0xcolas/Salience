import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from '../server.mjs'
import { fixture, client, until } from './helpers.mjs'

const providers={
  codex:{login:'ChatGPT',version:'1'},
  claude:{login:'Claude.ai',version:'1'},
  antigravity:{login:'Google account',model:'gemini-test',version:'1'}
}
const mission=fields=>({requestId:randomUUID(),project:1,title:'Review the queue',brief:'Find duplicate entries',
  runner:'codex',confirm:true,...fields})
const pair=()=>mission({compare:'antigravity',confirmCompare:true})
const complete=(run,summary)=>run.onDone({status:'complete',summary,evidence:[{label:'Source',text:'first.js:1'}]})
const space=m=>m.space||m.id

async function workspace(t,options={}){
  const runs=[]
  const config={...fixture(),capacity:1,providers,...options,execute(run){
    runs.push(run)
    return ()=>run.onDone({status:'stopped',summary:'Stopped'})
  }}
  let app=await serve(config)
  t.after(()=>app.stop())
  async function run(index){
    await until(()=>runs.length>index)
    return runs[index]
  }
  async function restart(){
    await app.stop()
    app=await serve(config)
    return client(app)
  }
  return {...await client(app),run,runs,restart,home:config.home,parent:config.parent}
}

test('two independently confirmed reviews share a space and a request ID across restarts',async t=>{
  const {send,wait,state,run,runs,restart}=await workspace(t)
  await send('memory',{action:'remember',project:1,title:'Duplicate entries',body:'Use a stable identity'})
  const request={...pair(),memory:true}
  const [a,b]=await Promise.all([send('missions',request),send('missions',request)])
  assert.deepEqual(a,b)
  assert.ok(a.peer && a.id!==a.peer)
  const first=await run(0)
  assert.equal(first.provider,'codex')
  assert.match(first.input,/Use a stable identity/)
  await send('memory',{action:'remember',project:1,title:'Duplicate entries',body:'A later discovery'})
  complete(first,'First private conclusion')
  const primary=await wait(a.id,'complete')
  const second=await run(1)
  assert.equal(second.provider,'antigravity')
  assert.notEqual(first.cwd,second.cwd)
  assert.equal(second.input,first.input)
  assert.doesNotMatch(second.input,/First private conclusion|A later discovery/)
  complete(second,'Independent conclusion')
  const peer=await wait(a.peer,'complete')
  assert.equal(primary.peer,peer.id)
  assert.equal(peer.peer,primary.id)
  assert.equal(space(primary),space(peer))
  assert.ok(primary.fingerprint && primary.fingerprint===peer.fingerprint)
  const next=await restart()
  assert.deepEqual(await next.send('missions',request),a)
  assert.equal(next.state.missions.length,state.missions.length+2)
  assert.equal(runs.length,2)
})

test('invalid, unavailable and over-capacity pairs never leave a partial mission',async t=>{
  const {send,state,get,runs}=await workspace(t,{providers:{...providers,claude:null}})
  for(const change of [{confirmCompare:false},{confirm:false},{compare:'codex'},{compare:'claude'},
    {compare:'missing'},{runner:'draft',provider:'codex'}]){
    await send('missions',{...pair(),...change},400)
  }
  assert.equal((await get('state')).missions.length,state.missions.length)
  assert.equal(runs.length,0)
  for(let i=0;i<11;i++)await send('missions',mission())
  await send('missions',pair(),400)
  assert.equal((await get('state')).missions.length,state.missions.length+11)
})

test('a delayed reviewer cannot spend its run on a different source snapshot',async t=>{
  const {send,wait,home,run,runs}=await workspace(t)
  const {id,peer}=await send('missions',pair())
  const first=await run(0)
  writeFileSync(join(home,'first.js'),'v2')
  complete(first,'Original source')
  await wait(id,'complete')
  const refused=await wait(peer,'failed')
  assert.match(refused.summary,/source|snapshot/i)
  assert.equal(runs.length,1)
})

test('a later independent review receives the same task and file rules without reading the first answer',async t=>{
  const {send,wait,run}=await workspace(t)
  const checks=[{path:'first.js',op:'contains',value:'v1'}]
  const {id}=await send('missions',mission({checks}))
  const initial=await run(0)
  complete(initial,'Independent secret')
  await wait(id,'complete')
  const request=mission({runner:'claude',independent:id,checks})
  for(const change of [{runner:'codex'},{memory:true},{brief:'Another task'},{checks:[]}]){
    await send('missions',{...request,...change},400)
  }
  const next=await send('missions',request)
  const reviewer=await run(1)
  assert.equal(reviewer.provider,'claude')
  assert.equal(reviewer.input,initial.input)
  assert.doesNotMatch(reviewer.input,/Independent secret/)
  complete(reviewer,'Another result')
  assert.equal(space(await wait(next.id,'complete')),id)
})

test('a third reviewer receives only confirmed reports in the selected space and project',async t=>{
  const {send,wait,parent,run,runs}=await workspace(t)
  const {id,peer}=await send('missions',pair())
  complete(await run(0),'First finding')
  complete(await run(1),'Second finding')
  await wait(peer,'complete')
  for(const prior of [id,peer])await send('missions/'+prior+'/note',{note:'Private note '+prior})
  const other=await send('missions',mission({runner:'handoff',brief:'Unrelated result'}))
  mkdirSync(join(parent,'Other'))
  const {project}=await send('projects',{path:'Other'})
  const request=mission({runner:'claude',parent:id,additional:peer,brief:'Reconcile the evidence'})
  await send('context',{...request,project},400)
  await send('context',{...request,additional:other.id},400)
  const preview=await send('context',request)
  assert.ok(preview.contextId)
  const shown=JSON.stringify(preview.shared)
  for(const finding of ['First finding','Second finding'])assert.ok(shown.includes(finding))
  assert.doesNotMatch(shown,/Private note|Unrelated result/)
  await send('missions',request,400)
  await send('missions',{...request,contextId:'invalid'},400)
  await send('missions',{...request,contextId:preview.contextId,runner:'antigravity'},400)
  const withMemory={...request,memory:true}
  const {contextId}=await send('context',withMemory)
  await send('memory',{action:'remember',project:1,title:'Reconcile the evidence',body:'Newer fact'})
  await send('missions',{...withMemory,contextId},400)
  assert.equal(runs.length,2)
  const follow=await send('missions',{...request,contextId:preview.contextId})
  const review=await run(2)
  assert.equal(review.provider,'claude')
  assert.match(review.input,/First finding/)
  assert.match(review.input,/Second finding/)
  assert.doesNotMatch(review.input,/Private note|Unrelated result|Newer fact/)
  complete(review,'Combined conclusion')
  assert.equal(space(await wait(follow.id,'complete')),id)
})

test('a confirmed cross-provider continuation restores a draft in a separate worker',async t=>{
  const {send,wait,run,home}=await workspace(t)
  const {id}=await send('missions',mission({runner:'draft',provider:'codex'}))
  const codex=await run(0)
  writeFileSync(join(codex.cwd,'first.js'),'v2')
  complete(codex,'Corrected first.js')
  assert.equal((await wait(id,'complete')).hasPatch,true)
  const follow=mission({runner:'draft',provider:'antigravity',parent:id,restore:true,brief:'Improve the draft'})
  const {contextId}=await send('context',follow)
  await send('missions',{...follow,restore:false,contextId},400)
  const child=await send('missions',{...follow,contextId})
  const google=await run(1)
  assert.equal(google.provider,'antigravity')
  assert.equal(google.draft,true)
  assert.notEqual(google.cwd,codex.cwd)
  assert.equal(readFileSync(join(google.cwd,'first.js'),'utf8'),'v2')
  writeFileSync(join(google.cwd,'first.js'),'v3')
  complete(google,'Improved first.js')
  const done=await wait(child.id,'complete')
  assert.equal(done.hasPatch,true)
  assert.equal(space(done),id)
  assert.equal(readFileSync(join(home,'first.js'),'utf8'),'v1')
})
