import {baseUnit} from '../preparation.js'
import {randomUUID} from 'node:crypto'
import {amount,compatible,units} from '../planning.js'
import {check,label,quantity} from './products.js'
import {requireRight} from './auth.js'
import {entry,publish,durable} from './audit.js'

function fields(obj,keys) {
  check(obj && typeof obj==='object' && !Array.isArray(obj) &&
    Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k)))
}
function validate(row,rows) {
  const {kind,name}=row
  check(['ingredient','recipe','menu'].includes(kind))
  const keys=['kind','name']
  const active=(id,type)=>rows.find(r=>r.id===id&&r.kind===type&&!r.archived)
  if(kind==='ingredient'){
    fields(row,[...keys,'productId','state','unit'])
    check(typeof row.productId==='string' && row.productId!=='_settings' &&
      ['raw','cooked'].includes(row.state)&&units.includes(row.unit))
  } else if(kind==='recipe'){
    fields(row,[...keys,'yield','lines'])
    check(amount(row.yield)&&Array.isArray(row.lines)&&row.lines.length>0&&row.lines.length<=40)
    const used=new Set()
    for(const line of row.lines){
      fields(line,['ingredientId','quantity','unit'])
      const ingredient=active(line.ingredientId,'ingredient')
      check(ingredient&&!used.has(ingredient.id)&&amount(line.quantity)&&compatible(ingredient.unit,line.unit))
      used.add(ingredient.id)
    }
  } else {
    fields(row,[...keys,'recipeId','portions'])
    check(active(row.recipeId,'recipe')&&amount(row.portions))
  }
  return {...row,name:label(name)}
}

export function planning(api,{db,events}) {
  const collection=db.collection('planning')
  const read=async()=>await collection.findOne({_id:'catalog'},{projection:{rows:1,version:1,_id:0}}) ??
    {rows:[],version:0}
  // One loopback API owns both inventory archives and planning writes.
  let tail=Promise.resolve()
  const serial=handler=>(req,res)=>{
    const task=tail.then(()=>handler(req,res))
    tail=task.catch(()=>{})
    return task
  }
  api.locals.serial=serial
  api.locals.linked=async id=>(await read()).rows.some(r=>!r.archived&&r.productId===id)
  api.get('/api/planning',async(req,res)=>res.json(await read()))
  api.put('/api/planning',requireRight('plan'),serial(async(req,res)=>{
    fields(req.body,['version','id','record'])
    const {version,id,record}=req.body
    check(quantity(version)&&version<Number.MAX_SAFE_INTEGER&&(id===null||typeof id==='string'))
    const catalog=await read()
    if(version!==catalog.version) return res.sendStatus(409)
    const rows=catalog.rows
    const old=rows.find(r=>r.id===id&&!r.archived)
    check(id===null||old)
    const archive=record===null
    check(!archive||old)
    const next=archive?{...old,archived:true}:
      {...validate(record,rows),id:id??randomUUID(),archived:false}
    check(!old||next.kind===old.kind)
    if(!archive&&next.kind==='ingredient'){
      const product=await events.findOne({productId:next.productId},{sort:{version:-1}})
      check(product?.archived===false)
      const previous=await db.collection('inventoryEvents').findOne({
        type:{$in:['batch','sale','receipt','count','waste']},effects:{$elemMatch:{productId:next.productId,stage:{$exists:true},
          $or:[{stage:{$ne:next.state}},{base:{$ne:baseUnit(next.unit)}}]}}
      },{projection:{_id:1}})
      if(previous) return res.sendStatus(409)
    }
    if(old) rows[rows.indexOf(old)]=next
    else rows.push(next)
    for(const row of rows){
      if(row.archived) continue
      if(row.kind==='menu'&&row.recipeId===id&&archive) return res.sendStatus(409)
      if(row.kind==='recipe'&&row.lines.some(l=>l.ingredientId===id&&
        (archive||!compatible(next.unit,l.unit)))) return res.sendStatus(409)
    }
    const event=entry(req.employee.username,(archive?'Archived ':old?'Edited ':'Created ')+next.kind,
      next.name+' ('+next.id+') v'+(version+1))
    try {
      const result=await collection.updateOne({_id:'catalog',version},
        {$set:{rows},$inc:{version:1},$push:{pendingAudit:event}},{...durable,upsert:version===0})
      if(!result.matchedCount&&!result.upsertedCount) return res.sendStatus(409)
    } catch(error){
      if(error.code===11000) return res.sendStatus(409)
      throw error
    }
    await publish(db,collection,'catalog',event,res)
    res.json({rows,version:version+1})
  }))
}
