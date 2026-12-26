import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {isolatedStore} from './rehearsal/isolated.js'
import {app} from './app.js'
import {seed} from './db.js'
import {testLogin} from './testLogin.js'
import {scale} from '../planning.js'

test('planning lifecycle on an isolated standalone',async t=>{
  const store=await isolatedStore()
  t.after(store.close)
  await seed(store)
  const server=app(store).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(done=>server.close(done)))
  const manager=await testLogin(store,server)
  async function call(path,method='GET',body,status=200,Authorization=manager){
    const result=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method,headers:{Authorization,'Content-Type':'application/json','X-SmartStock-Database':store.db.databaseName},
      body:JSON.stringify(body)})
    assert.equal(result.status,status,path+' returned '+result.status)
    if(result.ok)return result.json()
  }
  const stock=await call('products')
  const productId=stock[0].id
  let version=0
  async function put(record,id=null,status=200,actor){
    const result=await call('planning','PUT',{version,record,id},status,actor)
    if(result){
      assert.equal(result.version,++version)
      return result.rows.find(row=>row.id===id)??result.rows.at(-1)
    }
  }
  const raw={name:'Test rice',kind:'ingredient',state:'raw',unit:'g',productId}
  const password=randomUUID()
  for(const [username,permissions] of [['reader',[]],['planner',['plan']]]){
    await call('staff','POST',{username,name:username,role:'staff',active:true,password,permissions},201)
  }
  const login=async username=>'Bearer '+(await call('login','POST',{username,password})).token
  const reader=await login('reader')
  await put(raw,null,403,reader)
  await put({...raw,productId:'missing'},null,400)
  await put({...raw,state:'other'},null,400)
  const ingredient=await put(raw,null,200,await login('planner'))
  const cooked=await put({...raw,state:'cooked',name:'Prepared rice'})
  await call('planning','PUT',{version:0,record:raw,id:null},409)
  const line={ingredientId:ingredient.id,quantity:0.25,unit:'kg'}
  const recipe={kind:'recipe',name:'Rice bowl',yield:2,lines:[line]}
  for(const bad of [{yield:0},{lines:[]},{lines:[line,line]},...[
    {unit:'ml'},{ingredientId:'missing'},{quantity:-1},{quantity:0.0001},{quantity:'2'}
  ].map(change=>({lines:[{...line,...change}]}))])await put({...recipe,...bad},null,400)
  const dish=await put(recipe)
  assert.equal(scale(line,2,6),0.75)
  await put({...recipe,yield:4},dish.id)
  await put({...raw,unit:'L'},ingredient.id,409)
  await put({...raw,name:'Renamed'},ingredient.id)
  const menu={kind:'menu',name:'Lunch',recipeId:dish.id,portions:3}
  await put({...menu,recipeId:ingredient.id},null,400)
  const lunch=await put(menu)
  await put({...menu,portions:5},lunch.id)
  await put(null,dish.id,409)
  await put(null,ingredient.id,409)
  await call('products/'+productId,'DELETE',{requestId:randomUUID(),expectedVersion:stock[0].version},409)
  assert.deepEqual(await call('products'),stock)
  assert.equal(await store.events.countDocuments(),stock.length)
  const saved=await call('planning','GET',undefined,200,reader)
  assert.equal(saved.rows.at(-1).portions,5)
  for(const row of [lunch,dish,ingredient,cooked])assert.equal((await put(null,row.id)).archived,true)
  await put(menu,null,400)
  await put(recipe,null,400)
  const log=await call('activity')
  assert.equal(log.filter(e=>/^(Created|Edited|Archived) (ingredient|recipe|menu)$/.test(e.action)).length,version)
  assert.ok(log.some(e=>e.actor==='planner'&&e.action==='Created ingredient'))
  assert.deepEqual(await call('products'),stock)
  await call('products/'+productId,'DELETE',{requestId:randomUUID(),expectedVersion:stock[0].version})
  await put(raw,null,400)
})
