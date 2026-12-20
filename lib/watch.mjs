import {createHash} from 'node:crypto'
import {projectPath, inspect} from './inventory.mjs'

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

// A watch never starts a model. Leave one pending review per project.
export function checkWatches(db,parent,time=Date.now()){
  for (const p of watches(db)) {
    if (!p.watch || !p.baseline || time-p.lastCheck<interval) continue
    if(db.list().some(m=>m.project===p.id && m.runner==='scan' && m.status==='decision'))continue
    try {
      const ref=db.reference(p.id)
      const result=inspect(projectPath(p.path,parent),ref)
      const hash=createHash('sha256').update(JSON.stringify([ref.id,result.files])).digest('hex')
      db.tx(()=>{
        db.set('last:'+p.id,String(time))
        if (result.changed && db.get('seen:'+p.id)!==hash) {
          const id=db.create(p.id,{title:'Source changes in '+p.name,runner:'scan',
            brief:'A scheduled local comparison found differences from the last accepted snapshot.'})
          db.inventory(id,ref,result)
        }
        db.set('seen:'+p.id,hash)
      })
    } catch(e) {
      db.tx(()=>{
        db.set('watch:'+p.id,'no')
        const id=db.create(p.id,{runner:'scan',title:'Source watch paused for '+p.name,status:'failed',
          summary:e.message+' Check the project before enabling the watch again.'})
        db.log(id,'Source watch disabled')
      })
    }
  }
}
