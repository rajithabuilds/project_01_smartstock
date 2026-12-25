import {connect, seed} from './db.js'
import process from 'node:process'
try {
  const store = await connect()
  try { await seed(store) } finally { await store.close() }
} catch { console.error('Seed failed. Check local MongoDB and configuration.'); process.exitCode = 1 }
