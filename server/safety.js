import {ObjectId} from 'mongodb'
import {can} from '../access.js'
import {checks,temperature,validReading} from '../safety.js'
import {requireRight} from './auth.js'
import {durable} from './audit.js'
import {check,command,label} from './products.js'
import {exact} from './rehearsal/domain.js'

const fields=['id','kind','subject','reading','outcome','action']
function view(row,user) {
  const {id,version,requestId,timestamp,actor,record}=row
  const result={id,version,requestId,timestamp,...record}
  if(actor===user.username || can(user,'audit')) result.actor=actor
  return result
}

export function safety(api,{db}) {
  const rows=db.collection('inventoryEvents')
  api.get('/api/safety',async(req,res)=>{
    if(!can(req.employee,'safety') && !can(req.employee,'audit')) return res.sendStatus(403)
    const {before}=req.query
    check(Object.keys(req.query).every(k=>k==='before'))
    const filter={type:'safety'}
    if(before!==undefined) {
      check(typeof before==='string' && /^[a-f0-9]{24}$/.test(before))
      filter._id={$lt:new ObjectId(before)}
    }
    const page=await rows.find(filter).sort({_id:-1}).limit(21).toArray()
    const open=await rows.aggregate([
      {$match:{type:'safety'}},{$sort:{version:-1}},
      {$group:{_id:'$id',latest:{$first:'$$ROOT'}}},
      {$match:{'latest.record.outcome':'fail'}},{$sort:{'latest.timestamp':1}}
    ]).toArray()
    res.json({items:page.slice(0,20).map(row=>view(row,req.employee)),
      before:page.length>20?page[19]._id.toHexString():null,
      open:open.map(({latest})=>view(latest,req.employee))})
  })

  api.post('/api/safety',requireRight('safety'),async(req,res)=>{
    exact(req.body,['requestId','expectedVersion',...fields])
    const signature=command(req,fields)
    const {requestId,expectedVersion,kind,reading,outcome,action}=req.body
    const actor=req.employee.username
    const reply=row=>{
      if(row?.type!=='safety' || row.actor!==actor || row.signature!==signature) return res.sendStatus(409)
      res.status(201).json(view(row,req.employee))
    }
    const prior=await rows.findOne({requestId})
    if(prior) return reply(prior)
    check(expectedVersion===0 ? req.body.id===null : typeof req.body.id==='string' && !!req.body.id)
    const id=req.body.id??requestId
    const subject=label(req.body.subject)
    check(checks.includes(kind) && ['pass','fail'].includes(outcome))
    if(temperature(kind)) check(validReading(reading))
    const record={kind,subject,reading:temperature(kind)?reading:label(reading),outcome,
      action:action==='' && outcome==='pass'?'':label(action)}
    if(expectedVersion) {
      const previous=await rows.findOne({type:'safety',id,version:expectedVersion})
      if(previous?.record.outcome!=='fail' || previous.record.kind!==kind ||
         previous.record.subject!==subject) return res.sendStatus(409)
    }
    // The unique product/version pair arbitrates simultaneous rechecks.
    // An empty effects array keeps the audit record out of stock projections.
    const row={type:'safety',productId:'_safety:'+id,id,version:expectedVersion+1,requestId,
      signature,actor,timestamp:new Date(),record,effects:[],name:kind+' · '+subject+' · '+outcome}
    try {
      if(!(await rows.insertOne(row,durable)).acknowledged) throw Error('Unconfirmed check')
    } catch(error) {
      if(error.code!==11000) throw error
      return reply(await rows.findOne({requestId}))
    }
    reply(row)
  })
}
