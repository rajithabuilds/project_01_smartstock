import {connect} from './db.js'
import {app} from './app.js'
import process from 'node:process'
try {
  const store = await connect()
  app(store).listen(3000,'127.0.0.1', async error => {
    if (error) { await store.close(); console.error('API unavailable'); process.exitCode = 1 }
    else console.log('API listening on http://127.0.0.1:3000')
  })
} catch { console.error('Check local MongoDB and configuration'); process.exitCode = 1 }
