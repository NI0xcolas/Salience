import {spaces,agentName,agentOptions,agentOf} from './spaces.js'
import {operations} from './operations.js'
import {icon} from './icons.js'
import {insights,scopeSelect,evalSummary,guidance,setDismissed,askArgus,departmentEditor,saveDepartments} from './insights.js'
import {evalList,evalCard,reviewFields} from './evals.js'
const $=id=>document.getElementById(id)
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const key=id=>'SAL-'+String(id).padStart(3,'0')
const running=m=>['running','queued'].includes(m.status)
const names={check:'Integrity check',system:'System',scan:'Local inspector',research:'Research brief',handoff:'Handoff'}
const runnerName=m=>agentName(agentOf(m))?agentName(agentOf(m))+(m.runner==='draft'?' draft':' review'):names[m.runner]
const labels={decision:'Needs you',complete:'Completed',failed:'Failed',running:'Running',queued:'Queued',interrupted:'Interrupted',stopped:'Stopped'}
const statusIcon=s=>({running:'run',queued:'pending',interrupted:'failed'}[s]||s)
const navs={inbox:['Inbox','inbox'],missions:['All runs','list'],team:['Team','team'],performance:['Performance','chart'],evals:['Evals','shield'],argus:['Argus','eye'],activity:['Activity','pulse'],archive:['Archive','archive']}
const root=document.documentElement
try {if(localStorage.getItem('salience-theme')==='dark')root.dataset.theme='dark'} catch {}
const selected=new Map(), drafts=new Map()
let state={agents:{},workers:1,automations:[],projects:[],missions:[],events:[]}, mode='inbox', project=0, filter='all', active=0, tab='overview',
    detail=null, list=[], query='', searching=false, online=true, stopped=false, busy=false, loading=0, toastTimer, detailRequest=0
const proj=id=>state.projects.find(p=>p.id===id) || {}
const clockFormat=new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit'})
const dateFormat=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric'})
const time=date=>clockFormat.format(date)
const day=stamp=>{
  const d=new Date(stamp),dt=new Date()
  if (d.toDateString()===dt.toDateString()) return 'Today'
  dt.setDate(dt.getDate()-1)
  if (d.toDateString()===dt.toDateString()) return 'Yesterday'
  return dateFormat.format(d)
}
const stamp=t=>day(t)+' · '+time(t)
const ico=(act,label,glyph,opts='')=>`<button type="button" class="ico" title="${esc(label)}" aria-label="${esc(label)}" data-do="${act}" ${opts}>${icon(glyph,17)}</button>`
const status=(s,small=false)=>`<span class="state ${s}" ${small?'role="img" aria-label="'+labels[s]+'"':''} title="${labels[s]}">${icon(statusIcon(s),small?16:15)}${small?'':labels[s]}</span>`
const brand=`<img src="/salience.svg" alt="">`
const projectMark=icon('folder',16)
const modal=$('modal')
const ops=operations({state:()=>state,project:()=>project||detail?.project||1,dialog,api,sync,esc,stamp,key,modal,
 open:id=>navigate('missions',0,id)})
const shared=spaces({state:()=>state,project:()=>project,modal,dialog,api,key,esc,compose:newMission,fail:failure})
const firstTab=()=>mode==='activity'?'history':mode==='evals'?'eval':'overview'
const board=next=>['team','performance','argus'].includes(next)
const scoped=next=>board(next)||next==='evals'
const suffix=()=>project?'?project='+project:''
const link=id=>mode==='evals'?'#evals'+(id?'-'+id:'')+suffix():id?'#mission-'+id:location.pathname
let choice='',range=0,limit=40,lastBoard=''
function drawBoard(){
 const page=$('insights')
 const focus=page.contains(document.activeElement)?document.activeElement:null
 const markup=insights(mode,{state,project,esc,key,stamp,proj,status,brand,title:title(),choice,range,limit})
 if(markup===lastBoard&&page.firstElementChild)return
 page.innerHTML=markup
 lastBoard=markup
 if(focus){
   const replacement=focus.id?$(focus.id):Array.from(page.querySelectorAll('button')).find(b=>b.dataset.do===focus.dataset.do&&b.dataset.id===focus.dataset.id)
   replacement?.focus({preventScroll:true})
 }
}

