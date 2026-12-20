export const research = {
  title: 'How to adapt Pyramid for one operator',
  runner: 'research',
  status: 'complete',
  brief: 'Compare Tempo’s internal shared agent platform with the public tools that could support a personal workspace.',
  summary: 'Salience keeps a local record of missions, decisions, checks and patches. Separate workers can inspect the same project in parallel. When a session ends, a fresh worker can use a checkpoint and the decision you recorded.\n\nStart with an integrity check. Add project facts to Memory, then use a review or a draft when a task needs judgment. Use schedules for repeatable checks with a clear limit.\n\nA shared server and remote workers would make sense if collaborators needed access or the workload exceeded one machine. For research, test candidate ideas against independent evidence and reserve separate data for validation.',
  evidence: [
    {label:'Tempo · Pyramid',url:'https://tempo.com/blog/how-we-built-pyramid/',text:'Tempo runs shared remote threads and separates agent coordination from execution. Salience borrows the decision inbox and event history. Multiplayer access and a hosted worker fleet would add overhead for one operator.'},
    {label:'Codex · Non-interactive mode',url:'https://learn.chatgpt.com/docs/non-interactive-mode',text:'A local process can stream JSON events and return a structured report. Salience requests read-only reviews and uses the local CLI login. A new review starts a fresh process.'},
    {label:'Nanocode · Durable agents',url:'https://github.com/nanocodexyz/nanocode',text:'Persistent sessions and remote execution are a useful next step when work has to move between machines. Require a recovery trial on the target machine before changing runners.'},
    {label:'NanoCloud · Worker infrastructure',url:'https://github.com/nanocodexyz/nanocloud',text:'A Postgres and Kubernetes deployment can distribute work and manage isolated workers. Defer until a single local machine is a measured constraint.'},
    {label:'Centaur · Shared operations',url:'https://github.com/paradigmxyz/centaur',text:'Self-hosted team workspaces, access rules and durable workflows are valuable for several operators. A cluster introduces maintenance that a single user does not yet need.'},
    {label:'NanoClimb · Optimization',url:'https://github.com/paradigmxyz/nanoclimb',text:'Fresh workers can improve a candidate under an independent numeric evaluator. Preserve the full trial history and use separate validation. Avoid selecting research by the best backtest.'},
    {label:'NanoEval · Evaluation',url:'https://github.com/nanocodexyz/nanoeval',text:'Useful when the same assignments must be compared across runners and isolated environments. First measure correctness, time, intervention and cost on repeatable local tasks.'},
    {label:'Paradigm · Swarm scaling',url:'https://www.paradigm.xyz/writing/swarm-scaling-laws',text:'Keep durable evidence separate from working context. Test resets against persistent agents on the workload you care about. The published optimization experiments do not establish a universal advantage.'}
  ]
}

export function welcome(ledger, root, runtime, port, scan) {
  const version=runtime?.version
  if (ledger.get('initialized')) return
  const check = ledger.db.prepare('PRAGMA quick_check').get().quick_check
  ledger.tx(()=>{
    const project = ledger.addProject(root)
    const r=ledger.create(project,research)
    ledger.log(r,'Research brief added','Eight sources')
    const s=ledger.create(project,{
      title:'Check local runtime readiness',runner:'system',status:check==='ok'?'complete':'failed',
      summary:(version?'Codex CLI '+version+' detected. Sign-in status · '+(runtime.login||'Unconfirmed')+'. No model request was made.':'Codex CLI was not detected. Local file comparison is available.')+
        '\n\nSalience is using SQLite on this computer. The server listens on the loopback interface. No remote workers are connected.',
      evidence:[
        {label:'Node.js',text:process.version+' · '+process.platform+' '+process.arch},
        {label:'SQLite integrity check',text:'PRAGMA quick_check → '+check},
        {label:'Local service',text:'http://127.0.0.1:'+port},
        {label:'Codex version probe',text:version?'codex-cli '+version:'CLI unavailable'},
        {label:'Codex login status',text:runtime?.login || 'Unconfirmed'}
      ]
    })
    ledger.log(s,'Environment inspected','SQLite · Node.js · Codex version')
    const i=ledger.create(project,{title:'Review the first source baseline',runner:'scan',brief:'Record the current source files so later scans can identify changes.'})
    if (scan.error) {
      ledger.update(i,{status:'failed',summary:scan.error})
      ledger.log(i,'Inventory could not finish',scan.error)
    } else ledger.inventory(i,null,scan)
    const presets = version ? [
      ['codex','Codex CLI','Review a project or investigate a question in read-only mode.'],
      ['scan','Local inspector','Compare source files with an approved baseline, entirely offline.']
    ] : [['scan','Local inspector','Compare project files offline. Codex CLI is unavailable.']]
    const setup=ledger.create(project,{
      runner:'system',kind:'preference',status:'decision',title:'Choose a default runner',
      summary:(version?'Codex CLI '+version+' is installed on this computer. ':'')+
        'Your default is preselected when you create a mission. You can switch runners for each assignment.',
      decision:{question:'Which runner should be selected first?',options:presets.map(p=>p[1]),
        values:presets.map(p=>p[0]),descriptions:presets.map(p=>p[2])},
      evidence:[{label:'What this changes',text:'Only your local preference. Saving it does not send a prompt, run a command or connect another project.'},
        {label:'CLI availability',text:version?'Version '+version+' detected. Sign-in is checked by Codex when you run a review.':'No Codex executable was detected at startup.'}]
    })
    ledger.log(setup,'Decision requested','Choose a default for new missions.')
    ledger.set('initialized','1')
  })
}
