import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { constants, lstatSync, readdirSync, realpathSync, readFileSync } from 'node:fs'
import { basename, join, resolve, relative, sep } from 'node:path'

const excluded = new Set(('.git .svn .hg .orbit .venv venv node_modules vendor target build dist out coverage ' +
  '.next .cache .turbo .gradle .idea .vscode __pycache__ .mypy_cache .pytest_cache ' +
  'data datasets recordings runtime-data secrets credentials keys archive artifacts logs').split(' '))
const source = /\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|c|h|hh|hpp|cpp|cc|cs|rb|php|swift|zig|css|scss|html|vue|svelte|sql|md|mdx|toml|json|yml|yaml|sh|ps1|cmd|bat|proto)$/i
const sensitive = /(?:^|[._-])(secrets?|auth|credentials?|(?:access|refresh|api)?tokens?|passwords?|private|(?:api|private)?keys?|id_rsa|id_ed25519|settings\.local|accounts?|wallets?|\.?env|operators?)(?:[._-]|$)/i
const MAX_BYTES = 64 * 1024 * 1024, MAX_ENTRIES = 15000, MAX_FILE = 1024 * 1024

// Keep machine-specific project exclusions out of the source tree.
function blocked(name) {
  const file=new URL('../.salienceignore',import.meta.url)
  const stat=lstatSync(file,{throwIfNoEntry:false})
  if (!stat) return false
  if (!stat.isFile() || stat.nlink!==1 || stat.size>65536) throw new Error('Invalid .salienceignore file.')
  return readFileSync(file,'utf8').split(/\r?\n/).some(line=>line.trim().toLowerCase()===name.toLowerCase())
}

