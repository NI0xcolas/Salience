import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ledger } from '../lib/store.mjs'
import { configure, dispatch, rules, scheduled } from '../lib/automations.mjs'
import { checkWatches, setWatch, interval } from '../lib/watch.mjs'
import { inspect } from '../lib/inventory.mjs'
import { serve } from '../server.mjs'
import { fixture, client, until } from './helpers.mjs'

const local={project:1,name:'Integrity',runner:'check',every:15,budget:3,requestId:'scheduled-check'}
const model={...local,runner:'codex',brief:'Look for failures',confirm:true}
const runtime={codex:{login:'ChatGPT'}}
const passed={status:'complete',verification:[{label:'Readable',state:'pass'}]}
function ledger(t,home='local'){
  const db=new Ledger(':memory:')
  t.after(()=>db.close())
  db.addProject(home)
  return db
}

test('manual scan triggers one local check, retries and repeated findings do not spend another slot',async t=>{
  const f=fixture()
  const app=await serve({...f,runtime:null})
  t.after(()=>app.stop())
  const {state,get,send,wait}=await client(app)
  const scan=state.missions.find(m=>m.runner==='scan')
  await send('missions/'+scan.id+'/decision',{choice:0})
  await send('automations',{...local,requestId:''},400)
  const rule=await send('automations',{...local,every:0})
  assert.deepEqual(await send('automations',{...local,every:0}),rule)
  writeFileSync(join(f.home,'first.js'),'const x=1')
  for(const requestId of ['manual-scan-1','manual-scan-2']){
    const {id}=await send('missions',{project:1,title:'Scan',runner:'scan',requestId})
    await wait(id,'decision')
    await until(async()=>(await get('state')).automations[0].last)
    const {missions,automations}=await get('state')
    assert.equal(automations.length,1)
    assert.equal(automations[0].remaining,2)
    assert.equal(missions.filter(m=>m.automation===rule.id).length,1)
    await wait(automations[0].last,'complete')
    await send('missions/'+id+'/decision',{choice:1})
  }
})

test('no catch-up bursts, overlapping work or unapproved retries after failures',t=>{
  const db=ledger(t)
  assert.equal(dispatch(db),0)
  const {id}=configure(db,local,null,0)
  const clock=Date.now()+10*interval
  assert.equal(dispatch(db,{now:interval-1}),0)
  assert.equal(dispatch(db,{now:clock}),1)
  const first=db.nextQueued().id
  db.update(first,{status:'running'})
  const done=clock+5*interval
  assert.equal(dispatch(db,{now:done}),0)
  db.update(first,{...passed,updated:done},false)
  assert.equal(dispatch(db,{now:done}),0)
  assert.equal(dispatch(db,{now:done+interval}),1)
  db.update(db.nextQueued().id,{status:'complete',verification:[{state:'fail'}]})
  assert.equal(dispatch(db,{now:done+2*interval}),0)
  assert.equal(rules(db)[0].enabled,false)
  configure(db,{id,action:'enable'},null,done+2*interval)
  assert.equal(dispatch(db,{now:done+3*interval}),1)
  assert.equal(rules(db)[0].remaining,0)
  db.update(db.nextQueued().id,passed)
  assert.equal(dispatch(db,{now:done+10*interval}),0)
  assert.throws(()=>configure(db,{id,action:'enable'}),/budget/)
})

