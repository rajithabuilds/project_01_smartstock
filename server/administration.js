import {hoursError} from '../hours.js'
import {randomUUID} from 'node:crypto'
import {entry,publish,durable,activityFor} from './audit.js'
import {matches,credentials,fields,profile,requireRight,username,view} from './auth.js'
import {check,label,quantity} from './products.js'
import {can,days} from '../access.js'

export async function reserveApprovalIds(req,res,next) {
  if (['POST','PUT','PATCH'].includes(req.method) && typeof req.body?.requestId==='string' &&
      await req.app.locals.db.collection('approvals').findOne({_id:req.body.requestId}))
    return res.sendStatus(409)
  next()
}
const manager = requireRight('manageStaff')
function restaurant(body) {
  fields(body,['name','address','phone','timezone','hours','version'])
  const {hours,timezone,version} = body
  check(quantity(version) && version<Number.MAX_SAFE_INTEGER && !hoursError(hours))
  check(typeof timezone==='string' && Intl.supportedValuesOf('timeZone').includes(timezone))
  return {name:label(body.name),address:label(body.address),phone:label(body.phone),timezone,hours,version:version+1}
}

export function administration(api,{db,events}) {
  const users = db.collection('employees'), settings = db.collection('restaurant')
  const approvals = db.collection('approvals')
  const actor = req=>req.employee.username
  api.get('/api/staff',manager,async(req,res)=>{
    res.json((await users.find().sort({_id:1}).toArray()).map(view))
  })
  api.post('/api/staff',manager,async(req,res)=>{
    fields(req.body,['username','name','role','permissions','active','password'])
    const user = {_id:username(req.body.username),...profile(req.body),version:1}
    check(user._id!=='anonymous')
    if (user.role==='manager' && actor(req)!=='manager') return res.sendStatus(403)
    Object.assign(user,await credentials(req.body.password))
    const event = entry(actor(req),'Created '+user.role,user._id)
    try { await users.insertOne({...user,pendingAudit:[event]},durable) }
    catch (error) { if (error.code===11000) return res.sendStatus(409); throw error }
    await publish(db,users,user._id,event,res)
    res.status(201).json(view(user))
  })
  api.put('/api/staff/:employee',manager,async(req,res)=>{
    fields(req.body,['name','role','permissions','active','password','version'])
    const id = username(req.params.employee)
    const change = profile(req.body)
    const {version,password} = req.body
    check(quantity(version) && version<Number.MAX_SAFE_INTEGER)
    const old = await users.findOne({_id:id,version})
    if (!old) return res.sendStatus(409)
    if (id===actor(req) || id==='manager' ||
        (actor(req)!=='manager' && [old.role,change.role].includes('manager'))) return res.sendStatus(403)
    if (password!==undefined) Object.assign(change,await credentials(password))
    const event = entry(actor(req),[change.active?'Updated':'Disabled',change.role,...change.permissions,
      ...(password ? ['password reset']:[])].join(' '),id)
    const updated = await users.findOneAndUpdate({_id:id,version},
      {$set:change,$inc:{version:1},$push:{pendingAudit:event}},{...durable,returnDocument:'after'})
    if (!updated) return res.sendStatus(409)
    await publish(db,users,id,event,res)
    res.json(view(updated))
  })
  api.post('/api/password',async(req,res)=>{
    fields(req.body,['current','password'])
    const user = await users.findOne({_id:actor(req),version:req.employee.version})
    if (!await matches(user,req.body.current)) return res.sendStatus(403)
    const update = await credentials(req.body.password)
    const event = entry(actor(req),'Changed password')
    const result = await users.updateOne({_id:actor(req),version:req.employee.version},
      {$set:update,$inc:{version:1},$push:{pendingAudit:event}},durable)
    if (!result.modifiedCount) return res.sendStatus(409)
    await publish(db,users,actor(req),event,res)
    res.json({ok:true})
  })
  api.get('/api/restaurant',async(req,res)=>{
    const value = await settings.findOne({_id:'site'},{projection:{_id:0,pendingAudit:0}})
    res.json(value ?? {name:'',address:'',phone:'',timezone:'Pacific/Auckland',version:0,
      hours:days.map(()=>null)})
  })
  api.put('/api/restaurant',requireRight('restaurant'),async(req,res)=>{
    const value = restaurant(req.body)
    const event = entry(actor(req),'Updated restaurant','v'+value.version)
    try {
      const result = await settings.updateOne({_id:'site',version:req.body.version},
        {$set:value,$push:{pendingAudit:event}},{...durable,upsert:req.body.version===0})
      if (!result.matchedCount && !result.upsertedCount) return res.sendStatus(409)
    } catch (error) { if (error.code===11000) return res.sendStatus(409); throw error }
    await publish(db,settings,'site',event,res)
    res.json(value)
  })
  api.get('/api/activity',async(req,res)=>{
    const filter = can(req.employee,'audit') ? {} : {actor:actor(req)}
    const log = await activityFor(db,actor(req),can(req.employee,'audit'))
    const changes = await db.collection('inventoryEvents').find({...filter,actor:filter.actor ?? {$exists:true}},
      {projection:{actor:1,approvedBy:1,type:1,name:1,version:1,actual:1,outputUnit:1,portions:1,delta:1,threshold:1,timestamp:1}})
      .sort({timestamp:-1}).limit(100).toArray()
    res.json(log.concat(changes).sort((a,b)=>b.timestamp-a.timestamp).slice(0,100))
  })
  api.post('/api/approvals',requireRight('archive'),async(req,res)=>{
    fields(req.body,['productId','version'])
    const {productId,version} = req.body
    check(typeof productId==='string' && quantity(version) && productId!=='_settings')
    const item = await events.findOne({productId},{sort:{version:-1}})
    if (!item || item.archived || item.version!==version) return res.sendStatus(409)
    const row = {_id:randomUUID(),actor:actor(req),employeeVersion:req.employee.version,
      productId,version,name:item.name,stock:item.stock,status:'pending',expires:new Date(Date.now()+900000)}
    const event = entry(actor(req),'Requested archive',item.name)
    await approvals.insertOne({...row,pendingAudit:[event]},durable)
    await publish(db,approvals,row._id,event,res)
    res.status(201).json(row)
  })
  api.get('/api/approvals',async(req,res)=>{
    const filter = req.employee.role==='manager'?{}:{actor:actor(req),employeeVersion:req.employee.version}
    const rows = await approvals.find({...filter,expires:{$gt:new Date()}},{projection:{pendingAudit:0}}).sort({expires:-1}).toArray()
    for (const row of rows) {
      const item = await events.findOne({productId:row.productId},{sort:{version:-1}})
      if (item?.version!==row.version) row.status = item?.type==='archive' && item.requestId===row._id && item.actor===row.actor?'completed':'stale'
    }
    res.json(rows)
  })
  api.post('/api/approvals/:key',manager,async(req,res)=>{
    fields(req.body,['decision'])
    const {decision} = req.body
    check(['approved','denied'].includes(decision))
    const row = await approvals.findOne({_id:req.params.key})
    if (!row || row.actor===actor(req)) return res.sendStatus(403)
    const requester = await users.findOne({_id:row.actor,active:true,version:row.employeeVersion})
    const item = await events.findOne({productId:row.productId},{sort:{version:-1}})
    if (!requester || item?.version!==row.version) return res.sendStatus(409)
    const event = entry(actor(req),decision+' archive for '+row.actor,row.name)
    const result = await approvals.updateOne({_id:row._id,status:'pending',expires:{$gt:new Date()}},
      {$set:{status:decision,manager:actor(req),managerVersion:req.employee.version},$push:{pendingAudit:event}},durable)
    if (!result.modifiedCount) return res.sendStatus(409)
    await publish(db,approvals,row._id,event,res)
    res.json({ok:true})
  })
}

// The unique inventory request ID consumes the exact approval atomically with the archive.
export async function authorizeArchive(req,productId) {
  const db = req.app.locals.db
  if (req.employee.role==='manager') {
    // Direct manager operations must never consume a staff request or a self-request.
    return !await db.collection('approvals').findOne({_id:req.body.requestId})
  }
  const approval = await db.collection('approvals').findOne({
    _id:req.body.requestId,productId,version:req.body.expectedVersion,status:'approved',
    actor:req.employee.username,employeeVersion:req.employee.version,expires:{$gt:new Date()}
  })
  if (!approval || approval.manager===req.employee.username) return false
  const manager = await db.collection('employees').findOne({_id:approval.manager,active:true,
    role:'manager',version:approval.managerVersion})
  if (!manager) return false
  req.approvedBy = manager._id
  return true
}