export function projectPath(input, parent) {
  if (typeof input !== 'string' || input.length > 240 || !input.trim() ||
      /onedrive|[<>?"*|\x00-\x1f]|\.\.|[ .]$/i.test(input) || input.slice(2).includes(':')) {
    throw new Error('Choose a direct local project folder.')
  }
  const candidate = resolve(parent, input)
  const name = relative(parent, candidate)
  if (!name || name.includes(sep) || name.startsWith('.') || /[:\\/]/.test(name) || blocked(name)) {
    throw new Error('Select a direct project folder in ' + parent + '.')
  }
  for (const p of [parent, candidate]) {
    const stat = lstatSync(p, { throwIfNoEntry: false })
    if (!stat?.isDirectory() || stat.isSymbolicLink() || realpathSync.native(p).toLowerCase() !== p.toLowerCase()) {
      throw new Error('Folder unavailable. Linked folders are unsupported.')
    }
  }
  return candidate
}

function permitted(name) {
  return name && !name.startsWith('.') && !sensitive.test(name) && !excluded.has(name.toLowerCase()) &&
    !/onedrive|[<>:"|?*\\/\x00-\x1f]|[. ]$|^(?:CON|NUL|AUX|PRN|COM\d|LPT\d)(?:\.|$)/i.test(name)
}

export function eligiblePath(path) {
  return typeof path==='string' && path.length<=240 && path.split('/').every(permitted) && source.test(path)
}

// Inventory and workspaces share the same traversal. A worker starts with
// eligible files only, so an excluded entry appearing later invalidates it.
function sources(root,strict) {
  const snapshot={files:Object.create(null),bytes:0,skipped:0}
  let count=0
  function skip() {
    if (strict) throw new Error('The workspace contains an unsupported, linked, oversized or protected entry.')
    snapshot.skipped++
  }
  function* visit(directory,depth) {
    if (depth>24) throw new Error('Scan stopped at the directory depth limit.')
    const items=readdirSync(directory,{withFileTypes:true})
    if ((count+=items.length)>MAX_ENTRIES) throw new Error('Scan stopped at the entry limit.')
    for (const entry of items.sort((a,b)=>a.name.localeCompare(b.name))) {
      const name=entry.name
      if (!permitted(name) || entry.isSymbolicLink() || (!entry.isDirectory() && !source.test(name))) {skip();continue}
      const path=join(directory,name)
      const st=lstatSync(path)
      if (st.isDirectory()) {yield* visit(path,depth+1);continue}
      if (!st.isFile() || !source.test(name) || st.size>MAX_FILE || st.nlink!==1) {skip();continue}
      if ((snapshot.bytes+=st.size)>MAX_BYTES) throw new Error('Scan stopped at the byte limit.')
      const key=relative(root,path).split(sep).join('/')
      snapshot.files[key]=null // Reserve a deterministic order before asynchronous reads.
      yield {path,key,size:st.size,dev:st.dev,ino:st.ino}
    }
  }
  if (/onedrive/i.test(root) || !lstatSync(root).isDirectory()) throw new Error('Project folder changed.')
  return {snapshot,entries:visit(root,0)}
}

function record(snapshot,{key,size},buf) {
  if (buf.length!==size) throw new Error('A file changed size during inspection. Try again.')
  snapshot.files[key]=createHash('sha256').update(buf).digest('hex')
}

function finish(snapshot,strict) {
  if (!strict && !Object.keys(snapshot.files).length) throw new Error('No eligible source files found. No baseline created.')
  return snapshot
}

// The copy may still be changing during checkpoints. Verify the opened file
// against the directory entry and never read beyond its bounded length + 1.
async function readEntry({path,size,dev,ino}) {
  const handle=await open(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const st=await handle.stat()
    if (!st.isFile() || st.nlink!==1 || st.dev!==dev || st.ino!==ino || st.size!==size) {
      throw new Error('A file changed during inspection. Try again.')
    }
    const buf=Buffer.allocUnsafe(size+1)
    const {bytesRead}=await handle.read(buf)
    return buf.subarray(0,bytesRead)
  } finally {await handle.close()}
}

// Consumers share a single traversal and never queue the whole tree at once.
// Wait for all in-flight writes before returning an error to the cleanup path.
export async function readSources(root,{strict=false,onFile}={}) {
  const {snapshot,entries}=sources(root,strict)
  async function consume() {
    for (const entry of entries) {
      const buf=await readEntry(entry)
      record(snapshot,entry,buf)
      if (onFile) await onFile(entry.key,buf)
    }
  }
  const results=await Promise.allSettled(Array.from({length:8},consume))
  const error=results.find(r=>r.status==='rejected')
  if (error) throw error.reason
  return finish(snapshot,strict)
}

export function inspect(root,reference) {
  const {snapshot,entries}=sources(root,false)
  for (const entry of entries) record(snapshot,entry,readFileSync(entry.path))
  return summarize(root,reference,finish(snapshot,false))
}

export function summarize(root,reference,{files,bytes,skipped}) {
  const names = Object.keys(files)
  const evidence = []
  let summary = names.length.toLocaleString('en-US') + ' eligible files scanned in ' + basename(root) + '.'
  const old = reference?.files
  if (old) {
    const added = names.filter(k => !Object.hasOwn(old,k))
    const changed = names.filter(k => Object.hasOwn(old,k) && files[k] !== old[k])
    const removed = Object.keys(old).filter(k => !Object.hasOwn(files,k))
    const changes = added.length + changed.length + removed.length
    summary = changes ? added.length + ' added, ' + changed.length + ' modified and ' + removed.length + ' removed since the accepted baseline.' : 'No changes across ' + names.length + ' eligible files since the accepted baseline.'
    evidence.push({ label:'Compared with', text:'Mission ' + reference.id + ' · ' + Object.keys(old).length + ' files' })
    for (const [label, list] of [['Modified', changed], ['Added', added], ['Removed', removed]]) {
      if (list.length) evidence.push({ label:label+' · '+list.length, text:list.slice(0,100).join('\n')+(list.length>100?'\n… see exported manifest':'') })
    }
  } else {
    summary += ' There is no accepted baseline yet.'
    if (names.length) evidence.push({label:'Included paths',text:names.slice(0,80).join('\n')+(names.length>80?'\n… export this mission for the full list':'')})
  }
  evidence.push({label:'Scan scope', text:root+'\n'+names.length+' files · '+bytes.toLocaleString('en-US')+' bytes · '+skipped+' skipped entries'})
  evidence.push({label:'Exclusions', text:'Source and documentation only. Hidden files, links, dependencies, generated directories, known data and credential paths, and files above 1 MiB are excluded. This is a content comparison, not a check of runtime behavior.'})
  const changed = !old || names.length !== Object.keys(old).length || names.some(k => files[k] !== old[k])
  return {files, summary, changed, evidence}
}
