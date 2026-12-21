export function welcome(ledger, root, port, scan, agents) {
  const ready=Object.values(agents).filter(a=>a.ready).map(a=>a.name).join(', ')
  if (ledger.get('initialized')) return
  const check = ledger.db.prepare('PRAGMA quick_check').get().quick_check
  ledger.tx(()=>{
    const project = ledger.addProject(root)
    const s=ledger.create(project,{
      title:'Check local runtime readiness',runner:'system',status:check==='ok'?'complete':'failed',
      summary:(ready?'Connected agents · '+ready:'Local scans and integrity checks are ready. To connect an agent, follow the sign-in steps in Settings.')+
        '\n\nSalience stores runs on this computer. This check used no model.',
      evidence:[
        {label:'Node.js',text:process.version+' · '+process.platform+' '+process.arch},
        {label:'SQLite integrity check',text:'PRAGMA quick_check → '+check},
        {label:'Local service',text:'http://127.0.0.1:'+port},
        {label:'Connected agents',text:ready||'Local checks only'},
        ...Object.values(agents).map(a=>({label:a.name,text:a.version?'v'+a.version+' · '+(a.model||a.login):'CLI unavailable'}))
      ]
    })
    ledger.log(s,'Environment inspected','SQLite · Node.js · Agent connections')
    const i=ledger.create(project,{title:'Review the first source baseline',runner:'scan',brief:'Record the current source files so later scans can identify changes.'})
    if (scan.error) {
      ledger.update(i,{status:'failed',summary:scan.error})
      ledger.log(i,'Inventory could not finish',scan.error)
    } else ledger.inventory(i,null,scan)
    const presets=Object.entries(agents).filter(([,a])=>a.ready).map(([id,a])=>
      [id,a.name,'Review source in a separate copy with '+a.name+'.'])
    presets.push(['scan','Local inspector','Compare source files with an approved baseline, entirely offline.'])
    const setup=ledger.create(project,{
      runner:'system',kind:'preference',status:'decision',title:'Choose a default runner',
      summary:'Salience preselects this runner for new runs. You can switch runners for each assignment.',
      decision:{question:'Which runner should be selected first?',options:presets.map(p=>p[1]),
        values:presets.map(p=>p[0]),descriptions:presets.map(p=>p[2])},
      evidence:[{label:'What this changes',text:'Only your local preference. Saving it does not send a prompt, run a command or connect another project.'},
        {label:'CLI availability',text:'Check Settings for the current agent connections.'}]
    })
    ledger.log(setup,'Decision requested','Choose a default for new runs.')
    ledger.set('initialized','1')
  })
}
