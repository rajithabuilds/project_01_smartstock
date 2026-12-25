import {randomUUID} from 'node:crypto'
import {bootstrap} from './auth.js'
import {guard} from './rehearsal/isolated.js'

const passwords = new Map()
export async function testLogin(store,server) {
  guard(store.db)
  const name = store.db.databaseName
  if (!passwords.has(name)) {
    const password = randomUUID()
    await bootstrap(store.db,password)
    passwords.set(name,password)
  }
  const password = passwords.get(name)
  const result = await fetch('http://127.0.0.1:'+server.address().port+'/api/login',{
    method:'POST',headers:{'Content-Type':'application/json','X-SmartStock-Database':store.db.databaseName},
    body:JSON.stringify({username:'manager',password})
  })
  if (!result.ok) throw Error('Test login failed')
  return 'Bearer '+(await result.json()).token
}
