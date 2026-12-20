import {icon} from './icons.js'

const labels={pass:'Passed',fail:'Failed',pending:'Pending',review:'Needs review'}
const glyphs={pass:'complete',fail:'failed',pending:'pending',review:'decision'}
const tag=v=>`<span class="verdict v-${v}">${icon(glyphs[v],15)}${labels[v]}</span>`

export function evalList(list,active,{esc,proj,stamp,time,day}) {
  return list.map(m=>{
    const e=m.evaluation
    return `<button class="mission eval-row ${active===m.id?'on':''}" data-do="open" data-id="${m.id}" aria-pressed="${active===m.id}">
      <strong>${esc(m.title)}</strong>
      <span class="preview">${esc(proj(m.project).name)} · ${e.passed} of ${e.total} checks passed${m.archived?' · Archived':''}</span>
      <div class="rowhead">${tag(e.verdict)}<time title="${stamp(m.created)}">${day(m.created)==='Today'?time(m.created):day(m.created)}</time></div>
    </button>`
  }).join('')
}

export function evalCard(m,missions,{esc,key,stamp}) {
  const {summary:e,checks,guidance,canReview}=m.evaluation
  const series=missions.filter(row=>row.evaluation.series===e.series).sort((a,b)=>b.created-a.created||b.id-a.id)
  const line=c=>`<li><span class="v-${c.state}" title="${labels[c.state]}" aria-label="${labels[c.state]}">${icon(glyphs[c.state],17)}</span>
    <div><b>${esc(c.label)}</b><p>${esc(c.detail)}</p></div></li>`
  const row=run=>`<tr class="${run.id===m.id?'current':''}">
    <td><button class="textbtn mono" data-do="compare" data-id="${run.id}" ${run.id===m.id?'aria-current="true"':''} title="${esc(run.title)}">${key(run.id)}</button><small>${stamp(run.created)}</small></td>
    <td>${tag(run.evaluation.verdict)}</td><td>${run.evaluation.passed} / ${run.evaluation.total}</td><td>${run.evaluation.evidence}</td>
    </tr>`
  const match=m.runner==='codex'?'Matching assignments with the same parent in this project.':
    m.runner==='handoff'?'Handoffs with the same title in this project. Verify their scope before comparing.':
    m.runner==='scan'?'Source scans in this project. The accepted baseline can change between scans.':'Matching checks in this project.'
  return `<section class="scorecard" aria-label="Eval card">
    <div class="score-head"><h3>${e.scope}</h3>
    <div class="score-result">${tag(e.verdict)}<small>${e.passed} of ${e.total} checks passed</small></div></div>
    <ul class="check-list">${checks.map(line).join('')}</ul>
    <div class="score-foot"><p class="hint">${esc(guidance)}${m.review?' Last reviewed '+stamp(m.review.at)+'.':''}</p>
    <div class="eval-actions">
      ${canReview?`<button class="primary" data-do="review">${icon('ok',16)}${m.review?'Revise verdict':'Record verdict'}</button>`:''}
      ${m.status==='decision'?'<button class="primary" data-do="tab" data-id="overview">Review decision</button>':''}
      ${e.evidence?`<button class="secondary" data-do="tab" data-id="evidence">${icon('book',15)}View evidence (${e.evidence})</button>`:''}
      ${['failed','interrupted','stopped'].includes(m.status)?'<button class="secondary" data-do="tab" data-id="history">View timeline</button>':''}
    </div></div>
    </section>
    <section class="comparison"><h3>Run history <span>${series.length}</span></h3>
    ${series.length>1?`<p class="hint">${match}</p>
      <div class="runs"><table aria-label="Run comparison"><thead><tr><th>Run</th><th>Verdict</th><th>Checks</th><th>Evidence</th></tr></thead><tbody>${series.map(row).join('')}</tbody></table></div>`:
      `<p class="hint">No other matching runs yet. ${m.runner==='scan'?'Repeat a local scan to compare results here.':m.runner==='handoff'?'Use the same project and handoff title to compare reports.':m.runner==='codex'?'Repeat the same assignment in this project with the same parent to compare results.':'A repeat of this check would appear here.'}</p>`}
    </section>`
}

export function reviewFields(m,esc){
  return `<p class="hint">${esc(m.title)}</p>
    <label>Verdict<select name="verdict" required>
      <option value="">Choose a verdict</option>
      <option value="pass" ${m.evaluation.canPass?'':'disabled'} ${m.review?.verdict==='pass'?'selected':''}>Passed${m.evaluation.canPass?'':' · resolve missing evidence or failed checks'}</option>
      <option value="fail" ${m.review?.verdict==='fail'?'selected':''}>Failed</option>
    </select></label>
    <label>Reason<textarea name="reason" required maxlength="2000" rows="4" placeholder="Which evidence supports your verdict? What is still missing?">${esc(m.review?.reason)}</textarea></label>
    <p class="hint">The timeline keeps each verdict and reason. Saving a review starts no work.</p>
    <div class="form-actions"><button type="button" data-do="dismiss" class="secondary">Cancel</button><button class="primary">Save verdict</button></div>`
}
