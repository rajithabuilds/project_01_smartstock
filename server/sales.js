import {ObjectId} from 'mongodb'
import {can} from '../access.js'
import {salePlan,validCount,maxItems} from '../sales.js'
import {requireRight} from './auth.js'
import {check,command,quantity} from './products.js'
import {exact,plan} from './rehearsal/domain.js'

const path='/api/sales'
function receipt(row,user) {
  const {requestId:id,sold,units,timestamp,effects,actor,catalogVersion}=row
  return {id,sold,units,timestamp,effects,catalogVersion,
    ...(can(user,'audit') || user.username===actor ? {actor} : {})}
}

export function sales(api,{db,events}) {
  const rows=db.collection('inventoryEvents')
  api.get(path+'/summary',async(req,res)=>{
    const totals=await rows.aggregate([
      {$match:{type:'sale'}},{$group:{_id:null,units:{$sum:{$toDecimal:'$units'}}}},
      {$project:{_id:0,units:{$toString:'$units'}}}
    ]).next()
    res.json(totals ?? {units:'0'})
  })
  api.get(path,async(req,res)=>{
    const {before}=req.query
    check(Object.keys(req.query).every(k=>k==='before'))
    const filter={type:'sale'}
    if (before!==undefined) {
      check(typeof before==='string' && /^[0-9a-f]{24}$/.test(before))
      filter._id={$lt:new ObjectId(before)}
    }
    const page=await rows.find(filter).sort({_id:-1}).limit(21).toArray()
    res.json({items:page.slice(0,20).map(row=>receipt(row,req.employee)),
      before:page.length>20?page[19]._id.toHexString():null})
  })
  api.post(path,requireRight('sell'),api.locals.serial(async(req,res)=>{
    exact(req.body,['requestId','expectedVersion','items','versions'])
    const {requestId,expectedVersion,items,versions}=req.body
    check(Array.isArray(items) && items.length>0 && items.length<=maxItems &&
      Array.isArray(versions) && versions.length>0 && versions.length<=32 && versions.every(v=>quantity(v) && v>0))
    const normalized=items.map(item=>{
      exact(item,['menuId','count'])
      check(typeof item.menuId==='string' && validCount(item.count))
      return {menuId:item.menuId,count:item.count}
    })
    const signature=command({method:req.method,path:req.path,body:{...req.body,items:normalized}},['items','versions'])
    const actor=req.employee.username
    function respond(row) {
      if (row?.type!=='sale' || row.actor!==actor || row.signature!==signature) return res.sendStatus(409)
      res.status(201).json(receipt(row,req.employee))
    }
    const prior=await events.findOne({requestId})
    if (prior) return respond(prior)
    const catalog=await db.collection('planning').findOne({_id:'catalog',version:expectedVersion})
    if (!catalog) return res.sendStatus(409)
    let sale
    try { sale=salePlan(catalog.rows,normalized) }
    catch { return res.sendStatus(400) }
    const {needs,sold,units}=sale
    check(versions.length===needs.length)
    const state=new Map(),lines=[]
    for (const [i,{productId,stage,base,delta}] of needs.entries()) {
      const current=await events.findOne({productId},{sort:{version:-1}})
      if (!current || current.archived || current.version!==versions[i]) return respond(await events.findOne({requestId}))
      if (!quantity(current.stock+delta)) return res.sendStatus(422)
      state.set(productId,{...current,stage,base})
      lines.push({productId,expectedVersion:versions[i],base,delta})
    }
    const timestamp=new Date()
    const name=sold.map(item=>item.count+' x '+item.name).join(', ')
    const effects=plan({kind:'sale',requestId,lines},state).map(effect=>({
      ...effect,timestamp,reason:'Sale: '+name,saleId:requestId
    }))
    // The receipt, activity entry and all stock claims share one durable insert.
    const row={productId:'_sale:'+requestId,version:1,type:'sale',requestId,signature,actor,
      timestamp,name,sold,units,catalogVersion:expectedVersion,effects}
    try { await events.insertOne(row) }
    catch (error) {
      if (error.code!==11000) throw error
      return respond(await events.findOne({requestId}))
    }
    respond(row)
  }))
}
