import {spawn} from 'node:child_process'
import {serve} from './server.mjs'

const url='http://127.0.0.1:4317'
async function openSalience(){
  let app
  try {
    app=await serve()
    console.log('Salience is running on '+app.origin)
    console.log('Keep this window open. Use Settings > Stop server to shut down.')
    process.once('SIGINT',app.stop)
    process.once('SIGTERM',app.stop)
  } catch(error) {
    if(error.code!=='EADDRINUSE') throw error
    const state=await (await fetch(url+'/api/state',{redirect:'error',signal:AbortSignal.timeout(4000)})).json()
    if(state.app!=='Salience') throw new Error('Port 4317 is in use by another application.')
    console.log('The Salience server is already running.')
  }
  if (process.platform==='win32' && !process.argv.includes('--no-browser')) {
    const opener=spawn('explorer.exe',[url],{windowsHide:true,stdio:'ignore'})
    opener.on('error',()=>console.log('Open '+url+' in a browser.'))
  } else console.log(url)
}
openSalience().catch(e=>{console.error(e.message);process.exitCode=1})
