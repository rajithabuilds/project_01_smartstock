import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {client} from './client.js'

test('QA never falls back when unavailable, misconfigured or replaced',async ()=>{
  const origin = 'http://127.0.0.1:5174'
  let health
  const calls = []
  const send = async url=>{
    calls.push(url)
    if (!health) throw Error('offline')
    return Response.json(url.endsWith('/health') ? health : [])
  }
  await assert.rejects(client('qa','http://127.0.0.1:5173',send).load())
  assert.equal(calls.length,0)
  const qa = client('qa',origin,send)
  await assert.rejects(qa.load())
  health = {ok:true,environment:'dev',database:'smartstock_dev'}
  await assert.rejects(qa.load())
  health.environment = 'qa'
  await assert.rejects(qa.load())
  await assert.rejects(qa.api('products','POST',{}))
  assert.equal(calls.length,3)
  health.database = 'smartstock_test_'+randomUUID()
  await qa.load()
  const original = qa.scope()
  health.database = 'smartstock_test_'+randomUUID()
  await assert.rejects(qa.load())
  assert.equal(qa.scope(),original)
  assert.ok(calls.every(url=>url.startsWith('http://127.0.0.1:3001/api/')))
})
