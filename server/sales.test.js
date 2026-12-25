import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {sandbox} from './rehearsal/isolated.js'
import {testLogin} from './testLogin.js'
import {app} from './app.js'
import {seed} from './db.js'
import {salePlan} from '../sales.js'
import {mutations} from '../src/mutations.js'
import {client} from '../src/client.js'
import {stockEvents} from './stockEvents.js'

test('manual sales on a disposable standalone',async t=>{
  const box=await sandbox()
  t.after(box.close)
  const db=await box.fresh()
  const store={db,events:await stockEvents(db)}
  await seed(store)
  async function serve(events){
    const server=app({...store,events}).listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>new Promise(done=>server.close(done)))
    return server
  }
  let first=await serve(store.events)
  const second=await serve(await stockEvents(db))
  const manager=await testLogin(store,first)
  const base=server=>'http://127.0.0.1:'+server.address().port+'/api/'
  async function call(path,method='GET',body,Authorization=manager,server=first){
    const response=await fetch(base(server)+path,{method,body:JSON.stringify(body),
      headers:{Authorization,'Content-Type':'application/json','X-SmartStock-Database':store.db.databaseName}})
    return {status:response.status,data:response.ok?await response.json():null}
  }
  async function read(path,token){
    const result=await call(path,'GET',undefined,token)
    assert.equal(result.status,200)
    return result.data
  }
  let version=0
  async function add(record){
    const result=await call('planning','PUT',{record,version,id:null})
    assert.equal(result.status,200)
    version=result.data.version
    return result.data.rows.at(-1)
  }
  const raw=await add({kind:'ingredient',name:'Sauce',productId:'seed-1',state:'raw',unit:'ml'})
  const cooked=await add({kind:'ingredient',name:'Prepared',productId:'seed-2',state:'cooked',unit:'each'})
  const recipe=await add({kind:'recipe',name:'Plate',yield:2,lines:[
    {ingredientId:raw.id,unit:'L',quantity:0.001},{ingredientId:cooked.id,unit:'each',quantity:2}
  ]})
  const menu=name=>add({kind:'menu',name,recipeId:recipe.id,portions:1})
  const a=await menu('Lunch'),b=await menu('Dinner')
  const password=randomUUID()
  async function login(username,permissions){
    assert.equal((await call('staff','POST',{username,password,role:'staff',name:username,active:true,permissions})).status,201)
    return 'Bearer '+(await call('login','POST',{username,password})).data.token
  }
  const clerk=await login('clerk',['sell'])
  const reader=await login('reader',['prepare','move','plan'])
  const make=(versions=[1,1])=>({requestId:randomUUID(),expectedVersion:version,versions,
    items:[{menuId:a.id,count:1},{menuId:b.id,count:1}]})
  const post=(body,token=clerk,server)=>call('sales','POST',body,token,server)
  const current=async()=> (await read('products')).slice(0,2)
  const stocks=async()=> (await current()).map(p=>p.stock)
  const versions=async()=> (await current()).map(p=>p.version)
  await t.test('server rejects unauthorized, malformed, fractional, stale and understocked sales without partial writes',async()=>{
    assert.equal((await post(make(),reader)).status,403)
    assert.equal((await post(make(),'')).status,401)
    for(const items of [[],[{menuId:'missing',count:2}],...[-1,0,1,1.2,'2',1000001].map(count=>[{menuId:a.id,count}]),
      [{menuId:a.id,count:2,delta:3}],Array(2).fill({menuId:a.id,count:2})])
      assert.equal((await post({...make(),items})).status,400)
    assert.equal((await post({...make(),expectedVersion:0})).status,409)
    assert.equal((await post(make([1,2]))).status,409)
    assert.equal((await post({...make(),items:[{menuId:a.id,count:22}]})).status,422)
    assert.equal((await read('sales/summary')).units,'0')
    assert.deepEqual(await stocks(),[30,20])
    const rows=(await read('planning')).rows
    assert.throws(()=>salePlan([...rows,{...raw,id:randomUUID(),state:'cooked'}],make().items))
    assert.deepEqual(salePlan(rows,make().items).needs.map(r=>r.delta),[-1,-2])
  })
  const body=make()
  await t.test('two writers replay one order, merge fractions and protect attribution',async()=>{
    const [one,two]=await Promise.all([post(body),post(body,clerk,second)])
    assert.equal(one.status,201)
    assert.deepEqual(one,two)
    assert.equal(one.data.actor,'clerk')
    assert.deepEqual(await stocks(),[29,18])
    assert.equal((await read('sales/summary')).units,'2')
    assert.equal((await read('sales',reader)).items[0].actor,undefined)
    assert.equal((await read('sales')).items[0].actor,'clerk')
    assert.equal((await post(body,manager)).status,409)
    assert.equal((await post({...body,items:[{menuId:a.id,count:4}]})).status,409)
    assert.equal((await read('activity')).filter(r=>r.type==='sale'&&r.actor==='clerk').length,1)
    for(const id of ['seed-1','seed-2']){
      const history=await read('products/'+id+'/movements')
      assert.equal(history.items.length,2)
      assert.equal(history.items[0].saleId,body.requestId)
    }
  })
  await t.test('distinct sales and ordinary stock writes compete for the same versions',async()=>{
    const v=await versions()
    const race=await Promise.all([post(make(v)),post(make(v),clerk,second)])
    assert.deepEqual(race.map(r=>r.status).sort(),[201,409])
    assert.deepEqual(await stocks(),[28,16])
    const next=await versions()
    const [sale,move]=await Promise.all([post(make(next)),call('products/seed-2/movements','POST',
      {requestId:randomUUID(),expectedVersion:next[1],delta:-1},manager,second)])
    assert.ok((sale.status===201&&move.status===409)||(sale.status===409&&move.status===200))
    assert.deepEqual(await stocks(),sale.status===201?[27,14]:[28,15])
  })
  await t.test('lost acknowledgement survives browser reload and retries only once',async()=>{
    const order=make(await versions())
    const before=await stocks()
    const map=new Map()
    const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
    const locks={request:(key,options,run)=>run(true)}
    async function open(lose){
      const connection=client('qa','http://127.0.0.1:5174',async(path,options)=>{
        const result=await fetch(base(first)+new URL(path).pathname.slice(5),options)
        if (lose && options.method==='POST') {
          await result.text()
          throw Error('Lost response')
        }
        return result
      },{username:'clerk',token:clerk.slice(7)})
      await connection.load()
      return mutations(connection,storage,locks)
    }
    const request=['sales','POST',order]
    assert.deepEqual((await (await open(true)).save(request)).pending,request)
    const journal=await open(false)
    const saved=await journal.save(journal.pending())
    assert.ok(saved.confirmed)
    assert.equal(journal.pending(),null)
    assert.deepEqual(saved.data[2],await read('sales/summary'))
    assert.deepEqual(await stocks(),[before[0]-1,before[1]-2])
  })
  await t.test('historical sales survive menu archive, exact replay and database restart',async()=>{
    const history=await read('sales'),summary=await read('sales/summary'),balances=await stocks()
    assert.equal(summary.units,String(history.items.length*2))
    assert.equal((await call('planning','PUT',{version,id:a.id,record:null})).status,200)
    version++
    assert.equal((await post(make(await versions()))).status,400)
    store.db=await box.restart(db)
    first=await serve(await stockEvents(store.db))
    assert.equal((await post(body)).status,201)
    assert.deepEqual(await read('sales'),history)
    assert.deepEqual(await read('sales/summary'),summary)
    assert.deepEqual(await stocks(),balances)
  })
})
