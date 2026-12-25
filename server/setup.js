import process from 'node:process'
import {emitKeypressEvents} from 'node:readline'
import {bootstrap} from './auth.js'

function hidden(prompt,input,output) {
  if (!input.isTTY || !output.isTTY) throw Error('Interactive terminal required')
  output.write(prompt)
  emitKeypressEvents(input)
  input.setRawMode(true)
  input.resume()
  return new Promise((resolve,reject)=>{
    let value = ''
    function keypress(text,key) {
      if (key.name==='return' || (key.ctrl && key.name==='c')) {
        input.off('keypress',keypress)
        input.setRawMode(false)
        input.pause()
        output.write('\n')
        if (key.ctrl) reject(Error('Cancelled'))
        else resolve(value)
      } else if (key.name==='backspace') value=[...value].slice(0,-1).join('')
      else if (text && !key.ctrl && !key.meta && !/\p{Cc}/u.test(text)) value+=text
    }
    input.on('keypress',keypress)
  })
}
export async function setup(db,input=process.stdin,output=process.stdout) {
  if (await db.collection('employees').findOne({})) return
  const password = await hidden('Set manager password (12-128 characters, hidden): ',input,output)
  if (password!==await hidden('Repeat password: ',input,output)) throw Error('Mismatch')
  await bootstrap(db,password)
}
