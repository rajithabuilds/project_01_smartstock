import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {sandbox} from './rehearsal/isolated.js'
import {testLogin} from './testLogin.js'
import {app} from './app.js'
import {seed} from './db.js'
import {requirements} from '../preparation.js'
import {mutations} from '../src/mutations.js'
import {client} from '../src/client.js'
import {stockEvents} from './stockEvents.js'

test('preparation on disposable standalone',async t=>{
  const box=await sandbox()
  t.after(box.close)
  const db=await box.fresh()
  const store={db,events:await stockEvents(db)}
  await seed(store)
  const serve=async events=>{
    const server=app({...store,events}).listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>new Promise(done=>server.close(done)))
    return server
  }
  const first=await serve(store.events)
  const second=await serve(await stockEvents(store.db))
  const manager=await testLogin(store,first)
  const url=server=>'http://127.0.0.1:'+server.address().port+'/api/'
  async function call(path,method='GET',body,Authorization=manager,server=first){
    const result=await fetch(url(server)+path,{method,body:JSON.stringify(body),
      headers:{Authorization,'Content-Type':'application/json','X-SmartStock-Database':store.db.databaseName}})
    return {status:result.status,data:result.ok?await result.json():null}
  }
  const read=async path=>{
    const result=await call(path)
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
  const ingredient=(productId,state,unit)=>add({productId,state,unit,name:productId,kind:'ingredient'})
  const rice=await ingredient('seed-1','raw','g')
  const water=await ingredient('seed-2','raw','ml')
  const output=await ingredient('seed-3','cooked','each')
  const recipe=await add({kind:'recipe',name:'Rice',yield:2,lines:[
    {ingredientId:rice.id,unit:'kg',quantity:0.002},
    {ingredientId:water.id,unit:'L',quantity:0.001}
  ]})
  const catalog=await read('planning')
  const make=(versions=[1,1,1])=>({recipeId:recipe.id,outputId:output.id,expectedVersion:version,
    requestId:randomUUID(),portions:4,actual:3,versions})
  const post=(body,token,server)=>call('batches','POST',body,token,server)
  const password=randomUUID()
  async function account(username,permissions){
    await call('staff','POST',{username,name:username,active:true,permissions,role:'staff',password})
    return 'Bearer '+(await call('login','POST',{username,password})).data.token
  }
  const reader=await account('reader',['plan','move'])
  const cook=await account('cook',['prepare'])
  const stocks=async()=> (await read('products')).slice(0,3).map(row=>row.stock)
  await t.test('permissions, exact units and invalid inputs leave all balances unchanged',async()=>{
    assert.equal((await post(make(),reader)).status,403)
    assert.equal((await post(make(),'')).status,401)
    for(const patch of [{actual:0},{actual:0.5},{actual:'2'},{portions:1},{portions:-1},
      {outputId:rice.id},{versions:[]},{extra:1},{recipeId:'missing'}])
      assert.equal((await post({...make(),...patch})).status,400)
    assert.equal((await post({...make(),expectedVersion:0})).status,409)
    assert.equal((await post({...make(),portions:32})).status,422)
    assert.equal((await post(make([1,1,2]))).status,409)
    const requirementsFor=rows=>requirements(rows,recipe.id,output.id,6,4)
    assert.deepEqual(requirementsFor(catalog.rows).map(row=>row.delta),[-6,-3,4])
    assert.throws(()=>requirementsFor([...catalog.rows,{...rice,state:'cooked'}]))
    assert.deepEqual(await stocks(),[30,20,15])
    assert.equal((await read('batches')).items.length,0)
  })
  const body=make()
  await t.test('independent writers replay one receipt and apply all effects once',async()=>{
    const results=await Promise.all([post(body,cook),post(body,cook,second)])
    assert.equal(results[0].status,201)
    assert.deepEqual(results[0],results[1])
    assert.deepEqual(await stocks(),[26,18,18])
    assert.equal((await post(body,manager)).status,409)
    assert.equal((await post({...body,actual:4},cook)).status,409)
    assert.equal((await read('batches')).items.length,1)
    assert.equal((await call('batches','GET',undefined,reader)).data.items[0].actor,undefined)
    for(const id of ['seed-1','seed-2','seed-3']){
      const history=await read('products/'+id+'/movements')
      assert.equal(history.items.length,2)
      assert.equal(history.items[0].batchId,body.requestId)
      assert.equal((await read('products/'+id)).stock,history.items[0].after)
    }
    assert.equal((await read('activity')).filter(row=>row.type==='batch'&&row.actor==='cook').length,1)
    const changed={kind:'ingredient',name:' Rice ',productId:'seed-1',state:'cooked',unit:'g'}
    assert.equal((await call('planning','PUT',{version,id:rice.id,record:changed})).status,409)
  })
  await t.test('competing ordinary movement and batch cannot consume the same version',async()=>{
    const move={expectedVersion:2,delta:-1,requestId:randomUUID()}
    const [a,b]=await Promise.all([post(make([2,2,2])),call('products/seed-2/movements','POST',move,manager,second)])
    assert.ok((a.status===201 && b.status===409)||(a.status===409 && b.status===200))
    assert.deepEqual(await stocks(),a.status===201?[22,16,21]:[26,17,18])
    assert.equal((await post(body,cook)).status,201)
  })
  await t.test('lost response and browser reload replay the stored request',async()=>{
    const current=(await read('products')).slice(0,3)
    const command={...make(current.map(r=>r.version)),portions:2,actual:1}
    let lose=true
    const map=new Map()
    const storage={getItem:key=>map.get(key)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
    const locks={request:(key,options,run)=>run(true)}
    async function reopen(server){
      const connection=client('qa','http://127.0.0.1:5174',async (path,options)=>{
        const response=await fetch(url(server)+new URL(path).pathname.slice(5),options)
        if(lose && options.method==='POST'){
          assert.equal(response.status,201)
          await response.text()
          throw Error('Simulated lost response')
        }
        return response
      },{username:'manager',token:manager.slice(7)})
      await connection.load()
      return mutations(connection,storage,locks)
    }
    const request=['batches','POST',command]
    assert.deepEqual((await (await reopen(first)).save(request)).pending,request)
    lose=false
    const journal=await reopen(second)
    assert.equal((await journal.save(journal.pending())).confirmed,true)
    assert.equal(journal.pending(),null)
    assert.deepEqual(await stocks(),current.map((row,i)=>row.stock+[-2,-1,1][i]))
    assert.equal((await read('batches')).items.filter(row=>row.id===command.requestId).length,1)
  })
  await t.test('distinct batches at one stock revision commit only one complete transfer',async()=>{
    const before=(await read('products')).slice(0,3)
    const versions=before.map(row=>row.version)
    const results=await Promise.all([post(make(versions)),post(make(versions),manager,second)])
    assert.deepEqual(results.map(r=>r.status).sort(),[201,409])
    assert.deepEqual(await stocks(),before.map((row,i)=>row.stock+[-4,-2,3][i]))
    const after=await stocks()
    const max={requestId:randomUUID(),expectedVersion:before[2].version+1,stock:Number.MAX_SAFE_INTEGER}
    assert.equal((await call('products/seed-3','PATCH',max)).status,200)
    const updated=(await read('products')).slice(0,3)
    assert.equal((await post(make(updated.map(row=>row.version)))).status,422)
    assert.deepEqual(await stocks(),[after[0],after[1],Number.MAX_SAFE_INTEGER])
  })
  await t.test('a real disposable restart preserves all balances, history and original retries',async()=>{
    const balances=await read('products')
    const history=await read('batches')
    const original=history.items.find(row=>row.id===body.requestId)
    store.db=await box.restart(db)
    const reopened=await serve(await stockEvents(store.db))
    const get=async path=>(await call(path,'GET',undefined,manager,reopened)).data
    assert.deepEqual(await get('products'),balances)
    assert.deepEqual(await get('batches'),history)
    assert.deepEqual((await post(body,cook,reopened)).data,original)
    assert.deepEqual(await get('products'),balances)
  })
})
