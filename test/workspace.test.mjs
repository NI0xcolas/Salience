import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { inspect } from '../lib/inventory.mjs'
import { cleanupStale, dispose, inspectAsync, prepare, validateChecks, verify } from '../lib/workspace.mjs'

function fixture(t) {
  const base=process.env.SALIENCE_TEST_SCRATCH || process.env.ORBIT_TEST_SCRATCH
  assert.ok(base && isAbsolute(base) && !/onedrive/i.test(base),'Set SALIENCE_TEST_SCRATCH to an absolute local path.')
  const dir=mkdtempSync(join(base,'salience-test-'))
  const root=join(dir,'Fixture'),data=join(dir,'state')
  mkdirSync(root)
  writeFileSync(join(root,'first.js'),'let a = 1\n')
  const open=async (id=1)=>{
    const w=await prepare({root,data,id})
    t.after(()=>dispose(w))
    return w
  }
  return {root,data,open}
}

test('parallel jobs get exclusive copies, shared source fingerprints and protected paths excluded',async t=>{
  const {root,data,open}=fixture(t)
  mkdirSync(join(root,'data'))
  writeFileSync(join(root,'data','archive.json'),'excluded')
  writeFileSync(join(root,'secrets.json'),'excluded')
  const [a,b]=await Promise.all([open(),open()])
  assert.notEqual(a.cwd,b.cwd)
  assert.equal(a.fingerprint,b.fingerprint)
  assert.equal(a.count,1)
  assert.deepEqual(readdirSync(a.cwd),['first.js'])
  writeFileSync(join(a.cwd,'first.js'),'changed\n')
  assert.equal(readFileSync(join(b.cwd,'first.js'),'utf8'),'let a = 1\n')
  assert.equal(readFileSync(join(root,'first.js'),'utf8'),'let a = 1\n')
  assert.equal((await verify(a)).checks[0].state,'fail')
  assert.equal((await verify(b)).checks[0].state,'pass')
  await cleanupStale(data)
  await dispose(a)
  assert(!existsSync(a.cwd))
  assert(existsSync(b.cwd))
  await assert.rejects(verify(a),/closed/)
  writeFileSync(join(root,'first.js'),'new source')
  assert.notEqual((await open()).fingerprint,b.fingerprint)
})

test('concurrent file reads preserve the same source order, results and fingerprint',async t=>{
  const {root,open}=fixture(t)
  mkdirSync(join(root,'source'))
  for(let i=0;i<24;i++) writeFileSync(join(root,'source',i+'.js'),'//'+'.'.repeat(i*1000))
  writeFileSync(join(root,'source','empty.md'),'')
  const expected=inspect(root)
  const [actual,a,b]=await Promise.all([inspectAsync(root),open(),open()])
  assert.deepEqual(actual,structuredClone(expected))
  assert.equal(a.count,26)
  assert.equal(a.fingerprint,b.fingerprint)
  for(const w of [a,b]) for(let i=0;i<20;i++) writeFileSync(join(w.cwd,'source',i+'.js'),'// Edited '+i)
  const results=await Promise.all([a,b].map(w=>verify(w,{draft:true})))
  assert.ok(results[0].patch)
  assert.equal(results[0].changeCount,20)
  assert.deepEqual(results[0],results[1])
})

test('assertions use the copied files only and reject invalid or protected inputs',async t=>{
  const {open}=fixture(t)
  for(const path of ['','/root.js','a\\b.js','../../x.js','a//x.js','x.cmd:stream.js','aux.js',
    '.git/config.js','data/archive.json','secrets.json','token.js','../file.js','bad\nname.js','image.png']) {
    assert.throws(()=>validateChecks([{path,op:'exists'}]),/relative/)
  }
  for(const input of [null,{},[null],[{path:'x.js',op:'contains',value:' '}],Array(13).fill({})]) {
    assert.throws(()=>validateChecks(input))
  }
  const w=await open()
  const checks=[
    {path:'first.js',op:'exists'},
    {path:'first.js',op:'contains',value:'let a = 1'},
    {path:'first.js',op:'excludes',value:'let b'},
    {path:'missing.js',op:'excludes',value:'irrelevant'}
  ]
  const result=await verify(w,{checks})
  assert.deepEqual(result.checks.slice(-4).map(c=>c.state),['pass','pass','pass','fail'])
})

test('integrity parses module, script and JSON without executing project code',async t=>{
  const {root,open}=fixture(t)
  writeFileSync(join(root,'main.mjs'),'throw Error("must never run")\nexport const start = 1\n')
  writeFileSync(join(root,'app.cjs'),'module.exports=true\n')
  writeFileSync(join(root,'package.json'),'{"type":"module"}')
  const w=await open()
  assert.deepEqual((await verify(w,{integrity:true})).checks.map(c=>c.state),['pass','pass'])
  writeFileSync(join(w.cwd,'first.js'),'let = ;')
  writeFileSync(join(w.cwd,'main.mjs'),'export *')
  writeFileSync(join(w.cwd,'app.cjs'),'function {')
  writeFileSync(join(w.cwd,'broken.json'),'{broken')
  const result=await verify(w,{draft:true})
  assert.equal(result.checks.at(-1).state,'fail')
  assert.match(result.checks.at(-1).detail,/4 parse failures/)
  assert.equal(result.patch,'')
})

