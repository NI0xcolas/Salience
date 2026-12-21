import { parentPort } from 'node:worker_threads'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { isUtf8 } from 'node:buffer'
import { compileFunction, SourceTextModule } from 'node:vm'
import { readSources, summarize } from './inventory.mjs'

const before=new Map()
let cwd, original
async function copySource({root,cwd:target}) {
  cwd=target
  const dirs=new Set([cwd])
  const {files}=await readSources(root,{async onFile(name,buf){
    const path=join(cwd,name),dir=dirname(path)
    if (!dirs.has(dir)) {
      mkdirSync(dir,{recursive:true})
      dirs.add(dir)
    }
    await writeFile(path,buf,{flag:'wx',mode:0o600})
    before.set(name,buf)
  }})
  original=files
  const digest=createHash('sha256')
  for(const key of Object.keys(files).sort()) digest.update(key+'\0'+files[key])
  return {fingerprint:digest.digest('hex'),count:before.size}
}

function text(buf) {
  if (!isUtf8(buf) || buf.includes(0)) throw new Error('Expected UTF-8 source text.')
  return buf.toString('utf8')
}

// No module is linked, imported or evaluated. Parse ambiguous .js files as
// either CommonJS or ESM when no nearest package type was declared.
function parse(name,files,types) {
  const code=text(files.get(name)).replace(/^\uFEFF/,'')
  if (/\.json$/i.test(name)) return JSON.parse(code)
  let type=/\.mjs$/i.test(name)?'module':/\.cjs$/i.test(name)?'commonjs':null
  if (!type) {
    for (let dir=posix.dirname(name);;dir=posix.dirname(dir)) {
      const pkg=files.get(posix.join(dir,'package.json'))
      if (pkg) {
        if (!types.has(dir)) {
          try {types.set(dir,JSON.parse(text(pkg).replace(/^\uFEFF/,'')).type)}
          catch {types.set(dir,false)}
        }
        type=types.get(dir)
        if (type===false) throw new Error('Invalid package metadata.')
        break
      }
      if (dir==='.') break
    }
  }
  if (type!=='commonjs') {
    try {new SourceTextModule(code);return}
    catch (e) {if(type==='module')throw e}
  }
  compileFunction(code.replace(/^#![^\n]*/,''),['exports','require','module','__filename','__dirname'])
}

function syntax(files,paths) {
  const names=paths.filter(k=>files.has(k) && /\.(?:[cm]?js|json)$/i.test(k))
  const errors=[],types=new Map()
  for (const name of names) {
    try {parse(name,files,types)}
    catch {errors.push(name)}
  }
  if (!names.length) return null
  return {label:'JS and JSON syntax',state:errors.length?'fail':'pass',detail:errors.length?
    errors.length+(errors.length===1?' parse failure. ':' parse failures. ')+errors.slice(0,5).join(', '):
    names.length+(names.length===1?' file':' files')+' parsed. No project code was executed.'}
}

function assertion({path,op,value},files) {
  const present=files.has(path)
  const ok=present && (op==='exists' || text(files.get(path)).includes(value)===(op==='contains'))
  return {label:path,state:ok?'pass':'fail',detail:!present?'The source file is missing.':
    op==='exists'?'File present.':(ok?'Matched':'Did not match')+' the '+op+' check for '+JSON.stringify(value)+'.'}
}

// One line-oriented hunk per changed file keeps diff work linear and bounded.
// Preserve Windows line endings, empty files and missing final newlines.
function patchFor(name,oldBuf,newBuf) {
  const a='a/'+name,b='b/'+name
  const quote=s=>s.includes(' ')?'"'+s+'"':s
  let header='diff --git '+quote(a)+' '+quote(b)+'\n'
  if (!oldBuf) header+='new file mode 100644\n'
  if (!newBuf) header+='deleted file mode 100644\n'
  const old=oldBuf?text(oldBuf).match(/[^\n]*\n|[^\n]+$/g)||[]:[]
  const next=newBuf?text(newBuf).match(/[^\n]*\n|[^\n]+$/g)||[]:[]
  if (!old.length && !next.length) return header
  header+='--- '+(oldBuf?quote(a):'/dev/null')+'\n+++ '+(newBuf?quote(b):'/dev/null')+'\n'
  const min=Math.min(old.length,next.length)
  let lead=0,tail=0
  while(lead<min && old[lead]===next[lead])lead++
  while(tail<min-lead && old.at(-1-tail)===next.at(-1-tail))tail++
  const start=Math.max(0,lead-3), end=Math.max(0,tail-3)
  const span=arr=>(arr.length?start+1:0)+','+(arr.length-start-end)
  const lines=(arr,prefix)=>arr.map(line=>prefix+line+(line.endsWith('\n')?'':'\n\\ No newline at end of file\n')).join('')
  return header+'@@ -'+span(old)+' +'+span(next)+' @@\n'+
    lines(old.slice(start,lead),' ')+lines(old.slice(lead,old.length-tail),'-')+
    lines(next.slice(lead,next.length-tail),'+')+lines(old.slice(old.length-tail,old.length-end),' ')
}

async function verify({checks,draft,integrity}) {
  const after=new Map()
  const {files}=await readSources(cwd,{strict:true,onFile:(name,buf)=>after.set(name,buf)})
  const changes=[...new Set([...Object.keys(original),...Object.keys(files)])].filter(k=>original[k]!==files[k])
  // Do not grade acceptance criteria against a copy a reviewer has altered.
  if (!draft && changes.length) {
    const count=changes.length+(changes.length===1?' file differs':' files differ')
    const detail=count+' from the read-only snapshot. '+changes.slice(0,5).join(', ')+(changes.length>5?' …':'')
    return {checks:[{label:'Source isolation',state:'fail',detail}],patch:'',changeCount:changes.length}
  }
  const ok=!draft||changes.length>0
  const results=[{label:draft?'Draft changes':'Source isolation',state:ok?'pass':'fail',detail:draft?
    changes.length+(changes.length===1?' file':' files')+' changed in the private copy.':'The copy matches the source snapshot.'}]
  if (changes.length>100) throw new Error('The draft exceeds 100 changed files.')
  const parsed=syntax(after,integrity?Object.keys(files):changes)
  if (parsed) results.push(parsed)
  else if (integrity && !checks.length) results.push({label:'JS and JSON syntax',state:'review',detail:'No JS or JSON sources. Add explicit file checks.'})
  for (const check of checks) results.push(assertion(check,after))
  let patch=''
  if (draft && !results.some(r=>r.state==='fail')) {
    let size=0
    for (const name of changes) {
      const chunk=patchFor(name,before.get(name),after.get(name))
      if ((size+=Buffer.byteLength(chunk))>512*1024) throw new Error('The draft exceeds the 512 KiB patch limit.')
      patch+=chunk
    }
  }
  return {checks:results,patch,changeCount:changes.length}
}

parentPort.on('message',async msg=>{
  try {
    const result=msg.action==='scan'?summarize(msg.root,msg.reference,await readSources(msg.root)):
      msg.action==='copy'?await copySource(msg):await verify(msg)
    parentPort.postMessage({result})
  } catch(e) {
    const reason=e.code?'A file was inaccessible. Check local permissions and retry.':e.message
    if (msg.action==='verify') parentPort.postMessage({result:{checks:[{label:'Workspace integrity',state:'fail',detail:reason}],patch:''}})
    else parentPort.postMessage({error:reason})
  }
})
