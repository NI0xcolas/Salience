import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from '../server.mjs'
import { fixture, client, until } from './helpers.mjs'
import { Ledger } from '../lib/store.mjs'
import { createPool } from '../lib/pool.mjs'

function source(directory) {
  return readFileSync(join(directory,'first.js'),'utf8')
}

async function pool(t,options={}) {
  const runs=[]
  const config={...fixture(),runtime:{version:'test'},...options,execute(run){
    runs.push(run)
    return ()=>run.onDone({status:'stopped',summary:'Worker stopped.'})
  }}
  let app, api
  async function open(){
    app=await serve(config)
    api=await client(app)
  }
  await open()
  t.after(()=>app.stop())
  return {
    runs,home:config.home,get api(){return api},
    patch:id=>fetch(app.origin+'/api/missions/'+id+'/patch'),
    async restart(){await app.stop();await open()},
    async submit(fields={}){
      const {id}=await api.send('missions',{project:1,title:'Inspect source',runner:'codex',brief:'Inspect',
        requestId:randomUUID(),confirm:true,...fields})
      return id
    },
    async run(n){
      await until(()=>runs.length>=n)
      return runs[n-1]
    }
  }
}

function complete(run) {
  run.onDone({status:'complete',summary:'Worker result.',evidence:[{label:'Source',text:'first.js:1'}]})
}

test('worker capacity limits parallel jobs and each worker sees its own source snapshot',async t=>{
  const p=await pool(t,{capacity:2})
  const {send,wait}=p.api
  await send('workers',{limit:1.5},400)
  const draft=await p.submit({runner:'draft'})
  const first=await p.run(1)
  assert.equal(first.draft,true)
  assert.deepEqual(readdirSync(first.cwd),['first.js'])
  writeFileSync(join(first.cwd,'first.js'),'v2')
  const review=await p.submit()
  const second=await p.run(2)
  assert.equal(second.draft,false)
  assert.notEqual(first.cwd,second.cwd)
  assert.equal(source(second.cwd),'v1')
  const queued=await p.submit()
  await wait(queued,'queued')
  assert.equal(p.runs.length,2)
  await send('workers',{limit:1})
  complete(first)
  const result=await wait(draft,'complete')
  assert.equal(result.hasPatch,true)
  assert.equal(result.evaluation.canPass,true)
  await until(()=>!existsSync(first.cwd))
  await wait(queued,'queued')
  await send('missions/'+review+'/stop',{})
  await wait(review,'stopped')
  complete(await p.run(3))
  await wait(queued,'complete')
  assert.equal(source(p.home),'v1')
})

test('restart preserves progress and a draft patch, explicit restore checks for source drift before dispatch',async t=>{
  const p=await pool(t,{checkpointMs:30})
  const draft=await p.submit({runner:'draft',brief:'Inspect the queue'})
  const run=await p.run(1)
  writeFileSync(join(run.cwd,'first.js'),'v2')
  run.onEvent('Checkpoint saved','Race detected',{progress:'Race detected'})
  await until(async()=>(await p.api.get('missions/'+draft)).hasPatch)
  await p.restart()
  const {wait}=p.api
  const prior=await wait(draft,'interrupted')
  assert.equal(prior.checkpoint.progress,'Race detected')
  assert.equal(existsSync(run.cwd),false)
  assert.equal(p.runs.length,1)
  const next={runner:'draft',parent:draft,restore:true}
  const id=await p.submit(next)
  const resumed=await p.run(2)
  assert.notEqual(resumed.cwd,run.cwd)
  assert.match(resumed.input,/Inspect the queue/)
  assert.match(resumed.input,/Race detected/)
  assert.equal(source(resumed.cwd),'v2')
  writeFileSync(join(resumed.cwd,'first.js'),'v3')
  complete(resumed)
  assert.equal((await wait(id,'complete')).hasPatch,true)
  const response=await p.patch(id)
  assert.equal(response.status,200)
  assert.match(await response.text(),/\+v3/)
  assert.equal(source(p.home),'v1')
  writeFileSync(join(p.home,'first.js'),'drift')
  const failed=await wait(await p.submit(next),'failed')
  assert.match(failed.summary,/source changed/i)
  assert.equal(p.runs.length,2)
  assert.equal(source(p.home),'drift')
})

test('failed acceptance checks invalidate a saved draft and block a manual pass',async t=>{
  const p=await pool(t,{checkpointMs:30})
  const {get,wait,send}=p.api
  const id=await p.submit({runner:'draft',checks:[{path:'first.js',op:'contains',value:'required'}]})
  const run=await p.run(1)
  writeFileSync(join(run.cwd,'first.js'),'v2')
  await until(async()=>(await get('missions/'+id)).hasPatch)
  complete(run)
  const m=await wait(id,'complete')
  assert.ok(m.verification.some(c=>c.label==='first.js' && c.state==='fail'))
  assert.equal(m.evaluation.canPass,false)
  assert.equal(m.evaluation.summary.verdict,'fail')
  await send('missions/'+id+'/eval',{version:0,verdict:'pass',reason:'Trust the agent'},400)
  assert.equal(m.hasPatch,false)
  assert.equal((await p.patch(id)).status,400)
  assert.equal(source(p.home),'v1')
})

