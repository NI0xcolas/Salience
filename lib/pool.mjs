import { spawn } from 'node:child_process'
import { availableParallelism, totalmem } from 'node:os'
import { projectPath } from './inventory.mjs'
import { prepare, verify, dispose, inspectAsync, validateChecks } from './workspace.mjs'
import { briefFor } from './reports.mjs'
import { isProvider, providerOf, canSchedule, freshLogin } from './providers.mjs'
import { scheduled } from './automations.mjs'
import { keyOf } from './store.mjs'

// Only verified, server-generated patches with the same source fingerprint can
// enter a new draft. Git never receives the path to the original checkout.
function restore(cwd,patch,signal) {
  return new Promise((resolve,reject)=>{
    const child=spawn('git',['-c','core.autocrlf=false','apply','--no-index','--whitespace=nowarn','-'],{
      cwd,signal,timeout:15000,windowsHide:true,stdio:['pipe','ignore','ignore'],
      env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,GIT_CONFIG_NOSYSTEM:'1',
        GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CEILING_DIRECTORIES:cwd}
    })
    child.stdin.on('error',()=>{})
    child.on('error',()=>reject(new Error('Draft restoration requires Git on PATH.')))
    child.on('close',code=>code===0?resolve():reject(new Error('The saved patch could not be restored. Start a fresh draft.')))
    child.stdin.end(patch)
  })
}

// Measure the worker slot from dispatch through verification. Queue time,
// later decisions and cleanup must not change the recorded duration.
function timing(job) {
  return {finished:Date.now(),elapsedMs:Math.round(performance.now()-job.startTime)}
}

export function validateWorkerLimit(value) {
  if(value!=='auto' && (!Number.isSafeInteger(value)||value<1))
    throw new Error('Choose Auto or enter a positive whole number of workers.')
}

