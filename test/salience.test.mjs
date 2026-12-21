import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { serve } from '../server.mjs'
import { bridge } from '../bridge.mjs'
import { Ledger } from '../lib/store.mjs'
import { evaluate } from '../lib/evals.mjs'
import { runCodex } from '../lib/codex.mjs'
import { modelResult, briefFor } from '../lib/reports.mjs'
import { projectPath, inspect } from '../lib/inventory.mjs'
import { setWatch, checkWatches, interval } from '../lib/watch.mjs'

import { fixture, client, until } from './helpers.mjs'

test('only direct project roots and eligible paths',()=>{
  const {home,parent}=fixture()
  assert.equal(projectPath(home,parent),home)
  for(const p of [baseUp(parent),'Fixture/data','..','https://localhost:4317','name/other','C:\\invalid\\p']) assert.throws(()=>projectPath(p,parent))
  function baseUp(path){return join(path,'..')}
  assert.deepEqual(Object.keys(inspect(home,null).files),['first.js'])
})
test('API requires same-origin and token, blocks costs without confirmation and restricts arbitrary paths',async t=>{
  const app=await serve({...fixture(),runtime:{version:'test'}})
  t.after(app.stop)
  const {send,state}=await client(app)
  assert.equal((await fetch(app.origin+'/api/state',{headers:{Origin:'https://other.invalid'}})).status,403)
  assert.equal((await fetch(app.origin+'/api/shutdown',{method:'POST'})).status,403)
  assert.equal((await fetch(app.origin+'/.orbit/orbit.sqlite')).status,404)
  assert.equal(state.missions.length,3)
  const setup=state.missions.find(m=>m.runner==='system'&&m.status==='decision').id
  await send('projects',{path:'..'},400)
  await send('missions',{project:1,runner:'codex',brief:'review',title:'Check'},400)
  await send('watch',{project:1,enabled:true},400)
  await send('missions/'+setup+'/decision',{choice:0})
  await send('missions/'+setup+'/decision',{choice:1},400)
})
test('baseline, real modified file, duplicate request, stale approval and restart',async t=>{
  const f=fixture()
  let app=await serve({...f,runtime:null})
  t.after(()=>app.stop())
  const {send,get,wait,state}=await client(app)
  const baseline=state.missions.find(m=>m.runner==='scan').id
  await send('missions/'+baseline+'/decision',{choice:0})
  const request={runner:'scan',project:1,title:'rescan',requestId:randomUUID()}
  const {id}=await send('missions',request)
  assert.equal((await send('missions',request)).id,id)
  assert.match((await wait(id,'complete')).summary,/No changes/)
  writeFileSync(join(f.home,'first.js'),'changed')
  const {id:a}=await send('missions',{...request,requestId:randomUUID()})
  const {id:b}=await send('missions',{...request,requestId:randomUUID()})
  assert.match((await wait(a,'decision')).summary,/1 modified/)
  await wait(b,'decision')
  await send('missions/'+a+'/decision',{choice:0})
  await send('missions/'+b+'/decision',{choice:0},400)
  await send('missions/'+b+'/decision',{choice:1})
  assert.notEqual((await get('missions/'+a+'/export')).files['first.js'],(await get('missions/'+baseline+'/export')).files['first.js'])
  await app.stop()
  app=await serve({...f,runtime:null})
  const again=await client(app)
  assert.equal(again.state.projects[0].baseline,a)
  assert.equal(again.state.missions.length,6)
})
test('watch remains quiet on clean source and declined unchanged findings',async ()=>{
  const {parent,home}=fixture()
  const db=new Ledger(':memory:')
  const p=db.addProject(home)
  const id=db.create(p,{runner:'scan',title:'baseline'})
  db.inventory(id,null,inspect(home,null))
  db.decide(id,0,'')
  const start=Date.now()
  await checkWatches(db,parent,start)
  assert.equal(db.get('last:'+p),undefined)
  setWatch(db,p,true)
  await checkWatches(db,parent,start)
  assert.equal(db.list().length,1)
  writeFileSync(join(home,'next.js'),'v1')
  await checkWatches(db,parent,start+100)
  assert.equal(db.list().length,1)
  await checkWatches(db,parent,start+interval)
  assert.equal(db.list().length,2)
  const latest=db.list()[0]
  assert.equal(latest.status,'decision')
  db.decide(latest.id,1,'')
  await checkWatches(db,parent,start+interval*2)
  assert.equal(db.list().length,2)
  writeFileSync(join(home,'next.js'),'v2')
  await checkWatches(db,parent,start+interval*3)
  assert.equal(db.list().length,3)
  db.close()
})
test('handoff from a terminal, answer and follow-up',async t=>{
  const app=await serve({...fixture(),runtime:null})
  t.after(app.stop)
  const {send}=await client(app)
  const info={title:'A choice',brief:'A',question:'Which?',options:['First','Second'],evidence:'local'}
  const {id}=await bridge(app.origin,'post',null,()=>JSON.stringify(info))
  await send('missions/'+id+'/decision',{choice:1})
  const read=await bridge(app.origin,'read','ORB-00'+id)
  assert.equal(read.answer,'Second')
  assert.ok(briefFor({brief:'Continue'},read).includes('Second'))
})
test('Codex protocol uses stdin, checks final events, handles errors without real inference',async()=>{
  const input='quoted "text" $x'
  const fake=async(kind)=>new Promise(resolve=>{
    const start=(cmd,args,opt)=>{
      assert.equal(cmd,'local')
      assert.ok(args.includes('read-only') && args.includes('--ephemeral') && args.includes('--output-schema'))
      assert.equal(opt.shell,false)
      assert.ok(!args.includes(input))
      const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),stdin:new PassThrough()})
      child.stdin.on('data',buf=>assert.equal(String(buf),input))
      setImmediate(()=>{
        child.stdout.write(JSON.stringify({type:'turn.started'})+'\n')
        child.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify({
          summary:'OK',evidence:['file:2'],question:'Choose?',options:['Yes','No']})}})+'\n')
        if(kind==='ok') child.stdout.write(JSON.stringify({type:'turn.completed',usage:{output_tokens:2}})+'\n')
        if(kind==='login') child.stderr.write('not logged in')
        child.stdout.end()
        setImmediate(()=>child.emit('close',kind==='login'?1:0))
      })
      return child
    }
    runCodex({runtime:{cmd:'local'},cwd:'.',input,onEvent(){},onDone:resolve,start})
  })
  assert.equal((await fake('ok')).status,'decision')
  assert.equal((await fake('truncated')).status,'failed')
  assert.match((await fake('login')).summary,/Sign in/)
  assert.throws(()=>modelResult('garbage'))
  assert.throws(()=>modelResult('{"summary":"Good","question":"Yes?","options":["A","A"],"evidence":[]}'))
})
test('one runner at a time, stop, interrupted state persisted without automatic resubmission',async t=>{
  const f=fixture()
  const runs=[]
  function execute(opts){runs.push(opts);return ()=>opts.onDone({status:'stopped',summary:'Stopped'})}
  let app=await serve({...f,capacity:1,runtime:{version:'test'},execute})
  t.after(()=>app.stop())
  const {send,wait}=await client(app)
  const body={runner:'codex',project:1,title:'read',brief:'check',confirm:true}
  const {id:a}=await send('missions',{...body,requestId:randomUUID()})
  const {id:b}=await send('missions',{...body,requestId:randomUUID()})
  await wait(a,'running')
  await wait(b,'queued')
  await until(()=>runs.length===1)
  await send('missions/'+a+'/stop',{})
  await wait(b,'running')
  await until(()=>runs.length===2)
  await app.stop()
  app=await serve({...f,capacity:1,runtime:{version:'test'},execute})
  const after=await client(app)
  assert.equal((await after.get('missions/'+a)).status,'stopped')
  assert.equal((await after.get('missions/'+b)).status,'interrupted')
  assert.equal(runs.length,2)
})

