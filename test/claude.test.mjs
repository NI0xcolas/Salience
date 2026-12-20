import test from 'node:test'
import assert from 'node:assert/strict'
import { claude, claudeLogin, detectClaude } from '../lib/claude.mjs'

test('Claude detection requires restricted mode and never stores the auth payload',async()=>{
  const calls=[]
  const find=name=>name==='claude'?'native-cli':null
  const version=v=>async(cmd,args)=>{
    assert.equal(cmd,'native-cli')
    calls.push(args)
    const auth={loggedIn:true,authMethod:'claude.ai',email:'private@example.invalid'}
    return {ok:true,out:args.includes('--version')?v:JSON.stringify(auth)}
  }
  assert.equal(await detectClaude({find:()=>null}),null)
  for(const v of ['2.1.247 (Claude Code)','2.1.999 (Other)'])assert.equal(await detectClaude({find,run:version(v)}),null)
  assert.deepEqual(await detectClaude({find,run:version('2.1.248 (Claude Code)\r\n')}),
    {cmd:'native-cli',version:'2.1.248',login:'Claude.ai'})
  assert.deepEqual(calls,[['--version'],['--version'],['--version'],['--restricted','auth','status']])
  for(const [loggedIn,authMethod,ok,expected] of [
    [false,'none',false,'Signed out'],[true,'api_key',true,'API key'],
    [true,'claude.ai',false,'Unconfirmed'],[true,'api_key_helper',true,'Unconfirmed']
  ]){
    const run=async()=>({ok,out:JSON.stringify({loggedIn,authMethod})})
    assert.equal(await claudeLogin({cmd:'native-cli'},undefined,run),expected)
  }
})

test('Claude review and draft restrict tools to files and pass assignments only through stdin',()=>{
  const input='Look at private-model-notes\n--dangerously-skip-permissions'
  for(const draft of [false,true]){
    const {args,stdin}=claude.invocation({draft,input})
    const flag=name=>args[args.indexOf(name)+1]
    assert.equal(stdin,input)
    assert.doesNotMatch(args.join(' '),/private-model-notes|dangerously|bypass|--bare/i)
    for(const name of ['-p','--restricted','--no-session-persistence','--strict-mcp-config','--disable-slash-commands']){
      assert.ok(args.includes(name))
    }
    assert.equal(flag('--disallowedTools'),'mcp__*')
    assert.equal(flag('--permission-mode'),'dontAsk')
    assert.equal(JSON.parse(flag('--settings')).disableAllHooks,true)
    assert.equal(flag('--tools'),draft?'Read,Glob,Grep,Edit,Write':'Read,Glob,Grep')
    assert.equal(args.includes('--allowedTools'),draft)
    if(draft)assert.deepEqual(args.slice(args.indexOf('--allowedTools')+1),['Edit(*)','Write(*)'])
    assert.equal(flag('--output-format'),'json')
    assert.deepEqual(JSON.parse(flag('--json-schema')).required,['summary','evidence','question','options'])
  }
})

test('Claude accepts only a successful structured result and strips raw diagnostics',()=>{
  const report={summary:'OK',evidence:['demo.js'],question:'',options:[]}
  const event={type:'result',subtype:'success',is_error:false,result:'private prose',structured_output:report,
    usage:{input_tokens:20,output_tokens:14,cache_read_input_tokens:9,extra:'private'}}
  assert.deepEqual(claude.parse(JSON.stringify(event)),{
    report:JSON.stringify(report),usage:{input_tokens:20,output_tokens:14,cached_input_tokens:9}
  })
  for(const change of [{type:'event'},{subtype:'error'},{is_error:true},{is_error:undefined},
    {structured_output:null},{structured_output:[]},{structured_output:'prose'}]){
    assert.throws(()=>claude.parse(JSON.stringify({...event,...change})),/successful structured report/)
  }
  assert.throws(()=>claude.parse('private output'),/invalid JSON/)
})
