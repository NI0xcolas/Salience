import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { Ledger } from '../lib/store.mjs'
import { Memory } from '../lib/memory.mjs'
import { fixture } from './helpers.mjs'

const location=()=>join(fixture().parent,'store.sqlite')

test('v0.3 records are indexed once without rewriting the original document or exposing notes',()=>{
  const file=location()
  const old=new DatabaseSync(file)
  old.exec(`CREATE TABLE projects(id INTEGER PRIMARY KEY,path TEXT UNIQUE COLLATE NOCASE NOT NULL);
    CREATE TABLE missions(id INTEGER PRIMARY KEY,project INTEGER REFERENCES projects(id),doc TEXT NOT NULL);
    INSERT INTO projects VALUES(1,'alpha')`)
  const doc=JSON.stringify({
    title:'Recovery',runner:'codex',status:'complete',updated:500,created:100,read:true,archived:true,
    brief:'Inspect the recovery process',summary:'Replay succeeded',evidence:[{label:'Report',text:'Recovery proof in transcript.md'}],
    decision:{question:'Retest?',options:['Continue','Pause']},answer:'Continue',answered:400,comment:'privatecomment',
    review:{verdict:'pass',reason:'privatereview'},checkpoint:'privatecheckpoint'
  })
  old.prepare('INSERT INTO missions VALUES(1,1,?)').run(doc)
  old.close()
  for(let i=0;i<2;i++){
    const ledger=new Ledger(file)
    try {
      ledger.log(1,'Operator note','privatenote')
      assert.equal(ledger.db.prepare('SELECT doc FROM missions').get().doc,doc)
      for(const word of ['recovery','transcript','replay','inspect','retest','continue']) {
        const rows=ledger.recall(1,word)
        assert.equal(rows.length,1)
        assert.equal(rows[0].id,1)
        assert.equal(rows[0].kind,'mission')
        assert.doesNotMatch(rows[0].body,/private/)
      }
      assert.deepEqual(ledger.recall(1,'privatenote privatecomment privatereview privatecheckpoint'),[])
      assert.equal(ledger.list()[0].evaluation.verdict,'pass')
    } finally { ledger.close() }
  }
})

test('memory is project-scoped, bounded, deletable, and durable across restart',t=>{
  const file=location()
  let db=new Ledger(file)
  t.after(()=>db.close())
  const a=db.addProject('alpha'), b=db.addProject('beta')
  const first=db.remember(a,'Source catalog','Use the published dataset.')
  assert.equal(db.recall(a,'I need you to help me work out how we can test the dataset')[0].id,first.id)
  db.remember(b,'Source catalog','Other project secrets.')
  db.create(a,{title:'Earlier report',status:'complete',runner:'handoff',summary:'Source catalog'})
  for(let i=0;i<15;i++)db.remember(a,'Entry '+i,'Source file')
  assert.equal(db.recall(a).length,12)
  assert.equal(db.recall(a,'source',2).length,2)
  assert.equal(db.recall(a,'',1)[0].kind,'memory')
  assert.ok(db.recall(a,'catalog',50).every(row=>row.project===a&&!row.body.includes('secrets')))
  assert.deepEqual(db.recall(b,'published'),[])
  assert.deepEqual(db.recall(a,'"""***()'),[])
  assert.throws(()=>db.remember(a,'','x'))
  assert.throws(()=>db.recall(a,'x',-1))
  assert.throws(()=>db.recall(100,'dataset'))
  assert.throws(()=>db.forget(b,first.id))
  db.close()
  db=new Ledger(file)
  assert.equal(db.recall(a,'published')[0].id,first.id)
  db.forget(a,first.id)
  assert.deepEqual(db.recall(a,'published'),[])
  assert.throws(()=>db.forget(a,first.id))
  assert.equal(db.recall(b,'secrets').length,1)
})

test('fallback writes remain searchable after reopening with full text enabled',t=>{
  const file=location()
  let db=new Ledger(file)
  t.after(()=>db.close())
  db.addProject('local')
  db.remember(1,'Ignored','Deleted later')
  db.close()
  const raw=new DatabaseSync(file)
  const fallback=new Memory(raw,false)
  const previous=fallback.recall(1,'later',1)[0]
  fallback.forget(1,previous.id)
  fallback.remember(1,'Dataset','Fallback record')
  assert.equal(fallback.recall(1,'record',1)[0].title,'Dataset')
  raw.close()
  db=new Ledger(file)
  assert.equal(db.recall(1,'record')[0].title,'Dataset')
  assert.deepEqual(db.recall(1,'deleted'),[])
})

test('queue, summaries, search and patch storage stay in sync after updates, rollback and recovery',t=>{
  const db=new Ledger(':memory:')
  t.after(()=>db.close())
  db.addProject('a')
  assert.equal(db.nextQueued(),undefined)
  const first=db.create(1,{title:'First',runner:'codex',automation:9})
  const second=db.create(1,{title:'Second',runner:'draft',parent:first})
  assert.equal(db.nextQueued().id,first)
  assert.equal(db.activeCount(),2)
  assert.equal(db.list()[0].parent,first)
  assert.equal(db.nextQueued().automation,9)
  assert.equal(db.patch(second),null)
  db.update(first,{status:'running'})
  assert.deepEqual(db.recall(1,'First Second'),[])
  assert.equal(db.nextQueued().id,second)
  db.tx(()=>{
    db.savePatch(second,'patch content')
    db.update(second,{hasPatch:true},false)
  })
  assert.equal(db.patch(second),'patch content')
  assert.equal(db.nextQueued().hasPatch,true)
  assert.doesNotMatch(JSON.stringify(db.list()),/patch content/)
  assert.throws(()=>db.tx(()=>{
    db.savePatch(second,'new patch')
    db.update(first,{status:'complete',summary:'discarded'})
    assert.equal(db.activeCount(),1)
    assert.equal(db.list().find(m=>m.id===first).status,'complete')
    throw Error('roll back')
  }),/roll back/)
  assert.equal(db.activeCount(),2)
  assert.equal(db.list().find(m=>m.id===first).status,'running')
  assert.equal(db.patch(second),'patch content')
  assert.deepEqual(db.recall(1,'discarded'),[])
  db.savePatch(second,'')
  assert.equal(db.patch(second),null)
  db.recover()
  assert.equal(db.activeCount(),0)
  assert.equal(db.nextQueued(),undefined)
  assert.ok(db.list().every(m=>m.status==='interrupted'))
})

test('review and decision changes refresh the inbox even without a timestamp bump',t=>{
  const db=new Ledger(':memory:')
  t.after(()=>db.close())
  db.addProject('a')
  const id=db.create(1,{title:'Provenance',runner:'handoff',status:'decision',summary:'firstresult',
    evidence:[{label:'File',text:'source.js'}],decision:{question:'Next?',options:['Continue','Pause']}})
  assert.equal(db.list()[0].evaluation.verdict,'pending')
  db.tx(()=>db.decide(id,0,'privatecomment'))
  assert.equal(db.recall(1,'Continue').length,1)
  assert.equal(db.list()[0].evaluation.verdict,'review')
  db.tx(()=>db.review(id,'pass','Verified',0))
  assert.equal(db.list()[0].evaluation.verdict,'pass')
  db.update(id,{summary:'newresult'})
  assert.deepEqual(db.recall(1,'firstresult'),[])
  assert.equal(db.recall(1,'newresult').length,1)
  assert.deepEqual(db.recall(1,'privatecomment'),[])
  db.update(id,{status:'queued'})
  assert.deepEqual(db.recall(1,'newresult'),[])
})
