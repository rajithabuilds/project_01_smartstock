import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {testLogin} from '../testLogin.js'
import {app} from '../app.js'
import {seed} from '../db.js'
import {Invalid} from '../products.js'
import {sandbox} from './isolated.js'
import {convert} from './domain.js'
import {migrate,open,backup,restore} from './journal.js'

test('exact conversions and bounds',()=>{
  assert.equal(convert('1.025','kg','g'),1025)
  assert.equal(convert('0.001','L','mL'),1)
  assert.equal(convert('9007199254740991','pieces','pieces'),Number.MAX_SAFE_INTEGER)
  for (const args of [['1.1','pieces','pieces'],['-1','g','g'],['1','L','g'],
    ['9007199254740992','g','g'],['0.0001','kg','g'],['1e3','g','g'],[1,'g','g']])
    assert.throws(()=>convert(...args),Invalid)
})

async function serve(t,store) {
  const server = app(store).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(done=>server.close(done)))
  const Authorization = await testLogin(store,server)
  return async (path,method='GET',body,status=200)=>{
    const response = await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method,body:JSON.stringify(body),headers:{Authorization,'Content-Type':'application/json',
        'X-SmartStock-Database':store.db.databaseName}})
    const context=method+' '+path+' returned '+response.status+' expected '+status
    if (Array.isArray(status)) assert.ok(status.includes(response.status),context)
    else assert.equal(response.status,status,context)
    return response.status<300 ? response.json() : response.text()
  }
}
const cmd = (expectedVersion,fields={})=>({requestId:randomUUID(),expectedVersion,...fields})
const line = (productId,delta,expectedVersion=1)=>({productId,delta,expectedVersion,base:'pieces'})
const transfer = (...lines)=>({kind:'transfer',requestId:randomUUID(),lines})
const conflict = e=>e.code===11000

