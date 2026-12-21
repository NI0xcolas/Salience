import { DatabaseSync } from 'node:sqlite'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mkdirSync, readFileSync, lstatSync } from 'node:fs'
import { Ledger, active, keyOf } from './lib/store.mjs'
import { inspect, projectPath } from './lib/inventory.mjs'
import { describe, detectProviders, executeProvider, isProvider, canRun } from './lib/providers.mjs'
import { enqueue } from './lib/spaces.mjs'
import { createPool, validateWorkerLimit } from './lib/pool.mjs'
import { cleanupStale } from './lib/workspace.mjs'
import { rules, configure, dispatch } from './lib/automations.mjs'
import { welcome } from './lib/briefing.mjs'
import { watches, setWatch, checkWatches } from './lib/watch.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const release=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version
const staticFiles = new Map(['index.html','Geist-Variable.woff2','app.js','operations.js','spaces.js','style.css','salience.svg','icons.js','evals.js','focus.js','insights.js','insights.css','menus.css'].map(name=>
  [name==='index.html'?'/':'/'+name,[name,{'html':'text/html','css':'text/css','js':'text/javascript','svg':'image/svg+xml','woff2':'font/woff2'}[name.split('.').pop()]]]))
const text = (value,max,optional=false) => {
  if (typeof value!=='string' || value.length>max || (!optional && !value.trim())) throw new Error('Check the required text and length.')
  return value.trim()
}

