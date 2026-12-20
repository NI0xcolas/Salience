import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, realpathSync, readFileSync } from 'node:fs'
import { basename, join, resolve, relative, sep } from 'node:path'

const excluded = new Set(('.git .svn .hg .orbit .venv venv node_modules vendor target build dist out coverage ' +
  '.next .cache .turbo .gradle .idea .vscode __pycache__ .mypy_cache .pytest_cache ' +
  'data datasets recordings runtime-data secrets credentials keys archive artifacts logs').split(' '))
const source = /\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|c|h|hh|hpp|cpp|cc|cs|rb|php|swift|zig|css|scss|html|vue|svelte|sql|md|mdx|toml|json|yml|yaml|sh|ps1|cmd|bat|proto)$/i
const sensitive = /(?:^|[._-])(secrets?|auth|credentials?|tokens?|passwords?|private|keys?|settings\.local|accounts?|wallets?|\.?env|operators?)(?:[._-]|$)/i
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

export function inspect(root, reference) {
  const files = Object.create(null)
  let entries = 0, skipped = 0, bytes = 0, failures = 0, limited = false
  function visit(directory, depth) {
    if (depth > 24) { limited = true; return }
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
      if (limited || ++entries > MAX_ENTRIES) { limited = true; return }
      const name = entry.name
      if (/onedrive/i.test(name) || entry.isSymbolicLink() || excluded.has(name.toLowerCase()) ||
          name.startsWith('.') || sensitive.test(name)) { skipped++; continue }
      const path = join(directory, name)
      try {
        if (entry.isDirectory()) { visit(path, depth + 1); continue }
        if (!entry.isFile() || !source.test(name)) { skipped++; continue }
        const st = lstatSync(path)
        if (!st.isFile() || st.size > MAX_FILE || st.nlink > 1) { skipped++; continue }
        if (bytes + st.size > MAX_BYTES) { limited = true; return }
        const buf = readFileSync(path)
        bytes += buf.length
        files[relative(root, path).split(sep).join('/')] = createHash('sha256').update(buf).digest('hex')
      } catch {
        failures++
      }
    }
  }
  const stat = lstatSync(root)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Project folder changed.')
  visit(root, 0)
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
  if (limited || failures || !names.length) {
    throw new Error(limited ? 'Scan stopped at the file, depth or byte limit. The baseline is unchanged.' :
      failures ? failures+' entries could not be read. The baseline is unchanged.' : 'No eligible source files found. No baseline created.')
  }
  return {files, summary, changed, evidence}
}
