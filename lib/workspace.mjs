import { Worker } from 'node:worker_threads'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { eligiblePath } from './inventory.mjs'

export function validateChecks(input=[]) {
  if (!Array.isArray(input) || input.length>12) throw new Error('Supply up to 12 file checks.')
  const checks=input.map(item=>{
    const {path,op,value}=item||{}
    if (!eligiblePath(path) || !['exists','contains','excludes'].includes(op)) {
      throw new Error('Use an eligible relative source path with exists, contains or excludes.')
    }
    if (op==='exists') return {path,op}
    if (typeof value!=='string' || !value.trim() || value.length>512) throw new Error('Check text must be 1–512 characters.')
    return {path,op,value}
  })
  // Compare exact literals with the same case-sensitive semantics as the verifier.
  for(const [index,check] of checks.entries()){
    for(const prior of checks.slice(0,index)){
      if(prior.path!==check.path || prior.value!==check.value)continue
      if(prior.op===check.op)throw new Error('Duplicate file check for '+check.path+'.')
      throw new Error('Cannot both require and exclude the same text in '+check.path+'.')
    }
  }
  return checks
}

function direct(path) {
  if (!isAbsolute(path) || /onedrive|^[/\\]{2}/i.test(path) || !lstatSync(path).isDirectory() ||
      relative(resolve(path),realpathSync.native(path))!=='') {
    throw new Error('Use an unlinked local directory.')
  }
  return resolve(path)
}

function directory(path) {
  if (!lstatSync(path,{throwIfNoEntry:false})) mkdirSync(path,{mode:0o700})
  return direct(path)
}

// The marker lives outside the editable tree. A caller cannot substitute an
// arbitrary path for the opaque workspace handle, even during cancellation.
const handles=new WeakMap()
const jobName=/^([1-9]\d*)-[1-9]\d*-[0-9a-f-]{36}$/
async function removeJob(base,name) {
  if (!jobName.test(name) || basename(direct(base))!=='workers') throw new Error('Invalid worker location.')
  const job=direct(join(base,name))
  const marker=join(job,'owner')
  const st=lstatSync(marker,{throwIfNoEntry:false})
  if (dirname(job)!==base || !st?.isFile() || st.nlink!==1 || st.size!==name.length ||
      readFileSync(marker,'utf8')!==name) throw new Error('Workspace ownership could not be verified.')
  await rm(job,{recursive:true,maxRetries:3})
}

export async function cleanupStale(data) {
  const base=join(direct(data),'workers')
  if (!lstatSync(base,{throwIfNoEntry:false})) return
  for (const name of await readdir(direct(base))) {
    const match=jobName.exec(name)
    if (!match) continue
    try { process.kill(Number(match[1]),0) }
    catch (e) {
      if (e.code==='ESRCH') await removeJob(base,name).catch(()=>{}) // Never delete unrecognized folders.
    }
  }
}

function newWorker() {
  return new Worker(new URL('./workspace-worker.mjs',import.meta.url),{
    execArgv:['--experimental-vm-modules','--disable-warning=ExperimentalWarning']
  })
}

function request(worker,message,signal) {
  signal?.throwIfAborted()
  if (worker.threadId<0) throw new Error('Workspace closed.')
  if (worker.listenerCount('message')) throw new Error('Workspace check already in progress.')
  return new Promise((resolve,reject)=>{
    const done=(err,value)=>{
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      worker.off('message',reply).off('error',done).off('exit',exit)
      if (err) reject(err)
      else resolve(value)
    }
    const abort=()=>{worker.terminate();done(signal.reason)}
    const exit=()=>done(new Error('Workspace stopped.'))
    const reply=({error,result})=>done(error?new Error(error):null,result)
    const timer=setTimeout(()=>{worker.terminate();done(new Error('Workspace inspection timed out.'))},60000)
    signal?.addEventListener('abort',abort,{once:true})
    worker.once('message',reply).once('error',done).once('exit',exit)
    worker.postMessage(message)
  })
}

export async function inspectAsync(root,reference,signal) {
  signal?.throwIfAborted()
  const worker=newWorker()
  try {return await request(worker,{action:'scan',root:direct(root),reference},signal)}
  finally {await worker.terminate()}
}

export async function prepare({root,data,id,signal}) {
  signal?.throwIfAborted()
  root=direct(root)
  if (!Number.isSafeInteger(id) || id<1 || !isAbsolute(data) || /onedrive|^[/\\]{2}/i.test(data)) {
    throw new Error('Invalid workspace parameters.')
  }
  const rel=relative(root,data)
  const fromWorkers=relative(join(data,'workers'),root)
  const inside=path=>!isAbsolute(path) && path!=='..' && !path.startsWith('..'+sep)
  if (inside(fromWorkers) || (inside(rel) && !rel.startsWith('.'))) {
    throw new Error('Worker storage must stay outside the source inventory.')
  }
  direct(dirname(data))
  const base=directory(join(directory(data),'workers'))
  const name=process.pid+'-'+id+'-'+randomUUID()
  const job=join(base,name)
  mkdirSync(job,{mode:0o700})
  writeFileSync(join(job,'owner'),name,{flag:'wx',mode:0o600})
  const cwd=join(job,'tree')
  let worker
  try {
    mkdirSync(cwd,{mode:0o700})
    worker=newWorker()
    const result=await request(worker,{action:'copy',root,cwd},signal)
    const workspace=Object.freeze({cwd,...result})
    handles.set(workspace,{worker,base,name})
    return workspace
  } catch(error) {
    await worker?.terminate()
    await removeJob(base,name)
    throw error
  }
}

export async function verify(workspace,{checks,draft=false,integrity=false,signal}={}) {
  const handle=handles.get(workspace)
  if (!handle) throw new Error('Workspace closed.')
  direct(workspace.cwd)
  return request(handle.worker,{action:'verify',checks:validateChecks(checks),draft,integrity},signal)
}

export async function dispose(workspace) {
  const handle=handles.get(workspace)
  if (!handle) return
  handles.delete(workspace)
  await handle.worker.terminate()
  await removeJob(handle.base,handle.name)
}
