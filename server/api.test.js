import {isolatedStore} from './rehearsal/isolated.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {connect,seed} from './db.js'
import {client} from '../src/client.js'
import {mutations} from '../src/mutations.js'
import {testLogin} from './testLogin.js'
import {app} from './app.js'

test('reject unsafe configuration before connecting',async ()=>{
  await assert.rejects(connect(false))
  for (const env of [{PORT:'80'},{MONGODB_URI:'mongodb://localhost/other'}])
    await assert.rejects(connect(true,env))
})

test('standalone MongoDB over loopback HTTP',async t=>{
  const store = await isolatedStore()
  t.after(()=>store.close())
  assert.match(store.db.databaseName,/^smartstock_test_/)
  let server
  async function start() {
    server = app(store).listen(0,'127.0.0.1')
    await once(server,'listening')
  }
  await start()
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const Authorization = await testLogin(store,server)
  const database = store.db.databaseName
  const call = (path,method='GET',body,headers={})=>fetch(
    'http://127.0.0.1:'+server.address().port+'/api/'+path,
    {method,headers:{Authorization,'Content-Type':'application/json','X-SmartStock-Database':database,...headers},body:JSON.stringify(body)})
  async function read(path) {
    const result = await call(path)
    assert.equal(result.status,200)
    return result.json()
  }
  const cmd = (expectedVersion,fields={})=>({requestId:randomUUID(),expectedVersion,...fields})
  const status = async (...args)=>(await call(...args)).status
  const p = 'products'
  const id = p+'/seed-1'
  const moves = id+'/movements'
  const settings = 'settings/inventory'
  await t.test('health, origin and payload bounds',async ()=>{
    assert.deepEqual(await read('health'),{ok:true,environment:'qa',database})
    const create = cmd(0,{name:'Blocked',stock:1})
    for (const wrong of ['', 'smartstock_dev','smartstock_test_'+randomUUID()]) {
      assert.equal(await status(p,'POST',create,{'X-SmartStock-Database':wrong}),412)
    }
    assert.equal(await status(p,'POST',create,{Origin:'http://127.0.0.1:5173'}),403)
    assert.equal(await status(p,'GET',undefined,{Origin:'http://127.0.0.1:5174'}),200)
    assert.equal(await status(p,'GET',undefined,{Origin:'https://example.org'}),403)
    assert.equal(await status(p,'POST',{name:'x'.repeat(9000)}),413)
    assert.equal(await status(p,'POST',cmd(0,{stock:0,name:'X',unknown:true})),400)
    assert.equal(await status(p+'/_settings/movements'),404)
  })
  await t.test('concurrent seeds are insert only',async ()=>{
    assert.deepEqual(await read(p),[])
    await Promise.all([seed(store),seed(store)])
    const items = await read(p)
    assert.equal(items.length,6)
    assert.equal(items.reduce((n,i)=>n+i.stock,0),105)
  })
  await t.test('create race and overflow',async ()=>{
    const body = cmd(0,{stock:Number.MAX_SAFE_INTEGER,name:'Sample'})
    const create = async ()=> {
      const response = await call(p,'POST',body)
      assert.equal(response.status,201)
      return response.json()
    }
    const [a,b] = await Promise.all([create(),create()])
    assert.deepEqual(a,b)
    assert.equal(await status(p+'/'+a.id+'/movements','POST',cmd(1,{reason:'count',delta:1})),400)
    for(const stock of [-1,2.5,'2',Number.MAX_SAFE_INTEGER+1])
      assert.equal(await status(p,'POST',cmd(0,{stock,name:'X'})),400)
  })
  await t.test('movement race, stock correction, archive and late replay',async ()=>{
    for(const delta of [0,-31,0.5,'1'])
      assert.equal(await status(moves,'POST',cmd(1,{delta,reason:'count'})),400)
    assert.equal(await status(moves,'POST',cmd(1,{delta:1,reason:42})),400)
    const commands = [1,2].map(delta=>cmd(1,{delta,reason:'delivery'}))
    const results = await Promise.all(commands.map(body=>status(moves,'POST',body)))
    const winner = commands[results.indexOf(200)]
    assert.deepEqual(results.sort(),[200,409])
    assert.equal(await status(id,'PATCH',cmd(2,{stock:0,reason:null})),400)
    assert.equal(await status(id,'PATCH',cmd(2,{stock:0,name:'Edited',reason:'count'})),200)
    await seed(store)
    assert.equal((await read(id)).stock,0)
    assert.equal(await status(id,'DELETE',cmd(3)),200)
    await seed(store)
    assert.equal(await status(id),404)
    assert.ok(!(await read(p)).some(x=>x.id==='seed-1'))
    assert.equal(await status(moves,'POST',cmd(4,{delta:1,reason:'count'})),404)
    assert.equal((await (await call(moves,'POST',winner)).json()).version,2)
    assert.equal(await status(moves,'POST',{...winner,reason:'different'}),409)
    const page = await read(moves+'?limit=2')
    assert.deepEqual(page.items.map(x=>x.version),[4,3])
    assert.equal(page.items[1].before,30+winner.delta)
    assert.equal(page.items[1].after,0)
    assert.deepEqual((await read(moves+'?beforeVersion='+page.nextBeforeVersion)).items.map(x=>x.version),[2,1])
  })
  await t.test('automatic reasons, optional corrections and complete archive history',async ()=>{
    const path = p+'/seed-2'
    const history = path+'/movements'
    for (const reason of [null,0,false,{},[], ' '.repeat(121),'x'.repeat(121),'bad\ntext']) {
      assert.equal(await status(history,'POST',cmd(1,{delta:-1,reason})),400)
      assert.equal(await status(path,'PATCH',cmd(1,{stock:12,reason})),400)
    }
    const use = cmd(1,{delta:-1})
    assert.equal(await status(history,'POST',use),200)
    assert.equal(await status(history,'POST',cmd(2,{delta:1})),200)
    assert.equal(await status(history,'POST',cmd(3,{delta:-2,reason:'  '})),200)
    assert.equal(await status(history,'POST',cmd(4,{delta:2,reason:''})),200)
    assert.equal(await status(path,'PATCH',cmd(5,{name:'New name'})),200)
    assert.equal(await status(path,'PATCH',cmd(6,{stock:0})),200)
    assert.equal(await status(path,'PATCH',cmd(7,{stock:2,reason:''})),200)
    assert.equal(await status(path,'PATCH',cmd(8,{stock:4,reason:' \t '})),200)
    assert.equal(await status(path,'PATCH',cmd(9,{stock:6,reason:'  Physical count  '})),200)
    const prior = (await read(history)).items
    assert.equal(await status(path,'DELETE',cmd(10)),200)
    assert.equal(await status(history,'POST',use),200)
    const rows = (await read(history)).items.reverse()
    assert.deepEqual(rows.slice(0,-1),prior.reverse())
    assert.deepEqual(rows.map(row=>row.reason),[
      'Opening balance','Use','Restock','Use','Restock','Renamed',
      'Manual stock adjustment','Manual stock adjustment','Manual stock adjustment',
      'Physical count','Archived'
    ])
    assert.deepEqual(rows.map(row=>row.delta),[20,-1,1,-2,2,0,-20,2,2,2,0])
    assert.equal(rows[5].name,'New name')
    assert.equal(rows[10].archived,true)
  })
  await t.test('settings survive API restart and reject stale writes',async ()=>{
    assert.deepEqual(await read(settings),{threshold:10,version:0})
    const body = cmd(0,{threshold:0})
    assert.equal(await status(settings,'PUT',body),200)
    assert.equal(await status(settings,'PUT',cmd(0,{threshold:2})),409)
    await new Promise(resolve=>server.close(resolve))
    await start()
    assert.deepEqual(await read(settings),{threshold:0,version:1})
    assert.equal(await status(id),404)
    assert.equal(await status(settings,'PUT',body),200)
  })
  await t.test('lost create and movement receipts survive reload without duplicate events',async ()=>{
    const records = new Map()
    const storage = {
      getItem:key=>records.get(key) ?? null,
      setItem:(key,value)=>records.set(key,value),
      removeItem:key=>records.delete(key)
    }
    const locks = {request:(_key,_options,run)=>run(true)}
    let lose = true, offline = false, writes = 0
    async function reopen() {
      const connection = client('qa','http://127.0.0.1:5174',async (url,options)=>{
        if (offline && options.method === 'GET') throw Error('offline')
        const write = options.method !== 'GET'
        if (write) {
          writes++
          assert.equal(records.size,1)
          assert.equal(JSON.parse([...records.values()][0]).request[2].requestId,JSON.parse(options.body).requestId)
        }
        options.headers.Authorization = Authorization
        const response = await fetch('http://127.0.0.1:'+server.address().port+new URL(url).pathname,options)
        if (write && lose) {
          assert.ok(response.ok)
          await response.text()
          throw Error('lost receipt')
        }
        return response
      })
      await connection.load()
      return mutations(connection,storage,locks)
    }
    const create = [p,'POST',cmd(0,{name:'Recovered',stock:3})]
    let journal = await reopen()
    assert.deepEqual((await journal.save(create)).pending,create)
    journal = await reopen()
    assert.deepEqual(journal.pending(),create)
    assert.deepEqual((await journal.save([p,'POST',cmd(0,{name:'Other',stock:1})])).pending,create)
    assert.equal(writes,1)
    lose = false
    const saved = await journal.save(journal.pending())
    const rows = saved.data[0].filter(item=>item.name==='Recovered')
    assert.equal(rows.length,1)
    assert.equal(journal.pending(),null)
    const path = p+'/'+rows[0].id+'/movements'
    const movement = [path,'POST',cmd(1,{delta:-1,reason:'use'})]
    lose = true
    assert.deepEqual((await journal.save(movement)).pending,movement)
    journal = await reopen()
    lose = false
    offline = true
    assert.deepEqual(await journal.save(journal.pending()),{confirmed:true,data:null})
    offline = false
    assert.equal((await reopen()).pending(),null)
    const history = await read(path)
    assert.equal(history.items.length,2)
    assert.equal(history.items[0].after,2)
    assert.equal(history.items[0].reason,'use')
    assert.ok((await journal.save([path,'POST',cmd(1,{delta:1,reason:'stale'})])).rejected)
    assert.equal(journal.pending(),null)
  })
  await t.test('database failures return sanitized errors',async ()=>{
    const original = store.events.findOne
    try {
      store.events.findOne = async ()=>{throw Error('private details')}
      const response = await call(id)
      assert.equal(response.status,503)
      assert.equal(await response.text(),'Service Unavailable')
    } finally { store.events.findOne = original }
  })
})
