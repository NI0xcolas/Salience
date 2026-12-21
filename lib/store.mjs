import { DatabaseSync } from 'node:sqlite'
import { basename } from 'node:path'
import { evaluate, reviewBasis } from './evals.mjs'
import { Memory } from './memory.mjs'

export const keyOf = id => 'SAL-' + String(id).padStart(3,'0')
export const active = m => m.status === 'running' || m.status === 'queued'
const now = () => Date.now()
const status = "json_extract(doc,'$.status')"
const pending = status+" IN ('queued','running')"

function summarize(m,saved) {
  const {id,project,title,runner,status,updated,created,started,finished,elapsedMs,read,archived,parent,automation,hasPatch,provider,space,peer,independent,model}=m
  const evaluation=Object.freeze(evaluate(m,saved).summary)
  return Object.freeze({id,project,title,runner,status,updated,created,started,finished,elapsedMs,read,archived,parent,automation,hasPatch,provider,space,peer,independent,model,evaluation,evidenceRevision:reviewBasis(m),reviewVersion:m.review?.version,
    preview:(m.decision?.question || m.summary || m.brief).slice(0,215)})
}

export class Ledger {
  #rows
  #ordered
  constructor(path) {
    this.db = new DatabaseSync(path)
    this.revision = 0
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;')
    this.db.exec('CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY, path TEXT UNIQUE COLLATE NOCASE NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS missions(id INTEGER PRIMARY KEY, project INTEGER REFERENCES projects(id), doc TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, mission INTEGER REFERENCES missions(id), stamp INTEGER, title TEXT, detail TEXT);' +
      'CREATE INDEX IF NOT EXISTS per_mission ON events(mission,id);' +
      'CREATE TABLE IF NOT EXISTS snapshots(mission INTEGER PRIMARY KEY REFERENCES missions(id), files TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS baselines(project INTEGER PRIMARY KEY REFERENCES projects(id), mission INTEGER REFERENCES snapshots(mission));' +
      'CREATE TABLE IF NOT EXISTS patches(mission INTEGER PRIMARY KEY REFERENCES missions(id), patch TEXT NOT NULL);' +
      `CREATE INDEX IF NOT EXISTS by_status ON missions(${status},id);`)
    this.tx(()=>{ this.memory=new Memory(this.db) })
  }
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      this.revision++
      return result
    } catch(e) {
      this.#rows=this.#ordered=undefined
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  get(k) { return this.db.prepare('SELECT v FROM settings WHERE k=?').get(k)?.v }
  set(k,v) { this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(k,v) }
  projects() {
    return this.db.prepare('SELECT p.id,p.path,b.mission AS baseline FROM projects p LEFT JOIN baselines b ON p.id=b.project ORDER BY p.id')
      .all().map(p => ({...p,name:p.id===1 && basename(p.path)==='Orbit'?'Salience':basename(p.path)}))
  }
  project(id) {
    const result = this.projects().find(p => p.id === id)
    if (!result) throw new Error('Project missing.')
    return result
  }
  addProject(path) {
    if (this.projects().some(p => p.path.toLowerCase() === path.toLowerCase())) throw new Error('Project already connected.')
    return Number(this.db.prepare('INSERT INTO projects(path) VALUES(?)').run(path).lastInsertRowid)
  }
  find(id) {
    const row = this.db.prepare('SELECT * FROM missions WHERE id=?').get(id)
    if (!row) throw new Error('Mission missing.')
    return {...JSON.parse(row.doc),id:row.id,project:row.project}
  }
  create(project, input) {
    if (!this.db.isTransaction) return this.tx(()=>this.create(project,input))
    const t = now()
    const doc = {status:'queued', archived:false, read:false, created:t, updated:t, brief:'', summary:'', evidence:[], ...input}
    const id = Number(this.db.prepare('INSERT INTO missions(project,doc) VALUES (?,?)').run(project, JSON.stringify(doc)).lastInsertRowid)
    this.#refresh({...doc,id,project})
    this.log(id, 'Mission created', doc.title)
    return id
  }
  update(id, change, bump = true) {
    if (!this.db.isTransaction) return this.tx(()=>this.update(id,change,bump))
    const {id: ignored, project, ...doc} = this.find(id)
    const next = {...doc,...change}
    if (bump) { next.updated=now(); next.read=false }
    this.db.prepare('UPDATE missions SET doc=? WHERE id=?').run(JSON.stringify(next), id)
    const mission={...next,id,project}
    this.#refresh(mission,change)
    return mission
  }
  log(id,title,detail='') {
    this.db.prepare('INSERT INTO events(mission,stamp,title,detail) VALUES (?,?,?,?)').run(id,now(),title,detail)
  }
  activity(id) {
    return id ? this.db.prepare('SELECT * FROM events WHERE mission=? ORDER BY id DESC LIMIT 300').all(id) :
      this.db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT 160').all()
  }
  evaluation(m) {
    const saved=m.runner==='scan' && this.db.prepare('SELECT 1 FROM snapshots WHERE mission=?').get(m.id)
    return evaluate(m,Boolean(saved))
  }
  review(id,verdict,reason,version) {
    const m=this.find(id), card=this.evaluation(m)
    if (!card.canReview || !['pass','fail'].includes(verdict)) throw new Error('This result cannot be reviewed yet.')
    if (verdict==='pass' && !card.canPass) throw new Error('A pass needs evidence and all required checks.')
    if (version!==(m.review?.version??0)) throw new Error('A newer review exists. Reopen the eval to see it.')
    this.update(id,{review:{verdict,reason,version:version+1,at:now(),basis:reviewBasis(m)}},false)
    this.log(id,verdict==='pass'?'Eval passed':'Eval failed',reason)
  }
  list() {
    // Only compact, immutable summaries live in memory. Appending a timeline
    // event never reloads past reports, and rollback drops the derived cache.
    if (!this.#rows) {
      const rows=new Map()
      const source=this.db.prepare('SELECT m.*,s.mission AS saved FROM missions m LEFT JOIN snapshots s ON s.mission=m.id')
      for (const row of source.iterate()) {
        const m={...JSON.parse(row.doc), id:row.id, project:row.project}
        rows.set(row.id,summarize(m,Boolean(row.saved)))
      }
      this.#rows=rows
    }
    this.#ordered??=[...this.#rows.values()].sort((a,b)=>b.updated-a.updated||b.id-a.id)
    return this.#ordered.slice()
  }
  #refresh(m,change) {
    this.memory.index(m,change)
    if (!this.#rows) return
    const saved=m.runner==='scan' && this.db.prepare('SELECT 1 FROM snapshots WHERE mission=?').get(m.id)
    this.#rows.set(m.id,summarize(m,Boolean(saved)))
    this.#ordered=undefined
  }
  activeCount() {
    return this.db.prepare(`SELECT count(*) AS n FROM missions WHERE ${pending}`).get().n
  }
  nextQueued() {
    const row=this.db.prepare(`SELECT id FROM missions WHERE ${status}='queued' ORDER BY id LIMIT 1`).get()
    return row ? this.#rows?.get(row.id) ?? summarize(this.find(row.id),false) : undefined
  }
  savePatch(id,patch) {
    if (patch==='') this.db.prepare('DELETE FROM patches WHERE mission=?').run(id)
    else this.db.prepare('INSERT OR REPLACE INTO patches(mission,patch) VALUES(?,?)').run(id,patch)
  }
  patch(id) {
    return this.db.prepare('SELECT patch FROM patches WHERE mission=?').get(id)?.patch ?? null
  }
  remember(project,title,body) {
    this.project(project)
    return this.tx(()=>this.memory.remember(project,title,body))
  }
  forget(project,id) {
    this.project(project)
    return this.tx(()=>this.memory.forget(project,id))
  }
  recall(project,query='',limit=12) {
    this.project(project)
    return this.memory.recall(project,query,limit)
  }
  snapshot(id) {
    const raw = this.db.prepare('SELECT files FROM snapshots WHERE mission=?').get(id)?.files
    return raw ? JSON.parse(raw) : null
  }
  reference(project) {
    const id = this.project(project).baseline
    return id ? {id,files:this.snapshot(id)} : null
  }
  inventory(id,reference,scan,timing) {
    this.db.prepare('INSERT INTO snapshots VALUES (?,?)').run(id, JSON.stringify(scan.files))
    const label = reference ? 'Replace baseline' : 'Accept baseline'
    this.update(id, { ...timing, status:scan.changed?'decision':'complete', summary:scan.summary,
      evidence:scan.evidence, hasSnapshot:true, previous:reference?.id ?? null,
      decision:scan.changed ? {
        question:reference?'Use this scan as the new baseline?':'Save the first source baseline?',
        options:[label, reference?'Keep previous':'Skip for now'],
        descriptions:['Use this snapshot for future comparisons. Source files stay untouched.', 'Keep the report without changing the reference.']
      } : null
    })
    this.log(id, 'Source inventory finished', scan.summary)
  }
  decide(id,choice,comment) {
    const m = this.find(id)
    if (m.status!=='decision' || m.archived || !Number.isInteger(choice) || !m.decision.options[choice]) {
      throw new Error('This decision is no longer available.')
    }
    const answer = m.decision.options[choice]
    if (m.kind==='preference') {
      this.set('runner',m.decision.values[choice])
    } else if (m.runner==='scan' && choice===0) {
      if ((this.reference(m.project)?.id ?? null) !== m.previous) throw new Error('The baseline has changed. Skip this decision and scan again.')
      this.db.prepare('INSERT OR REPLACE INTO baselines VALUES (?,?)').run(m.project,id)
    }
    this.update(id,{status:'complete',answer,comment,answered:now()})
    this.log(id,'Decision recorded',answer + (comment?'\n'+comment:''))
  }
  recover() {
    const interrupted=this.db.prepare(`SELECT id FROM missions WHERE ${pending}`).all()
    if (!interrupted.length) return
    this.tx(() => {
      for (const m of interrupted) {
        this.update(m.id,{status:'interrupted',summary:'Salience restarted before a final result was recorded. Review activity before starting another run.'})
        this.log(m.id,'Run interrupted','No automatic retry.')
      }
    })
  }
  close(){ this.db.close() }
}
