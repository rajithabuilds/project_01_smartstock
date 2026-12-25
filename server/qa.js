import process from 'node:process'
import {connect,seed} from './db.js'
import {app} from './app.js'

const store = await connect(true)
try {
  await seed(store)
  const server = app(store).listen(3000,'127.0.0.1')
  server.once('error',async () => {
    console.error('QA port unavailable')
    process.exitCode = 1
    await store.close()
  })
  server.once('listening',()=>console.log('QA only',store.db.databaseName))
  process.once('SIGINT',()=>server.close(async ()=>{await store.close()}))
} catch {
  await store.close()
  process.exitCode = 1
}