test('portable draft preserves context, CRLF, missing newline, new and deleted files',async t=>{
  const {root,open}=fixture(t)
  writeFileSync(join(root,'remove.md'),'gone')
  writeFileSync(join(root,'one file.md'),'header\r\nbefore\r\nend')
  const [w,replay]=await Promise.all([open(2),open(3)])
  const unchanged=await verify(w,{draft:true})
  assert.equal(unchanged.checks[0].state,'fail')
  assert.equal(unchanged.changeCount,0)
  unlinkSync(join(w.cwd,'remove.md'))
  mkdirSync(join(w.cwd,'lib'))
  writeFileSync(join(w.cwd,'lib','added.mjs'),'export default 1')
  writeFileSync(join(w.cwd,'empty.md'),'')
  writeFileSync(join(w.cwd,'one file.md'),'header\r\nafter\r\nend')
  writeFileSync(join(w.cwd,'first.js'),'let a = 2\n')
  const checks=[{path:'lib/added.mjs',op:'exists'}]
  const {checks:results,patch}=await verify(w,{draft:true,checks})
  assert(results.every(c=>c.state==='pass'))
  assert.match(patch,/diff --git a\/first.js b\/first.js/)
  assert.equal(patch,(await verify(w,{draft:true,checks})).patch)
  const git=spawnSync('git',['-c','core.autocrlf=false','apply','--no-index','--whitespace=nowarn','-'],{
    cwd:replay.cwd,input:patch,encoding:'utf8',windowsHide:true,timeout:10000
  })
  if (git.error?.code==='ENOENT') return t.skip('Git required for replay.')
  assert.equal(git.status,0,git.stderr)
  assert.equal((await verify(replay,{draft:true,checks})).patch,patch)
  assert.equal(readFileSync(join(root,'remove.md'),'utf8'),'gone')
})

test('draft fails closed on rejected assertions, unsafe files, links and patch limits',async t=>{
  const {root,open}=fixture(t)
  const w=await open()
  const rejected=async checks=>{
    const result=await verify(w,{draft:true,checks})
    assert.equal(result.patch,'')
    assert(result.checks.some(c=>c.state==='fail'))
  }
  writeFileSync(join(w.cwd,'edit.md'),'A change')
  await rejected([{path:'first.js',op:'contains',value:'No way'}])
  for(const [file,content] of [['.hidden.js','skip'],['secret.js','skip'],['binary.md','\x00'],
    ['large.md','x'.repeat(524288)],['oversize.js','x'.repeat(1048577)]]) {
    writeFileSync(join(w.cwd,file),content)
    await rejected()
    unlinkSync(join(w.cwd,file))
  }
  linkSync(join(root,'first.js'),join(w.cwd,'alias.js'))
  await rejected()
  unlinkSync(join(w.cwd,'alias.js'))
  symlinkSync(root,join(w.cwd,'linked'),'junction')
  await rejected()
  await dispose(w)
  assert(existsSync(join(root,'first.js')))
})

test('scan and copy abort predictably, stale cleanup skips unknown and live workspaces',async t=>{
  const {root,data,open}=fixture(t)
  await assert.rejects(prepare({root,data:join(root,'storage'),id:1}),/outside/)
  await assert.rejects(prepare({root,data,id:'2'}),/Invalid workspace/)
  const stop=new AbortController()
  const preparing=prepare({root,data,id:1,signal:stop.signal})
  stop.abort()
  await assert.rejects(preparing,{name:'AbortError'})
  await assert.rejects(inspectAsync(root,null,stop.signal),{name:'AbortError'})
  assert.equal(readdirSync(join(data,'workers')).length,0)
  const original=await inspectAsync(root,null)
  const current=await inspectAsync(root,{id:1,files:original.files})
  assert.equal(current.changed,false)
  const live=await open()
  const {stdout:pid}=spawnSync(process.execPath,['-e','process.stdout.write(String(process.pid))'],{encoding:'utf8',windowsHide:true})
  const deadName=pid+'-1-'+randomUUID()
  const dead=join(data,'workers',deadName)
  mkdirSync(dead)
  writeFileSync(join(dead,'owner'),deadName)
  const name=pid+'-1-'+randomUUID()
  const stray=join(data,'workers',name)
  mkdirSync(stray)
  await cleanupStale(data)
  assert(!existsSync(dead))
  assert(existsSync(stray))
  assert(existsSync(live.cwd))
  await dispose({cwd:root})
  assert(existsSync(root))
})
