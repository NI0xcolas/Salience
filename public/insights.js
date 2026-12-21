import {icon} from './icons.js'
import {agentOf,agentName} from './spaces.js'

const verdicts={pass:'Passed',fail:'Failed',review:'Review',pending:'Pending'}
const locals={check:'Integrity check',scan:'Local inspector'}
const worker=m=>agentName(agentOf(m))||locals[m.runner]
const role=m=>(locals[m.runner]||m.evaluation.scope)+(m.model?' · '+m.model:'')
const active=m=>m.status==='running'||m.status==='queued'
const timed=m=>Number.isFinite(m.elapsedMs)&&m.elapsedMs>=0
const tally=(rows,fn)=>rows.filter(fn).length
const count=(n,label)=>n+' '+label+(n===1?'':'s')
const duration=ms=>ms==null?'—':ms<1000?Math.round(ms)+' ms':ms<60000?(ms/1000).toFixed(1)+' s':Math.floor(ms/60000)+'m '+Math.floor(ms%60000/1000)+'s'
function median(rows){
 const values=rows.filter(timed).map(m=>m.elapsedMs).sort((a,b)=>a-b)
 const mid=Math.floor(values.length/2)
 return values.length?duration((values[mid]+values[Math.floor((values.length-1)/2)])/2):'—'
}