test('a follow-up gets the parent decision while project memory remains opt-in',async t=>{
  const p=await pool(t)
  const {send,wait}=p.api
  await send('memory',{action:'remember',project:1,title:'Queue',body:'Detect repeated arrivals'})
  const parent=await p.submit({runner:'handoff',brief:'Choose policy',question:'Retry?',options:['Ask','Skip']})
  await send('missions/'+parent+'/decision',{choice:1,comment:'private comment'})
  const follow={brief:'Queue',parent}
  const initial=await p.submit(follow)
  const first=await p.run(1)
  assert.match(first.input,/Choose policy/)
  assert.match(first.input,/Skip/)
  assert.doesNotMatch(first.input,/private comment|Detect repeated arrivals/)
  complete(first)
  assert.deepEqual((await wait(initial,'complete')).sources,[])
  const next=await p.submit({...follow,memory:true})
  const second=await p.run(2)
  assert.match(second.input,/Detect repeated arrivals/)
  assert.doesNotMatch(second.input,/private comment/)
  complete(second)
  const {sources}=await wait(next,'complete')
  assert.ok(sources.some(x=>x.kind==='memory' && x.title==='Queue'))
})

test('stopping a short draft and orderly shutdown both retain verified edits before the first timer',async t=>{
  const p=await pool(t)
  const first=await p.submit({runner:'draft'})
  writeFileSync(join((await p.run(1)).cwd,'first.js'),'v2')
  await p.api.send('missions/'+first+'/stop',{})
  assert.equal((await p.api.wait(first,'stopped')).hasPatch,true)
  const second=await p.submit({runner:'draft'})
  writeFileSync(join((await p.run(2)).cwd,'first.js'),'v3')
  await p.restart()
  assert.equal((await p.api.wait(second,'interrupted')).hasPatch,true)
  assert.match(await (await p.patch(second)).text(),/\+v3/)
  assert.equal(p.runs.length,2)
})

test('an invalid edit keeps the last safe checkpoint but an undo clears it',async t=>{
  const p=await pool(t,{checkpointMs:40})
  const id=await p.submit({runner:'draft'})
  const worker=await p.run(1)
  const path=join(worker.cwd,'first.js')
  const read=()=>p.api.get('missions/'+id)
  writeFileSync(path,'v2')
  await until(async()=>(await read()).hasPatch)
  writeFileSync(path,'invalid (')
  await until(async()=>(await read()).events.some(e=>e.title==='Draft checkpoint unavailable'))
  assert.match(await (await p.patch(id)).text(),/\+v2/)
  writeFileSync(path,'v1')
  await until(async()=>(await read()).hasPatch===false)
  worker.onDone({status:'failed',summary:'Session ended.'})
  assert.equal((await p.api.wait(id,'failed')).hasPatch,false)
})

test('bad cleanup markers do not erase a finished report or cause deletion',async t=>{
  const p=await pool(t)
  const id=await p.submit({runner:'draft'})
  const worker=await p.run(1)
  writeFileSync(join(worker.cwd,'first.js'),'v2')
  writeFileSync(join(worker.cwd,'..','owner'),'invalid marker')
  complete(worker)
  assert.equal((await p.api.wait(id,'complete')).hasPatch,true)
  await until(async()=>(await p.api.get('missions/'+id)).events.some(e=>e.title==='Workspace cleanup incomplete'))
  assert.equal(source(worker.cwd),'v2')
  assert.equal(source(p.home),'v1')
})

test('unsupported runners and a changed login never dispatch, a transient save failure retries only SQLite',async t=>{
  const config=fixture()
  const db=new Ledger(':memory:')
  const project=db.addProject(config.home)
  const invalid=db.create(project,{runner:'unknown',title:'Unknown runner'})
  const changed=db.create(project,{runner:'codex',title:'Recheck login',automation:'rule',login:'ChatGPT'})
  const removed=db.create(project,{runner:'codex',title:'Removed rule',automation:'gone',login:'API key'})
  const valid=db.create(project,{runner:'draft',title:'Write once'})
  const save=db.savePatch.bind(db)
  let attempts=0,calls=0
  db.savePatch=(id,patch)=>{
    save(id,patch)
    if(++attempts===1)throw new Error('Transient commit failure')
  }
  const workers=createPool({...config,db,runtime:{login:'API key'},capacity:1,onFinish(){},execute(run){
    calls++
    writeFileSync(join(run.cwd,'first.js'),'v2')
    complete(run)
  }})
  t.after(async()=>{await workers.close();db.close()})
  workers.pump()
  await until(()=>db.find(valid).status==='complete')
  assert.equal(db.find(invalid).status,'failed')
  assert.match(db.find(changed).summary,/login changed/i)
  assert.equal(db.find(removed).status,'stopped')
  assert.equal(attempts,2)
  assert.equal(calls,1)
  assert.match(db.patch(valid),/\+v2/)
})