test('isolated migration, concurrency, restart and recovery',async t=>{
  await assert.rejects(open({databaseName:'smartstock_dev'}),/Disposable/)
  const box = await sandbox()
  t.after(box.close)
  const source = await box.fresh()
  const events = source.collection('inventoryEvents')
  await events.createIndex({requestId:1},{unique:true})
  await events.createIndex({productId:1,version:-1},{unique:true})
  await seed({events})
  const old = await serve(t,{db:source,events})
  const settings = 'settings/inventory', path = 'products/seed-1', moves = path+'/movements'
  const use = cmd(1,{delta:-2}), threshold = cmd(0,{threshold:7})
  const original = await old(moves,'POST',use)
  await old(path,'DELETE',cmd(2))
  await old(settings,'PUT',threshold)
  const snapshot = await events.find().sort({productId:1,version:1}).toArray()
  t.diagnostic('Frozen synthetic source rows='+snapshot.length)
  await t.test('bad source signature leaves no usable target',async()=>{
    const bad = await box.fresh(), target = await box.fresh()
    await bad.collection('inventoryEvents').insertMany(snapshot.map(e=>
      e.requestId === use.requestId ? {...e,signature:snapshot.find(row=>row.requestId===threshold.requestId).signature} : e))
    await assert.rejects(migrate(bad,target),Invalid)
    assert.deepEqual(await target.listCollections().toArray(),[])
    await assert.rejects(open(target),Invalid)
  })
  const db = await box.fresh()
  const store = await migrate(source,db)
  t.diagnostic('Verified import rows='+((await store.read()).next-1))
  const api = await serve(t,store)
  await t.test('unchanged legacy history, archive, settings and replay',async()=>{
    await assert.rejects(migrate(source,db),Invalid)
    assert.deepEqual((await db.collection('journal').find().sort({_id:1}).toArray()).map(r=>r.effects[0]),snapshot)
    assert.deepEqual(await api('products'),await old('products'))
    assert.deepEqual(await api(moves),await old(moves))
    assert.deepEqual(await api(moves,'POST',use),original)
    await api(moves,'POST',{...use,delta:-1},409)
    await api(moves,'POST',cmd(3,{delta:1}),404)
    assert.deepEqual(await api(settings,'PUT',threshold),{version:1,threshold:7})
    assert.equal((await store.read()).state.get('seed-2').stage,'unknown')
  })
  const register = async(stage,stock)=>(await store.execute(cmd(0,{
    kind:'register',name:'Synthetic',stage,base:'pieces',stock})))[0].productId
  const raw = await register('raw',10), cooked = await register('cooked',0)
  const batch = ()=>transfer(line(raw,-1),line(cooked,1))
  await t.test('invalid lines cannot partially apply',async()=>{
    const before = await store.read()
    for (const bad of [[],[line(raw,-1)],[line(raw,-1),line(raw,1)],
      [line(raw,-11),line(cooked,1)],[line(raw,-1),line(cooked,0.5)],
      [line(raw,-1),line(cooked,0)],[line(raw,-1),line('missing',1)],
      [line(raw,-1),line('seed-1',1,3)],[line(raw,-1),line('seed-2',1)],
      [line(raw,-1),line(cooked,1,2)],[line(raw,-1),{...line(cooked,1),base:'g'}],
      [line(raw,-1),line(cooked,Number.MAX_SAFE_INTEGER+1)]])
      await assert.rejects(store.execute(transfer(...bad)),e=>e instanceof Invalid || conflict(e))
    assert.deepEqual(await store.read(),before)
  })
  const other = await open(db)
  const one = batch()
  await t.test('100 identical retries across two writers apply once',async()=>{
    const before = (await store.read()).next
    const results = await Promise.all(Array.from({length:100},(_,i)=>(i%2?store:other).execute(one)))
    for (const result of results) assert.deepEqual(result,results[0])
    assert.equal((await store.read()).next,before+1)
    await assert.rejects(other.execute({...one,lines:[]}),conflict)
    await api(settings,'PUT',{...threshold,requestId:one.requestId},409)
  })
  await t.test('100 competing one-unit transactions against 10 portions',async()=>{
    const a = await register('raw',10), b = await register('cooked',0)
    const before = (await store.read()).next
    const results = await Promise.all(Array.from({length:100},async(_,i)=>{
      const writer = i%2 ? store : other
      for (let version=1;version<=11;version++) {
        try {
          await writer.execute(transfer(line(a,-1,version),line(b,1,version)))
          return true
        } catch (error) {
          if (version===11 && error instanceof Invalid) return false
          if (!conflict(error)) throw error
        }
      }
      assert.fail('unexpected version')
    }))
    const {state,next} = await store.read()
    assert.equal(results.filter(Boolean).length,10)
    assert.equal(next-before,10)
    assert.equal(state.get(a).stock,0)
    assert.equal(state.get(b).stock,10)
  })
  await t.test('API and domain races, settings and classification',async()=>{
    const classify = cmd(1,{kind:'classify',productId:'seed-2',stage:'raw',base:'g'})
    await store.execute(classify)
    await assert.rejects(store.execute({...classify,requestId:randomUUID(),expectedVersion:2}),Invalid)
    await Promise.all([api('products/seed-2/movements','POST',cmd(2,{delta:1})),
      api(settings,'PUT',cmd(1,{threshold:0})),store.execute(transfer(line(raw,-1,2),line(cooked,1,2)))])
    const {state} = await store.read()
    assert.equal(state.get('seed-2').base,'g')
    assert.equal(state.get('seed-2').stock,21)
    assert.equal(state.get('_settings').threshold,0)
    await api('products/'+raw+'/movements','POST',cmd(2,{delta:-1}),409)
    assert.equal((await api('products/'+raw+'/movements?limit=1')).nextBeforeVersion,3)
  })
  await t.test('one-tap and multi-product writes compete for the same last unit',async()=>{
    const a = await register('raw',1), b = await register('cooked',0)
    const before = (await store.read()).next
    const [single,multi] = await Promise.allSettled([
      api('products/'+a+'/movements','POST',cmd(1,{delta:-1}),[200,409]),
      other.execute(transfer(line(a,-1),line(b,1)))])
    assert.equal(single.status,'fulfilled')
    if (multi.status==='rejected') assert.ok(conflict(multi.reason))
    const {state,next} = await store.read()
    assert.equal(next,before+1)
    assert.equal(state.get(a).stock,0)
    assert.equal(state.get(b).stock,multi.status==='fulfilled' ? 1 : 0)
    assert.equal(single.value==='Conflict',multi.status==='fulfilled')
  })
  await t.test('typed movements retain reconciliation inputs in exact base units',async()=>{
    const id = await register('cooked',3)
    const movements = [['delivery',5],['sale',-2],['waste',-1],['adjustment',1]]
    for (const [i,[kind,delta]] of movements.entries())
      await store.execute({requestId:randomUUID(),kind,lines:[line(id,delta,i+1)]})
    const {state,history} = await store.read()
    assert.equal(state.get(id).stock,6)
    assert.deepEqual(history.filter(e=>e.productId===id).map(e=>[e.type,e.delta]),[['opening',3],...movements])
  })
  await t.test('lost acknowledgement, reopen, verified restore and continued writes',async()=>{
    const lost = transfer(line(raw,-1,3),line(cooked,1,3))
    await store.execute(lost)
    assert.deepEqual(await events.find().sort({productId:1,version:1}).toArray(),snapshot)
    t.diagnostic('Before restart next sequence='+ (await store.read()).next)
    const recoveredDb = await box.restart(db)
    const restarted = await open(recoveredDb)
    const before = await restarted.read()
    assert.deepEqual(await restarted.execute(lost),before.requests.get(lost.requestId).effects)
    const {bytes,checksum} = await backup(recoveredDb)
    const recovery = await sandbox()
    t.after(recovery.close)
    const target = await recovery.fresh()
    assert.throws(()=>restore(target,bytes.subarray(1),checksum),Invalid)
    await assert.rejects(open(target),Invalid)
    t.diagnostic('Restart recovered next='+before.next+' backup bytes='+bytes.length)
    const restored = await restore(target,bytes,checksum)
    assert.deepEqual(await restored.read(),before)
    await restored.execute(lost)
    const recovered = await serve(t,restored)
    assert.deepEqual(await recovered(moves,'POST',use),original)
    assert.deepEqual(await recovered(settings),{threshold:0,version:2})
    assert.deepEqual(await restored.read(),before)
    await restored.execute(transfer(line(raw,-1,4),line(cooked,1,4)))
    assert.equal((await restored.read()).state.get(raw).stock,6)
    await target.collection('journal').deleteOne({_id:2})
    await assert.rejects(open(target),Invalid)
  })
})