export function createPool({db,parent,data,runtime,providers={codex:runtime},execute,capacity='auto',onFinish,checkpointMs=60000}) {
  const jobs=new Map()
  let closed=false,paused=false
  // Estimate once at startup. Leave half the available CPU parallelism free
  // and budget 2 GiB of total memory per worker, with a minimum of one.
  const autoWorkers=Math.max(1,Math.min(Math.floor(availableParallelism()/2),Math.floor(totalmem()/(2*1024**3))))
  function settings(){
    const value=db.get('workers')??capacity
    const auto=value==='auto'
    const workers=auto?autoWorkers:Number(value)
    validateWorkerLimit(workers)
    return {workers,workerMode:auto?'auto':'custom',autoWorkers}
  }
  const limit=()=>settings().workers
  // Keep room for eight queued jobs as at the old four-worker maximum.
  // This is an admission count, never an allocation.
  const admissionLimit=()=>Math.min(Number.MAX_SAFE_INTEGER,Math.max(12,limit()+8))
  const live=job=>!closed && jobs.get(job.id)===job
  const save=(job,fn)=>{if(live(job))db.tx(fn)}

  function report(job,m,workspace,previous,memories) {
    const draft=m.runner==='draft'
    return new Promise((resolve,reject)=>{
      const provider=providerOf(m)
      const cancel=execute({provider,runtime:providers[provider],cwd:workspace.cwd,draft,input:briefFor(m,previous,memories),
        onEvent(title,detail,checkpoint) {
          if(job.abort.signal.aborted)return
          save(job,()=>{
            db.log(m.id,title,detail)
            if(checkpoint)db.update(m.id,{checkpoint},false)
          })
        },
        onDone:resolve
      })
      job.cancel=()=>{try{cancel?.()}catch(error){reject(error)}}
    })
  }

  function notice(id,title,detail) {
    try {db.tx(()=>db.log(id,title,detail))}
    catch {console.error('Could not log',title,'for',keyOf(id))}
  }

  // A malformed intermediate edit keeps the last safe patch. A verified undo
  // clears it so a later restore cannot resurrect intentionally removed work.
  async function checkpoint(job,workspace,signal) {
    const {id}=job
    try {
      const {patch,changeCount}=await verify(workspace,{draft:true,checks:[],signal})
      if(!patch && changeCount!==0)throw new Error('Invalid draft')
      job.warned=false
      if((db.patch(id)||'')===patch)return
      db.tx(()=>{
        db.savePatch(id,patch)
        db.update(id,{hasPatch:Boolean(patch)},false)
        if(patch)db.log(id,'Draft checkpoint saved','Edits saved for recovery. Acceptance checks are pending.')
        else db.log(id,'Draft checkpoint cleared','The worker reverted all changes.')
      })
    } catch {
      if(signal===job.abort.signal && signal.aborted)return
      if(!job.warned)notice(id,'Draft checkpoint unavailable','The latest edits could not be verified or saved. Any earlier checkpoint is unchanged.')
      job.warned=true
    }
  }

  async function run(job,m) {
    const {signal}=job.abort
    const id=m.id, root=projectPath(db.project(m.project).path,parent)
    const provider=providerOf(m)
    if(m.provider!=null && m.provider!==provider)throw new Error('The assigned provider does not match the runner.')
    if(m.runner==='scan'){
      const ref=db.reference(m.project)
      const result=await inspectAsync(root,ref,signal)
      signal.throwIfAborted()
      save(job,()=>db.inventory(id,ref,result,timing(job)))
      return
    }
    const draft=m.runner==='draft'
    const agent=providers[provider]
    if(m.runner!=='check' && (!isProvider(provider)||!agent||(draft&&m.automation)))throw new Error('Runner unavailable.')
    // Stored schedules can predate the current validation rules.
    validateChecks(m.checks)
    const workspace=await prepare({root,data,id,signal})
    job.workspace=workspace
    let timer,saving,verified=false
    try {
      signal.throwIfAborted()
      const previous=m.parent?db.find(m.parent):null
      if(m.restore){
        if(!draft || !previous?.hasPatch || previous.fingerprint!==workspace.fingerprint)
          throw new Error('Source changed since the previous draft. Continue without reusing its patch.')
        await restore(workspace.cwd,db.patch(previous.id),signal)
      }
      // The first worker to finish copying pins the comparison snapshot.
      // Check and record synchronously so a queued peer never reviews newer source.
      if(m.peer||m.independent){
        const other=db.find(m.peer||m.independent)
        if((other.fingerprint||m.independent)&&other.fingerprint!==workspace.fingerprint)
          throw new Error('The source changed between reviews. Start a new comparison.')
      }
      const memories=m.shared?.context||[]
      const sources=memories.map(({id,title,kind,verdict})=>({id,title,kind,verdict}))
      save(job,()=>{
        db.update(id,{fingerprint:workspace.fingerprint,sources},false)
        db.log(id,'Workspace ready',workspace.count+(workspace.count===1?' source file copied.':' source files copied.')+(m.restore?' Prior draft restored.':''))
        if(sources.length)db.log(id,'Project memory used',sources.map(s=>s.title).join('\n'))
      })
      signal.throwIfAborted()
      if(provider&&(m.automation||m.login)){
        if(!canSchedule(provider,agent)||m.login!==agent.login||(m.model&&m.model!==agent.model)||
           await freshLogin(provider,agent,signal)!==m.login)
          throw new Error('Provider login changed or could not be verified. Refresh the sign-in status before resuming.')
        signal.throwIfAborted()
        if(m.automation&&!scheduled(m,db))return {status:'stopped',summary:'Automation changed before the review started.'}
      }
      // At most one in-flight snapshot per worker. The verifier never trusts
      // the model to decide what is safe to save or how to grade itself.
      if(draft)timer=setInterval(()=>{
        if(saving||!live(job)||signal.aborted)return
        saving=checkpoint(job,workspace,signal).finally(()=>{saving=null})
      },checkpointMs)
      const result=m.runner==='check'?{status:'complete',evidence:[],summary:''}:
        await report(job,m,workspace,previous,memories)
      clearInterval(timer)
      await saving
      signal.throwIfAborted()
      if(result.status==='stopped'||result.status==='failed')return result
      save(job,()=>db.log(id,'Independent verification started'))
      const {checks,patch}=await verify(workspace,{draft,checks:m.checks||[],integrity:m.runner==='check',signal})
      signal.throwIfAborted()
      if(!checks.length)throw new Error('Verifier returned no checks.')
      verified=true
      const failed=checks.filter(c=>c.state!=='pass')
      if(m.runner==='check'){
        result.summary=failed.length?'Review '+failed.length+' of '+checks.length+' checks in Eval.':
          'All checks passed across '+workspace.count+' eligible '+(workspace.count===1?'file.':'files.')
        result.evidence=checks.map(c=>({label:c.label,text:c.detail}))
      }
      return {...result,verification:checks,patch:draft&&!failed.length?patch:'',hasPatch:Boolean(draft&&patch&&!failed.length)}
    } finally {
      clearInterval(timer)
      await saving
      if(!verified && job.cancel){
        const signal=AbortSignal.timeout(5000)
        if(draft)await checkpoint(job,workspace,signal)
        else {
          // A failed or cancelled provider can still leave edits behind.
          // Check isolation only, never credit an unfinished assignment.
          try {job.isolation=(await verify(workspace,{signal})).checks}
          catch {job.isolation=[{label:'Source isolation',state:'review',detail:'Could not verify the copy after the run stopped.'}]}
        }
      }
    }
  }

  function finish(job,result) {
    if(!live(job))return
    const {id}=job
    if(job.abort.signal.aborted)result={status:'stopped',summary:'Stopped by operator.'}
    if(result){
      const {patch,...fields}={...result,...timing(job)}
      if(job.isolation)fields.verification=job.isolation
      const commit=()=>db.tx(()=>{
        if(patch!==undefined)db.savePatch(id,patch)
        db.update(id,fields)
        if(fields.verification)db.log(id,'Verification finished',
          fields.verification.filter(c=>c.state==='pass').length+' of '+fields.verification.length+' checks passed.')
        db.log(id,({decision:'Decision requested',complete:'Report ready',stopped:'Run stopped',failed:'Run failed'})[fields.status],
          fields.decision?.question||fields.summary.slice(0,230))
      })
      // Retry only the local transaction, never the model call.
      try {commit()} catch {commit()}
    }
    try {onFinish(db.find(id))} catch(error){console.error('Could not process run completion:',error.message)}
  }
  function storageError(error) {
    paused=true
    console.error('Worker queue paused. Check local storage and restart Salience.',error.message)
  }
  async function processJob(job,m){
    let result
    try {result=await run(job,m)}
    catch(error){result={status:'failed',summary:error.message||'Worker failed.'}}
    // Store the result before attempting to remove the copy. File locks or a
    // broken ownership marker must never discard a completed report.
    job.finished=true
    try {finish(job,result)} catch(error){storageError(error)}
    if(job.workspace){
      try {await dispose(job.workspace)}
      catch {notice(job.id,'Workspace cleanup incomplete','A private worker directory could not be removed.')}
    }
    jobs.delete(job.id)
    setImmediate(pump)
  }
  function pump() {
    try {startQueued()} catch(error){storageError(error)}
  }
  function startQueued() {
    while(!closed && !paused && jobs.size<limit()){
      const next=db.nextQueued()
      if(!next)return
      const id=next.id,job={id,abort:new AbortController()}
      const m=db.tx(()=>{
        db.log(id,'Run started',keyOf(id)+' · '+next.runner)
        return db.update(id,{status:'running',started:Date.now()})
      })
      job.startTime=performance.now()
      jobs.set(id,job)
      job.promise=processJob(job,m)
    }
  }
  function cancel(id){
    const job=jobs.get(id)
    if(!job||job.finished)return false
    job.abort.abort()
    job.cancel?.()
    return true
  }
  function close(){
    closed=true
    for(const id of jobs.keys())cancel(id)
    return Promise.allSettled([...jobs.values()].map(j=>j.promise))
  }
  return {pump,cancel,close,limit,settings,admissionLimit}
}