function toast(message) {
  clearTimeout(toastTimer)
  $('toast').textContent=message
  $('toast').classList.add('on')
  toastTimer=setTimeout(()=>$('toast').classList.remove('on'),3500)
}
async function api(path,body){
  const options={headers:{'X-Orbit-Token':state.token||''}}
  if(body){options.method='POST';options.headers['Content-Type']='application/json';options.body=JSON.stringify(body)}
  const res=await fetch('/api/'+path,options)
  const data=await res.json()
  if(!res.ok)throw new Error(data.error||'Request failed.')
  return data
}
const narrow=matchMedia('(max-width:1120px)')
function setRail(open,restore=false){
 const shown=narrow.matches&&open
 document.body.classList.toggle('show-rail',shown)
 for(const id of ['queue','inspector','insights'])$(id).inert=shown
 const trigger=document.querySelector('button[aria-controls="rail"]')
 trigger?.setAttribute('aria-expanded',String(shown))
 if(shown)($('rail').querySelector('button.selected')||$('rail').querySelector('button'))?.focus()
 else if(restore)trigger?.focus()
}
narrow.addEventListener('change',()=>{if(!stopped)setRail(false)})
function drawRail(){
  const focus=$('rail').contains(document.activeElement)?document.activeElement:null
  const dark=root.dataset.theme==='dark'
  const need=state.missions.filter(m=>!m.archived && m.status==='decision').length
  $('rail').innerHTML=`<button class="brand" data-do="nav" data-id="inbox" aria-label="Salience home">${brand}<strong>Salience</strong></button>
  <button class="new primary" data-do="new" aria-keyshortcuts="N">${icon('plus',18)}New run<kbd aria-hidden="true">N</kbd></button>
  <nav aria-label="Runs">
    ${Object.entries(navs).map(([id,[name,glyph]])=>`<button data-do="nav" data-id="${id}" class="${mode===id?'selected':''}" aria-pressed="${mode===id}">${icon(glyph)}${name}${id==='inbox' && need?`<span class="count">${need}</span>`:''}</button>`).join('')}
    <button data-do="spaces">${icon('layers')}Shared spaces</button>
    <button data-do="memory">${icon('book')}Memory</button>
    <button data-do="automations">${icon('bolt')}Automations</button>
  </nav>
  <div class="divider"></div>
  <div class="rail-title">Projects ${ico('connect','Connect a project','plus')}</div>
  <nav class="projects" aria-label="Projects">${state.projects.map(p=>`<button data-do="project" data-id="${p.id}" class="${p.id===project?'selected':''}" aria-pressed="${p.id===project}" title="${esc(p.path)}">${projectMark}<span>${esc(p.name)}</span></button>`).join('')}</nav>
  <div class="rail-bottom"><div class="prefs"><button data-do="settings" class="settings">${icon('gear',17)}Settings</button>${ico('theme',dark?'Use light theme':'Use dark theme',dark?'sun':'moon')}</div>
  <div class="identity"><span class="avatar">${icon('server',18)}</span><span><b>Local workspace</b><small><i class="light ${online?'':'away'}"></i>${online?state.missions.filter(m=>m.status==='running').length+' / '+state.workers+' workers busy':'Offline'}</small></span></div></div>`
  if(focus)Array.from($('rail').querySelectorAll('button')).find(b=>b.dataset.do===focus.dataset.do&&b.dataset.id===focus.dataset.id)?.focus({preventScroll:true})
}
function title(){return project&&!scoped(mode)?proj(project).name:navs[mode][0]}
function drawListHead(){
 const tabs=mode==='evals'?[['all','All'],['review','Review'],['pending','Pending'],['pass','Passed'],['fail','Failed']]:
   [['all','All'],['decision','Needs you'],['running','Active']]
 const nav=`<div class="headrow"><button class="ico mobile" data-do="rail" aria-label="Open navigation" aria-controls="rail" aria-expanded="false" title="Open navigation">${icon('menu',20)}</button><span class="mobile logo">${brand}</span><h1>${esc(title())}</h1>
   <button class="ico mobile" data-do="new" aria-label="New run">${icon('plus')}</button>${ico('search',searching?'Close search':'Search runs (Ctrl K)',searching?'close':'search')}</div>`
 $('list-head').innerHTML=nav+(mode==='evals'?scopeSelect(state,project,esc)+'<div id="eval-summary"></div>':'')+(searching?`<input id="query" autocomplete="off" aria-label="Search" placeholder="Search titles and summaries" value="${esc(query)}">`:'')+
 (['activity','archive'].includes(mode)?'':`<div class="filters ${mode==='evals'?'eval-filters':''}">${tabs.map(([id,label])=>`<button class="${filter===id?'chosen':''}" aria-pressed="${filter===id}" data-do="filter" data-id="${id}">${label}</button>`).join('')}</div>`)
}
const pageSize=80
let pageIndex=0
function drawList(reveal=false){
 const term=query.toLowerCase().trim()
 const matches=m=>[key(m.id),key(m.id).replace('SAL-','ORB-'),m.title,m.preview,proj(m.project).name,runnerName(m),m.evaluation.scope].join(' ').toLowerCase().includes(term)
 const visible=state.missions.filter(m=>(!project||m.project===project) && (mode==='archive'?m.archived:mode==='missions'||mode==='activity'||mode==='evals'||!m.archived))
 list=visible.filter(m=>(filter==='all'||(mode==='evals'?m.evaluation.verdict===filter:filter==='running'?running(m):m.status===filter)) && (!term||matches(m)))
 if(mode==='inbox') list.sort((a,b)=>Number(b.status==='decision')-Number(a.status==='decision'))
 if(mode==='evals')list.sort((a,b)=>b.created-a.created||b.id-a.id)
 if(reveal)pageIndex=Math.max(0,Math.floor(list.findIndex(m=>m.id===active)/pageSize))
 const start=pageIndex*pageSize,shown=list.slice(start,start+pageSize)
 let html=''
 if(mode==='evals'){
   $('eval-summary').innerHTML=evalSummary(visible)
   html=evalList(shown,active,{esc,proj,stamp,time,day})
 } else if(mode==='activity'){
   const byId=new Map(visible.map(m=>[m.id,m]))
   const events=state.events.filter(e=>byId.has(e.mission)&&(matches(byId.get(e.mission))||[e.title,e.detail].join(' ').toLowerCase().includes(term)))
   list=Array.from(new Set(events.map(e=>e.mission))).map(id=>byId.get(id))
   html=events.map(e=>`<button data-do="open" data-id="${e.mission}" class="event-row ${active===e.mission?'on':''}">
    <span class="event-dot"></span><div><b>${esc(e.title)}</b><small>${key(e.mission)} · ${stamp(e.stamp)}</small><span>${esc(byId.get(e.mission).title)}</span></div></button>`).join('')
 } else {
   const row=m=>`<button class="mission ${active===m.id?'on':''}" data-do="open" data-id="${m.id}" aria-pressed="${active===m.id}">
     <div class="row-title">${status(m.status,true)}<strong>${esc(m.title)}</strong>${!m.read&&active!==m.id?'<span class="unread"></span>':''}</div>
     <span class="preview">${esc(m.preview)}</span>
     <div class="rowhead"><span>${esc(proj(m.project).name)}</span><i></i><span>${runnerName(m)}</span><time title="${stamp(m.updated)}">${day(m.updated)==='Today'?time(m.updated):day(m.updated)}</time></div></button>`
   html=shown.map(row).join('')
 }
 if(mode!=='activity' && list.length>pageSize)html+=`<div class="paging">
   ${ico('page-up','Previous page','back',pageIndex?'':'disabled')}
   <span>${start+1}–${start+shown.length} of ${list.length}</span>
   ${ico('page-down','Next page','arrow',start+pageSize<list.length?'':'disabled')}</div>`
 $('list').innerHTML=html||`<div class="empty">${icon(term?'search':'inbox',27)}<b>${term?'No matches':mode==='evals'?'No matching evals':filter==='running'?'No active runs':filter==='decision'?'All caught up':mode==='archive'?'Archive is empty':'No runs yet'}</b>
 <button class="textbtn" data-do="${term?'search':filter!=='all'?'reset':'new'}">${term?'Clear search':filter!=='all'?'Show all':'New run'}</button></div>`
}
function drawToolbar(){
 const m=detail
 const pos=list.findIndex(row=>row.id===active)
 $('tools').innerHTML=`<button class="ico mobile-back" data-do="back" aria-label="Back to list">${icon('back')}</button>`+
 (m?`<span class="crumb">${projectMark}<span>${esc(proj(m.project).name)}</span><em>/</em><span class="mono">${key(m.id)}</span></span>
 <div class="tools-actions">
 ${ico('copy','Copy run link','link')}
 <a href="/api/missions/${m.id}/export" download class="ico" title="Export evidence" aria-label="Export evidence">${icon('download',17)}</a>
 ${ico('archive',m.archived?'Restore run':m.status==='decision'||running(m)?'Resolve or stop before archiving':'Archive run',m.archived?'restore':'archive',running(m)||m.status==='decision'?'disabled':'')}
 <i class="bar"></i>
 ${ico('prev','Previous run (K)','up',pos<=0?'disabled':'')}
 ${ico('next','Next run (J)','down',pos===-1 || pos>=list.length-1?'disabled':'')}
 </div>`:'')
}
function points(events){
 return `<ol class="timeline">${events.map(e=>`<li><div><b>${esc(e.title)}</b><time>${esc(stamp(e.stamp))}</time></div>${e.detail?`<p>${esc(e.detail)}</p>`:''}</li>`).join('')}</ol>`
}
function overview(m){
 let out=''
 if(m.brief)out+=`<div class="intro"><h3>Assignment</h3><p>${esc(m.brief)}</p></div>`
 if(running(m))out+=`<div class="working">${status(m.status)}<span>${esc(m.events[0]?.title)}</span><button class="secondary" data-do="stop">${icon('stop',14)}Stop</button></div>`
 const setup=m.kind==='preference' && m.status==='decision'
 if(setup)out+='<p class="summary">Pick the runner you use most. You can change it for any run.</p>'
 else if(m.summary)out+=`<p class="summary">${esc(m.summary)}</p>`
 if(m.status==='decision'){
   const d=m.decision, pick=selected.get(m.id)??0
   out+=`<section class="choice" aria-label="${esc(d.question)}">${setup?'':`<h3>${esc(d.question)}</h3>`}
   <div class="choices">${d.options.map((name,i)=>`<label class="option">
     <input type="radio" name="answer" value="${i}" ${pick===i?'checked':''}>
     ${d.values?`<span class="option-icon">${icon(d.values[i]==='scan'?'scan':'terminal',21)}</span>`:''}
     <span class="answer"><strong>${esc(name)}${state.agents[d.values?.[i]]?.version?`<small class="version">v${esc(state.agents[d.values[i]].version)}</small>`:''}</strong>${d.descriptions?.[i]?`<small>${esc(d.descriptions[i])}</small>`:''}</span>
     <span class="radio"></span></label>`).join('')}</div>
    <div class="decide"><button class="primary" data-do="decide">${m.kind==='preference'?'Save default':m.runner==='scan'?'Confirm choice':'Record decision'}${icon('arrow',16)}</button>
    <small>${m.kind==='preference'?'No run will start.':m.runner==='scan'?'Source files stay unchanged.':'This records your choice only.'}</small></div></section>`
 } else if(m.answer)out+=`<div class="answer-log">${icon('complete')}<div><b>${esc(m.answer)}</b><small>Decision recorded · ${stamp(m.answered)}</small></div></div>`
 if(m.usage)out+=`<div class="token-count">Reported usage · ${Number(m.usage.input_tokens||0).toLocaleString()} input · ${Number(m.usage.output_tokens||0).toLocaleString()} output tokens</div>`
 if(!running(m) && m.status!=='decision'){
   out+='<div class="after">'
   if (m.runner==='scan')out+='<button class="secondary" data-do="rescan">'+icon('restore',15)+'Scan again</button>'
   if (m.runner==='research' || m.runner==='system')out+='<button class="secondary" data-do="tab" data-id="evidence">'+icon('book',15)+'View evidence</button>'
   if(Object.values(state.agents).some(a=>a.ready)||m.runner==='check')out+=`<button class="secondary" data-do="follow">${icon('restore',15)}${m.runner==='check'?'Run checks again':['failed','interrupted','stopped'].includes(m.status)?(m.checkpoint||m.hasPatch?'Continue from checkpoint':'Retry run'):m.runner==='draft'?'Continue draft':'Ask a follow-up'}</button>`
   out+='</div>'
 }
 if(agentName(agentOf(m))||m.space)out+=`<div class="working space-strip"><span>${m.peer||m.independent?'Independent reviews':'Shared space'} · ${key(m.space||m.id)}</span>
  <button class="secondary" data-do="space-mission" data-id="${m.id}">${m.peer||m.independent?'Compare answers':'Open space'}</button></div>`
 out+=ops.progress(m)
 const notes=m.events.filter(e=>e.title==='Operator note')
 if(notes.length)out+=`<section class="log"><h3>Notes</h3>${points(notes)}</section>`
 return out
}
function content(m){
 if(tab==='overview')return overview(m)
 if(tab==='history')return ops.progress(m)+points(m.events)
 if(tab==='eval')return evalCard(m,state.missions,{esc,key,stamp})
 return m.evidence.map(e=>`<section class="fact"><h3>${e.url?`<a href="${esc(e.url)}" rel="noreferrer" target="_blank">${esc(e.label)} ${icon('external',14)}</a>`:esc(e.label)}</h3><p>${esc(e.text)}</p></section>`).join('')||
 '<p>There is no attached evidence for this run.</p>'
}
function drawDetail(replace=false){
 drawToolbar()
 if(!detail){
   $('detail').innerHTML=`<div class="empty">${icon('layers',32)}<b>Select a run</b><span>Its report and decisions will appear here.</span></div>`
   $('notes').innerHTML=''
   return
 }
 const m=detail, old=$('detail').scrollTop
 const tabs=[['overview','Overview'],['evidence','Evidence'],['eval','Eval'],['history','Timeline']]
 $('detail').innerHTML=`<div class="inside ${replace?'enter':''}">
   <header class="mast"><h2>${esc(m.title)}</h2>
    <div class="meta">${status(m.status)}<i></i>${runnerName(m)}<i></i><time>${stamp(m.created)}</time>${m.archived?'<span>Archived</span>':''}</div>
   </header>
   <div class="tabs" role="group" aria-label="Run views">${tabs.map(([id,name])=>`<button class="${id===tab?'chosen':''}" aria-pressed="${id===tab}" data-do="tab" data-id="${id}">${name} ${id==='evidence'?`<span>${m.evidence.length}</span>`:id==='eval'?`<i class="eval-dot v-${m.evaluation.summary.verdict}"></i>`:''}</button>`).join('')}</div>
   <div id="content">${content(m)}</div>
 </div>`
 $('detail').scrollTop=replace?0:old
 if ($('notes').dataset.id!==String(m.id)||!$('note')){
  $('notes').dataset.id=m.id
  $('notes').innerHTML=`<form id="annotation">${icon('chat',17)}<input type="text" id="note" name="note" autocomplete="off" maxlength="5000" aria-label="Add a note" placeholder="Add a private note…" value="${esc(drafts.get(m.id)||'')}"><button class="ico" title="Save note" aria-label="Save note">${icon('send',17)}</button></form>`
 }
}
async function openDetail(id,focus=true,read=true){
 const n=++detailRequest
 const switching=id!==active
 if(switching) {
  tab=firstTab()
  active=id
 }
 if(location.hash!==link(id))history.replaceState(null,'',link(id))
 if(focus && id) document.body.classList.add('reading')
 if(!id)document.body.classList.remove('reading')
 drawList(true)
 const m=id?await api('missions/'+id):null
 if (n!==detailRequest) return
 // A run can finish between the list request and the detail request.
 const row=m&&state.missions.find(entry=>entry.id===m.id)
 if(row&&(row.status!==m.status||row.updated!==m.updated||row.evaluation.verdict!==m.evaluation.summary.verdict)){
   Object.assign(row,{status:m.status,updated:m.updated,started:m.started,finished:m.finished,
     elapsedMs:m.elapsedMs,archived:m.archived,evaluation:m.evaluation.summary,
     preview:(m.decision?.question||m.summary||m.brief||'').slice(0,215)})
   drawList(true)
   drawRail()
 }
 detail=m
 drawDetail(switching)
 if(focus || (switching && mode==='evals'))$('list').querySelector('.on')?.scrollIntoView({block:'nearest'})
 if(focus && m && matchMedia('(max-width:780px)').matches)$('tools').querySelector('.mobile-back')?.focus({preventScroll:true})
 if(read && m && !m.read) {
   if(row)row.read=true
   api('missions/'+id+'/read',{read:true}).catch(()=>{})
 }
}
async function navigate(next='inbox',p=0,id){
 pageIndex=0
 if(next!==mode)range=0
 mode=next;project=p;filter='all';query='';searching=false
 setRail(false)
 document.body.classList.remove('reading')
 drawRail()
 document.title=title()+' · Salience'
 $('insights').hidden=!board(mode)
 $('queue').hidden=$('inspector').hidden=board(mode)
 if(board(mode)){
   detailRequest++;active=0;detail=null;list=[]
   choice='';limit=40
   history.replaceState(null,'','#'+mode+suffix())
   $('list-head').replaceChildren()
   drawBoard();$('insights').scrollTop=0
   return
 }
 $('insights').replaceChildren()
 lastBoard=''
 drawListHead();drawList()
 $('list').scrollTop=0
 tab=firstTab()
 const attention=mode==='evals' && (list.find(m=>m.evaluation.verdict==='fail')||list.find(m=>m.evaluation.verdict==='review'))
 const initial=id && list.some(m=>m.id===id)?id:attention?.id||list[0]?.id||0
 await openDetail(initial,Boolean(id),Boolean(id))
}
async function sync(force=false){
 const count=++loading
 try{
  const data=await api('state'+(force?'':'?since='+state.revision))
  if(count!==loading)return
  if(!online){online=true;drawRail()}
  if(data.same)return
  const first=!state.token
  state=data
  shared.refresh()
  if(first){
    return routeHash()
  }
  drawRail()
  if(board(mode))return drawBoard()
  drawList()
  const id=list.some(m=>m.id===active)?active:list[0]?.id||0
  await openDetail(id,false,false)
 } catch(e){
   if(online){online=false;drawRail();toast('Local server disconnected. Checking again shortly.')}
   if(force)throw e
 }
}
function dialog(title,body,form=''){
 modal.setAttribute('aria-label',title)
 modal.innerHTML=`<form id="${form ||'panel'}"><div class="dialog-header"><h2>${esc(title)}</h2>${ico('dismiss','Close','close')}</div>${body}<p id="form-error" role="alert"></p></form>`
 modal.scrollTop=0
 if(!modal.open)modal.showModal()
}
function newMission(runner=state.runner,old=null,options={}){
 const {pair=false,independent=false,additional}=options
 const other=old?agentOf(old):''
 const p=old?.project||project||1, all=state.agents
 const eligible=Object.keys(all).filter(id=>all[id].ready&&(!independent||id!==other))
 const selected=[runner,other,state.runner,...eligible].find(id=>eligible.includes(id))
 const retry=old&&(['failed','interrupted','stopped'].includes(old.status)||runner==='check')
 const kind=all[runner]?'review':runner
 const title=independent?'Independent review':additional?'Ask about both reviews':pair?'Compare agents':old?'Continue '+key(old.id):'New run'
 const job=old?(independent||retry?old.title:'Follow-up · '+old.title).slice(0,120):''
 const choices={review:'Review · read-only',draft:'Draft · isolated edits',check:'Integrity check · local',scan:'Source comparison · local'}
 dialog(title,`
  <div class="pair">${ops.projects(p,Boolean(old))}
   <label>Runner<select name="runner" ${pair||independent||old?.runner==='check'?'disabled':''}>${Object.entries(choices).map(([v,label])=>
    `<option value="${v}" ${kind===v?'selected':''} ${(old&&v!==kind&&['scan','check'].includes(v))||(!eligible.length&&['review','draft'].includes(v))?'disabled':''}>${label}</option>`).join('')}</select></label></div>
  <div id="agents" class="pair"><label>Agent<select name="provider">${agentOptions(all,selected,independent?other:null)}</select></label>
    <label id="second-label">Second opinion<select name="compare"></select></label></div>
  <p id="availability" class="hint"></p>
  <label>Run title<input name="title" maxlength="120" value="${esc(job)}" autocomplete="off"></label>
  <div id="agent-fields">
    <label>Assignment<textarea name="brief" rows="4" placeholder="What should the agent investigate? What would count as evidence?" maxlength="16000" ${independent?'readonly':''}>${esc(independent||retry?old.brief:additional?'Compare the findings, verify the disagreements against the source, and recommend the next step.':'')}</textarea></label>
    ${old?.hasPatch&&!independent?'<label class="confirm" id="restore-label"><input type="checkbox" name="restore">Restore the saved patch in the new worker copy</label>':''}
    ${independent?'':'<label class="confirm"><input type="checkbox" name="memory">Include up to five matching facts and reports</label>'}
  </div>
  <p id="local-fields" class="hint"></p>
  ${ops.criteria(old?.checks)}
  <div id="consent">
    <p class="hint" id="access"></p>
    <button type="button" data-do="preview-share" class="secondary" id="preview-share">Preview shared context</button>
    <div id="preview-body" hidden></div>
    <label class="confirm"><input type="checkbox" name="confirm"><span id="confirm-name"></span></label>
    <label class="confirm" id="second-approval"><input type="checkbox" name="confirmCompare"><span id="confirm-second"></span></label>
  </div>
  <div class="form-actions"><button type="button" data-do="dismiss" class="secondary">Cancel</button><button class="primary" id="launch">Start run</button></div>`,'compose')
 const form=$('compose'),f=form.elements
 if(independent)f.criteria.readOnly=true
 form.dataset.parent=old&&!independent?old.id:''
 form.dataset.independent=independent?old.id:''
 form.dataset.additional=additional||''
 form.dataset.key=crypto.randomUUID()
 function resetPreview(){
   delete form.dataset.context
   $('preview-body').hidden=true
   f.confirm.checked=f.confirmCompare.checked=false
 }
 function update(rebuild=false){
   const mode=f.runner.value, ai=mode==='review'||mode==='draft'
   const provider=f.provider.value,a=all[provider]
   if(rebuild)f.compare.innerHTML=(pair?'':'<option value="">Just one agent</option>')+agentOptions(all,'',provider)
   const show=mode==='review'&&!old
   const b=show&&all[f.compare.value]
   const needsPreview=Boolean(ai&&old&&!independent&&(additional||all[other]&&provider!==other))
   $('agents').hidden=$('consent').hidden=$('agent-fields').hidden=!ai
   $('second-label').hidden=!show
   $('second-approval').hidden=!b
   $('local-fields').hidden=ai
   $('local-fields').textContent=mode==='scan'?'Compare eligible files with the accepted baseline. No model call.':
    'Verify a separate source copy and parse JavaScript and JSON. No project code runs and no model is called.'
   $('availability').hidden=!ai
   $('availability').innerHTML=`${b?'Two independent reviews of the same source. Each uses its own allowance.':independent?'Same assignment and checks. No earlier report or memory is sent.':mode==='draft'?'Edits stay in a separate copy for patch review.':'Review a separate source copy.'}
    <button type="button" class="textbtn" data-do="settings">Manage agents</button>`
   $('access').textContent=(old&&!independent?'Share the selected findings and decisions. ':'')+'Project content may go to the selected provider'+(b?'s':'')+'. Runs stop after 20 minutes.'
   if(f.restore){
     $('restore-label').hidden=mode!=='draft'
     if(mode!=='draft')f.restore.checked=false
     if(mode==='review')$('access').textContent+=' This review reads the original source. Switch to Draft to restore the patch.'
   }
   form.querySelector('.criteria').hidden=mode==='scan'
   f.brief.required=f.confirm.required=ai
   f.confirmCompare.required=Boolean(b)
   const consent=a=>a?.ready?'Use '+a.name+' · '+(a.model||a.login):'Connect an agent in Settings'
   $('confirm-name').textContent=consent(a)
   $('confirm-second').textContent=consent(b)
   $('preview-share').hidden=!ai||!(old&&!independent||f.memory?.checked)
   $('preview-share').textContent=needsPreview?'Review context before sending':'Preview shared context'
   form.dataset.needs=needsPreview?'yes':'no'
   f.title.placeholder=ai?'Defaults to the assignment':'Optional'
   $('launch').disabled=ai&&(!a?.ready||pair&&!b?.ready)
   $('launch').textContent=b?'Run both':{review:'Run review',draft:'Start draft',check:'Run checks',scan:'Run local scan'}[mode]
 }
 form.oninput=e=>{
   if(e.target===f.confirm||e.target===f.confirmCompare)return
   resetPreview()
   update(e.target===f.provider||e.target===f.runner)
 }
 update(true)
 ;(old&&f.brief.required&&!independent?f.brief:f.title).focus()
}

