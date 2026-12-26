import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {sandbox} from './rehearsal/isolated.js'
import {testLogin} from './testLogin.js'
import {app} from './app.js'
import {seed} from './db.js'
import {mutations} from '../src/mutations.js'
import {client} from '../src/client.js'
import {stockEvents} from './stockEvents.js'

test('food safety on a disposable standalone',async t=>{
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
  const password=randomUUID()
  async function login(username,permissions){
    assert.equal((await call('staff','POST',{username,password,role:'staff',name:username,active:true,permissions})).status,201)
    return 'Bearer '+(await call('login','POST',{username,password})).data.token
  }
  const clerk=await login('clerk',['safety'])
  const other=await login('other',['safety'])
  const auditor=await login('auditor',['audit'])
  const buyer=await login('buyer',['shop'])
  const stock=await read('products')
  const check={requestId:randomUUID(),expectedVersion:0,id:null,kind:'Cold storage',
    subject:'Demo fridge',reading:'7.25',outcome:'fail',action:'Moved goods to backup fridge'}
  const post=(body,token=clerk,server)=>call('safety','POST',body,token,server)
  await t.test('rights and strict readings, outcomes and corrective actions',async()=>{
    assert.equal((await call('safety','GET',undefined,buyer)).status,403)
    for(const token of [auditor,buyer]) assert.equal((await post(check,token)).status,403)
    for(const patch of [{reading:'-274'},{reading:'1e2'},{reading:2},{action:' '},{outcome:'ok'},
      {subject:''},{kind:'Unknown'},{actor:'fake'},{timestamp:new Date()},{reading:'3.456'}])
      assert.equal((await post({...check,...patch})).status,400)
    assert.deepEqual((await read('safety')).items,[])
  })
  await t.test('concurrent duplicate submissions, actor privacy and audit',async()=>{
    const results=await Promise.all([post(check),post(check,clerk,second)])
    assert.deepEqual(results.map(r=>r.status),[201,201])
    assert.equal((await post(check,other)).status,409)
    assert.equal((await post({...check,reading:'1'})).status,409)
    assert.equal((await read('safety',other)).items[0].actor,undefined)
    assert.equal((await read('safety',auditor)).open[0].actor,'clerk')
    assert.equal((await read('activity')).filter(e=>e.type==='safety' && e.actor==='clerk').length,1)
  })
  const recheck={...check,id:check.requestId,expectedVersion:1,requestId:randomUUID()}
  await t.test('failed rechecks stay open, mismatched and competing updates rejected',async()=>{
    assert.equal((await post({...recheck,subject:'Another fridge'})).status,409)
    const result=await Promise.all([post(recheck),post({...recheck,requestId:randomUUID()},other,second)])
    assert.deepEqual(result.map(r=>r.status).sort(),[201,409])
    assert.equal((await read('safety')).open[0].version,2)
  })
  const final={...recheck,requestId:randomUUID(),expectedVersion:2,reading:'2.5',action:'',outcome:'pass'}
  await t.test('lost response retries one passing recheck and preserves prior failures',async()=>{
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
    const request=['safety','POST',final]
    assert.deepEqual((await (await open(true)).save(request)).pending,request)
    const journal=await open(false)
    const saved=await journal.save(journal.pending())
    assert.ok(saved.confirmed)
    assert.equal(journal.pending(),null)
    const history=await read('safety')
    assert.equal(history.items.length,3)
    assert.deepEqual(history.open,[])
    assert.equal((await post({...final,requestId:randomUUID(),expectedVersion:3})).status,409)
    assert.equal((await post(check)).status,201)
  })
  await t.test('observations, history pagination, restart and unchanged inventory',async()=>{
    for(let i=0;i<18;i++) assert.equal((await post({...check,requestId:randomUUID(),kind:'Cleaning',
      subject:'Surface '+i,reading:'Visually clean',action:'',outcome:'pass'})).status,201)
    const page=await read('safety')
    assert.equal(page.items.length,20)
    const older=await read('safety?before='+page.before)
    assert.deepEqual(older.items.map(r=>r.requestId),[check.requestId])
    store.db=await box.restart(db)
    first=await serve(await stockEvents(store.db))
    assert.deepEqual(await read('safety'),page)
    assert.equal((await post(final)).status,201)
    assert.deepEqual(await read('products'),stock)
  })
})
