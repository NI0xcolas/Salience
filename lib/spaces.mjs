import { createHash } from 'node:crypto'
import { active, keyOf } from './store.mjs'
import { providerOf, providerNames, canRun, isProvider } from './providers.mjs'
import { sharedContext } from './reports.mjs'
import { validateChecks } from './workspace.mjs'

function priorMission(db,id,project){
  if(!Number.isSafeInteger(id))throw new Error('Choose an existing mission.')
  const m=db.find(id)
  if(m.project!==project)throw new Error('Follow-ups stay in their project.')
  if(active(m)||m.status==='decision')throw new Error('Resolve the previous mission first.')
  return m
}

function selected(providers,id){
  if(!isProvider(id)||!canRun(id,providers[id]))throw new Error('Connect the selected agent in Settings first.')
  return providers[id]
}

function share(db,body,previous,provider,brief){
  let additional
  if(body.additional!=null){
    additional=priorMission(db,body.additional,body.project)
    if(!previous||previous.id===additional.id||(previous.space||previous.id)!==(additional.space||additional.id))
      throw new Error('Choose another result from this space.')
  }
  const memories=body.memory===true?db.recall(body.project,brief,8)
    .filter(x=>x.kind==='memory'||(x.id!==previous?.id&&x.id!==additional?.id)).slice(0,5)
    .map(x=>x.kind==='mission'?{...x,verdict:db.evaluation(db.find(x.id)).summary.verdict}:x):[]
  const shared=sharedContext(previous,memories)
  if(additional)shared.additional=sharedContext(additional).prior
  const requiresPreview=Boolean(additional||(previous&&providerOf(previous)&&providerOf(previous)!==provider))
  const contextId=createHash('sha256').update(JSON.stringify([body.project,body.runner,provider,brief,!!body.restore,
    body.memory===true,body.compare||null,validateChecks(body.checks),shared])).digest('hex')
  return {shared,contextId,requiresPreview}
}

// Pair admission, the frozen context and the deduplication record share one
// transaction. Each provider gets an independent attempt and verdict.
export function enqueue(db,providers,body,text,preview=false,admissionLimit=12){
  const {project,runner,requestId}=body
  const draft=runner==='draft'
  const model=draft||isProvider(runner)
  if(!model&&!['scan','check','handoff'].includes(runner))throw new Error('Unknown runner.')
  if(typeof requestId!=='string'||!/^[a-zA-Z0-9-]{8,80}$/.test(requestId))throw new Error('Invalid request identity.')
  const key='job:'+requestId
  const repeat=!preview&&Number(db.get(key))
  if(repeat){
    const {peer}=db.find(repeat)
    return peer?{id:repeat,peer}:{id:repeat}
  }
  const previous=body.parent==null?null:priorMission(db,body.parent,project)
  const title=text(body.title,120)
  const brief=text(body.brief||'',16000,runner==='scan'||runner==='check')
  const input={title,brief,runner,parent:previous?.id||null}
  if(model||runner==='check')input.checks=validateChecks(body.checks)
  if(previous&&model)input.space=previous.space||previous.id
  if(!model&&(preview||body.restore||body.compare||body.additional||body.independent||body.provider))
    throw new Error('Choose an agent for this operation.')
  const provider=draft?(body.provider??'codex'):runner
  let second
  if(model){
    const runtime=selected(providers,provider)
    if(!draft&&body.provider!=null&&body.provider!==provider)throw new Error('Provider mismatch.')
    input.provider=provider
    input.login=runtime.login
    if(runtime.model)input.model=runtime.model
    if(body.compare!=null){
      if(draft||body.compare===provider||previous||body.independent)
        throw new Error('Choose two different agents for a new review.')
      second=selected(providers,body.compare)
    }
    if(body.independent!=null){
      const original=priorMission(db,body.independent,project)
      if(previous||draft||!isProvider(original.runner)||provider===original.runner||
         !original.fingerprint||body.memory||brief!==original.brief||
         JSON.stringify(input.checks)!==JSON.stringify(original.checks||[]))
        throw new Error('An independent review requires the original assignment, checks and a different agent.')
      input.independent=original.id
      input.space=original.space||original.id
    }
    if(body.restore){
      if(!draft||!previous?.hasPatch)throw new Error('No prior draft to restore.')
      input.restore=true
    }
    input.memory=body.memory===true
    const context=share(db,body,previous,provider,brief)
    if(preview)return context
    if(body.confirm!==true||(second&&body.confirmCompare!==true))throw new Error('Confirm each agent before starting work.')
    if((context.requiresPreview||body.contextId!=null)&&body.contextId!==context.contextId)
      throw new Error('Review the current context before sharing it with this agent.')
    if(previous||input.memory)input.shared=context.shared
    if(body.additional)input.additional=body.additional
  }
  if(db.activeCount()+(second?2:1)>admissionLimit&&runner!=='handoff')throw new Error('Not enough queue slots. Finish a run first.')
  if(runner==='handoff'){
    input.summary=brief
    input.brief=''
    input.status='complete'
    if(body.question){
      if(!Array.isArray(body.options)||body.options.length<2||body.options.length>4)throw new Error('Give two to four choices.')
      const options=body.options.map(s=>text(s,180))
      if(new Set(options).size!==options.length)throw new Error('Choices must be distinct.')
      input.decision={question:text(body.question,400),options}
      input.status='decision'
    }
    if(body.evidence)input.evidence=[{label:'Attached evidence',text:text(body.evidence,10000)}]
  }
  return db.tx(()=>{
    const id=db.create(project,input)
    db.set(key,String(id))
    const from=previous?'Follow-up to '+keyOf(previous.id):input.independent?'Independent review of '+keyOf(input.independent):''
    db.log(id,runner==='handoff'?'Handoff received':'Added to queue',from)
    if(!second)return {id}
    const peer=db.create(project,{...input,provider:body.compare,runner:body.compare,login:second.login,model:second.model,space:id,peer:id})
    db.update(id,{peer,space:id},false)
    for(const [a,b,name] of [[id,peer,body.compare],[peer,id,provider]])
      db.log(a,'Independent reviews requested',providerNames[name]+' · '+keyOf(b))
    return {id,peer}
  })
}