export function scopeSelect(state,project,esc){
 return `<select aria-label="Project scope" id="scope">
 <option value="0">All projects</option>${state.projects.map(p=>`<option value="${p.id}" ${project===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}</select>`
}

function breakdown(rows){
 const outcomes={pass:0,fail:0,review:0,pending:0}
 for(const m of rows)outcomes[m.evaluation.verdict]++
 const parts=Object.entries(outcomes)
 let x=0
 const bars=parts.map(([v,n])=>{
   const width=rows.length?n/rows.length*100:0
   x+=width
   return `<rect x="${x-width}" width="${width}" height="6" class="v-${v}" fill="currentColor"/>`
 })
 return `<svg class="distribution" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">${bars.join('')}</svg>
 <span class="legend">${parts.map(([v,n])=>`<span><i class="eval-dot v-${v}"></i>${n} ${v==='review'?'to review':verdicts[v].toLowerCase()}</span>`).join('')}</span>`
}

export function evalSummary(rows){
 return `<div class="eval-summary">${breakdown(rows)}</div>`
}

function concern(m){
 if(m.archived||active(m))return ''
 if(m.status==='failed'||m.status==='interrupted'||m.evaluation.verdict==='fail')return 'fail'
 if(m.status==='decision')return 'decision'
 if(m.evaluation.alerts?.length)return 'gap'
 if(m.status==='stopped')return 'stopped'
 if(m.evaluation.verdict==='review')return 'review'
 return ''
}
const reasons={fail:'Failures',decision:'Decisions',gap:'Gaps',review:'Review',stopped:'Stopped'}
const action=m=>({
 decision:'Answer the open question',failed:'Inspect the failure in the timeline',
 stopped:'Check the timeline before retrying',interrupted:'Inspect the last recorded step'
}[m.status]|| (m.evaluation.verdict==='fail'?'Inspect the failed evaluation':'Review the checks and evidence'))

function metrics(items){
 return `<div class="totals">${items.map(([label,value,note])=>`<div><small>${label}</small><strong>${value}</strong><small>${note}</small></div>`).join('')}</div>`
}

const departmentStorage='salience-departments-v1'
const roster=state=>[
 ...Object.entries(state.agents).map(([id,a])=>[id,a.name,'terminal','Reviews and drafts',a.ready?'Connected':a.version?'Check setup':'Unavailable',a.ready]),
 ['scan','Local inspector','scan','Source comparisons','Local',true],
 ['check','Integrity check','shield','File checks','Local',true]
]
function departmentLabels(){
 try{
   const entries=Object.entries(JSON.parse(localStorage.getItem(departmentStorage)||'{}'))
   return new Map(entries.filter(([,name])=>typeof name==='string'&&name.length<=40))
 }catch{return new Map()}
}
const departmentOf=(labels,id)=>'department:'+(labels.get(id)||'')
const displayDepartment=id=>id.slice('department:'.length)||'Unassigned'

export function departmentEditor(state,esc){
 const labels=departmentLabels()
 return `<p class="hint">Use the same name to group runners. Leave a name blank to unassign a runner. These labels apply across projects in this browser. Permissions and work assignments stay unchanged.</p>
 <datalist id="known-departments">${[...new Set(labels.values())].map(name=>`<option value="${esc(name)}"></option>`).join('')}</datalist>
 <div class="department-fields">${roster(state).map(([id,name])=>`
   <label>${esc(name)}<input name="${esc(id)}" list="known-departments" autocomplete="off" maxlength="40" value="${esc(labels.get(id))}" placeholder="Unassigned"></label>`).join('')}</div>
 <div class="form-actions"><button type="button" class="secondary" data-do="dismiss">Cancel</button><button class="primary">Save departments</button></div>`
}
export function saveDepartments(form){
 const names=new Map(),labels={}
 for(const [runner,value] of new FormData(form)){
   const label=value.trim().replace(/\s+/g,' ')
   if(!label)continue
   const normalized=label.toLowerCase()
   if(!names.has(normalized))names.set(normalized,label)
   labels[runner]=names.get(normalized)
 }
 try{localStorage.setItem(departmentStorage,JSON.stringify(labels))}
 catch{throw new Error('Allow browser storage to save departments.')}
}

function team(rows,{state,esc,choice},labels){
 const runners=roster(state)
 const groups=new Map(),assignments=new Map()
 for(const [id,name] of runners){
   const group=departmentOf(labels,id)
   if(!groups.has(group))groups.set(group,{people:[],work:[]})
   groups.get(group).people.push(name)
   assignments.set(id,[])
 }
 for(const m of rows){
   const id=agentOf(m)
   assignments.get(id)?.push(m)
   groups.get(departmentOf(labels,id))?.work.push(m)
 }
 const filter=choice.startsWith('department:')?choice:''
 const visible=runners.filter(([id])=>!filter||departmentOf(labels,id)===filter)
 const timing=items=>`<span class="timing"><b>${median(items)}</b><small>Median · ${tally(items,timed)} timed</small></span>`
 return `<div class="section-title"><h2>Departments</h2><button class="secondary" data-do="departments" aria-haspopup="dialog">${icon('team',15)}Edit departments</button></div>
 <div class="outcomes departments">${Array.from(groups,([group,{people,work}])=>`
   <button data-do="group" data-id="${esc(group)}" aria-pressed="${choice===group}">
     <span><b>${esc(displayDepartment(group))}</b><small>${count(people.length,'runner')} · ${count(work.length,'run')} · ${tally(work,active)} active</small></span>
     <span>${breakdown(work)}</span>${timing(work)}
   </button>`).join('')}</div>
 <p class="caption">Departments group runners in this browser. Counts include archived assignments. A dash means no recorded duration.</p>
 <div class="section-title"><h2>Runners ${filter?`<small>${esc(displayDepartment(filter))}</small>`:''}</h2><button class="textbtn" data-do="settings">${icon('gear',15)}Manage agents</button></div>
 <div class="roster">${visible.map(([id,name,glyph,role,connection,ready])=>{
   const assigned=assignments.get(id)
   const live=tally(assigned,m=>m.status==='running'), waiting=tally(assigned,m=>m.status==='queued')
   const latest=assigned.find(m=>m.status==='running')||assigned.find(active)||assigned[0]
   return `<button class="runner" data-do="group" data-id="${id}" aria-pressed="${choice===id}">
    <span class="runner-title"><span class="runner-head">${icon(glyph,18)}<b>${esc(name)}</b></span>
     <small>${esc(labels.get(id)||role)} · <span class="${ready?'v-pass':''}">${connection}</span>${state.runner===id?' · Default':''}</small></span>
    <span class="assignment"><b>${count(assigned.length,'run')} · ${live} running · ${waiting} queued</b>
     <small>${latest?`${active(latest)?latest.status==='running'?'Running':'Queued':'Latest'} · ${esc(latest.title)}`:'No assignments yet'}</small></span>
    <span class="runner-outcomes">${breakdown(assigned)}</span>${timing(assigned)}
   </button>`
 }).join('')}</div>`
}

function performance(rows,{choice,esc}){
 const groups=new Map()
 for(const m of rows){
   const label=role(m)
   if(!groups.has(label))groups.set(label,[])
   groups.get(label).push(m)
 }
 const timedCount=tally(rows,timed),passed=tally(rows,m=>m.evaluation.verdict==='pass')
 return metrics([
   ['Runs',rows.length,tally(rows,active)+' active'],
   ['Completed',tally(rows,m=>m.status==='complete'),tally(rows,m=>m.status==='failed')+' failed runs'],
   ['Passed evals',passed,tally(rows,m=>m.evaluation.verdict==='fail')+' failed evals'],
   ['Median duration',median(rows),timedCount+' timed']
 ])+`<div class="section-title"><h2>Eval outcomes by runner</h2></div>
 <div class="outcomes">${Array.from(groups,([label,group])=>`
  <button data-do="group" data-id="${esc(label)}" aria-pressed="${choice===label}">
   <span><b>${esc(label)}</b><small>${count(group.length,'run')}</small></span>
   <span>${breakdown(group)}</span>
   <span><b>${median(group)}</b><small>Median · ${tally(group,timed)} timed</small></span>
  </button>`).join('')||'<p>No agent reviews, drafts, scans or integrity checks in this scope.</p>'}</div>
  <p class="caption">Duration covers worker start to finish, excluding queue time. A dash means no recorded duration. Counts include archived runs. Setup, briefs and handoffs are excluded.</p>`
}

// Store only the record identity and reviewed revision in this browser.
const dismissKey=m=>'salience-argus-'+m.id
const revision=m=>[m.created,m.status,m.evidenceRevision||m.updated,m.reviewVersion||0,m.evaluation.verdict].join('/')
function dismissed(m){
 try{return localStorage.getItem(dismissKey(m))===revision(m)}
 catch{return false}
}
export function setDismissed(m,hide){
 try{
   if(hide)localStorage.setItem(dismissKey(m),revision(m))
   else localStorage.removeItem(dismissKey(m))
 }catch{throw new Error('Allow browser storage to change dismissed items.')}
}

export function guidance(m,esc){
 const {checks,summary,canReview}=m.evaluation
 const decision=m.status==='decision'
 const issue=checks.find(c=>c.state==='fail')||checks.find(c=>c.state==='review')||checks.find(c=>c.state==='pending')
 let question='Does the evidence support the result?'
 let next='Read the evidence against the assignment, then record your verdict and the reason.'
 if(decision){
   question=m.decision.question
   next=m.kind==='preference'?'Choose the runner you want preselected. Saving this preference starts no work.':
     m.runner==='scan'?'Check the file changes before accepting this snapshot as the comparison baseline.':
     'Read the report and compare the options before recording your decision.'
 }else if(['failed','interrupted','stopped'].includes(m.status)){
   question='Is the run safe to retry?'
   next='Check the last timeline events and any saved work. Resolve the cause before requesting another run.'
 }else if(summary.alerts?.includes('Missing evidence')){
   question='Which source or result would verify the claim?'
   next='Request a report with supporting evidence before considering a passing verdict.'
 }else if(issue?.state==='fail'){
   question='What needs to change for this check to pass?'
   next='Inspect the failed check against the assignment. Verify the correction in a new run.'
 }else if(m.runner==='system'){
   question='Do you need a connected agent for this assignment?'
   next='Check agent availability in Settings. Local scans and integrity checks work independently.'
 }else if(m.runner==='scan'){
   question='Should these files become the comparison baseline?'
   next='Inspect the recorded changes. If a new snapshot is needed, start a scan from Overview.'
 }else if(!canReview){
   question='What is still missing from the checks?'
   next=m.evaluation.guidance
 }
 return `<div class="triage">
   <b>${esc(m.title)}</b>
   <section><small>Why this needs attention</small><p>${esc(issue?[issue.label,issue.detail].filter(Boolean).join(' · '):m.summary||summary.scope)}</p></section>
   <section><small>Question for you</small><h3>${esc(question)}</h3></section>
   <p>${esc(next)}</p>
   <small>Based on local checks. No model call, approval or retry.</small>
 </div>
 <div class="form-actions">
   <button type="button" class="secondary" data-do="dismiss">Close</button>
   <button type="button" class="primary" data-do="${decision?'inspect':'inspect-eval'}" data-id="${m.id}">${decision?'Review decision':'Open eval'} ${icon('arrow',16)}</button>
 </div>`
}

const priority=Object.keys(reasons)
const attention=rows=>rows.filter(concern).sort((a,b)=>priority.indexOf(concern(a))-priority.indexOf(concern(b)))

export function askArgus({state,project,esc,key,proj,stamp}){
 const inScope=id=>!project||id===project
 const projects=state.projects.filter(p=>inScope(p.id))
 const rows=state.missions.filter(m=>inScope(m.project)&&!m.archived)
 const flagged=attention(rows),open=flagged.filter(m=>!dismissed(m))
 const live=rows.filter(active)
 const workers=rows.filter(worker)
 const times=workers.filter(timed).sort((a,b)=>b.elapsedMs-a.elapsedMs)
 const failures=rows.filter(m=>m.evaluation.verdict==='fail')
 const blockers=open.filter(m=>m.evaluation.alerts?.length||m.evaluation.verdict==='fail'||m.status==='decision')
 const question=(glyph,label,body,expanded=false)=>`
   <details name="argus-topic" ${expanded?'open':''}>
    <summary>${icon(glyph,17)}<span>${label}</span>${icon('down',15)}</summary>
    <div class="reply">${body}</div>
   </details>`
 const records=(items,reason,evals=false)=>items.slice(0,3).map(m=>`
   <button type="button" data-do="${evals?'inspect-eval':'inspect'}" data-id="${m.id}">
    <span><small>${key(m.id)} · ${esc(proj(m.project).name)} · ${esc(reason(m))}</small>
     <b>${esc(m.title)}</b></span>${icon('arrow',15)}
   </button>`).join('')+(items.length>3?`<small>Showing 3 of ${items.length}</small>`:'')
 const where=project?proj(project).name:'All projects'
 return `<div class="ask-scope">${icon('folder',17)}<b>${esc(where)}</b><small>${stamp(Date.now())}</small></div>
 <p class="hint">Answers use ${count(rows.length,'local record')} in this scope. Archived records are excluded. No model is called.</p>
 <div class="questions">
 ${question('eye','What needs my attention?',`
   <p>${open.length?count(open.length,'open item')+' · '+tally(open,m=>m.status==='decision')+' awaiting your decision.':'The attention queue is clear.'} ${flagged.length-open.length} dismissed in this browser.</p>
   ${records(open,action)}`,true)}
 ${question('shield','What is blocking a pass?',`
   <p>${blockers.length?count(blockers.length,'open item')+' with a decision, a failed eval or a flagged gap. Open an eval to inspect the checks.':'No outstanding decisions, failed evals or flagged gaps in the open queue.'}</p>
   ${records(blockers,m=>m.evaluation.alerts?.join(' · ')||(m.status==='decision'?'Decision needed':'Failed eval'),true)}`)}
 ${question('pulse','Which runs are active?',`
   <p>${tally(live,m=>m.status==='running')} running · ${tally(live,m=>m.status==='queued')} queued.</p>
   ${records(live,m=>role(m)+' · '+m.status)}`)}
 ${question('pending','How long did the work take?',`
   <p>${times.length?`Median worker time was <b>${median(times)}</b> across ${count(times.length,'timed run')}. The longest took ${duration(times[0].elapsedMs)}.`:'No worker durations recorded in this scope.'}</p>
   <small>${count(workers.length-times.length,'run')} without a recorded duration. Timings exclude time in the queue.</small>
   ${records(times,m=>role(m)+' · '+duration(m.elapsedMs))}`)}
 ${question('chart','How did the evals turn out?',`
   <p>${rows.length?count(rows.length,'eval')+' including any dismissed items.':'No evals recorded yet.'}</p>
   ${rows.length?breakdown(rows):''}
   ${failures.length?'<h3>Failed evals</h3>'+records(failures,m=>m.evaluation.passed+' of '+m.evaluation.total+' checks passed',true):''}`)}
 ${question('scan','What does source watch cover?',`
   <p>Source watch is on for ${tally(projects,p=>p.watch)} of ${count(projects.length,'project')}. Missing baselines · ${tally(projects,p=>!p.baseline)}.</p>
   ${projects.map(p=>`<small>${esc(p.name)} · ${p.watch?'Watch on':'Watch off'} · ${p.baseline?'Baseline saved':'No baseline'}</small>`).join('')}`)}
 </div>`
}

function highlights(rows,open,esc){
 const times=rows.filter(m=>worker(m)&&timed(m))
 const longest=times.reduce((top,m)=>!top||top.elapsedMs<m.elapsedMs?m:top,null)
 const failures=open.filter(m=>concern(m)==='fail')
 const decisions=open.filter(m=>m.status==='decision')
 const gaps=open.filter(m=>m.evaluation.alerts?.length)
 const cards=[
   ['failed','Open failures',failures.length,failures[0]?.title||'No open failures','fail'],
   ['decision','Decisions',decisions.length,decisions[0]?.title||'No decisions waiting','decision'],
   ['shield','Flagged gaps',gaps.length,gaps[0]?.evaluation.alerts[0]||'No flagged gaps','gap'],
   ['pending','Median worker time',median(times),longest?`${times.length} timed · Longest ${duration(longest.elapsedMs)}`:'No timed runs',longest?.id]
 ]
 return `<div class="highlights" role="group" aria-label="Open issues and worker timing">${cards.map(([glyph,label,value,description,target])=>{
   const issue=glyph!=='pending'
   const body=`<span>${icon(glyph,16)}${label}</span><b>${value}</b><small>${esc(description)}</small>`
   if(!target||!value)return `<div>${body}</div>`
   return `<button data-do="${issue?'focus-queue':'inspect'}" data-id="${target}" title="${esc(issue?'Show '+label.toLowerCase():'Open longest run · '+longest.title)}">
     ${body}${icon('arrow',15)}</button>`
 }).join('')}</div>`
}

function argus(rows,{state,project,esc,stamp},open){
 const projects=state.projects.filter(p=>!project||p.id===project)
 const rules=state.automations.filter(r=>!project||r.project===project)
 return metrics([
   ['Needs attention',open.length,tally(open,m=>m.evaluation.verdict==='review')+' awaiting review'],
   ['In progress',tally(rows,m=>m.status==='running'),tally(rows,m=>m.status==='queued')+' queued'],
   ['Source watch',tally(projects,p=>p.watch)+' / '+projects.length,tally(projects,p=>!p.baseline)+' missing a baseline'],
   ['Automations',rules.length?tally(rules,r=>r.enabled)+' / '+rules.length:'0',rules.length?'Enabled':'None configured']
 ])+highlights(rows,open,esc)+`<div class="section-title"><h2>Project coverage</h2><button class="textbtn" data-do="settings">Source settings ${icon('arrow',15)}</button></div>
 <div class="coverage">${projects.map(p=>`<div>${icon('folder',16)}<b>${esc(p.name)}</b>
   <span>${p.baseline?'Baseline saved':'No baseline'}</span>
   <span>${p.watch?'Watch on':'Watch off'}</span>
   <small>${p.lastCheck?'Last scan · '+stamp(p.lastCheck):'No watch scan recorded'}</small></div>`).join('')}</div>`
}

export function insights(mode,ctx){
 const {state,project,choice,limit,esc,key,stamp,proj,status,brand,title,range}=ctx
 const all=state.missions.filter(m=>!project||m.project===project)
 const supervisor=mode==='argus',members=mode==='team'
 const labels=members?departmentLabels():null
 const byDepartment=members&&choice.startsWith('department:')
 const since=Date.now()-range*86400000
 const rows=all.filter(m=>supervisor?!m.archived:worker(m)&&(!range||m.created>=since))
 const scope=scopeSelect(state,project,esc)
 const period=mode==='performance'?`<select id="range" aria-label="Run creation date">${[[0,'All time'],[7,'Last 7 days'],[30,'Last 30 days']].map(([n,label])=>`<option value="${n}" ${range===n?'selected':''}>${label}</option>`).join('')}</select>`:''
 const intro=members?'Select a department or runner to see its assignments and eval outcomes.':supervisor?'Review decisions and missing evidence. Choose Handle for a recommendation.':'Compare recorded outcomes and elapsed time across assignments.'
 const ordered=supervisor?attention(rows):
   rows.slice().sort((a,b)=>Number(active(b))-Number(active(a))||b.created-a.created||b.id-a.id)
 const match=m=>{
   if(byDepartment)return departmentOf(labels,agentOf(m))===choice
   if(!supervisor)return (members?agentOf(m):role(m))===choice
   if(choice==='gap')return m.evaluation.alerts?.length
   if(choice==='decision'||choice==='stopped')return m.status===choice
   if(choice==='review')return m.evaluation.verdict==='review'
   return concern(m)===choice
 }
 const hidden=new Set(supervisor?ordered.filter(dismissed):[])
 const open=hidden.size?ordered.filter(m=>!hidden.has(m)):ordered
 const restoring=supervisor&&choice==='dismissed'
 const selected=restoring?[...hidden]:choice?open.filter(match):open
 const filters=supervisor?`<div class="segments" role="group" aria-label="Attention filter">${Object.entries({all:'All',...reasons,dismissed:'Dismissed · '+hidden.size}).map(([id,name])=>`<button data-do="group" data-id="${id==='all'?'':id}" aria-pressed="${(choice||'all')===id}">${name}</button>`).join('')}</div>`:
  choice?`<button class="textbtn" data-do="group" data-id="">${esc(byDepartment?displayDepartment(choice):state.agents[choice]?.name||locals[choice]||choice)} ${icon('close',14)}</button>`:''
 const record=m=>{
   const e=m.evaluation
   const controls=restoring?
     `<button class="secondary" data-do="argus-restore" data-id="${m.id}" aria-label="Restore ${key(m.id)}">${icon('restore',14)}Restore</button>`:
     `<button class="secondary" data-do="argus-handle" data-id="${m.id}" aria-label="Handle ${key(m.id)}">${icon('eye',15)}Handle</button>
      <button class="textbtn" data-do="argus-dismiss" data-id="${m.id}" aria-label="Dismiss ${key(m.id)}" title="Hide in this browser until the result changes">Dismiss</button>`
   return `<div class="record${supervisor?' flagged':''}">
    <button class="jump" data-do="inspect" data-id="${m.id}">
      <small>${key(m.id)} · ${esc(proj(m.project).name)} · ${esc(role(m))}${m.archived?' · Archived':''}</small>
      <b>${esc(m.title)}</b>
      ${supervisor?`<small class="advice">${esc([...(e.alerts||[]),action(m)].join(' · '))}</small>`:''}
    </button>
    <span>${status(m.status)}<small>${supervisor?stamp(m.updated):mode==='performance'?duration(m.elapsedMs):stamp(m.created)}</small></span>
    <button class="outcome" data-do="inspect-eval" data-id="${m.id}" aria-label="Open eval for ${key(m.id)}, ${verdicts[e.verdict]}, ${e.passed} of ${e.total} checks passed">
      <span class="v-${e.verdict}">${verdicts[e.verdict]}</span><small>${e.passed}/${e.total} checks</small>${icon('arrow',15)}
    </button>
    ${supervisor?`<div class="triage-actions">${controls}</div>`:''}
   </div>`
 }
 return `<div class="board">
 <header><div class="headrow"><button class="ico mobile" data-do="rail" aria-label="Open navigation" aria-controls="rail" aria-expanded="false">${icon('menu',20)}</button><span class="mobile logo">${brand}</span><h1 id="insight-title">${title}</h1>
 <button class="ico mobile" data-do="new" aria-label="New run">${icon('plus')}</button></div>
 <div class="scope">${period}${scope}${supervisor?`<button class="primary ask-argus" data-do="argus-ask" aria-haspopup="dialog" aria-controls="modal">${icon('chat',16)}Ask Argus</button>`:''}</div></header>
 <p class="intro-copy">${intro}</p>
 ${members?team(ordered,ctx,labels):supervisor?argus(rows,ctx,open):performance(rows,ctx)}
 <div class="section-title"><h2 id="records-title" tabindex="-1">${restoring?'Dismissed in this browser':supervisor?'Attention queue':members?'Assignments':'Run history'} <small>${selected.length}</small></h2>${filters}</div>
 <div class="records">${selected.slice(0,limit).map(record).join('')||`<p>${restoring?'No dismissed items in this browser.':supervisor?'No open items in this view.':'No matching runs yet.'}</p>`}</div>
 ${selected.length>limit?`<button class="secondary more" data-do="more">Show more · ${selected.length-limit} left</button>`:''}
 </div>`
}
