import { providerNames, providerOf, isProvider } from './providers.mjs'
import { createHash } from 'node:crypto'

// Only compare the same task in the same project. Follow-ups carry their own context.
function series(m, kind) {
  const task = m.runner==='check' ? [m.automation||null,m.checks||[]] : providerOf(m) ? [providerOf(m),m.model||null,m.brief,m.automation||m.parent||null,m.additional||null,m.checks||[],!!m.memory,!!m.restore] : m.runner==='handoff' ? m.title : null
  return createHash('sha256').update(JSON.stringify([1,m.project,kind,task])).digest('hex')
}

// Bind new operator verdicts to the reviewed assignment and result. Reading,
// archiving and adding a private note do not change the reviewed content.
export function reviewBasis(m) {
  const content=[m.project,m.id,m.title,m.runner,m.provider,m.model,m.brief,m.fingerprint,
    m.parent,m.additional,m.restore,m.sources,
    m.checks,m.verification,m.summary,m.evidence,m.hasPatch,m.decision,m.answer]
  return createHash('sha256').update(JSON.stringify(content)).digest('hex')
}

export function evaluate(m, saved=false) {
  const checks=[], alerts=new Set()
  const add=(label,state,detail)=>checks.push({label,state,detail})
  const items=m.evidence.filter(e=>e.text?.trim())
  const fact=name=>items.find(e=>e.label===name)?.text
  const kind=m.kind==='preference'?'preference':m.runner
  const scope=providerOf(m)?providerNames[providerOf(m)]+(kind==='draft'?' draft':' review'):{
    preference:'Runner selection',system:'Local readiness',scan:'Source inventory',
    research:'Research brief',check:'Source integrity',handoff:'Handoff'
  }[kind]
  const manual=isProvider(kind)||['research','draft','handoff'].includes(kind)
  const result=['complete','decision'].includes(m.status)
  const verified=m.verification||[]
  if(m.provider!=null && m.provider!==providerOf(m)){
    alerts.add('Provider mismatch')
    if(result)add('Assigned provider','fail','The recorded provider does not match the assigned runner.')
  }
  for(const check of verified){
    if(check.state==='pass')continue
    if(check.label==='Source isolation')
      alerts.add(check.state!=='fail'?'Isolation unconfirmed':isProvider(kind)?'Reviewer changed files':'Source copy changed')
    else if(check.label==='Workspace integrity')alerts.add('Workspace verification failed')
    else if(check.label==='Draft changes')alerts.add('No draft changes')
    else if(check.label==='JS and JSON syntax')alerts.add(check.state==='fail'?'Syntax check failed':'No syntax coverage')
    else alerts.add('File check failed')
  }
  function addVerification(){
    checks.push(...verified)
    // Older reports predate private workspaces. Require the isolation check
    // for fingerprinted runs and one result per selected file criterion.
    if(verified.some(c=>c.state==='fail'))return
    const expected=kind==='draft'?'Draft changes':'Source isolation'
    const paths=verified.map(c=>c.label)
    const missing=(m.checks||[]).some(rule=>{
      const index=paths.indexOf(rule.path)
      if(index<0)return true
      paths.splice(index,1)
      return false
    })
    if(missing || (m.fingerprint&&!paths.includes(expected)) || (kind==='check'&&!verified.length)){
      alerts.add('Verification missing')
      add('Independent checks','fail','A required verification result is missing. Run the assignment again.')
    }
  }
  let guidance, canReview=false, canPass=false
  if (!result) {
    const waiting=['queued','running'].includes(m.status)
    add('Final result',m.status==='failed'?'fail':'pending', waiting?'Waiting for the runner to finish.':m.summary || 'No result recorded.')
    if(!waiting && isProvider(kind))checks.push(...verified)
    if(m.timedOut)alerts.add('Agent time limit reached')
    guidance=waiting?'Checks will appear when the run finishes.':'This run produced no assessable result. Inspect the timeline before retrying.'
  } else if (kind==='preference') {
    const recorded=Boolean(m.answered && m.decision.options.includes(m.answer))
    add('Default selected',recorded?'pass':'pending',recorded?m.answer:'Choose a runner in Overview.')
    guidance='This records your preference. Runner availability is checked separately.'
  } else if (kind==='system') {
    const integrity=fact('SQLite integrity check'), cli=fact('Codex version probe'), auth=fact('Codex login status')
    add('Database integrity',!integrity?'review':integrity==='PRAGMA quick_check → ok'?'pass':'fail',integrity||'No integrity check recorded.')
    const agents=fact('Connected agents')
    if(agents)add('Agent connections',agents==='Local checks only'?'review':'pass',agents)
    else {
      // Historical readiness cards predate the provider list.
      add('CLI detected',!cli?'review':/^codex-cli \d/.test(cli)?'pass':'fail',cli||'No version recorded.')
      add('Sign-in confirmed',['ChatGPT','API key'].includes(auth)?'pass':auth==='Signed out'?'fail':'review',auth||'No sign-in information.')
    }
    guidance='Startup checks only. No model request was made. Local scans work without the CLI.'
  } else if (kind==='scan') {
    add('Snapshot saved',saved?'pass':'fail',saved?(fact('Scan scope')?.split('\n').at(-1) || 'A file manifest is stored locally.'):'No stored file manifest.')
    const decision=m.status==='decision'
    const accepted=Boolean(m.answered && m.answer===m.decision?.options[0])
    const same=Boolean(m.previous && !m.decision)
    add('Baseline',decision?'pending':same||accepted?'pass':'review',decision?
      (m.previous?'Changes detected. Review the differences in Overview.':'Review the first snapshot in Overview.'):
      same?'Eligible files matched the accepted baseline.':accepted?'Snapshot accepted for subsequent comparisons.':
      m.previous?'Changes remain outside the accepted baseline.':'No baseline was accepted.')
    guidance='This checks the saved inventory and baseline decision. It cannot establish that the code works.'
  } else if (kind==='check') {
    addVerification()
    guidance='These checks cover the copied source and the criteria you selected. Runtime behavior still needs tests.'
  } else if (manual) {
    addVerification()
    if(!items.length)alerts.add('Missing evidence')
    if(kind==='draft'&&!m.hasPatch)alerts.add('Missing draft patch')
    if(kind==='draft')add('Reviewable patch',m.hasPatch?'pass':'fail',m.hasPatch?'A patch is available in Overview.':'No eligible patch was produced.')
    const report=Boolean(m.summary?.trim())
    add('Result recorded',report?'pass':'fail',report?'A written result is available in Overview.':'The result is empty.')
    add('Supporting evidence',items.length?'pass':'review',items.length?
      `${items.length} ${items.length===1?'item':'items'} attached. Check the sources against the claim.`:
      'No supporting evidence was attached. Request a new report with sources.')
    if (m.decision) add('Decision recorded',m.answered?'pass':'pending',m.answer||'Answer the outstanding question in Overview.')
    canReview=!m.archived && m.status==='complete' && report
    canPass=canReview && checks.every(c=>c.state==='pass')
    if(m.review?.basis && m.review.basis!==reviewBasis(m)){
      alerts.add('Review out of date')
      add('Operator review','review','The assignment or result changed after review. Inspect it and record a fresh verdict.')
    } else add('Operator review',m.review?.verdict||'review',m.review?.reason||'Does the evidence support the conclusion and answer the assignment?')
    guidance=m.archived?'Restore the mission to revise its review.':m.status==='decision'?'Resolve the open decision before recording a verdict.':
      'Review the conclusion against its evidence. A failed file check blocks a passing verdict.'
  }
  const verdict=['fail','pending','review'].find(v=>checks.some(c=>c.state===v)) || (checks.length?'pass':'review')
  const summary={scope,verdict,passed:checks.filter(c=>c.state==='pass').length,total:checks.length,
    evidence:items.length,series:series(m,kind),alerts:Object.freeze([...alerts])}
  return {summary,checks,guidance,canReview,canPass}
}