test('only matching tasks share eval history and a finished report needs independent review',()=>{
  const m={project:1,runner:'codex',title:'Result',brief:'Compare runs',status:'complete',summary:'Looks good',evidence:[{text:'report.md'}]}
  const a=evaluate(m)
  assert.equal(a.summary.verdict,'review')
  assert.equal(a.canPass,true)
  assert.equal(evaluate({...m,evidence:[{text:'   '}]}).canPass,false)
  assert.equal(evaluate({...m,title:'Different title'}).summary.series,a.summary.series)
  for (const other of [{project:2},{parent:3},{runner:'handoff'},{brief:'Compare the next version'}])
    assert.notEqual(evaluate({...m,...other}).summary.series,a.summary.series)
  for (const status of ['running','queued','stopped','failed','interrupted']) {
    const e=evaluate({...m,status})
    assert.equal(e.canReview,false)
    assert.equal(e.summary.verdict,status==='failed'?'fail':'pending')
  }
})
test('eval cards use saved facts, separate approval from review and include no fabricated baseline',async t=>{
  const app=await serve({...fixture(),runtime:{version:'1.2',login:'ChatGPT'}})
  t.after(app.stop)
  const {get,send,state}=await client(app)
  assert.equal(state.app,'Salience')
  const verdict=async id=>(await get('missions/'+id)).evaluation.summary.verdict
  const readiness=state.missions.find(m=>m.runner==='system'&&m.status==='complete').id
  const baseline=state.missions.find(m=>m.runner==='scan').id
  const setup=state.missions.find(m=>m.runner==='system'&&m.status==='decision').id
  // Historical workspaces can still contain a research brief.
  assert.equal(evaluate({runner:'research',status:'complete',summary:'Report',evidence:[{text:'Source'}]}).summary.verdict,'review')
  assert.equal(await verdict(readiness),'pass')
  assert.equal(await verdict(baseline),'pending')
  assert.equal(await verdict(setup),'pending')
  await send('missions/'+setup+'/decision',{choice:1})
  assert.equal(await verdict(setup),'pass')
  await send('missions/'+baseline+'/decision',{choice:1})
  assert.equal(await verdict(baseline),'review')
  await send('missions/'+baseline+'/eval',{version:0,verdict:'pass',reason:'override'},400)
  const scan=await get('missions/'+baseline)
  assert.equal(evaluate(scan,false).summary.verdict,'fail')
})
test('human verdict requires evidence and a reason, rejects stale edits and survives restart',async t=>{
  const f=fixture()
  let app=await serve({...f,runtime:null})
  t.after(()=>app.stop())
  const {get,send}=await client(app)
  const input={project:1,runner:'handoff',title:'Check provenance',brief:'Result'}
  const pass={version:0,verdict:'pass',reason:'The reference reproduces the result.'}
  const first=await send('missions',{...input,requestId:randomUUID()})
  const path='missions/'+first.id+'/eval'
  await send(path,pass,400)
  await send(path,{...pass,verdict:'fail',reason:'No evidence'})
  const {id}=await send('missions',{...input,question:'Continue?',options:['Yes','No'],evidence:'Source',requestId:randomUUID()})
  const second='missions/'+id
  await send(second+'/eval',pass,400)
  await send(second+'/decision',{choice:0})
  assert.equal((await get(second)).evaluation.summary.verdict,'review')
  await send(second+'/eval',{...pass,reason:'  '},400)
  await send(second+'/eval',{...pass,verdict:'not-a-verdict'},400)
  await send(second+'/eval',pass)
  await send(second+'/eval',pass,400)
  const saved=await get(second+'/export')
  assert.equal(saved.review.reason,pass.reason)
  assert.equal(saved.evaluation.summary.verdict,'pass')
  assert.equal(saved.evaluation.summary.series,(await get('missions/'+first.id)).evaluation.summary.series)
  await send(second+'/eval',{verdict:'fail',version:1,reason:'Wrong date.'})
  assert.equal((await get(second)).updated,saved.updated)
  await app.stop()
  app=await serve({...f,runtime:null})
  const read=await bridge(app.origin,'read','SAL-00'+id)
  assert.equal(read.review.version,2)
  assert.equal(read.evaluation.summary.verdict,'fail')
  assert.deepEqual(read.events.filter(e=>e.title.startsWith('Eval')).map(e=>e.detail),['Wrong date.',pass.reason])
  const {send:post}=await client(app)
  await post(second+'/archive',{})
  await post(second+'/eval',{...pass,version:2},400)
})

