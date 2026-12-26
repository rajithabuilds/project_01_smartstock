import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {sandbox} from './rehearsal/isolated.js'
import {testLogin} from './testLogin.js'
import {app} from './app.js'
import {seed} from './db.js'
import {stockCount,rawLinks} from '../shopping.js'
import {mutations} from '../src/mutations.js'
import {client} from '../src/client.js'
import {stockEvents} from './stockEvents.js'

test('shopping and receiving on a disposable standalone',async t=>{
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
  const flour=await add({kind:'ingredient',name:'Flour',productId:'seed-3',state:'raw',unit:'kg'})
  const password=randomUUID()
  async function login(username,permissions){
    assert.equal((await call('staff','POST',{username,password,role:'staff',name:username,active:true,permissions})).status,201)
    return 'Bearer '+(await call('login','POST',{username,password})).data.token
  }
  const clerk=await login('clerk',['receive'])
  const buyer=await login('buyer',['shop'])
  const vendor=await login('vendor',['suppliers'])
  const post=(path,body,token,server)=>call(path,'POST',body,token,server)
  const change=row=>({requestId:randomUUID(),id:row?.id??null,expectedVersion:row?.version??0})
  const stocks=async()=> (await read('products')).filter(p=>['seed-1','seed-3'].includes(p.id)).map(p=>p.stock)
  const beforeStock=await stocks()
  const details={...change(),name:'Local farm',contact:'Test contact',active:true}
  const supplier=(await post('suppliers',details,vendor)).data
  const draft={...change(),supplierId:supplier.id,supplierVersion:1,catalogVersion:version,
    lines:[{ingredientId:raw.id,amount:'1',unit:'L'},{ingredientId:flour.id,amount:'0.5',unit:'kg'}]}
  const status=(row,action)=>post('order-status',{...change(row),action,catalogVersion:version},buyer)
  const create=async()=> (await post('orders',{...draft,...change()},buyer)).data
  const order=async()=> (await status(await create(),'order')).data
  let current
  await t.test('permissions, exact conversions and invalid links',async()=>{
    assert.equal((await post('suppliers',details,clerk)).status,403)
    assert.equal((await post('orders',draft,clerk)).status,403)
    assert.equal((await post('receipts',{},buyer)).status,403)
    assert.equal((await read('shopping',buyer)).suppliers[0].contact,undefined)
    assert.equal((await call('receipts','GET',undefined,vendor)).status,403)
    assert.equal(stockCount('0.001','kg','g'),1)
    assert.equal(stockCount('0.001','each','pieces'),null)
    assert.deepEqual(rawLinks([raw,{...raw,state:'cooked'}]),[])
    for(const line of [{unit:'kg'},{amount:'0.1',unit:'ml'},{ingredientId:cooked.id,unit:'each'}])
      assert.equal((await post('orders',{...draft,lines:[{...draft.lines[0],...line}]},buyer)).status,400)
    assert.equal((await post('orders',{...draft,supplierVersion:2},buyer)).status,409)
  })
  await t.test('draft edit, stale update and cancellation leave stock unchanged',async()=>{
    const firstDraft=await create()
    const edit={...draft,...change(firstDraft)}
    const updated=(await post('orders',edit,buyer)).data
    assert.equal((await status(firstDraft,'order')).status,409)
    const cancelled=(await status(updated,'cancel')).data
    assert.equal((await status(cancelled,'order')).status,409)
    current=await order()
    assert.deepEqual((await read('shopping',vendor)).orders,[])
    assert.deepEqual(await stocks(),beforeStock)
  })
  const line={productId:raw.productId,amount:'0.25',unit:'L',version:1}
  const delivery=(row,reference,lines)=>({...change(row),reference,catalogVersion:version,lines})
  const receive=(body,server)=>post('receipts',body,clerk,server)
  const partial=delivery(current,'DO 123',[line,{productId:flour.productId,amount:'500',unit:'g',version:1}])
  await t.test('atomic multi-line receipt, stale stock, replay and attribution',async()=>{
    const stale={...partial,lines:[line,{...partial.lines[1],version:2}]}
    assert.equal((await receive(stale)).status,409)
    assert.deepEqual(await stocks(),beforeStock)
    const results=await Promise.all([receive(partial),receive(partial,second)])
    assert.deepEqual(results.map(r=>r.status),[201,201])
    current=results[0].data
    assert.equal(current.status,'partial')
    assert.deepEqual(await stocks(),[beforeStock[0]+250,beforeStock[1]+500])
    assert.equal((await read('receipts',buyer)).items[0].actor,undefined)
    assert.equal((await read('activity')).filter(e=>e.type==='receipt'&&e.actor==='clerk').length,1)
    assert.equal((await receive({...partial,reference:'changed'})).status,409)
    assert.equal((await receive(delivery(await order(),'do   123',[{...line,version:2}]))).status,409)
    assert.equal((await receive(delivery(current,'excess',[{...line,amount:'0.751',version:2}]))).status,400)
  })
  const final=delivery(current,'DO 124',[{...line,version:2,amount:'750',unit:'ml'}])
  await t.test('lost acknowledgement survives browser reload and retries only once',async()=>{
    const order=final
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
    const request=['receipts','POST',order]
    assert.deepEqual((await (await open(true)).save(request)).pending,request)
    const journal=await open(false)
    const saved=await journal.save(journal.pending())
    assert.ok(saved.confirmed)
    assert.equal(journal.pending(),null)
    assert.deepEqual(saved.data[2],await read('sales/summary'))
    assert.deepEqual(await stocks(),[before[0]+750,before[1]])
    assert.equal((await receive({...final,requestId:randomUUID()})).status,409)
    assert.equal((await read('receipts')).items[0].status,'received')
  })
  await t.test('independent writers cannot double receive or race a stock change',async()=>{
    const next=await order()
    const firstLine={...line,version:3}
    const race=await Promise.all([receive(delivery(next,'A',[firstLine])),receive(delivery(next,'B',[firstLine]),second)])
    assert.deepEqual(race.map(r=>r.status).sort(),[201,409])
    const open=race.find(r=>r.status===201).data
    const [receipt,move]=await Promise.all([receive(delivery(open,'C',[{...line,version:4}])),
      post('products/seed-1/movements',{requestId:randomUUID(),expectedVersion:4,delta:1},manager,second)])
    assert.ok(receipt.status===201&&move.status===409 || receipt.status===409&&move.status===200)
    assert.equal((await stocks())[0],beforeStock[0]+1250+(receipt.status===201?250:1))
    assert.equal((await status(receipt.data??open,'close')).data.status,'closed')
  })
  await t.test('history and retry survive database restart',async()=>{
    const history=await read('receipts'),balances=await stocks(),shopping=await read('shopping')
    store.db=await box.restart(db)
    first=await serve(await stockEvents(store.db))
    assert.equal((await receive(final)).status,201)
    assert.deepEqual(await read('receipts'),history)
    assert.deepEqual(await read('shopping'),shopping)
    assert.deepEqual(await stocks(),balances)
  })
})
