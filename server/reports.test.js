import {calendar,daily} from './reports.js'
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

test('daily reconciliation on a disposable standalone',async t=>{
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
  const clerk=await login('clerk',['reconcile'])
  const viewer=await login('viewer',['reports'])
  const denied=await login('denied',['move'])
  const {day,timezone,catalogVersion}=await read('reports')
  const body={requestId:randomUUID(),expectedVersion:1,productId:'seed-1',day,timezone,catalogVersion,
    type:'count',amount:28,reason:'Shelf count'}
  const post=(data,token=clerk,server)=>call('reconcile','POST',data,token,server)
  const item=async token=>(await read('reports',token)).items.find(i=>i.id==='seed-1')
  await t.test('permission, calendar and quantity guards',async()=>{
    assert.equal((await call('reports','GET',undefined,denied)).status,403)
    assert.equal((await post(body,viewer)).status,403)
    assert.equal((await call('reports?day=2025-02-29')).status,400)
    assert.equal((await post({...body,day:'2000-01-01'})).status,409)
    assert.equal((await post({...body,timezone:'UTC'})).status,409)
    for(const patch of [{amount:0.5},{amount:-1},{reason:''},{type:'waste',amount:31},{actor:'fake'}])
      assert.equal((await post({...body,...patch})).status,400)
    assert.equal((await item()).remaining,30)
  })
  await t.test('count variance, same-intent race, actor privacy and audit',async()=>{
    const pair=await Promise.all([post(body),post(body,clerk,second)])
    assert.deepEqual(pair.map(r=>r.status),[201,201])
    assert.equal((await post({...body,amount:29})).status,409)
    assert.equal((await post(body,manager)).status,409)
    const result=await item(viewer)
    assert.equal(result.variance,'-2')
    assert.equal(result.entries[0].actor,undefined)
    assert.equal((await item()).entries[0].actor,'clerk')
    assert.equal((await read('activity')).filter(e=>e.type==='count'&&e.actor==='clerk').length,1)
  })
  const final={...body,requestId:randomUUID(),expectedVersion:2,type:'waste',amount:3,reason:'Spoilage'}
  await t.test('lost acknowledgement retries waste only once',async()=>{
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
    const request=['reconcile','POST',final]
    assert.deepEqual((await (await open(true)).save(request)).pending,request)
    const journal=await open(false)
    const saved=await journal.save(journal.pending())
    assert.ok(saved.confirmed)
    assert.equal(journal.pending(),null)
    const result=await item()
    assert.equal(result.waste,'-3')
    assert.equal(result.remaining,25)
    assert.equal(result.entries.length,2)
  })
  await t.test('count and manual movement compete for the same stock version',async()=>{
    const race=await Promise.all([post({...body,requestId:randomUUID(),expectedVersion:3,amount:25,reason:''}),
      call('products/seed-1/movements','POST',{requestId:randomUUID(),expectedVersion:3,delta:1},manager,second)])
    assert.equal(race.filter(r=>r.status===409).length,1)
    assert.equal((await item()).remaining,race[0].status===201?25:26)
    assert.equal((await item()).version,4)
  })
  await t.test('real nested delivery, batch and sale effects survive restart',async()=>{
    const timestamp=new Date()
    const line=(id,type,version,stock,delta,stage,base)=>({productId:id,name:id,type,version,stock,
      before:stock-delta,after:stock,delta,stage,base,timestamp,archived:false})
    for(const [type,effects] of [
      ['receipt',[line('seed-2','delivery',2,120,100,'raw','g')]],
      ['batch',[line('seed-2','preparation',3,90,-30,'raw','g'),line('seed-3','preparation',2,18,3,'cooked','pieces')]],
      ['sale',[line('seed-3','sale',3,16,-2,'cooked','pieces')]]
    ]) await store.events.insertOne({productId:'_'+type+':demo',version:1,requestId:randomUUID(),type,timestamp,effects})
    const report=await read('reports')
    const [,raw,cooked]=report.items
    assert.deepEqual([raw.opening,raw.deliveries,raw.rawUsed,raw.remaining,raw.base],['20','100','-30',90,'g'])
    assert.deepEqual([cooked.produced,cooked.sales,cooked.remaining,cooked.base],['3','-2',16,'pieces'])
    store.db=await box.restart(db)
    first=await serve(await stockEvents(store.db))
    assert.equal((await post(final)).status,201)
    assert.deepEqual(await read('reports'),report)
  })
})

test('Auckland spring and autumn transitions, prior opening and exact large flows',()=>{
  const clock=calendar('Pacific/Auckland')
  for(const [day,start,end] of [['2026-09-27','2026-09-26T12:00Z','2026-09-27T11:00Z'],
    ['2026-04-05','2026-04-04T11:00Z','2026-04-05T12:00Z']]) {
    const max=Number.MAX_SAFE_INTEGER
    const rows=[[-1,0,'opening'],[0,max,'delivery'],[1,-max,'sale'],[Date.parse(end)-Date.parse(start)-1,max,'delivery'],
      [Date.parse(end)-Date.parse(start),-max,'sale']].map(([offset,delta,type],i)=>({
        timestamp:new Date(Date.parse(start)+offset),productId:'x',version:i+1,stock:Math.max(delta,0),type,delta}))
    const [row]=daily(rows,day,clock,[])
    assert.equal(row.deliveries,String(2n*BigInt(max)))
    assert.equal(row.sales,String(-max))
    assert.equal(row.remaining,max)
    assert.equal(daily(rows,clock.format(new Date(end)),clock,[])[0].opening,String(max))
  }
})