test('brand assets are available offline, with local files excluded from the server',async t=>{
  const app=await serve({...fixture(),runtime:null})
  t.after(app.stop)
  for (const [path,type] of [['/salience.svg','image/svg+xml'],['/Geist-Variable.woff2','font/woff2'],['/insights.js','text/javascript'],['/insights.css','text/css'],['/menus.css','text/css']]) {
    const res=await fetch(app.origin+path)
    assert.equal(res.status,200)
    assert.equal(res.headers.get('content-type').split(';')[0],type)
    assert.ok((await res.arrayBuffer()).byteLength>0)
  }
  for(const path of ['/.salienceignore','/server.mjs','/lib/store.mjs']) {
    assert.equal((await fetch(app.origin+path)).status,404)
  }
})

test('only one scheduler owns a data folder, even across ports',async t=>{
  const f=fixture()
  const app=await serve({...f,runtime:null})
  t.after(app.stop)
  await assert.rejects(serve({...f,runtime:null}),/Another Salience server/)
  const {send,get}=await client(app)
  await send('workers',{limit:0},400)
  await send('workers',{limit:3})
  assert.equal((await get('state')).workers,3)
  await app.stop()
  const next=await serve({...f,runtime:null})
  t.after(next.stop)
  assert.equal((await client(next)).state.workers,3)
})

test('repeatable checks share history by criteria and the bridge searches only the selected project',async t=>{
  const app=await serve({...fixture(),runtime:null})
  t.after(app.stop)
  const {send,wait}=await client(app)
  const run=async (parent,op)=>{
    const {id}=await send('missions',{project:1,title:'File test',runner:'check',parent,requestId:randomUUID(),
      checks:[{path:'first.js',op,value:'v1'}]})
    return wait(id,'complete')
  }
  const first=await run(null,'contains'), next=await run(first.id,'contains'), other=await run(first.id,'excludes')
  assert.equal(first.evaluation.summary.verdict,'pass')
  assert.equal(first.evaluation.summary.series,next.evaluation.summary.series)
  assert.notEqual(first.evaluation.summary.series,other.evaluation.summary.series)
  assert.equal(other.evaluation.summary.verdict,'fail')
  await send('memory',{project:1,action:'remember',title:'Source',body:'cinnabar'})
  const hits=await bridge(app.origin,'search','1',null,'cinnabar')
  assert.equal(hits.length,1)
  assert.equal(hits[0].kind,'memory')
  await assert.rejects(bridge(app.origin,'search','99',null,'cinnabar'))
})
