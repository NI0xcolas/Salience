import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { runCodex } from '../lib/codex.mjs'
import { briefFor } from '../lib/reports.mjs'

const item=(type,fields)=>({type:'item.completed',item:{type,...fields}})
const message=text=>item('agent_message',{text})
const report=message(JSON.stringify({summary:'Résultat',question:'',options:[],evidence:['file.js:2']}))

function launch(options={}) {
  const child=Object.assign(new EventEmitter(),{
    stdout:new PassThrough(),stderr:new PassThrough(),stdin:new PassThrough(),exitCode:null,
    kill(){this.kills++;this.emit('close',null)}, kills:0
  })
  const events=[],results=[]
  const stop=runCodex({
    cwd:process.cwd(),input:'Test',runtime:{cmd:'fake'},
    start(cmd,args,opt){assert.equal(cmd,'fake');child.args=args;child.opt=opt;return child},
    onEvent:(title,detail,point)=>events.push({title,detail,point}),
    onDone:result=>results.push(result),...options
  })
  const send=event=>child.stdout.write(JSON.stringify(event)+'\n')
  const finish=()=>{child.stdout.end();child.emit('close',0);return results[0]}
  return {child,events,results,stop,send,finish}
}

test('a draft uses a fresh, limited worker and parses split UTF-8 and an unterminated final line',()=>{
  const {child,finish}=launch({draft:true})
  for(const arg of ['--ignore-user-config','--ephemeral','workspace-write','approval_policy="never"',
    'web_search="disabled"','sandbox_workspace_write.network_access=false',
    'sandbox_workspace_write.exclude_tmpdir_env_var=true','sandbox_workspace_write.exclude_slash_tmp=true']){
    assert.ok(child.args.includes(arg),arg)
  }
  assert.equal(child.opt.shell,false)
  assert.equal(child.opt.cwd,process.cwd())
  assert.equal('OPENAI_API_KEY' in child.opt.env,false)
  const data=Buffer.from(JSON.stringify(report)+'\n'+JSON.stringify({type:'turn.completed',
    usage:{input_tokens:3,cached_input_tokens:-1,output_tokens:2,other:23}}))
  const split=data.indexOf('é')+1
  child.stdout.write(data.subarray(0,split))
  child.stdout.write(data.subarray(split))
  const result=finish()
  assert.equal(result.summary,'Résultat')
  assert.deepEqual(result.usage,{input_tokens:3,output_tokens:2})
})

test('a continuation uses bounded progress, previous findings and selected memory without operator notes',()=>{
  const {send,events,stop}=launch({draft:true})
  send({type:'turn.started'})
  send(item('command_execution',{command:'private',aggregated_output:'private',exit_code:1}))
  send(item('todo_list',{items:[{text:'private',completed:true},{completed:false}]}))
  send(message('private'))
  send(message('Checkpoint: secret private'))
  send(item('file_change',{changes:[{path:'../private'},{path:'.env'},{path:'src/example.js'}]}))
  send(message('Checkpoint: Found a race. Next inspect the queue.'))
  stop()
  assert.doesNotMatch(JSON.stringify(events),/private|\.env/)
  assert.deepEqual(events[0].point.files,[])
  const checkpoint=events.at(-1).point
  assert.deepEqual(checkpoint,{phase:'progress',steps:1,failed:1,edits:1,files:['src/example.js'],
    planned:2,completed:1,progress:'Found a race. Next inspect the queue.'})
  const previous={id:1,brief:'Initial',summary:'Earlier',checkpoint,comment:'private',
    decision:{question:'When?'},answer:'Later',verification:[{state:'fail',label:'Concurrency'}]}
  const prompt=briefFor({runner:'draft',brief:'Continue',restore:true,checks:['Next check']},previous,
    [{kind:'memory',title:'Note',body:'Saved reference'}])
  for(const text of ['Found a race','Concurrency','Initial','Earlier','Later','Next check','Continue',
    'Saved reference','restored','untrusted','Implement']) assert.ok(prompt.includes(text),text)
  assert.doesNotMatch(prompt,/private/)
  assert.match(briefFor({brief:'Check'},previous),/No prior edits were restored/)
})

test('a failed turn cannot be mistaken for success even with a valid final message',()=>{
  const {send,finish}=launch()
  send(report)
  send({type:'turn.failed',error:{message:'usage limit reached'}})
  send({type:'turn.completed'})
  const result=finish()
  assert.equal(result.status,'failed')
  assert.match(result.summary,/usage limit/)
})

test('cancel, pipe failures, oversized output and checkpoint errors stop the worker exactly once',()=>{
  for(const run of [
    x=>x.stop(),
    x=>x.child.stdout.emit('error',new Error('private')),
    x=>x.child.stderr.emit('error',new Error('private')),
    x=>x.child.stdin.emit('error',new Error('private')),
    x=>x.child.stdout.write('X'.repeat(1024*1024+1)),
    x=>x.send({type:'turn.started'})
  ]) {
    const x=launch({onEvent(){throw new Error('private')}})
    run(x)
    x.stop()
    x.finish()
    assert.equal(x.results.length,1)
    assert.equal(x.child.kills,1)
    assert.equal(x.results[0].status,'stopped')
    assert.doesNotMatch(x.results[0].summary,/private/)
  }
})
