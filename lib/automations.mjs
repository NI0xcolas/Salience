import { createHash, randomUUID } from 'node:crypto'
import { active } from './store.mjs'
import { validateChecks } from './workspace.mjs'
import { canSchedule, isProvider, providerNames } from './providers.mjs'

const key='automations'
const intervals=[15,60,360,1440]
const exhausted='Run budget used.'
export const rules=db=>JSON.parse(db.get(key)||'[]')
const write=(db,list)=>db.set(key,JSON.stringify(list))
function required(input,limit){
  if(typeof input!=='string' || !input.trim() || input.length>limit)throw new Error('Check the automation name and instructions.')
  return input.trim()
}

const matches=(rule,account)=>Boolean(account&&rule.login&&rule.login===account.login&&
  (rule.runner!=='antigravity'||(rule.model&&rule.model===account.model)))

// Preparation is asynchronous. Recheck the authorization immediately before
// launching the CLI, including the final slot already debited from the budget.
export function scheduled(m,db){
  const rule=rules(db).find(r=>r.id===m.automation)
  return Boolean(rule&&isProvider(rule.runner)&&rule.runner===m.runner&&rule.last===m.id&&
    rule.project===m.project&&matches(rule,m)&&(rule.enabled||(!rule.remaining&&rule.reason===exhausted)))
}

function authorize(runner,body,runtime){
  const account=runtime?.[runner]
  if(body.confirm!==true||!canSchedule(runner,account))
    throw new Error('Sign in to '+providerNames[runner]+' and confirm the run budget.')
  // Store the approved login mode and Gemini selection, never the command path.
  return runner==='antigravity'?{login:account.login,model:account.model}:{login:account.login}
}

// A rule can have at most one unfinished mission. Only jobs still waiting
// in the queue can be withdrawn without spending a slot.
function pause(db,rule,reason,previous){
  rule.enabled=false
  rule.reason=reason
  rule.pending=null
  if(previous?.status==='queued'&&previous.automation===rule.id){
    db.update(previous.id,{status:'stopped',summary:reason})
    db.log(previous.id,'Automation cancelled before execution',reason)
    rule.remaining++
  }
}

export function configure(db,body,runtime,now=Date.now()){
  if(body.id!=null)return db.tx(()=>{
    const list=rules(db)
    const rule=list.find(r=>r.id===body.id)
    if(!rule)throw new Error('Automation missing.')
    const previous=rule.last?db.find(rule.last):null
    if(body.action==='remove'||body.action==='pause'){
      const remove=body.action==='remove'
      pause(db,rule,remove?'Automation removed.':'Paused',previous)
      if(remove)list.splice(list.indexOf(rule),1)
    }else if(body.action==='enable'){
      if(!rule.remaining)throw new Error('Run budget used. Create a new automation.')
      if(rule.enabled)return {id:rule.id}
      if(isProvider(rule.runner))Object.assign(rule,authorize(rule.runner,body,runtime))
      if(previous&&!active(previous)&&previous.status!=='decision')rule.acknowledged=rule.last
      rule.enabled=true
      rule.reason=''
      rule.next=rule.every?now+rule.every*60000:null
    }else throw new Error('Unknown automation action.')
    write(db,list)
    return {id:rule.id}
  })
  const {project,runner,every,budget,requestId}=body
  if(typeof requestId!=='string'||!/^[a-zA-Z0-9-]{8,80}$/.test(requestId))throw new Error('Invalid request identity.')
  const request='automation:'+requestId
  const repeat=db.get(request)
  if(repeat)return {id:repeat}
  const list=rules(db)
  db.project(project)
  if(list.length>=40)throw new Error('Remove an unused automation first.')
  const paid=isProvider(runner)
  if((runner!=='check'&&!paid)||(!intervals.includes(every)&&every!==0))
    throw new Error('Choose integrity checks or review, then select a trigger.')
  if(!Number.isInteger(budget)||budget<1||budget>(paid?10:100))throw new Error('Invalid run budget.')
  const item={id:randomUUID(),project,runner,name:required(body.name,100),checks:validateChecks(body.checks),
    ...(paid?authorize(runner,body,runtime):{login:null}),
    brief:paid?required(body.brief,4000):'Check source integrity.',every,remaining:budget,enabled:true,
    next:every?now+every*60000:null,last:null,reason:''}
  list.push(item)
  db.tx(()=>{
    write(db,list)
    db.set(request,item.id)
  })
  return {id:item.id}
}

// A trigger and its budget debit are a single SQLite commit. A clock jump
// produces one job rather than replaying a backlog of missed intervals.
export function dispatch(db,{change,now=Date.now(),runtime=null,admissionLimit=12}={}){
  const list=rules(db)
  const ready=[]
  const pauses=[],refresh=[]
  let dirty=false,event,available
  for(const rule of list){
    const account=runtime?.[rule.runner]
    if(rule.runner!=='check'&&(!canSchedule(rule.runner,account)||!matches(rule,account))){
      // Even the final slot can still be queued when the login changes.
      if(rule.enabled||!rule.remaining){
        const previous=rule.last?db.find(rule.last):null
        if(rule.enabled||previous?.status==='queued')
          pauses.push([rule,'Provider, login or model changed. Confirm before resuming.',previous])
      }
      continue
    }
    if(!rule.enabled||!rule.remaining)continue
    const previous=rule.last?db.find(rule.last):null
    if(previous&&previous.status!=='decision'&&!active(previous)&&rule.acknowledged!==rule.last&&
        (previous.status!=='complete'||db.evaluation(previous).summary.verdict==='fail')){
      pauses.push([rule,'Review the last result before resuming.',previous])
      continue
    }
    if(rule.every&&previous?.status==='complete'&&previous.updated<=now){
      // A slow completion must not spend another slot immediately.
      const next=previous.updated+rule.every*60000
      if(next>rule.next){rule.next=next;dirty=true}
    }
    if(!rule.every && change?.project===rule.project && change.previous){
      event??=createHash('sha256').update(JSON.stringify([change.previous,db.snapshot(change.id)])).digest('hex')
      if(rule.event!==event){
        // Queued jobs can still use the latest scan. A running job gets
        // at most one follow-up, even across multiple changed scans.
        rule.event=event
        if(previous?.status==='queued')refresh.push(previous.id)
        else rule.pending=change.id
        dirty=true
      }
    }
    if(rule.every?rule.next>now:!rule.pending)continue
    if(previous&&(active(previous)||previous.status==='decision'))continue
    available??=admissionLimit-db.activeCount()
    if(ready.length<available)ready.push(rule)
  }
  if(dirty||ready.length||pauses.length)db.tx(()=>{
    for(const args of pauses)pause(db,...args)
    for(const id of refresh)db.update(id,{parent:change.id},false)
    for(const rule of ready){
      const {project,runner,brief,checks,login,model}=rule
      const id=db.create(project,{runner,brief,checks,title:rule.name,login,model,automation:rule.id,parent:rule.pending||null})
      db.log(id,rule.every?'Scheduled run':'Source change triggered run',rule.name)
      rule.last=id
      rule.remaining--
      rule.pending=null
      if(rule.every)rule.next=now+rule.every*60000
      if(!rule.remaining){rule.enabled=false;rule.reason=exhausted}
    }
    write(db,list)
  })
  return ready.length
}