function missionBody(form){
 const f=form.elements,project=Number(f.project.value),mode=f.runner.value
 const ai=mode==='review'||mode==='draft'
 const runner=mode==='review'?f.provider.value:mode
 const brief=ai?f.brief.value.trim():mode==='check'?'Check source integrity.':'Compare the eligible source files with the project baseline.'
 const title=f.title.value.trim()||(ai?brief.slice(0,92):(mode==='check'?'Check ':'Compare ')+proj(project).name+' source files')
 return {project,runner,title,brief,provider:ai?f.provider.value:undefined,confirm:f.confirm.checked,
   compare:mode==='review'&&!$('second-label').hidden&&f.compare.value||undefined,confirmCompare:f.confirmCompare.checked,
   memory:ai&&f.memory?.checked,restore:mode==='draft'&&f.restore?.checked,checks:mode==='scan'?[]:ops.parseChecks(f.criteria),
   requestId:form.dataset.key,parent:Number(form.dataset.parent)||null,independent:Number(form.dataset.independent)||undefined,
   additional:Number(form.dataset.additional)||undefined,contextId:form.dataset.context}
}

async function previewShare(){
 const form=$('compose'),body=missionBody(form)
 if(!body.brief)throw new Error('Write the assignment before previewing.')
 const {shared,contextId}=await api('context',body)
 if(!form.isConnected||JSON.stringify(missionBody(form))!==JSON.stringify(body))return
 const report=x=>`<section><b>${key(x.id)} · ${esc(x.status)}</b>
   <p>${esc([x.task,x.summary,x.question,x.answer,...(x.evidence||[])].filter(Boolean).join('\n'))}</p>
   ${x.checkpoint?`<pre>${esc(JSON.stringify(x.checkpoint,null,2))}</pre>`:''}
   ${x.checks?.map(c=>`<p>${esc(c.join(' · '))}</p>`).join('')||''}</section>`
 const entries=[shared.prior,shared.additional].filter(Boolean).map(report).join('')+
   shared.context.map(x=>`<section><b>${esc(x.title)} ${esc(x.verdict)}</b><p>${esc(x.body)}</p></section>`).join('')
 form.dataset.context=contextId
 form.elements.confirm.checked=form.elements.confirmCompare.checked=false
 $('preview-body').innerHTML=`<p class="hint">Along with your assignment, file rules and a working copy${body.restore?' with the saved patch':''}, the selected agent receives the following context.</p>
  <div class="shared-preview">${entries||'No related reports or facts.'}</div>`
 $('preview-body').hidden=false
 $('preview-body').scrollIntoView({block:'nearest'})
}
async function setWorkers(limit){
 await api('workers',{limit})
 await sync(true)
 settings()
}
function settings(custom=state.workerMode==='custom'){
 dialog('Workspace settings',`
   <div class="setting"><b>Default runner</b><div class="segmented">
   ${[...Object.keys(state.agents),'scan'].map(v=>`<button type="button" data-do="default" data-id="${v}" aria-pressed="${state.runner===v}" class="${state.runner===v?'on':''}" ${v!=='scan'&&!state.agents[v].ready?'disabled':''}>${agentName(v)||'Local'}</button>`).join('')}</div></div>

   <div class="setting"><b>Parallel workers · ${state.workers}</b><div class="segmented">
     <button type="button" data-do="workers" data-id="auto" class="${custom?'':'on'}" aria-pressed="${!custom}">Auto · ${state.autoWorkers}</button>
     <button type="button" data-do="workers" data-id="custom" class="${custom?'on':''}" aria-pressed="${custom}">Custom</button>
   </div></div>
   ${custom?`<div class="setting"><label>Custom worker limit
     <input type="number" name="workers" min="1" max="${Number.MAX_SAFE_INTEGER}" step="1" value="${state.workers}" required>
   </label><button type="submit" class="secondary">Apply limit</button></div>`:''}
   <p class="hint">Auto uses the smaller of half the available CPU threads and one worker per 2 GiB of total memory, rounded down to at least one. Higher limits can increase memory use and provider costs.</p>
   <p class="hint">${state.missions.filter(m=>m.status==='running').length} running · ${state.missions.filter(m=>m.status==='queued').length} queued. Lowering the limit lets active work finish.</p>
   <div class="watch"><div class="setting"><b>Agents</b><button type="button" class="textbtn" data-do="refresh-agents">Refresh connections</button></div>
    ${Object.values(state.agents).map(a=>`<div class="connection">
      <div class="setting"><b>${esc(a.name)}</b><span>${a.version?'v'+esc(a.version):'Install the CLI'}</span></div>
      <small class="${a.ready?'v-pass':''}">${a.ready?esc(a.model||a.login):a.version?esc(a.login):'Unavailable'}</small>
      ${a.ready?'':`<code>${esc(a.setup)}</code>`}</div>`).join('')}
    <p class="hint">Run the sign-in command in the Salience folder, then refresh connections. The CLI keeps your credentials. Each agent uses its own allowance.</p></div>
   <div class="watch"><b>Source watch</b><p class="hint">Compare files every 15 minutes while Salience runs. Changes appear as a decision and can trigger your enabled automations.</p>
   ${state.projects.map(p=>`<div class="setting"><div><b>${esc(p.name)}</b><small>${!p.baseline?'Accept a source baseline first':p.watch?(p.lastCheck?'Last checked '+stamp(p.lastCheck):'Waiting for first check'):'Off'}</small></div>
   <button type="button" class="secondary" data-id="${p.id}" data-do="watch" ${!p.baseline?'disabled':''}>${p.watch?'Pause':'Enable'}</button></div>`).join('')}</div>
   <div class="setting"><b>Storage</b><span>SQLite · Local only</span></div>
   <p class="hint">Salience stores runs, verdicts and decisions in the .orbit folder inside the Salience installation. Export a run from the reading pane to save its evidence separately.</p>
   <div class="setting"><b>Shortcuts</b><span><kbd>N</kbd> New &nbsp; <kbd>J</kbd> <kbd>K</kbd> Browse &nbsp; <kbd>Ctrl K</kbd> Search</span></div>
   <div class="form-actions"><button data-do="shutdown" type="button" class="secondary">${icon('power',15)}Stop server</button><button data-do="dismiss" type="button" class="primary">Done</button></div>`,'worker-settings')
}
function connect(){
 dialog('Connect a project',`<label>Local project folder<input name="path" placeholder="Folder name" required maxlength="240" autocomplete="off"></label>
 <p class="hint">Enter the name of a folder alongside Salience. Use a local folder without links. Connecting it saves its path and starts no work.</p>
 <div class="form-actions"><button type="button" data-do="dismiss" class="secondary">Cancel</button><button class="primary">Connect project</button></div>`,'connect-project')
}
async function act(action,id){
 const target='missions/'+active+'/'
 switch(action){
 case 'theme':{
   const next=root.dataset.theme==='dark'?'light':'dark'
   root.dataset.theme=next
   try {localStorage.setItem('salience-theme',next)} catch {}
   drawRail()
   if(detail)drawDetail()
   document.querySelector('[data-do=theme]').focus()
   return
 }
 case 'rail':return setRail(!document.body.classList.contains('show-rail'),true)
 case 'back':
   document.body.classList.remove('reading')
   $('list').querySelector('.on')?.focus()
   return
 case 'nav':return navigate(id,scoped(id)?project:0)
 case 'project':return navigate(scoped(mode)?mode:'project',Number(id))
 case 'departments':
   dialog('Edit departments',departmentEditor(state,esc),'departments-form')
   $('departments-form').querySelector('input').focus()
   return
 case 'focus-queue':
   choice=id;limit=40;drawBoard()
   $('records-title')?.focus()
   return
 case 'group':choice=choice===id?'':id;limit=40;drawBoard();return
 case 'more':limit+=40;drawBoard();return
 case 'argus-dismiss':case 'argus-restore':{
   const m=state.missions.find(m=>m.id===Number(id))
   if(!m)return
   const hide=action==='argus-dismiss'
   setDismissed(m,hide)
   drawBoard()
   return toast(hide?'Dismissed in this browser. Restore from Dismissed.':'Restored to the attention queue.')
 }
 case 'argus-ask':{
   await sync(true)
   if(mode!=='argus')return
   dialog('Ask Argus',askArgus({state,project,esc,key,proj,stamp}),'argus-questions')
   $('argus-questions').querySelector('summary').focus()
   return
 }
 case 'argus-handle':{
   const m=await api('missions/'+Number(id))
   if(mode!=='argus')return
   if(m.archived||m.evaluation.summary.verdict==='pass'||running(m)){
     await sync(true)
     return toast('The run changed. Argus has refreshed the queue.')
   }
   return dialog('Argus · '+key(m.id),guidance(m,esc))
 }
 case 'inspect':case 'inspect-eval':
   if(modal.open)modal.close()
   history.pushState(null,'',location.href)
   return navigate(action==='inspect'?'missions':'evals',project,Number(id))
 case 'page-up':
 case 'page-down':{
   const step=action==='page-up'?-1:1
   const item=list[(pageIndex+step)*pageSize]
   if(item){$('list').scrollTop=0;tab=firstTab();return openDetail(item.id,false,false)}
   return
 }
 case 'filter':
 case 'reset':
   pageIndex=0;filter=id||'all';drawListHead();drawList()
   tab=firstTab();return openDetail(list[0]?.id||0,false,false)
 case 'search':
   if(board(mode))await navigate('missions',project)
   pageIndex=0;searching=!searching;query='';drawListHead();drawList()
   if(searching)$('query').focus()
   else return openDetail(list.some(m=>m.id===active)?active:list[0]?.id||0,false,false)
   return
 case 'compare':
   if(mode==='evals' && list.some(m=>m.id===Number(id))){tab='eval';return openDetail(Number(id))}
   return navigate('evals',0,Number(id))
 case 'review':{
   if(!detail?.evaluation.canReview)return
   dialog(detail.review?'Revise verdict':'Record verdict',reviewFields(detail,esc),'review-form')
   $('review-form').dataset.id=detail.id
   $('review-form').dataset.version=detail.review?.version||0
   return
 }
 case 'new':setRail(false);return newMission()
 case 'follow':return newMission(['check','draft'].includes(detail.runner)?detail.runner:'review',detail)
 case 'preview-share':return previewShare()
 case 'refresh-agents':
   modal.querySelector('[data-do="refresh-agents"]').textContent='Checking…'
   await api('providers',{});await sync(true);settings();return
 case 'space-mission':case 'space':case 'spaces':case 'pair':case 'handoff':case 'independent':case 'combine':
   setRail(false)
   return shared.act(action,id)
 case 'workers':
   if(id==='auto')return setWorkers('auto')
   settings(true)
   $('worker-settings').elements.workers.select()
   return
 case 'rescan':
   newMission('scan')
   $('compose').elements.project.value=String(detail.project);return
 case 'connect':return connect()
 case 'settings':return settings()
 case 'watch':
   await api('watch',{project:Number(id),enabled:!proj(Number(id)).watch});await sync(true);settings();return
 case 'dismiss':return modal.close()
 case 'default':await api('default',{runner:id});await sync(true);settings();return
 case 'shutdown':
   if(!window.confirm('Stop the local Salience server? Reopen Salience to start it again.'))return
   await api('shutdown',{});stopped=true;modal.close()
   $('workspace').innerHTML='<div class="empty shutdown">'+brand+'<b>Salience is offline</b><p>Reopen Salience to return to your inbox.</p></div>'
   return
 case 'open':
   if(!list.some(m=>m.id===Number(id)))return navigate('missions',0,Number(id))
   if(mode==='activity'||mode==='evals')tab=firstTab()
   return openDetail(Number(id))
 case 'next':
 case 'prev': {
   const next=list[list.findIndex(m=>m.id===active)+(action==='next'?1:-1)]
   if(next)return openDetail(next.id)
   return
 }
 case 'tab':
   tab=id
   if(!detail)return
   for(const b of document.querySelectorAll('.tabs button')){
     b.classList.toggle('chosen',b.dataset.id===id)
     b.setAttribute('aria-pressed',String(b.dataset.id===id))
   }
   $('content').innerHTML=content(detail)
   $('detail').scrollTop=0
   return
 case 'copy':await navigator.clipboard.writeText(location.origin+'/'+(tab==='eval'?'#evals-':'#mission-')+active);return toast('Run link copied')
 case 'archive':{
   const was=detail.archived
   await api(target+'archive',{});await sync(true);return toast(was?'Restored to inbox':'Run archived')
 }
 case 'stop':
   if(!window.confirm('Stop this run? A new run will require a separate request.'))return
   await api(target+'stop',{});return sync(true)
 case 'decide':{
   const choice=selected.get(active)??0
   await api(target+'decision',{choice})
   selected.delete(active)
   await sync(true)
   toast('Decision saved');return
 }
 default:return ops.act(action,id)
 }
}
function failure(e){
 if(modal.open)$('form-error').textContent=e.message
 else toast(e.message)
}
document.addEventListener('click',async e=>{
 if(e.target===modal && !e.target.closest('form'))modal.close()
 const btn=e.target.closest('button[data-do]')
 if(!btn || busy || btn.disabled)return
 busy=true
 try{await act(btn.dataset.do,btn.dataset.id)}catch(err){failure(err)}finally{busy=false}
})
document.addEventListener('change',e=>{
 if(e.target.id==='scope')navigate(mode,Number(e.target.value)).then(()=>$('scope')?.focus()).catch(failure)
 if(e.target.id==='range'){range=Number(e.target.value);choice='';limit=40;drawBoard()}
})
document.addEventListener('input',e=>{
 if(e.target.name==='answer')selected.set(active,Number(e.target.value))
 if(e.target.id==='note')drafts.set(active,e.target.value)
 if(e.target.id==='query'){
    pageIndex=0
    query=e.target.value
    drawList()
    if(!list.slice(0,pageSize).some(m=>m.id===active))openDetail(list[0]?.id||0,false,false).catch(failure)
 }
})
document.addEventListener('submit',async e=>{
 e.preventDefault()
 if(busy)return
 busy=true
 const f=e.target, field=f.elements
 try{
  if(f.id==='departments-form'){
    saveDepartments(f)
    modal.close()
    if(mode==='team'){choice='';limit=40;drawBoard()}
    toast('Departments saved in this browser.')
  } else if(f.id==='compose'){
   if(f.dataset.needs==='yes'&&!f.dataset.context){
     await previewShare()
     throw new Error('Review what will be shared, then confirm the agent.')
   }
   const {id,peer}=await api('missions',missionBody(f))
   modal.close()
   await sync(true)
   await navigate('inbox',0,id)
   if(peer)await shared.act('space',String(id))
  } else if(f.id==='review-form'){
    const id=Number(f.dataset.id)
    await api('missions/'+id+'/eval',{version:Number(f.dataset.version),verdict:field.verdict.value,reason:field.reason.value})
    modal.close()
    if(mode==='evals' && filter!=='all'){filter='all';drawListHead()}
    await sync(true)
    toast('Verdict saved')
  } else if(f.id==='worker-settings'){
    await setWorkers(field.workers.valueAsNumber)
  } else if(f.id==='connect-project'){
    const {project}=await api('projects',{path:field.path.value})
    modal.close();await sync(true);await navigate('project',project)
    toast('Project connected')
  } else if(f.id==='annotation' && field.note.value.trim()){
    const id=active
    await api('missions/'+id+'/note',{note:field.note.value})
    drafts.delete(id);field.note.value='';tab='overview'
    await sync(true)
    $('detail').scrollTop=$('detail').scrollHeight;toast('Note saved')
  } else await ops.submit(f)
 } catch(err){failure(err)}finally{busy=false}
})
document.addEventListener('keydown',e=>{
 if(modal.open||busy||stopped)return
 if(e.key==='Escape'){
    if(document.body.classList.contains('show-rail'))setRail(false,true)
    else if(searching)act('search')
    else if(document.body.classList.contains('reading'))act('back')
    return
 }
 if(document.body.classList.contains('show-rail'))return
 if(e.ctrlKey||e.metaKey){
   if(e.key.toLowerCase()==='k'){e.preventDefault();act('search')}
   return
 }
 if(e.target.matches('input,textarea,select')||e.altKey)return
 const a=({n:'new',j:'next',k:'prev','/':'search'})[e.key.toLowerCase()]
 if(a){e.preventDefault();act(a).catch(failure)}
})
function routeHash(){
 const [hash,params]=location.hash.split('?')
 const p=proj(Number(new URLSearchParams(params).get('project'))).id||0
 if(board(hash.slice(1)))return navigate(hash.slice(1),p)
 const evals=hash.match(/^#evals(?:-(\d+))?$/)
 if(evals)return navigate('evals',p,Number(evals[1])||0)
 const id=Number(location.hash.split('mission-')[1])
 const linked=state.missions.find(m=>m.id===id)
 return navigate(linked?.archived?'archive':'inbox',0,id)
}
window.addEventListener('hashchange',()=>routeHash().catch(failure))
sync(true).catch(failure)
setInterval(()=>{if(!busy&&!stopped&&!document.hidden)sync().catch(failure)},2000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!stopped)sync().catch(failure)})
