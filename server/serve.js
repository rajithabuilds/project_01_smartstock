import {isolatedStore} from './rehearsal/isolated.js'
import {reconcile} from './audit.js'
import {setup} from './setup.js'
import process from 'node:process'
import {once} from 'node:events'
import {connect,seed} from './db.js'
import {app} from './app.js'
import {targets,databaseMode} from '../environments.js'

export async function serve(mode) {
  let store, server, closing
  function stop() {
    closing ??= (async ()=>{
      if (server?.listening) await new Promise(resolve=>server.close(resolve))
      await store?.close()
    })().catch(()=>{
      console.error('Cleanup failed. Check local MongoDB.')
      process.exitCode = 1
    })
    return closing
  }
  try {
    const {port} = targets[mode]
    store = mode === 'qa' ? await isolatedStore('interactive-qa') : await connect(false)
    if (databaseMode(store.db.databaseName) !== mode) throw Error('Wrong database')
    await setup(store.db)
    await reconcile(store.db)
    if (mode === 'qa') await seed(store)
    server = app(store).listen(port,'127.0.0.1')
    await once(server,'listening')
    console.log(mode,store.db.databaseName,'http://127.0.0.1:'+port)
    for (const signal of ['SIGINT','SIGTERM','SIGBREAK']) process.once(signal,stop)
  } catch {
    process.exitCode = 1
    console.error('API startup failed. Check matching passwords, terminal, port and local MongoDB.')
    await stop()
  }
}
