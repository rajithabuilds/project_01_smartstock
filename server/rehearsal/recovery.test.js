import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {sandbox} from './isolated.js'
import {snapshot,recover} from './recovery.js'
import {stockEvents} from '../stockEvents.js'
import {bootstrap} from '../auth.js'
import {reconcile,entry} from '../audit.js'
import {seed} from '../db.js'
import {app} from '../app.js'

test('Phase 5 offline recovery on independent disposable standalones',async t=>{
  const source=await sandbox()
  t.after(source.close)
  let db=await source.fresh()
  const password=randomUUID(), staffPassword=randomUUID()
  await bootstrap(db,password)
  await seed({events:await stockEvents(db)})
  let server,manager
  async function start(){
    const events=await stockEvents(db)
    server=app({db,events}).listen(0,'127.0.0.1')
    await once(server,'listening')
  }
  async function stop(){
    if(server?.listening) await new Promise(done=>server.close(done))
  }
  t.after(stop)
  await start()
  async function call(path,method='GET',body,status=200,token=manager){
    const headers={'Content-Type':'application/json','X-SmartStock-Database':db.databaseName}
    if(token) headers.Authorization='Bearer '+token
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,
      {headers,method,body:JSON.stringify(body)})
    assert.equal(response.status,status,method+' '+path+' returned '+response.status)
    if(response.ok) return response.json()
  }
  const login=async(username,password)=>(await call('login','POST',{username,password},200,null)).token
  const post=(path,body)=>call(path,'POST',body,201)
  const cmd=(expectedVersion=0)=>({requestId:randomUUID(),expectedVersion})
  manager=await login('manager',password)
  await post('staff',{username:'worker',name:'Demo',password:staffPassword,role:'staff',active:true,permissions:['archive']})
  await call('restaurant','PUT',{name:'Demo',address:'Test',phone:'000',timezone:'Pacific/Auckland',
    version:0,hours:Array(7).fill(null)})
  await call('settings/inventory','PUT',{...cmd(),threshold:8})
  await call('login','POST',{username:'worker',password:'invalid'},401,null)
  let worker
  await t.test('session and denial audit survives failed publication and restart',async t=>{
    const collection=db.collection.bind(db)
    const activity=collection('activity')
    t.mock.method(db,'collection',(name,...args)=>name==='activity'?activity:collection(name,...args))
    t.mock.method(activity,'insertOne',async()=>{throw Error('Injected publication outage')})
    worker=await login('worker',staffPassword)
    await call('staff','GET',undefined,403,worker)
    await call('logout','POST',{},200,worker)
    await call('me','GET',undefined,401,worker)
    await assert.rejects(snapshot(db),/Invalid recovery/)
    await stop()
    db=await source.restart(db)
    assert.deepEqual(await reconcile(db),[])
    assert.deepEqual(await reconcile(db),[])
    await start()
    await call('me','GET',undefined,401,worker)
    const log=await call('activity')
    for(const action of ['Login','Logout','Denied'])
      assert.equal(log.filter(e=>e.actor==='worker'&&e.action===action).length,1)
    assert.ok(log.some(e=>e.action==='Login failed' && e.actor===null))
  })

  worker=await login('worker',staffPassword)
  const approval=await call('approvals','POST',{productId:'seed-6',version:1},201,worker)
  await call('approvals/'+approval._id,'POST',{decision:'denied'})
  let version=0
  async function add(record){
    const result=await call('planning','PUT',{record,id:null,version})
    version=result.version
    return result.rows.at(-1).id
  }
  const raw=await add({kind:'ingredient',name:'Raw',state:'raw',unit:'g',productId:'seed-1'})
  const cooked=await add({kind:'ingredient',name:'Cooked',state:'cooked',unit:'each',productId:'seed-2'})
  const recipe=async(name,ingredientId,unit,quantity)=>add({kind:'recipe',name,yield:1,lines:[{ingredientId,unit,quantity}]})
  const prep=await recipe('Prep',raw,'g',5)
  const plate=await recipe('Plate',cooked,'each',1)
  const menuId=await add({kind:'menu',name:'Lunch',recipeId:plate,portions:1})
  const supplier=await post('suppliers',{...cmd(),id:null,name:'Demo',contact:'',active:true})
  const draft=await post('orders',{...cmd(),id:null,supplierId:supplier.id,supplierVersion:1,catalogVersion:version,
    lines:[{ingredientId:raw,amount:'20',unit:'g'}]})
  await post('order-status',{...cmd(1),id:draft.id,action:'order',catalogVersion:version})
  const receipt={...cmd(2),id:draft.id,catalogVersion:version,reference:'Sample',
    lines:[{productId:'seed-1',amount:'10',unit:'g',version:1}]}
  await post('receipts',receipt)
  await post('batches',{...cmd(version),recipeId:prep,outputId:cooked,portions:1,actual:2,versions:[2,1]})
  const sale={...cmd(version),items:[{menuId,count:1}],versions:[2]}
  await post('sales',sale)
  const safety=await post('safety',{...cmd(),id:null,subject:'Chiller',kind:'Cold storage',
    reading:'8',outcome:'fail',action:'Moved stock'})
  const {day,timezone}=await call('reports')
  await post('reconcile',{...cmd(3),day,timezone,catalogVersion:version,productId:'seed-1',type:'waste',amount:2,reason:'Spoiled'})
  const paths=['staff','restaurant','settings/inventory','approvals','planning','shopping','receipts',
    'batches','sales','sales/summary','safety','reports','products']
  const read=()=>Promise.all(paths.map(path=>call(path)))
  const before=await read()
  assert.deepEqual(before.at(-1).slice(0,2).map(i=>i.stock),[33,21])
  await stop()
  const pending=entry('manager','Recovery fixture')
  await db.collection('restaurant').updateOne({_id:'site'},{$push:{pendingAudit:pending}})
  const backup=await snapshot(db)
  const target=await sandbox()
  t.after(target.close)
  const dest=await target.fresh()
  await t.test('reject foreign, occupied and damaged targets or snapshots without touching data',async()=>{
    await assert.rejects(recover({},backup),/Disposable/)
    await assert.rejects(recover(db,backup),/Invalid recovery/)
    await assert.rejects(recover(dest,{...backup,bytes:backup.bytes.subarray(1)}),/Invalid recovery/)
    assert.deepEqual(await dest.listCollections().toArray(),[])
    assert.equal((await snapshot(db)).checksum,backup.checksum)
  })
  await t.test('partial restore rolls back, then one competing restore succeeds',async t=>{
    const collection=dest.collection.bind(dest)
    const inventory=collection('inventoryEvents')
    const hook=t.mock.method(dest,'collection',(name,...args)=>name==='inventoryEvents'?inventory:collection(name,...args))
    t.mock.method(inventory,'insertMany',async rows=>{
      await inventory.insertOne(rows[0])
      throw Error('Interrupted copy')
    })
    await assert.rejects(recover(dest,backup),/Interrupted copy/)
    hook.mock.restore()
    assert.deepEqual(await dest.listCollections().toArray(),[])
    const results=await Promise.allSettled([recover(dest,backup),recover(dest,backup)])
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
    assert.equal(await dest.collection('sessions').countDocuments(),0)
  })
  await t.test('restore restart, reauthentication, exact history and continued writes',async()=>{
    db=await target.restart(dest)
    await start()
    await call('me','GET',undefined,401,manager)
    await call('me','GET',undefined,401,worker)
    manager=await login('manager',password)
    worker=await login('worker',staffPassword)
    await call('staff','GET',undefined,403,worker)
    const log=await call('activity')
    assert.equal(log.filter(e=>e._id===pending._id).length,1)
    for(const action of ['Login','Logout','Denied','Login failed']) assert.ok(log.some(e=>e.action===action))
    await post('sales',sale)
    await post('receipts',receipt)
    assert.deepEqual(await read(),before)
    await call('receipts','POST',{...receipt,...cmd(3),lines:[{...receipt.lines[0],version:4}]},409)
    await post('safety',{...cmd(1),id:safety.id,subject:'Chiller',kind:'Cold storage',reading:'3',outcome:'pass',action:''})
    assert.equal((await call('safety')).open.length,0)
    await call('products/seed-1/movements','POST',{...cmd(4),delta:1})
    assert.equal((await call('products/seed-1')).stock,34)
    await stop()
    await snapshot(db)
  })
  await t.test('damaged stock chain rejected before backup',async()=>{
    await db.collection('inventoryEvents').updateOne({productId:'seed-1',version:1},{$inc:{stock:1}})
    await assert.rejects(snapshot(db),/Invalid recovery/)
  })
})
