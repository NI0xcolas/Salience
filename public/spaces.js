import {icon} from './icons.js'

export const agentOf=m=>m.runner==='draft'?(m.provider||'codex'):m.runner
export const agentName=id=>({codex:'Codex',claude:'Claude',antigravity:'Google'})[id]
const mid=m=>m.space||m.id
const finished=m=>!['running','queued','decision'].includes(m.status)
const available=(a)=>a.ready?'':a.login==='Signed out'?' · sign in':a.version?' · check setup':' · install'
export const agentOptions=(agents,selected,exclude,schedule=false)=>Object.entries(agents)
 .filter(([id])=>id!==exclude)
 .map(([id,a])=>`<option value="${id}" ${id===selected?'selected':''} ${(schedule?a.schedule:a.ready)?'':'disabled'}>${a.name}${available(a)}</option>`).join('')

export function spaces({state,project,modal,dialog,api,key,esc,compose,fail}){
  const prose=value=>esc(value).replace(/`([^`\n]+)`/g,'<code>$1</code>')
  const agent=m=>agentName(agentOf(m))||'Local'
  const related=id=>state().missions.filter(m=>mid(m)===id).sort((a,b)=>a.id-b.id)
  const line=(id,action,label)=>`<button type="button" class="textbtn" data-do="${action}" data-id="${id}">${label}</button>`
  const groups=()=>{
    const map=new Map()
    for(const m of state().missions){
      if((project()&&m.project!==project())||(!m.space&&!agentName(agentOf(m))))continue
      const id=mid(m)
      if(!map.has(id))map.set(id,[])
      map.get(id).push(m)
    }
    return map
  }
  function directory(){
    const maps=groups(), byId=new Map(state().missions.map(m=>[m.id,m]))
    dialog('Shared spaces',`<div class="setting"><span>${maps.size} spaces</span>
      <button type="button" class="primary" data-do="pair">${icon('plus',15)}Compare agents</button></div>
      <p class="hint">Ask two agents independently, then compare their answers or pass one draft to the other. Each works in a separate copy.</p>
      <div class="entries">${[...maps].map(([id,rows])=>{
        const first=byId.get(id)||rows[0]
        const project=state().projects.find(p=>p.id===first.project)
        return `<button class="space-link" data-do="space" data-id="${id}" type="button">
          <b>${esc(first.title)}</b><span>${esc(project?.name)} · ${[...new Set(rows.map(agent))].join(' + ')} · ${rows.length} ${rows.length===1?'run':'runs'}</span></button>`
      }).join('')||'<p class="hint">Your first review or draft will appear here.</p>'}</div>`,'spaces')
  }

  function card(m){
    const verdict=m.evaluation.summary.verdict
    const label={pass:'Passed',fail:'Failed',pending:'Pending',review:'Needs review'}[verdict]
    const title=(state().agents[agentOf(m)]?.name||agent(m))+(m.runner==='draft'?' draft':'')
    const missing=agentName(agentOf(m))&&m.status==='complete'&&
      !m.evidence.some(e=>/\.[a-z0-9]{1,10}[:#](?:L)?[1-9]\d*/i.test(e.text))
    const cites=m.evidence.map(e=>`<li>${prose(e.text)}</li>`).join('')
    return `<article class="response">
       <div class="setting"><b>${title}</b><span class="v-${verdict}">${label}</span></div>
       <small>${key(m.id)} · ${esc(m.status[0].toUpperCase()+m.status.slice(1))}${m.model?' · '+esc(m.model):''}</small>
       <p>${prose(m.summary||m.checkpoint?.progress||m.events[0]?.title||'Waiting for a report.')}</p>
       ${missing?'<p class="hint">No file and line citation found. Check source access before relying on this answer.</p>':''}
       ${m.answer?`<p>Decision · ${esc(m.answer)}</p>`:''}
       ${cites?`<details><summary>Evidence (${m.evidence.length})</summary><ul>${cites}</ul></details>`:''}
       <div class="row-actions">${line(m.id,'related','Open mission') }
       ${m.hasPatch?line(m.id,'patch','View patch'):''}
       ${finished(m)?line(m.id,'handoff',m.hasPatch?'Continue draft':'Follow up'):''}</div>
    </article>`
  }
  let request=0
  async function show(id,left,right){
    const opened=modal.open
    const n=++request
    const prior=modal.querySelector('form')
    const rows=related(id)
    if(!rows.length)throw new Error('Space unavailable.')
    const last=rows.at(-1)
    const a=rows.find(m=>m.id===left)||rows.find(m=>m.id===last.peer||m.id===last.parent||m.id===last.independent)||rows[0]
    const b=rows.find(m=>m.id===right)||(a!==last?last:rows.at(-2))
    const [first,second]=await Promise.all([api('missions/'+a.id),b&&api('missions/'+b.id)])
    if(n!==request||modal.querySelector('form')!==prior||opened&&!modal.open)return
    const same=second&&first.fingerprint&&first.fingerprint===second.fingerprint
    const independent=second&&(first.peer===b.id||first.independent===b.id||second.independent===a.id)
    const choices=(selected,other)=>rows.map(row=>`<option value="${row.id}" ${selected===row?'selected':''} ${other===row?'disabled':''}>${key(row.id)} · ${agent(row)} · ${esc(row.title)}</option>`).join('')
    const column=(m,other,label)=>`<div class="answer-column">
      ${second?`<select aria-label="${label} result" name="${label}">${choices(rows.find(row=>row.id===m.id),other)}</select>`:''}
      ${second&&first.brief!==second.brief?`<p class="hint">${esc(m.brief)}</p>`:''}
      ${card(m)}</div>`
    dialog(rows[0].title,`<div class="setting"><span>Shared space · ${key(id)}</span>
      <span>${independent?'Independent reviews':'Linked work'}${second&&first.fingerprint&&second.fingerprint?(same?' · Same source':' · Different source snapshots'):''}</span></div>
      ${(!second||first.brief===second.brief)&&first.brief?`<p class="assignment">${esc(first.brief)}</p>`:''}
      <div class="answers ${second?'paired':''}">${column(first,b,'Left')}${second?column(second,a,'Right'):''}</div>
      <div class="setting">${line(id,'spaces','All spaces')}
      ${second&&finished(first)&&finished(second)?`<button type="button" data-do="combine" class="primary">Ask about both ${icon('arrow',14)}</button>`:''}
      ${!second&&agentName(first.runner)&&first.fingerprint&&finished(first)?line(first.id,'independent','Ask another agent independently'):''}</div>`,'compare')
    const f=modal.querySelector('form')
    f.dataset.space=id
    f.dataset.left=a.id
    f.dataset.right=b?.id||''
    f.dataset.revision=state().revision
    f.dataset.pending=[first,second].some(m=>m&&['queued','running'].includes(m.status))?'yes':'no'
    f.onchange=()=>show(id,Number(f.elements.Left.value),Number(f.elements.Right.value)).catch(fail)
  }
  function refresh(){
    const f=modal.querySelector('#compare')
    if(!modal.open||!f||Number(f.dataset.revision)===state().revision)return
    const {space,left,right}=f.dataset
    if(f.dataset.pending!=='yes')return
    show(Number(space),Number(left),Number(right)).catch(fail)
  }
  async function act(action,id){
    switch(action){
      case 'spaces':return directory()
      case 'space':return show(Number(id))
      case 'space-mission':{
        const m=state().missions.find(m=>m.id===Number(id))
        const other=m.independent||m.peer||m.parent
        return other?show(mid(m),other,m.id):show(mid(m))
      }
      case 'pair':return compose('review',null,{pair:true})
      case 'handoff':
      case 'independent':{
        const m=await api('missions/'+Number(id))
        return compose(m.hasPatch?'draft':'review',m,{independent:action==='independent'})
      }
      case 'combine':{
        const {left,right}=modal.querySelector('#compare').dataset
        return compose('review',await api('missions/'+left),{additional:Number(right)})
      }
    }
  }
  return {act,refresh}
}
