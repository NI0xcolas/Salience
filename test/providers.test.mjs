import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { realpathSync } from 'node:fs'
import { findBinary, probe } from '../lib/cli.mjs'
import { canRun, canSchedule, describe, executeProvider, providerOf } from '../lib/providers.mjs'

const runtimes={
  claude:{cmd:'mock-claude',login:'Claude.ai'},
  antigravity:{cmd:'mock-agy',login:'Google account',model:'gemini-test'}
}
const report={summary:'Révision',evidence:['src/main.js:8'],question:'Use it?',options:['Review','Skip']}
function response(provider,structured_output){
  const usage={input_tokens:9,output_tokens:4,cache_read_input_tokens:2,cache_read_tokens:3,extra:'private'}
  if(provider==='claude')return JSON.stringify({type:'result',subtype:'success',is_error:false,structured_output,usage})
  return JSON.stringify({event:'step_update',step_update:{text_delta:'private'}})+'\r\n'+
    JSON.stringify({event:'result',result:{status:'SUCCESS',structured_output,usage}})
}

function launch(provider,draft=false){
  const child=Object.assign(new EventEmitter(),{
    stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),
    exitCode:null,kill(){this.emit('close',null)}
  })
  const input='private assignment\n"quoted" | $data'
  const results=[],events=[]
  const cancel=executeProvider({
    provider,runtime:runtimes[provider],input,draft,cwd:process.cwd(),
    start(cmd,args,options){
      assert.equal(cmd,runtimes[provider].cmd)
      assert.equal(options.shell,false)
      assert.equal(options.cwd,process.cwd())
      assert.doesNotMatch(args.join(' '),/private assignment/)
      for(const key of ['OPENAI_API_KEY','ANTHROPIC_API_KEY','GEMINI_API_KEY','NODE_OPTIONS']){
        assert.equal(key in options.env,false)
      }
      return child
    },
    onEvent:(...event)=>events.push(event),onDone:value=>results.push(value)
  })
  const stdin=String(child.stdin.read())
  assert.equal(provider==='claude'?stdin:JSON.parse(stdin).message.content,input)
  function finish(code=0){
    child.stdout.end()
    child.emit('close',code)
    assert.equal(results.length,1)
    assert.doesNotMatch(JSON.stringify({results,events}),/private/)
    return results[0]
  }
  return {child,cancel,events,finish}
}

for(const provider of Object.keys(runtimes)){
  test(provider+' turns split UTF-8 and an unterminated final packet into one decision',()=>{
    const {child,events,finish}=launch(provider,true)
    const bytes=Buffer.from(response(provider,report))
    const split=bytes.indexOf('é')+1
    child.stdout.write(bytes.subarray(0,split))
    child.stdout.write(bytes.subarray(split))
    assert.deepEqual(finish(),{
      status:'decision',summary:report.summary,decision:{question:report.question,options:report.options},
      evidence:[{label:'Source 1',text:'src/main.js:8'}],
      usage:{input_tokens:9,output_tokens:4,cached_input_tokens:provider==='claude'?2:3}
    })
    assert.match(events[0][0],/Claude Code|Google Antigravity/)
  })

  test(provider+' rejects malformed, oversized or ambiguous reports and never retries a failed process',()=>{
    for(const raw of ['private invalid JSON',response(provider,{...report,options:['A','A']}),
      response(provider,{...report,summary:'X'.repeat(250001)})]){
      const {child,finish}=launch(provider)
      child.stdout.write(raw)
      assert.equal(finish().status,'failed')
    }
    const {child,finish}=launch(provider)
    child.stdout.write(response(provider,report))
    child.stderr.write('authentication required: private')
    const result=finish(1)
    assert.equal(result.status,'failed')
    assert.match(result.summary,/sign in/i)
  })

  test(provider+' cancellation or process failure consumes late output only once',()=>{
    for(const stop of [true,false]){
      const {child,cancel,finish}=launch(provider)
      if(stop)cancel()
      else child.emit('error',new Error('private'))
      child.stdout.write(response(provider,report))
      assert.equal(finish().status,stop?'stopped':'failed')
    }
  })
}

test('routing, scheduling and public status keep CLI paths and unavailable providers separate',()=>{
  assert.equal(providerOf({runner:'draft'}),'codex')
  assert.equal(providerOf({runner:'check'}),null)
  for(const id of Object.keys(runtimes)){
    assert.equal(providerOf({runner:'draft',provider:id}),id)
    for(const runtime of [null,{login:'Signed out'},{login:'Unconfirmed'}]){
      assert.equal(canRun(id,runtime),false)
      assert.equal(canSchedule(id,runtime),false)
    }
    assert.equal(canSchedule(id,runtimes[id]),true)
  }
  assert.equal(canSchedule('antigravity',{login:'Google account'}),false)
  assert.equal(canRun('claude',runtimes.antigravity),false)
  const summary=describe(runtimes)
  assert.doesNotMatch(JSON.stringify(summary),/mock-/)
  assert.equal(summary.codex.ready,false)
  assert.equal(summary.claude.ready,true)
  assert.equal(summary.antigravity.model,'gemini-test')
  assert.throws(()=>executeProvider({provider:'constructor'}),/unknown provider/i)
})

test('an explicit binary override fails closed and bounded probes handle verbose processes',async t=>{
  const key='SALIENCE_TESTCLI_BIN'
  const previous=process.env[key]
  t.after(()=>{
    if(previous===undefined)delete process.env[key]
    else process.env[key]=previous
  })
  process.env[key]='relative-tool'
  assert.equal(findBinary('testcli',[process.execPath]),null)
  process.env[key]=process.execPath
  const node=findBinary('testcli')
  assert.equal(node,realpathSync.native(process.execPath))
  const info=await probe(node,['--version'])
  assert.equal(info.ok,true)
  assert.equal(info.out.trim(),process.version)
  const noisy=await probe(node,['-e','process.stdout.write("x".repeat(600*1024))'])
  assert.equal(noisy.ok,false)
  assert.ok(noisy.out.length<=512*1024)
})