export async function serve({port=4317,home=root,parent=dirname(home),data=join(home,'.orbit'),
  runtime,providers,execute=executeProvider,capacity='auto',checkpointMs}={}) {
  validateWorkerLimit(capacity)
  const token=randomUUID()
  const installed=providers??(runtime===undefined?await detectProviders():{codex:runtime})
  const info=()=>describe(installed)
  let refreshing
  const available=id=>isProvider(id)&&canRun(id,installed[id])
  let lock, db, ready=false, closing=false, checking=false
  const watchAbort=new AbortController()
  const server = createServer(route)
  await new Promise((ok,fail)=>{
    server.once('error',fail)
    server.listen(port,'127.0.0.1',ok)
  })
  port=server.address().port
  const origin='http://127.0.0.1:'+port
  try {
    projectPath(home,parent)
    if (/onedrive/i.test(data)) throw new Error('Use local storage.')
    mkdirSync(data,{recursive:true})
    if(lstatSync(data).isSymbolicLink()) throw new Error('Storage links are unsupported.')
    // One scheduler per data directory, including across custom ports.
    lock=new DatabaseSync(join(data,'service.lock'))
    try {lock.exec('BEGIN EXCLUSIVE')} catch {throw new Error('Another Salience server owns this workspace.')}
    db=new Ledger(join(data,'orbit.sqlite'))
    if (!db.get('initialized')) {
      let first
      try {first=inspect(home,null)} catch(e){first={error:e.message}}
      welcome(db,home,port,first,info())
    }
    db.recover()
    await cleanupStale(data)
  } catch(e) {
    server.close()
    db?.close()
    lock?.close()
    throw e
  }

  function trigger(change){
    if(!closing && dispatch(db,{change,runtime:installed,admissionLimit:pool.admissionLimit()}))pool.pump()
  }
  const pool=createPool({db,parent,data,providers:installed,execute,capacity,checkpointMs,onFinish(m){
    if(m.runner==='scan' && m.status==='decision' && m.previous)trigger(m)
    else if(m.automation)trigger()
  }})
  async function tick(){
    if(closing||checking)return
    checking=true
    try{
      trigger()
      await checkWatches(db,parent,Date.now(),watchAbort.signal,trigger)
    }catch(error){
      if(!closing)console.error('Scheduler failed:',error.message)
    }finally{checking=false}
  }

  function change(path,body) {
    if(path==='/api/workers'){
      validateWorkerLimit(body.limit)
      db.tx(()=>db.set('workers',String(body.limit)))
      pool.pump()
      return {ok:true}
    }
    if(path==='/api/automations')return configure(db,body,installed)
    if(path==='/api/memory'){
      const p=db.project(body.project)
      if(body.action==='forget'){
        if(!Number.isSafeInteger(body.id))throw new Error('Select a memory.')
        db.forget(p.id,body.id)
        return {ok:true}
      }
      if(body.action!=='remember')throw new Error('Unknown memory action.')
      return db.remember(p.id,text(body.title,120),text(body.body,4000))
    }
    if(path==='/api/watch') {
      const p=db.project(body.project)
      if(body.enabled===true) projectPath(p.path,parent)
      setWatch(db,p.id,body.enabled===true)
      return {ok:true}
    }
    if(path==='/api/projects') {
      const path=projectPath(text(body.path,240),parent)
      return {project:db.tx(()=>db.addProject(path))}
    }
    if(path==='/api/default') {
      if (body.runner!=='scan' && !available(body.runner)) throw new Error('Runner unavailable.')
      db.tx(()=>{
        const setup=db.list().find(m=>m.status==='decision' && m.runner==='system')
        if(!setup)return db.set('runner',body.runner)
        const {decision}=db.find(setup.id)
        if(!decision.values.includes(body.runner)){
          decision.values.push(body.runner)
          decision.options.push(info()[body.runner]?.name||'Local inspector')
          decision.descriptions.push('Selected in workspace settings.')
          db.update(setup.id,{decision},false)
        }
        db.decide(setup.id,decision.values.indexOf(body.runner),'Selected in settings.')
      })
      return {ok:true}
    }
    if(path==='/api/missions'||path==='/api/context'){
      projectPath(db.project(body.project).path,parent)
      const preview=path==='/api/context'
      const result=enqueue(db,installed,body,text,preview,pool.admissionLimit())
      if(!preview&&body.runner!=='handoff')setImmediate(pool.pump)
      return result
    }
    const match=path.match(/^\/api\/missions\/(\d+)\/(decision|note|read|archive|stop|eval)$/)
    if(!match) throw new Error('Unknown action.')
    const id=Number(match[1])
    const m=db.find(id)
    if(match[2]==='stop' && pool.cancel(id))return {id}
    return db.tx(()=>{
      switch(match[2]) {
        case 'eval': db.review(id,body.verdict,text(body.reason,2000),body.version);break
        case 'decision': db.decide(id,body.choice,text(body.comment||'',2000,true));break
        case 'note': db.log(id,'Operator note',text(body.note,5000));db.update(id,{read:true},false);break
        case 'read': db.update(id,{read:Boolean(body.read)},false);break
        case 'archive':
          if (active(m) || m.status==='decision') throw new Error('Finish this mission before archiving it.')
          db.update(id,{archived:!m.archived,read:true},false)
          db.log(id,m.archived?'Restored to inbox':'Archived')
          break
        case 'stop':
          if (m.status!=='queued') throw new Error('Run already finished.')
          db.update(id,{status:'stopped',summary:'Removed from the queue.'})
          db.log(id,'Cancelled before execution')
      }
      return {id}
    })
  }
  async function route(req,res) {
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    res.setHeader('Referrer-Policy','no-referrer')
    const json=(status,obj)=>{ res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj)) }
    try {
      if(!ready||closing)return json(503,{error:'Salience is starting or stopping.'})
      const host=req.headers.host
      if (host!=='127.0.0.1:'+port && host!=='localhost:'+port) return json(403,{error:'Local access only.'})
      if ((req.headers.origin && req.headers.origin!=='http://'+host) ||
          (req.headers['sec-fetch-site'] && !['none','same-origin'].includes(req.headers['sec-fetch-site']))) return json(403,{error:'Use the local Salience page.'})
      const url=new URL(req.url,origin)
      const path=url.pathname
      if (req.method==='GET') {
        if(path==='/health'){
          res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'})
          return res.end('Salience/2')
        }
        if(staticFiles.has(path)){
          const [name,mime]=staticFiles.get(path)
          const content=readFileSync(join(root,'public',name))
          res.writeHead(200,{'Content-Type':mime==='font/woff2'?mime:mime+'; charset=utf-8'})
          return res.end(content)
        }
        if (path==='/api/memory') {
          const p=db.project(Number(url.searchParams.get('project')))
          return json(200,db.recall(p.id,text(url.searchParams.get('q')||'',500,true),40))
        }
        if (path==='/api/state') {
          if (url.searchParams.get('since')===String(db.revision) && req.headers['x-orbit-token']===token) return json(200,{same:true})
          return json(200,{app:'Salience',release,token,...pool.settings(),automations:rules(db),revision:db.revision,agents:info(),version:installed.codex?.version||null,login:installed.codex?.login||'Unconfirmed',
            runner:available(db.get('runner'))||db.get('runner')==='scan'?db.get('runner'):Object.keys(installed).find(available)||'scan',projects:watches(db),missions:db.list(),events:db.activity()})
        }
        const match=path.match(/^\/api\/missions\/(\d+)(\/export|\/patch)?$/)
        if (match) {
          const id=Number(match[1])
          const m=db.find(id)
          if(match[2]==='/patch'){
            if(!m.hasPatch)throw new Error('No verified patch is available.')
            const patch=db.patch(id)
            if(!patch)throw new Error('Patch unavailable.')
            res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Content-Disposition':'attachment; filename="'+keyOf(id)+'.patch"'})
            return res.end(patch)
          }
          const info={...m,evaluation:db.evaluation(m),events:db.activity(id)}
          if (match[2]==='/export') {
            res.setHeader('Content-Disposition','attachment; filename="'+keyOf(id)+'.json"')
            if (m.hasSnapshot) info.files=db.snapshot(id)
            if (m.previous) info.baseline=db.snapshot(m.previous)
          }
          return json(200,info)
        }
      }
      if(req.method==='POST'){
        if (req.headers['x-orbit-token']!==token || req.headers['content-type']!=='application/json') return json(403,{error:'Refresh Salience before continuing.'})
        let payload=''
        req.setEncoding('utf8')
        for await (const chunk of req) {payload+=chunk; if(payload.length>64000) return json(413,{error:'Message too large.'})}
        if(path==='/api/providers'){
          if(!refreshing)refreshing=detectProviders().then(fresh=>{
            if(closing)return
            Object.assign(installed,fresh)
            db.revision++
            trigger()
          }).finally(()=>{refreshing=null})
          await refreshing
          return json(200,{ok:true})
        }
        if(path==='/api/shutdown') {
          if (db.activeCount()) throw new Error('Stop the active or queued runs first.')
          json(200,{ok:true})
          return stop()
        }
        return json(200,change(path,JSON.parse(payload)))
      }
      return json(404,{error:'Page unavailable.'})
    } catch(e) {
      return json(400,{error:e.code?'Local request failed. Check permissions and retry.':e.message})
    }
  }
  ready=true
  const watchTimer=setInterval(tick,60000)
  setImmediate(tick)
  async function stop(){
    if (closing) return
    closing=true
    clearInterval(watchTimer)
    watchAbort.abort()
    const drained=pool.close()
    server.close()
    server.closeIdleConnections()
    try {await drained} finally {db.close();lock.close()}
  }
  return {origin,stop}
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const app=await serve()
  console.log('Salience listening at '+app.origin)
  for (const sig of ['SIGINT','SIGTERM']) process.once(sig,app.stop)
}
