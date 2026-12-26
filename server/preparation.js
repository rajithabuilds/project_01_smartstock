import {ObjectId} from 'mongodb'
import {requirements} from '../preparation.js'
import {can} from '../access.js'
import {check,command,quantity} from './products.js'
import {exact,plan} from './rehearsal/domain.js'
import {requireRight} from './auth.js'

const path='/api/batches'
function receipt(row,user) {
  const {requestId:id,name,recipeId,outputId,outputUnit,portions,actual,timestamp,effects,actor,catalogVersion}=row
  return {id,name,recipeId,outputId,outputUnit,portions,actual,timestamp,effects,catalogVersion,
    ...(can(user,'audit') || user.username===actor ? {actor} : {})}
}

export function preparation(api,{db,events}) {
  const rows=db.collection('inventoryEvents')
  api.get(path,async(req,res)=>{
    const {before}=req.query
    check(Object.keys(req.query).every(k=>k==='before'))
    const filter={type:'batch'}
    if (before!==undefined) {
      check(typeof before==='string' && /^[0-9a-f]{24}$/.test(before))
      filter._id={$lt:new ObjectId(before)}
    }
    const page=await rows.find(filter).sort({_id:-1}).limit(21).toArray()
    res.json({items:page.slice(0,20).map(row=>receipt(row,req.employee)),
      before:page.length>20?page[19]._id.toHexString():null})
  })
  api.post(path,requireRight('prepare'),api.locals.serial(async(req,res)=>{
    const fields=['recipeId','outputId','portions','actual','versions']
    exact(req.body,['requestId','expectedVersion',...fields])
    const signature=command(req,fields)
    const {recipeId,outputId,portions,actual,versions,requestId,expectedVersion}=req.body
    const actor=req.employee.username
    check(typeof recipeId==='string' && typeof outputId==='string' &&
      Array.isArray(versions) && versions.every(v=>quantity(v) && v>0))
    function respond(prior) {
      if (prior?.type!=='batch' || prior.actor!==actor || prior.signature!==signature) return res.sendStatus(409)
      res.status(201).json(receipt(prior,req.employee))
    }
    const prior=await events.findOne({requestId})
    if (prior) return respond(prior)
    const catalog=await db.collection('planning').findOne({_id:'catalog',version:expectedVersion})
    if (!catalog) return res.sendStatus(409)
    let needs
    try { needs=requirements(catalog.rows,recipeId,outputId,portions,actual) }
    catch { return res.sendStatus(400) }
    check(versions.length===needs.length)
    const state=new Map(),lines=[]
    for (const [i,{productId,stage,base,delta}] of needs.entries()) {
      const item=await events.findOne({productId},{sort:{version:-1}})
      if (!item || item.archived || item.version!==versions[i]) return respond(await events.findOne({requestId}))
      if (!quantity(item.stock+delta)) return res.sendStatus(422)
      state.set(productId,{...item,stage,base})
      lines.push({productId,expectedVersion:versions[i],base,delta})
    }
    const name=catalog.rows.find(row=>row.id===recipeId).name
    const outputUnit=catalog.rows.find(row=>row.id===outputId).unit
    const timestamp=new Date()
    const effects=plan({kind:'transfer',requestId,lines},state).map((effect,i)=>({
      ...effect,timestamp,type:'preparation',reason:name,batchId:requestId,
      ingredientId:needs[i].ingredientId,ingredient:needs[i].name
    }))
    const row={productId:'_batch:'+requestId,version:1,type:'batch',requestId,signature,
      actor,timestamp,name,recipeId,outputId,outputUnit,portions,actual,catalogVersion:expectedVersion,effects}
    try { await events.insertOne(row) }
    catch (error) {
      if (error.code!==11000) throw error
      return respond(await events.findOne({requestId}))
    }
    respond(row)
  }))
}
