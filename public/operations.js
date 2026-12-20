import {agentOptions} from './spaces.js'
import {icon} from './icons.js'

const frequencies=new Map([[15,'Every 15 minutes'],[60,'Hourly'],[360,'Every 6 hours'],[1440,'Daily'],[0,'On source change']])
const button=(action,id,label,kind='textbtn')=>`<button type="button" class="${kind}" data-do="${action}" data-id="${id}">${label}</button>`
const actions=label=>`<div class="form-actions">${button('dismiss','','Cancel','secondary')}<button class="primary">${label}</button></div>`

export function operations({state,project,dialog,api,sync,esc,stamp,key,open,modal}){
 const projects=(selected,locked=false)=>`<label>Project<select name="project" ${locked?'disabled':''}>${state().projects.map(p=>
   `<option value="${p.id}" ${selected===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label>`
 const criteria=(checks=[])=>`<details class="criteria" ${checks.length?'open':''}>
   <summary>File checks <span>Optional</span></summary>
   <p class="hint">Check up to 12 files in the worker copy. Use one rule per line. Text matches are case sensitive.</p>
   <textarea name="criteria" aria-label="File checks" rows="3" spellcheck="false" placeholder="README.md | exists&#10;server.js | contains | listen&#10;server.js | excludes | TODO">${esc(checks.map(c=>[c.path,c.op,c.value].filter(Boolean).join(' | ')).join('\n'))}</textarea></details>`
 function parseChecks(field){
   return field.value.split('\n').filter(s=>s.trim()).map((s,i)=>{
     const [path,op,...rest]=s.split('|')
     if(!path.trim()||!op||!['exists','contains','excludes'].includes(op.trim())||
        (op.trim()==='exists'?rest.length:!rest.join('|').trim()))throw new Error('Check line '+(i+1)+'. Use file | exists, file | contains | text, or file | excludes | text.')
     return {path:path.trim(),op:op.trim(),value:rest.join('|').trim()}
   })
 }
 function memory(p,q=''){
   dialog('Project memory',`${projects(p)}
    <div class="pair search-row"><input type="search" aria-label="Search memory" name="q" maxlength="500" value="${esc(q)}" placeholder="Search facts, reports and decisions"><button class="secondary">Search</button></div>
    <div class="setting"><span id="matches" aria-live="polite">Searching…</span>${button('remember','',icon('plus',15)+'Save a fact')}</div>
    <div class="entries" id="matches-list"></div>
    <p class="hint">Only this project’s results appear. Private notes stay out of search. You choose when a mission can use memory.</p>`,'memory')
   const form=modal.querySelector('form')
   form.elements.project.onchange=()=>form.requestSubmit()
   form.elements.q.focus()
   return results(form)
 }
 async function results(form){
   const {project,q}=form.elements
   const items=await api('memory?project='+project.value+'&q='+encodeURIComponent(q.value))
   if(!form.isConnected)return
   form.querySelector('#matches').textContent=items.length===40?'Top 40 results':items.length+' result'+(items.length===1?'':'s')
   form.querySelector('#matches-list').innerHTML=items.map(x=>`<article>
     <div class="setting"><b>${esc(x.title)}</b>${x.kind==='memory'?button('forget',x.id,'Forget'):button('related',x.id,key(x.id)+icon('arrow',14))}</div>
     ${x.body.length>260?`<details><summary>${esc(x.body.slice(0,160))}…</summary><p>${esc(x.body)}</p></details>`:`<p>${esc(x.body)}</p>`}
   </article>`).join('')||'<p class="hint">No matching facts or reports. Try fewer words or save a fact.</p>'
 }
 function automations(p){
   const rules=state().automations.filter(r=>r.project===p)
   dialog('Automations',`${projects(p)}
     <div class="setting"><span>${rules.filter(r=>r.enabled).length} enabled</span>${button('add-rule',p,icon('plus',15)+'New automation','primary')}</div>
     <div class="entries">${rules.map(r=>`<article><div class="setting"><b>${esc(r.name)}</b><span class="${r.enabled?'complete':''}">${r.enabled?'Enabled':'Paused'}</span></div>
       <p>${frequencies.get(r.every)} · ${r.runner==='check'?'Local checks':esc(state().agents[r.runner]?.name)+' · '+esc(r.model||r.login)} · ${r.remaining} left</p>
       <p>${r.reason||(!r.every?(r.pending?'Change waiting':'Waiting for a changed scan'):'Next due '+stamp(r.next))}</p>
       <details><summary>Instructions and checks</summary><p>${esc([r.brief,...r.checks.map(c=>[c.path,c.op,c.value].filter(Boolean).join(' · '))].join('\n'))}</p></details>
       <div class="row-actions">${r.last?button('related',r.last,'Last run · '+key(r.last)):''}
       ${r.remaining?button(r.enabled?'pause':'enable',r.id,r.enabled?'Pause':'Resume'):state().missions.some(m=>m.id===r.last&&m.status==='queued')?button('pause',r.id,'Cancel queued run'):''}${button('remove',r.id,'Remove')}</div></article>`).join('')||
       '<p class="hint">No automations yet. Run local checks on a schedule or request a review when a scan finds changes.</p>'}</div>
     <p class="hint">Runs while Salience is open. Source changes require a scan against an accepted baseline. Enable Source watch in Settings for automatic scans. Pausing cancels queued work. Active runs can finish.</p>`,'rules')
   modal.querySelector('select').onchange=e=>automations(Number(e.target.value))
 }
 function createRule(p){
   dialog('New automation',`${projects(p)}
     <label>Name<input name="title" placeholder="Morning integrity check" required maxlength="100"></label>
     <label>Run<select name="runner"><option value="check">Local integrity checks</option>${agentOptions(state().agents,null,null,true)}</select></label>
     <div class="pair"><label>Trigger<select name="every">${[...frequencies].map(([n,l])=>`<option value="${n}">${l}</option>`).join('')}</select></label>
     <label>Run limit<input type="number" name="budget" min="1" max="100" value="1" required></label></div>
     <p class="hint" id="trigger-help"></p>
     <label hidden>Assignment<textarea name="brief" rows="3" maxlength="4000"></textarea></label>
     ${criteria()}
     <label hidden class="confirm"><input type="checkbox" name="confirm"><span>Allow up to <strong id="allowance"></strong> scheduled reviews with <strong id="scheduled-agent"></strong>. Project content may go to the model.</span></label>
     ${actions('Enable automation')}`,'rule')
   const f=modal.querySelector('form'),{runner,brief,budget,confirm,every}=f.elements
   f.dataset.key=crypto.randomUUID()
   const update=()=>{
     const ai=runner.value!=='check'
     const a=state().agents[runner.value]
     f.querySelector('#scheduled-agent').textContent=a?a.name+' · '+(a.model||a.login):''
     for(const field of [brief,confirm]){
       field.required=ai
       field.parentElement.hidden=!ai
     }
     budget.max=ai?10:100
     confirm.checked=false
     f.querySelector('#allowance').textContent=budget.value||'—'
     f.querySelector('#trigger-help').textContent=Number(every.value)?
       'First run after one interval. Missed intervals trigger at most one run on restart.':
       'A changed scan against an accepted baseline starts a run. Enable Source watch in Settings to scan every 15 minutes.'
   }
   for(const control of [runner,budget,every,f.elements.project,brief,f.elements.criteria])control.oninput=update
   update()
 }
 async function act(action,id){
   const form=modal.querySelector('form')
   switch(action){
    case 'memory':return memory(project())
    case 'remember':
      return dialog('Save a fact',`${projects(Number(form.elements.project.value))}
        <label>Title<input required name="title" maxlength="120" placeholder="Where to find the full dataset"></label>
        <label>Fact<textarea required name="body" rows="5" maxlength="4000"></textarea></label>
        <p class="hint">Facts can be shared with a selected agent when you enable memory. Keep credentials out.</p>${actions('Save fact')}`,'fact')
    case 'forget':
      if(!window.confirm('Remove this fact from future searches? Previous reports stay as recorded.'))return
      await api('memory',{action:'forget',id:Number(id),project:Number(form.elements.project.value)})
      return results(form)
    case 'automations':return automations(project())
    case 'add-rule':return createRule(Number(id))
    case 'pause':
    case 'enable':
    case 'remove':{
      const rule=state().automations.find(r=>r.id===id)
      if(!rule)throw new Error('Reopen automations to see the latest list.')
      if(action==='remove'&&!window.confirm('Remove this automation? Queued work will stop. Active runs can finish.'))return
      const paid=action==='enable'&&rule.runner!=='check'
      if(paid&&!window.confirm('Allow up to '+rule.remaining+' more reviews with '+state().agents[rule.runner].name+' · '+(state().agents[rule.runner].model||state().agents[rule.runner].login)+'?'))return
      await api('automations',{id,action,confirm:paid})
      await sync(true)
      return automations(rule.project)
    }
    case 'related':modal.close();return open(Number(id))
    case 'patch':{
      const href='/api/missions/'+Number(id)+'/patch'
      const res=await fetch(href)
      if(!res.ok)throw new Error('Patch unavailable. Refresh the mission.')
      return dialog('Draft · '+key(Number(id)),`<p class="hint">Review this diff before applying anything. A checkpoint can predate final checks.</p>
        <pre class="diff">${esc(await res.text())}</pre><div class="form-actions"><a href="${href}" class="primary" download>${icon('download',16)}Download patch</a></div>`)
    }
   }
 }
 async function submit(form){
   if(form.id==='memory')return results(form)
   const f=form.elements
   if(form.id==='fact'){
     const p=Number(f.project.value)
     await api('memory',{action:'remember',project:p,title:f.title.value,body:f.body.value})
     return memory(p)
   }
   if(form.id==='rule'){
     const p=Number(f.project.value)
     await api('automations',{requestId:form.dataset.key,name:f.title.value,project:p,runner:f.runner.value,every:Number(f.every.value),
       budget:Number(f.budget.value),confirm:f.confirm.checked,brief:f.brief.value,checks:parseChecks(f.criteria)})
     await sync(true)
     return automations(p)
   }
 }
 function progress(m){
   const c=m.checkpoint
   const progress=c?[c.planned?c.completed+' / '+c.planned+' steps':'',c.steps?c.steps+' commands':'',
     c.failed?c.failed+' unconfirmed':'',c.edits?c.edits+' edits':''].filter(Boolean).join(' · '):''
   const related=state().missions.filter(row=>row.parent===m.id)
   const failed=m.verification?.filter(c=>c.state!=='pass').length
   return `${failed?`<div class="working"><b class="v-fail">${failed} ${failed===1?'check needs':'checks need'} attention</b>${button('tab','eval','See eval')}</div>`:''}
    ${m.hasPatch?`<div class="working"><span>${m.verification?'File checks passed':'Checkpoint · final checks pending'}</span>${button('patch',m.id,'View patch','secondary')}</div>`:''}
    ${c?`<div class="checkpoint"><b>Last checkpoint</b><small>${esc(progress||c.phase)}</small>${c.progress?`<p>${esc(c.progress)}</p>`:''}</div>`:''}
    ${m.sources?.length?`<p class="hint">Memory used · ${m.sources.map(x=>esc(x.title)+(x.verdict?' ('+esc(x.verdict)+')':'')).join(' · ')}</p>`:''}
    <div class="row-actions">${m.automation?button('automations','','Automations'):''}
    ${m.parent?button('related',m.parent,'From '+key(m.parent)):''}
    ${related.map(row=>button('related',row.id,'Follow-up · '+key(row.id))).join('')}</div>`
 }
 return {act,submit,projects,progress,criteria,parseChecks}
}