test('Phase 4 route variants, reason integrity and Unicode safety',async t=>{
  const box = await sandbox()
  t.after(box.close)
  const db = await box.fresh(), events = db.collection('inventoryEvents')
  await seed({events})
  const old = await serve(t,{db,events})
  const product = 'PrOdUcTs/%73eed-1/', moves = product+'MoVeMeNtS/'
  const commands = [
    ['products/','POST',cmd(0,{name:'Caf\u00e9 \ud83c\udf5c',stock:4}),201],
    [moves,'POST',cmd(1,{delta:-1,reason:' sale '})],
    [moves,'POST',cmd(2,{delta:-1})],
    [moves,'POST',cmd(3,{delta:1,reason:'  '})],
    [product,'PATCH',cmd(4,{name:'New',reason:'ignored'})],
    [product,'PATCH',cmd(5,{stock:40})],
    [product,'PATCH',cmd(6,{stock:41,reason:' audit '})],
    [product,'DELETE',cmd(7)],
    ['Settings/Inventory/','PUT',cmd(0,{threshold:2})]
  ]
  const receipts = []
  for (const args of commands) receipts.push(await old(...args))
  const target = await box.fresh()
  const store = await migrate(db,target)
  const api = await serve(t,store)
  await t.test('original signatures replay exactly, including encoded IDs and archived products',async()=>{
    for (const [i,args] of commands.entries()) assert.deepEqual(await api(...args),receipts[i])
    await api('products','POST',commands[0][2],409)
    await api('products/seed-1/movements','POST',commands[1][2],409)
    assert.equal((await store.read()).next,commands.length+7)
  })

  async function rejectChange(row,fields) {
    const empty = await box.fresh()
    await events.updateOne({_id:row._id},{$set:fields})
    await assert.rejects(migrate(db,empty),Invalid)
    assert.deepEqual(await empty.listCollections().toArray(),[])
    await events.replaceOne({_id:row._id},row)
  }
  await t.test('a failed ordered import removes partially written rows and indexes',async()=>{
    const empty = await box.fresh()
    const journal = empty.collection('journal')
    const original = empty.collection.bind(empty)
    empty.collection = name=>name==='journal' ? journal : original(name)
    journal.insertMany = async rows=>{
      await journal.insertOne(rows[0])
      throw Error('injected partial import')
    }
    await assert.rejects(migrate(db,empty),/injected partial import/)
    assert.deepEqual(await empty.listCollections().toArray(),[])
    empty.collection = original
    assert.deepEqual(await (await migrate(db,empty)).read(),await store.read())
  })
  await t.test('wrong routes and IDs leave migration target empty',async()=>{
    const row = await events.findOne({requestId:commands[1][2].requestId})
    for (const path of ['/api/products/seed-2/movements','/api/products/Seed-1/movements',
      '/api/products/%2573eed-1/movements','/api/products/%xx/movements',
      '/api/products/seed-1/movements//','/api/products/seed-1/other']) {
      const signature = JSON.parse(row.signature)
      signature[1] = path
      await rejectChange(row,{signature:JSON.stringify(signature)})
    }
  })
  await t.test('altered reasons fail before publication for every Phase 4 reason form',async()=>{
    const rows = await events.find({productId:'seed-1'}).sort({version:1}).toArray()
    assert.deepEqual(rows.map(e=>e.reason),['Opening balance','sale','Use','Restock',
      'Renamed','Manual stock adjustment','audit','Archived'])
    rows.push(await events.findOne({requestId:commands[0][2].requestId}))
    for (const row of rows) await rejectChange(row,{reason:'wrong'})
  })
  await t.test('unpaired surrogates are rejected before writes and valid Unicode survives reopen',async()=>{
    const register = name=>cmd(0,{kind:'register',name,stage:'raw',base:'g',stock:4})
    const before = await store.read()
    for (const bad of ['bad\ud800','\udfff']) {
      await assert.rejects(store.execute(register(bad)),Invalid)
      await api('products','POST',cmd(0,{name:bad,stock:1}),400)
      await api('products/seed-2','PATCH',cmd(1,{name:bad}),400)
      await api('products/seed-2/movements','POST',cmd(1,{delta:1,reason:bad}),400)
      await api('products/seed-2','PATCH',cmd(1,{name:'Rename',reason:bad}),400)
    }
    assert.deepEqual(await (await open(target)).read(),before)
    const valid = register('M\u0101ori \ud83c\udf72')
    const result = await store.execute(valid)
    const reason = cmd(1,{delta:1,reason:'\u98df\ud83c\udf72'})
    const receipt = await api('products/seed-2/movements','POST',reason)
    const reopened = await open(target)
    assert.deepEqual(await reopened.execute(valid),result)
    assert.deepEqual(await (await serve(t,reopened))('products/seed-2/movements','POST',reason),receipt)
    assert.equal((await reopened.read()).state.get('seed-2').reason,reason.reason)
    const row = await events.findOne({requestId:commands[0][2].requestId})
    const signature = JSON.parse(row.signature)
    signature[2].find(([k])=>k==='name')[1] = 'bad\ud800'
    await rejectChange(row,{name:'bad\ufffd',signature:JSON.stringify(signature)})
  })
})
