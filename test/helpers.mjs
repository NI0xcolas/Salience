import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'

export function fixture() {
  const base = process.env.SALIENCE_TEST_SCRATCH || process.env.ORBIT_TEST_SCRATCH
  if (!base || !isAbsolute(base) || /onedrive/i.test(base)) throw Error('Set SALIENCE_TEST_SCRATCH to a local temporary folder.')
  const parent=mkdtempSync(join(base,'salience-test-'))
  const home=join(parent,'Fixture')
  mkdirSync(home)
  writeFileSync(join(home,'first.js'),'v1')
  mkdirSync(join(home,'data'))
  writeFileSync(join(home,'data','heavy.json'),'excluded')
  writeFileSync(join(home,'secrets.json'),'excluded')
  return {parent,home,data:join(parent,'state'),port:0}
}
export async function client(app){
  const get=async key=>(await fetch(app.origin+'/api/'+key)).json()
  const state=await get('state')
  const send=async(key,body,expected=200)=>{
    const r=await fetch(app.origin+'/api/'+key,{method:'POST',headers:{
      'X-Orbit-Token':state.token,'Content-Type':'application/json'},body:JSON.stringify(body)})
    const item=await r.json()
    assert.equal(r.status,expected,item.error)
    return item
  }
  const wait=async(id,status)=>{
    for(let i=0;i<400;i++){
      const item=await get('missions/'+id)
      if(item.status===status)return item
      await new Promise(r=>setTimeout(r,15))
    }
    throw Error('Expected '+id+' to become '+status)
  }
  return {get,send,wait,state}
}

export async function until(test) {
  for(let i=0;i<400;i++){
    if(await test())return
    await new Promise(r=>setTimeout(r,15))
  }
  throw Error('Timed out waiting for condition')
}