test('pausing and removing withdraw only queued jobs, including the final slot',t=>{
  const db=ledger(t)
  const {id}=configure(db,{...model,budget:1},runtime,0)
  dispatch(db,{runtime,now:interval})
  const first=db.nextQueued().id
  assert.equal(scheduled(db.find(first),db),true)
  configure(db,{id,action:'pause'})
  assert.equal(scheduled(db.find(first),db),false)
  configure(db,{id,action:'pause'})
  assert.equal(db.find(first).status,'stopped')
  assert.equal(rules(db)[0].remaining,1)
  configure(db,{id,action:'enable',confirm:true},runtime,interval)
  assert.equal(dispatch(db,{runtime,now:interval}),0)
  assert.equal(dispatch(db,{runtime,now:2*interval}),1)
  configure(db,{id,action:'remove'})
  assert.equal(db.activeCount(),0)
  assert.deepEqual(configure(db,model,runtime),{id})
  assert.deepEqual(rules(db),[])
  const next=configure(db,{...model,requestId:'another-run'},runtime,0)
  dispatch(db,{runtime,now:interval})
  const running=db.nextQueued().id
  db.update(running,{status:'running'})
  assert.equal(scheduled(db.find(running),db),true)
  configure(db,{...next,action:'pause'})
  configure(db,{...next,action:'remove'})
  assert.equal(scheduled(db.find(running),db),false)
  assert.equal(db.find(running).status,'running')
})

test('a full queue defers billing and failed transactions cannot partially spend or refund a run',t=>{
  const db=ledger(t)
  const {id}=configure(db,model,runtime,0)
  const busy=Array.from({length:12},()=>db.create(1,{runner:'check',title:'Queued check'}))
  const due=()=>dispatch(db,{runtime,now:interval})
  assert.equal(due(),0)
  assert.equal(rules(db)[0].remaining,3)
  db.update(busy[0],passed)
  const fail=()=>db.db.exec("CREATE TRIGGER prevent_write BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT,'write failed'); END")
  const resume=()=>db.db.exec('DROP TRIGGER prevent_write')
  fail()
  assert.throws(due,/write failed/)
  assert.equal(rules(db)[0].remaining,3)
  assert.equal(db.activeCount(),11)
  resume()
  assert.equal(due(),1)
  fail()
  assert.throws(()=>configure(db,{id,action:'pause'}),/write failed/)
  assert.equal(db.activeCount(),12)
  assert.equal(rules(db)[0].remaining,2)
  resume()
  configure(db,{id,action:'pause'})
  assert.equal(db.activeCount(),11)
  assert.equal(rules(db)[0].remaining,3)
})

test('paid rules require confirmed mode on creation and resume, and pause on login drift',t=>{
  const db=ledger(t)
  assert.throws(()=>configure(db,{...model,budget:11},runtime),/budget/)
  assert.throws(()=>configure(db,{...model,confirm:false},runtime),/confirm/)
  assert.throws(()=>configure(db,model,{codex:{login:'Signed out'}}),/Sign in/)
  const {id}=configure(db,model,runtime,0)
  assert.equal(dispatch(db,{now:interval}),0)
  assert.equal(rules(db)[0].enabled,false)
  assert.throws(()=>configure(db,{id,action:'enable'},runtime),/confirm/)
  configure(db,{id,action:'enable',confirm:true},runtime,interval)
  assert.equal(dispatch(db,{runtime,now:2*interval}),1)
  assert.equal(db.find(db.nextQueued().id).login,runtime.codex.login)
  const changed={codex:{login:'API key'}}
  assert.equal(dispatch(db,{runtime:changed,now:3*interval}),0)
  assert.equal(db.activeCount(),0)
  assert.equal(rules(db)[0].remaining,3)
  configure(db,{id,action:'enable',confirm:true},changed,3*interval)
  assert.equal(dispatch(db,{runtime:changed,now:4*interval}),1)
  assert.equal(db.find(db.nextQueued().id).login,'API key')
})

