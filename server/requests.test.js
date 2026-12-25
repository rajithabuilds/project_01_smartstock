import {isolatedStore} from './rehearsal/isolated.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {testLogin} from './testLogin.js'
import {app} from './app.js'
import {movementRequest,productRequest} from '../src/requests.js'

test('browser payloads work with mandatory and optional reason APIs',async t=>{
  const store = await isolatedStore()
  t.after(()=>store.close())
  const server = app(store).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base = 'http://127.0.0.1:'+server.address().port+'/api/'
  const headers = {Authorization:await testLogin(store,server),'Content-Type':'application/json','X-SmartStock-Database':store.db.databaseName}
  const ids = new Set()
  async function apply([path,method,body],expectedReason) {
    assert.equal(body.reason,expectedReason)
    assert.equal(ids.has(body.requestId),false)
    ids.add(body.requestId)
    const response = await fetch(base+path,{method,headers,body:JSON.stringify(body)})
    assert.equal(response.status,body.expectedVersion === 0 ? 201 : 200)
    return response.json()
  }
  let item = await apply(productRequest({method:'POST',name:'Sample',stock:'5'}))
  const use = movementRequest(item,-1)
  item = await apply(use,'Use')
  assert.equal(item.stock,4)
  item = await apply(movementRequest(item,1),'Restock')
  assert.equal(item.stock,5)
  for (const reason of [undefined,'','   ','Counted']) {
    item = await apply(productRequest({...item,method:'PATCH',originalStock:item.stock,
      stock:String(item.stock+1),reason}),reason?.trim() || 'Manual stock adjustment')
  }
  item = await apply(productRequest({...item,method:'PATCH',originalStock:item.stock,name:'Renamed'}))
  item = await apply(productRequest({...item,method:'DELETE'}))
  assert.equal(item.archived,true)
  const replay = await fetch(base+use[0],{method:use[1],headers,body:JSON.stringify(use[2])})
  assert.equal((await replay.json()).stock,4)
  const {items} = await (await fetch(base+use[0],{headers})).json()
  assert.deepEqual(items.reverse().map(row=>row.reason),[
    'Opening balance','Use','Restock','Manual stock adjustment','Manual stock adjustment',
    'Manual stock adjustment','Counted','Renamed','Archived'
  ])
})
