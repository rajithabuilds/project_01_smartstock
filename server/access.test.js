import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {isolatedStore} from './rehearsal/isolated.js'
import {setup} from './setup.js'
import {PassThrough} from 'node:stream'
import {client} from '../src/client.js'
import {reconcile} from './audit.js'
import {hoursError} from '../hours.js'
import {bootstrap} from './auth.js'
import {seed} from './db.js'
import {app} from './app.js'

test('staff access against disposable standalone',async t=>{
  const store = await isolatedStore()
  t.after(store.close)
  const {db,events} = store
  await seed(store)
  const server = app(store).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(done=>server.close(done)))
  const base = 'http://127.0.0.1:'+server.address().port+'/api/'
  async function call(token,path,method='GET',body,status=200,auditStatus) {
    const headers = {'Content-Type':'application/json','X-SmartStock-Database':db.databaseName}
    if (token) headers.Authorization='Bearer '+token
    const result = await fetch(base+path,{method,headers,body:JSON.stringify(body)})
    assert.equal(result.status,status,method+' '+path+' returned '+result.status)
    if (auditStatus) assert.equal(result.headers.get('X-SmartStock-Audit'),auditStatus)
    if (result.ok) return result.json()
  }
  const secret = randomUUID(), password = randomUUID()
  const login = async (username,password)=>(await call(null,'login','POST',{username,password})).token
  const command = (expectedVersion,data)=>({expectedVersion,requestId:randomUUID(),...data})
  let manager,staff
  const person = {name:'Test employee',role:'staff',permissions:['move','archive'],active:true}

  await t.test('first manager is local only, salted and cannot be replaced',async()=>{
    await call(null,'products','GET',undefined,401)
    await call(null,'staff','POST',{},401)
    await assert.rejects(bootstrap(db,'short'))
    const terminal = new PassThrough()
    terminal.isTTY=true
    terminal.setRawMode = value=>{terminal.raw=value}
    let display=''
    const output = {isTTY:true,write(text){
      display+=text
      if (text.endsWith(': ')) queueMicrotask(()=>terminal.write(secret+String.fromCharCode(13)))
    }}
    await assert.rejects(setup(db,{isTTY:false},output))
    await setup(db,terminal,output)
    assert.equal(terminal.raw,false)
    assert.ok(!display.includes(secret))
    await assert.rejects(bootstrap(db,randomUUID()))
    await call(null,'login','POST',{username:'manager',password},401)
    manager = await login('manager',secret)
    assert.ok(!JSON.stringify(await db.collection('sessions').find().toArray()).includes(manager))
    await call(manager,'staff','POST',{...person,username:'case',password,permissions:['manageStaff']},400)
    await call(manager,'staff','POST',{...person,username:'case',password},201)
    await call(manager,'staff','POST',{...person,username:'CASE',password},409)
    const list = await call(manager,'staff')
    assert.equal(list.length,2)
    for (const row of list) assert.ok(!('hash' in row || 'salt' in row || 'password' in row))
    const records = await db.collection('employees').find().toArray()
    assert.notEqual(records[0].salt,records[1].salt)
    assert.ok(!JSON.stringify(records).includes(password))
    await call(manager,'staff/manager','PUT',{...person,active:false,version:1},403)
    staff = await login('case',password)
  })
  await t.test('system and legacy failures stay out of personal activity',async()=>{
    await call(manager,'staff','POST',{...person,username:'AnOnYmOuS',password},400)
    const users = db.collection('employees')
    const legacy = await users.findOne({_id:'case'})
    await users.insertOne({...legacy,_id:'anonymous'})
    const account = await login('Anonymous',password)
    await db.collection('activity').insertOne({actor:'anonymous',action:'Login failed',target:'old-user',timestamp:new Date()})
    await call(null,'login','POST',{username:'other-user',password},401)
    const own = await call(account,'activity')
    assert.ok(own.some(row=>row.action==='Login' && row.actor==='anonymous'))
    assert.ok(own.every(row=>row.actorType==='employee' && row.actor==='anonymous' && row.action!=='Login failed'))
    const personal = await call(staff,'activity')
    assert.ok(personal.every(row=>row.actor==='case'))
    const team = await call(manager,'activity')
    for (const target of ['other-user','old-user']) {
      assert.ok(team.some(row=>row.action==='Login failed' && row.target===target &&
        row.actorType==='system' && row.actor===null))
    }
  })
  await t.test('committed staff writes survive audit failure, lost acknowledgement and concurrent retries',async t=>{
    const collection = db.collection.bind(db)
    const activity = collection('activity')
    const users = collection('employees')
    const insert = activity.insertOne.bind(activity)
    let mode = 'offline'
    t.mock.method(db,'collection',(name,...args)=>name==='activity'?activity:collection(name,...args))
    t.mock.method(activity,'insertOne',async(...args)=>{
      if (mode==='offline') throw Error('simulated write outage')
      const result = await insert(...args)
      if (mode==='lost') throw Error('simulated lost acknowledgement')
      return result
    })
    const body = {...person,username:'queued',password}
    const created = await call(manager,'staff','POST',body,201,'pending')
    assert.equal(created.username,'queued')
    assert.ok(!('pendingAudit' in created))
    await call(manager,'staff','POST',body,409)
    await call(manager,'staff/queued','PUT',{...person,version:1,active:false})
    const doc = await users.findOne({_id:'queued'})
    assert.equal(doc.pendingAudit.length,2)
    assert.ok(!JSON.stringify(doc.pendingAudit).includes(password))
    assert.equal(await activity.countDocuments({target:'queued'}),0)
    const visible = async token=>(await call(token,'activity')).filter(row=>row.target==='queued')
    assert.equal((await visible(manager)).length,2)
    assert.equal((await visible(staff)).length,0)
    mode='lost'
    assert.equal((await visible(manager)).length,2)
    assert.equal(await activity.countDocuments({target:'queued'}),2)
    mode='healthy'
    await Promise.all([reconcile(db),reconcile(db)])
    await reconcile(db)
    assert.deepEqual((await users.findOne({_id:'queued'})).pendingAudit,[])
    assert.equal(await activity.countDocuments({target:'queued'}),2)
    assert.equal((await visible(manager)).length,2)
  })
  await t.test('browser client authenticates against pinned QA and clears a revoked session',async()=>{
    const origin='http://127.0.0.1:5174'
    const transport = (url,opts)=>fetch(base+new URL(url).pathname.slice(5),{
      ...opts,headers:{...opts.headers,Origin:origin}
    })
    const guest = client('qa',origin,transport)
    await guest.verify()
    const session = await guest.api('login','POST',{username:'case',password})
    let expired=false
    const member = client('qa',origin,transport,{username:'case',token:session.token,expired:()=>{expired=true}})
    assert.equal((await member.load())[0].length,6)
    assert.ok(member.scope().endsWith(':case'))
    await member.api('logout','POST',{})
    await assert.rejects(member.api('me'),e=>e.status===401)
    assert.equal(expired,true)
  })
  await t.test('signed-in employee cannot bypass rights through API or route variants',async()=>{
    assert.equal((await call(staff,'products')).length,6)
    for (const [path,method] of [['staff','GET'],['staff','POST'],['staff/manager','PUT'],
      ['PrOdUcTs/','POST'],['products/%73eed-1','PATCH'],['settings/Inventory/','PUT'],['restaurant','PUT']])
      await call(staff,path,method,method==='GET'?undefined:{},403)
    const movement = command(1,{delta:-1})
    await call(staff,'products/seed-2/movements','POST',movement)
    await call(manager,'products/seed-2/movements','POST',movement,409)
    assert.equal((await call(staff,'products/seed-2')).stock,19)
    await call(staff,'products/seed-1','DELETE',command(1),403)
  })
  await t.test('approval binds actor, product, version and single archive receipt',async()=>{
    const request = {productId:'seed-1',version:1}
    const own = await call(manager,'approvals','POST',request,201)
    const approve = {decision:'approved'}
    await call(manager,'approvals/'+own._id,'POST',approve,403)
    const row = await call(staff,'approvals','POST',request,201)
    const key = 'approvals/'+row._id
    const body = {requestId:row._id,expectedVersion:1}
    await call(staff,key,'POST',approve,403)
    await call(staff,'products/seed-1','DELETE',body,403)
    await call(manager,key,'POST',{...approve,productId:'seed-3'},400)
    await call(manager,key,'POST',approve)
    await call(manager,key,'POST',approve,409)
    await call(staff,'products/seed-1/movements','POST',{...body,delta:1},409)
    await call(manager,'products/seed-1','DELETE',body,403)
    await call(staff,'products/seed-3','DELETE',body,403)
    await call(staff,'products/seed-1','DELETE',{...body,expectedVersion:2},403)
    const archive = ()=>call(staff,'products/seed-1','DELETE',body)
    const [a,b] = await Promise.all([archive(),archive()])
    assert.deepEqual(a,b)
    assert.equal(await events.countDocuments({requestId:row._id}),1)
    const event = await events.findOne({requestId:row._id})
    assert.equal(event.actor,'case')
    assert.equal(event.approvedBy,'manager')
    assert.equal((await call(staff,'approvals')).find(r=>r._id===row._id).status,'completed')
  })
  await t.test('denied, stale and expired requests cannot execute',async()=>{
    for (const mode of ['denied','expired','stale']) {
      const row = await call(staff,'approvals','POST',{productId:'seed-3',version:1},201)
      const path = 'approvals/'+row._id
      if (mode==='expired') await db.collection('approvals').updateOne({_id:row._id},{$set:{expires:new Date(0)}})
      if (mode==='stale') await call(staff,'products/seed-3/movements','POST',command(1,{delta:1}))
      await call(manager,path,'POST',{decision:mode==='denied'?'denied':'approved'},mode==='denied'?200:409)
      await call(staff,'products/seed-3','DELETE',{requestId:row._id,expectedVersion:1},403)
    }
  })
  await t.test('hours and restaurant details validate, persist and conflict',async()=>{
    const site = {name:'Demo',address:'1 Sample Road',phone:'000',timezone:'Pacific/Auckland',
      hours:Array(7).fill(['09:00','17:00']),version:0}
    site.hours[6]=null
    assert.equal(hoursError(site.hours),'')
    assert.match(hoursError([null,['17:00','09:00'],...site.hours.slice(2)]),/^Tuesday: closing time/)
    assert.match(hoursError([['','09:00'],...site.hours.slice(1)]),/^Monday: enter both/)
    await call(manager,'restaurant','PUT',{...site,hours:Array(7).fill(['19:00','06:00'])},400)
    await call(manager,'restaurant','PUT',{...site,timezone:'Unknown'},400)
    await call(manager,'restaurant','PUT',site)
    await call(manager,'restaurant','PUT',site,409)
    assert.deepEqual(await call(staff,'restaurant'),{...site,version:1})
  })
  await t.test('permission changes, password change and deactivation invalidate sessions',async()=>{
    const update = {...person,version:1,permissions:['threshold']}
    await call(manager,'staff/case','PUT',update)
    await call(staff,'me','GET',undefined,401)
    staff = await login('case',password)
    await call(staff,'products/seed-2/movements','POST',command(2,{delta:1}),403)
    await call(staff,'settings/inventory','PUT',command(0,{threshold:0}))
    const next = randomUUID()
    await call(staff,'password','POST',{current:secret,password:next},403)
    await call(staff,'password','POST',{current:password,password:next})
    await call(staff,'me','GET',undefined,401)
    staff = await login('case',next)
    const activity = await call(staff,'activity')
    assert.ok(activity.length && activity.every(e=>e.actor==='case'))
    const log = await call(manager,'activity')
    assert.ok(log.some(e=>e.approvedBy==='manager'))
    for (const value of [password,manager,staff,secret,next]) assert.ok(!JSON.stringify(log).includes(value))
    await call(manager,'staff/case','PUT',{...update,version:3,active:false})
    await call(staff,'products','GET',undefined,401)
    await call(null,'login','POST',{username:'case',password:next},401)
  })
  await t.test('logout and expiry reject previously valid tokens',async()=>{
    await call(manager,'logout','POST',{})
    await call(manager,'me','GET',undefined,401)
    manager = await login('manager',secret)
    await db.collection('sessions').updateMany({},{$set:{expires:new Date(0)}})
    await call(manager,'me','GET',undefined,401)
  })
})