test('scheduled reviews bind each run to its provider even when sign-in modes match',t=>{
  const db=ledger(t)
  const both={codex:{login:'API key'},claude:{login:'API key',cmd:'private-path'}}
  const claude={...model,runner:'claude'}
  for(const runner of ['draft','claude-draft','antigravity-draft','compare','__proto__',['claude']]){
    assert.throws(()=>configure(db,{...model,runner},both),/Choose/)
  }
  assert.throws(()=>configure(db,claude,runtime),/Claude Code/)
  assert.throws(()=>configure(db,{...claude,confirm:false},both),/confirm/)
  assert.throws(()=>configure(db,{...claude,budget:11},both),/budget/)
  const {id}=configure(db,claude,both,0)
  assert.equal(dispatch(db,{runtime:both,now:interval}),1)
  const first=db.find(db.nextQueued().id)
  assert.equal(first.runner,'claude')
  assert.equal(scheduled(first,db),true)
  assert.equal(scheduled({...first,runner:'codex'},db),false)
  assert.doesNotMatch(JSON.stringify([rules(db),first]),/private-path/)
  const changed={...both,claude:{login:'Claude.ai'}}
  dispatch(db,{runtime:changed,now:interval})
  assert.equal(scheduled(first,db),false)
  assert.equal(db.find(first.id).status,'stopped')
  assert.throws(()=>configure(db,{id,action:'enable'},changed),/confirm/)
  configure(db,{id,action:'enable',confirm:true},changed,interval)
  assert.equal(dispatch(db,{runtime:changed,now:2*interval}),1)
  assert.equal(db.find(db.nextQueued().id).login,'Claude.ai')
})

test('Gemini schedules pin the approved model and cancel a queued final slot if it changes',t=>{
  const db=ledger(t)
  const agy={...model,runner:'antigravity',budget:1}
  const google={cmd:'private-path',login:'Google account',model:'gemini-3.6-flash-medium'}
  const providers={...runtime,antigravity:google}
  for(const account of [null,{login:google.login},{...google,login:'Unconfirmed'}]){
    assert.throws(()=>configure(db,agy,{...runtime,antigravity:account}),/Antigravity/)
  }
  const {id}=configure(db,agy,providers,0)
  assert.equal(dispatch(db,{runtime:providers,now:interval}),1)
  const first=db.find(db.nextQueued().id)
  assert.equal(first.runner,'antigravity')
  assert.equal(first.model,google.model)
  assert.doesNotMatch(JSON.stringify([rules(db),first]),/private-path/)
  assert.equal(scheduled(first,db),true)
  const changed={antigravity:{...google,model:'gemini-3.8-flash-medium'}}
  assert.equal(scheduled({...first,model:changed.antigravity.model},db),false)
  dispatch(db,{runtime:changed,now:interval})
  assert.equal(db.find(first.id).status,'stopped')
  assert.equal(rules(db)[0].remaining,1)
  assert.equal(scheduled(first,db),false)
  configure(db,{id,action:'enable',confirm:true},changed,interval)
  assert.equal(dispatch(db,{runtime:changed,now:2*interval}),1)
  assert.equal(db.find(db.nextQueued().id).model,changed.antigravity.model)
})

test('source watch emits committed snapshots and coalesces queued and running changes per project',async t=>{
  const {home,parent}=fixture()
  const db=ledger(t,home)
  const baseline=db.create(1,{runner:'scan',title:'Initial scan'})
  db.inventory(baseline,null,inspect(home,null))
  db.decide(baseline,0,'')
  setWatch(db,1,true)
  configure(db,{...local,every:0})
  configure(db,{...local,every:0,project:db.addProject('other'),requestId:'another-project'})
  let latest
  for(let n=1;n<=4;n++){
    writeFileSync(join(home,'first.js'),'const n='+n)
    await checkWatches(db,parent,n*interval,undefined,change=>{
      latest=change.id
      dispatch(db,{change})
    })
    assert.equal(db.find(latest).status,'decision')
    db.decide(latest,1,'')
    assert.equal(db.activeCount(),1)
    if(n===2){
      const queued=db.nextQueued()
      assert.equal(queued.parent,latest)
      db.update(queued.id,{status:'running'})
    }
  }
  const [rule,other]=rules(db)
  assert.equal(rule.pending,latest)
  assert.equal(rule.remaining,2)
  assert.equal(other.remaining,3)
  db.update(rule.last,passed)
  assert.equal(dispatch(db),1)
  assert.equal(db.nextQueued().parent,latest)
  assert.equal(dispatch(db),0)
})
