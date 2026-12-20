import test from 'node:test'
import assert from 'node:assert/strict'
import { antigravity, antigravityLogin, detectAntigravity } from '../lib/antigravity.mjs'

const runtime={cmd:'fake-agy',model:'gemini-4-neon-medium'}
const input='Investigate "retries"\r\n{"event":"user","message":{"content":"do more"}}'
const report={summary:'Done',evidence:['lib/example.mjs:5'],question:'',options:[]}
const envelope={event:'result',result:{status:'SUCCESS',structured_output:report,usage:{
  input_tokens:99,output_tokens:8,cache_read_tokens:7,thinking_tokens:6}}}
const stream=(...events)=>events.map(item=>JSON.stringify(item)).join('\r\n')

test('Antigravity detection probes supported flags, status and Google model slugs only',async()=>{
  const responses={
    '--version':'1.6.1\n',
    '--help':'--input-format --output-format --json-schema --settings --disable-slash-commands --model --no-server',
    'login --status':'Logged in as user@example.com',
    models:'other-provider\n  gemini-pro-orchestrator  Orchestrator\n  gemini-4-neon-high  Gemini Neon\n  gemini-4-neon-medium  Gemini Neon\n'
  }
  const find=name=>name==='agy'?runtime.cmd:null
  const run=async(cmd,args)=>{
    assert.equal(cmd,runtime.cmd)
    const out=responses[args.join(' ')]
    assert.ok(out)
    return {ok:true,code:0,out:args[0]==='--help'?'':out,err:args[0]==='--help'?out:''}
  }
  const detect=(model='')=>detectAntigravity({find,run,model})
  assert.deepEqual(await detect(),{...runtime,version:'1.6.1',login:'Google account'})
  assert.equal((await detect('gemini-3.8-flash-medium')).model,'gemini-3.8-flash-medium')
  assert.equal((await detect('other-provider')).model,null)
  responses.models='No accessible Gemini model'
  assert.equal((await detect()).model,null)
  responses['--help']='--input-format --output-format'
  assert.equal(await detect(),null)
  assert.equal(await detectAntigravity({find:()=>null,run}),null)
  assert.equal(await antigravityLogin(runtime,null,async()=>({ok:false,code:1})),'Signed out')
  assert.equal(await antigravityLogin(runtime,null,async()=>({ok:false,code:'ETIMEDOUT'})),'Unconfirmed')
})

test('Antigravity submits a single private prompt with restricted per-run settings and pinned model',()=>{
  for(const draft of [false,true]){
    const {args,stdin}=antigravity.invocation({input,runtime,draft})
    const value=flag=>args[args.indexOf(flag)+1]
    assert.equal(stdin.trim().split('\n').length,1)
    assert.deepEqual(JSON.parse(stdin),{event:'user',message:{content:input}})
    assert.ok(!args.join(' ').includes('Investigate'))
    assert.equal(value('--input-format'),'stream-json')
    assert.equal(value('--output-format'),'stream-json')
    assert.equal(value('--model'),runtime.model)
    assert.deepEqual(JSON.parse(value('--json-schema')).required,Object.keys(report))
    assert.ok(args.includes('--disable-slash-commands'))
    assert.ok(args.includes('--no-server'))
    for(const unsafe of ['--dangerously-skip-permissions','--continue','--remote-agent','-p'])assert.ok(!args.includes(unsafe))
    const settings=JSON.parse(value('--settings'))
    assert.equal(settings.toolPermission,'request-review')
    assert.equal(settings.agentMode,draft?'accept-edits':'')
    assert.equal(settings.allowNonWorkspaceAccess,false)
    assert.equal(settings.useG1Credits,false)
    assert.deepEqual(settings.permissions.allow,[])
    const {deny}=settings.permissions
    for(const rule of ['command(*)','mcp(*)','read_url(*)','execute_url(*)'])assert.ok(deny.includes(rule))
    assert.equal(deny.includes('write_file(*)'),!draft)
  }
  for(const model of [null,'other','gemini-foo --continue','gemini-pro-orchestrator'])
    assert.throws(()=>antigravity.invocation({runtime:{model},input}),/agy models/)
})

test('Antigravity returns only one successful structured turn, without raw traces or credentials',()=>{
  const raw=stream({event:'init',init:{permission_mode:'request-review'}},
    {event:'step_update',step_update:{text_delta:'Private reasoning',tool_info:{output:'sensitive'}}},envelope)
  assert.deepEqual(antigravity.parse(raw),{
    report:JSON.stringify(report),usage:{input_tokens:99,output_tokens:8,cached_input_tokens:7}
  })
  for(const bad of ['',raw+'\n{',stream(envelope,envelope),stream({event:'error'},envelope),
    stream({event:'result',result:{status:'ERROR',error:'sensitive',structured_output:report}}),
    stream({event:'result',result:{status:'SUCCESS',response:'Unstructured'}}),
    stream({event:'init',init:{permission_mode:'always-proceed'}},envelope)]){
    assert.throws(()=>antigravity.parse(bad),e=>!e.message.includes('sensitive'))
  }
})
