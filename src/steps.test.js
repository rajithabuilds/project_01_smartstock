import test from 'node:test'
import assert from 'node:assert/strict'
import {steps} from './steps.js'
import {inventoryView} from './inventory.js'

const item = {id:'a',stock:1,version:3,name:'A'}
const ok = version=>({confirmed:true,data:[[{...item,version}]]})
test('rapid taps serialize distinct intents and enforce projected bounds',async()=>{
  const calls = []
  const done = Promise.withResolvers()
  const tap = steps(async request=>{
    calls.push(request[2])
    return ok(3+calls.length)
  },()=>{},(...args)=>done.resolve(args))
  tap(item,-1)
  assert.equal(tap(item,-1),false)
  assert.equal(tap({...item,id:'b'},1),false)
  for(let i=0;i<20;i++) tap(item,1)
  assert.equal(calls.length,1)
  assert.deepEqual((await done.promise).slice(1),[21,0])
  assert.equal(new Set(calls.map(c=>c.requestId)).size,21)
  assert.deepEqual(calls.map(c=>c.expectedVersion),Array.from({length:21},(_,i)=>3+i))
  assert.equal(calls[0].reason,'Use')
  assert.equal(calls[1].reason,'Restock')
})
for(const result of [{pending:['original']},{rejected:'Conflict'},ok(5),{confirmed:true,data:null},null]){
  test('stop queued writes on '+JSON.stringify(result),async()=>{
    const done = Promise.withResolvers()
    let calls = 0
    const tap = steps(async()=>{
      calls++
      if (!result) throw Error()
      return result
    },()=>{},(...args)=>done.resolve(args))
    tap(item,1)
    tap(item,1)
    tap(item,-1)
    const [final,count,skipped] = await done.promise
    assert.equal(calls,1)
    assert.equal(count,result?.confirmed?1:0)
    assert.equal(skipped,2)
    assert.equal(final.pending,result?.pending)
  })
}
test('out filter preserves global totals including low at zero',()=>{
  const view = inventoryView([item,{...item,id:'b',stock:0}],0,'','out')
  assert.equal(view.totalStock,'1')
  assert.equal(view.lowStockItems,1)
  assert.deepEqual(view.visibleProducts.map(row=>row.id),['b'])
})
