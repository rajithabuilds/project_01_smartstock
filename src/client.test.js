import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mutations} from './mutations.js'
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

test('journal fails closed and never transfers a command across databases',async ()=>{
  const records = new Map()
  const storage = {
    getItem:key=>records.get(key) ?? null,
    setItem:(key,value)=>records.set(key,value),
    removeItem:key=>records.delete(key)
  }
  const locks = {request:(_key,_options,run)=>run(true)}
  const request = ['products','POST',{name:'Sample',stock:2,expectedVersion:0,requestId:randomUUID()}]
  let sends = 0
  const target = {
    scope:()=> 'smartstock:qa:smartstock_test_first',
    api:async ()=>{ sends++; throw Object.assign(Error('stale'),{status:412}) }
  }
  const full = {...storage,setItem:()=>{throw Error('quota')}}
  await assert.rejects(mutations(target,full,locks).save(request))
  assert.equal(sends,0)
  const first = mutations(target,storage,locks)
  assert.deepEqual((await first.save(request)).pending,request)
  assert.equal(sends,1)
  for (const scope of ['smartstock:qa:smartstock_test_second','smartstock:dev:smartstock_dev']) {
    const next = mutations({...target,scope:()=>scope},storage,locks)
    assert.equal(next.pending(),null)
  }
  assert.deepEqual(first.pending(),request)
  assert.equal(sends,1)
})
