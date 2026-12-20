import {createHash} from 'node:crypto'
import {projectPath} from './inventory.mjs'
import { inspectAsync } from './workspace.mjs'

export const interval=15*60*1000

export function watches(db) {
  return db.projects().map(p=>({...p,watch:db.get('watch:'+p.id)==='yes',lastCheck:Number(db.get('last:'+p.id)||0)}))
}

export function setWatch(db,project,enabled) {
  if(enabled && !db.project(project).baseline) throw new Error('Accept a baseline for this project first.')
  db.tx(()=>{
    db.set('watch:'+project, enabled?'yes':'no')
    db.set('last:'+project,'0')
    db.set('seen:'+project,'')
  })
}

// One unresolved scan per project. Emit the event only after its snapshot commits.
export async function checkWatches(db,parent,time=Date.now(),signal,onChange=()=>{}){
  for (const p of watches(db)) {
    if (!p.watch || !p.baseline || time-p.lastCheck<interval) continue
    const pending=()=>db.list().some(m=>m.project===p.id && m.runner==='scan' && m.status==='decision')
    if(pending())continue
    try {
      const ref=db.reference(p.id)
      const result=await inspectAsync(projectPath(p.path,parent),ref,signal)
      if(signal?.aborted)return
      if(db.get('watch:'+p.id)!=='yes'||db.project(p.id).baseline!==ref.id||pending())continue
      let changed
      const hash=createHash('sha256').update(JSON.stringify([ref.id,result.files])).digest('hex')
      db.tx(()=>{
        db.set('last:'+p.id,String(time))
        if (result.changed && db.get('seen:'+p.id)!==hash) {
          const id=db.create(p.id,{title:'Source changes in '+p.name,runner:'scan',
            brief:'A scheduled local comparison found differences from the last accepted snapshot.'})
          db.inventory(id,ref,result)
          changed=id
        }
        db.set('seen:'+p.id,hash)
      })
      if(changed)onChange(db.find(changed))
    } catch(e) {
      if(signal?.aborted)return
      db.tx(()=>{
        db.set('watch:'+p.id,'no')
        const id=db.create(p.id,{runner:'scan',title:'Source watch paused for '+p.name,status:'failed',
          summary:e.message+' Check the project before enabling the watch again.'})
        db.log(id,'Source watch disabled')
      })
    }
  }
}
