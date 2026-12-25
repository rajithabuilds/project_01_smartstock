import { MongoClient } from 'mongodb'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { initialProducts } from '../src/inventory.js'

const uri = 'mongodb://127.0.0.1:27017/smartstock_dev'
export async function connect(test = false, env = process.env) {
  if ((env.MONGODB_URI ?? uri) !== uri || (env.PORT ?? '3000') !== '3000' ||
      typeof test !== 'boolean' || (!test && (env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT))) throw Error('Invalid configuration')
  const name = test ? 'smartstock_test_' + randomUUID() : 'smartstock_dev'
  const client = new MongoClient(uri, { directConnection:true, serverSelectionTimeoutMS:2000, socketTimeoutMS:4000 })
  const db = client.db(name)
  function guard() {
    if (db.databaseName !== name || (test ? !/^smartstock_test_[a-f0-9-]{36}$/.test(name) : name !== 'smartstock_dev'))
      throw Error('Unsafe database')
  }
  let initializing = false
  async function close() {
    try { if (test && initializing) { guard(); await db.dropDatabase() } }
    finally { await client.close() }
  }
  try {
    guard()
    const hello = await db.command({ hello:1 })
    if (hello.setName || hello.msg === 'isdbgrid' || !hello.isWritablePrimary) throw Error('Standalone required')
    const events = db.collection('inventoryEvents')
    initializing = true
    await events.createIndex({productId:1, version:-1}, {unique:true})
    await events.createIndex({requestId:1}, {unique:true})
    return {db,events,close}
  } catch (error) { await close(); throw error }
}

export async function seed({events}) {
  for (const {id,name,stock} of initialProducts) {
    const productId = 'seed-' + id
    const key = { productId, version:1 }
    try {
      await events.insertOne({...key, requestId:productId, name, stock, archived:false,
        type:'opening', before:0, after:stock, delta:stock, reason:'Opening balance', timestamp:new Date()})
    } catch (error) {
      if (error.code !== 11000 || !await events.findOne({...key, requestId:productId})) throw error
    }
  }
}
