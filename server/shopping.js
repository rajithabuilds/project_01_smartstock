import {ObjectId} from 'mongodb'
import {can} from '../access.js'
import {baseUnit} from '../preparation.js'
import {maxLines,openOrder,rawLinks,shoppingAccess,stockCount} from '../shopping.js'
import {durable} from './audit.js'
import {requireRight} from './auth.js'
import {check,command,label,quantity} from './products.js'
import {exact,plan} from './rehearsal/domain.js'

function view(row,user) {
  const {entity,id,version,timestamp,actor,record,requestId,reference,effects}=row
  const result={entity,id,version,timestamp,requestId,...record}
  if (entity==='supplier' && !can(user,'suppliers')) delete result.contact
  if (can(user,'audit') || actor===user.username) result.actor=actor
  if (reference) Object.assign(result,{reference,effects})
  return result
}

export function shopping(api,{db,events}) {
  const rows=db.collection('inventoryEvents')
  const latest=(entity,id)=>rows.findOne({entity,id},{sort:{version:-1}})
  const list=entity=>rows.aggregate([{$match:{entity}},{$sort:{version:-1}},
    {$group:{_id:'$id',row:{$first:'$$ROOT'}}},{$sort:{'row.timestamp':-1}}]).toArray()
  api.get('/api/shopping',async(req,res)=>{
    if (!shoppingAccess.some(right=>can(req.employee,right))) return res.sendStatus(403)
    const suppliers=await list('supplier')
    const orders=['shop','receive','audit'].some(right=>can(req.employee,right)) ? await list('order') : []
    const show=({row})=>view(row,req.employee)
    res.json({suppliers:suppliers.map(show),orders:orders.map(show)})
  })
  api.get('/api/receipts',async(req,res)=>{
    if (!['receive','shop','audit'].some(right=>can(req.employee,right))) return res.sendStatus(403)
    const filter={type:'receipt'}
    const {before}=req.query
    check(Object.keys(req.query).every(key=>key==='before'))
    if (before!==undefined) {
      check(typeof before==='string' && /^[a-f0-9]{24}$/.test(before))
      filter._id={$lt:new ObjectId(before)}
    }
    const page=await rows.find(filter).sort({_id:-1}).limit(21).toArray()
    res.json({items:page.slice(0,20).map(row=>view(row,req.employee)),
      before:page.length>20?page[19]._id.toHexString():null})
  })

  // Order state, delivery identity and stock effects share a single append.
  // Empty effects keep non-stock revisions out of inventory projections.
  function route(path,right,entity,keys,build) {
    api.post('/api/'+path,requireRight(right),api.locals.serial(async(req,res)=>{
      const body=req.body
      exact(body,['requestId','expectedVersion','id',...keys])
      const {requestId,expectedVersion,id}=body
      check(expectedVersion===0 ? id===null : typeof id==='string')
      const signature=command(req,['id',...keys])
      const actor=req.employee.username
      function reply(row) {
        if (!row || row.entity!==entity || row.actor!==actor || row.signature!==signature) return res.sendStatus(409)
        res.status(201).json(view(row,req.employee))
      }
      const retry=async()=>reply(await rows.findOne({requestId}))
      const prior=await rows.findOne({requestId})
      if (prior) return reply(prior)
      const old=id && await latest(entity,id)
      if ((old?.version ?? 0)!==expectedVersion) return retry()
      const timestamp=new Date()
      const data=await build(body,old?.record,timestamp)
      if (!data) return retry()
      const key=id ?? requestId
      const row={entity,id:key,version:expectedVersion+1,productId:'_'+entity+':'+key,
        requestId,signature,actor,timestamp,effects:[],...data}
      try {
        if (row.effects.length) await events.insertOne(row)
        else if (!(await rows.insertOne(row,durable)).acknowledged) throw Error('Unconfirmed order write')
      } catch (error) {
        if (error.code!==11000) throw error
        return retry()
      }
      reply(row)
    }))
  }
  route('suppliers','suppliers','supplier',['name','contact','active'],async(body,old)=>{
    check(typeof body.active==='boolean' && (old || body.active))
    const record={name:label(body.name),contact:body.contact===''?'':label(body.contact),active:body.active}
    return {record,type:'supplier',name:(body.active?(old?'Updated ':'Added '):'Deactivated ')+record.name}
  })

  async function links(version) {
    check(quantity(version))
    const catalog=await db.collection('planning').findOne({_id:'catalog',version})
    return catalog && rawLinks(catalog.rows)
  }
  route('orders','shop','order',['supplierId','supplierVersion','catalogVersion','lines'],async(body,old)=>{
    if (old && old.status!=='draft') return null
    check(typeof body.supplierId==='string' && quantity(body.supplierVersion))
    const supplier=await latest('supplier',body.supplierId)
    if (!supplier?.record.active || supplier.version!==body.supplierVersion) return null
    const raw=await links(body.catalogVersion)
    if (!raw) return null
    check(Array.isArray(body.lines) && body.lines.length>0 && body.lines.length<=maxLines)
    const seen=new Set()
    const lines=body.lines.map(line=>{
      exact(line,['ingredientId','amount','unit'])
      const item=raw.find(i=>i.id===line.ingredientId)
      check(item && !seen.has(item.productId))
      seen.add(item.productId)
      const base=baseUnit(item.unit)
      const ordered=stockCount(line.amount,line.unit,base)
      check(ordered!==null)
      return {...line,productId:item.productId,name:item.name,base,ordered,received:0}
    })
    return {type:'shopping',name:'Draft for '+supplier.record.name,record:{status:'draft',
      supplierId:supplier.id,supplier:supplier.record.name,supplierVersion:supplier.version,lines}}
  })

  const validLinks=(order,raw)=>raw && order.lines.every(line=>raw.some(i=>
    i.id===line.ingredientId && i.productId===line.productId && baseUnit(i.unit)===line.base))
  route('order-status','shop','order',['action','catalogVersion'],async(body,old)=>{
    check(['order','cancel','close'].includes(body.action) && quantity(body.catalogVersion))
    if (!old) return null
    let status
    if (body.action==='order') {
      if (old.status!=='draft') return null
      const supplier=await latest('supplier',old.supplierId)
      if (!supplier?.record.active || supplier.version!==old.supplierVersion ||
          !validLinks(old,await links(body.catalogVersion))) return null
      status='ordered'
    } else if (body.action==='cancel' && ['draft','ordered'].includes(old.status)) status='cancelled'
    else if (body.action==='close' && old.status==='partial') status='closed'
    else return null
    return {type:'order',name:old.supplier+' · '+status,record:{...old,status}}
  })

  route('receipts','receive','order',['reference','catalogVersion','lines'],async(body,old,timestamp)=>{
    if (!old || !openOrder(old.status) || !validLinks(old,await links(body.catalogVersion))) return null
    const reference=label(body.reference).normalize('NFKC').trim()
    check(reference && reference.length<=80 && Array.isArray(body.lines) &&
      body.lines.length>0 && body.lines.length<=old.lines.length)
    const state=new Map(), changes=[], lines=old.lines.map(line=>({...line}))
    for (const actual of body.lines) {
      exact(actual,['productId','amount','unit','version'])
      const line=lines.find(l=>l.productId===actual.productId)
      check(line && !state.has(line.productId) && quantity(actual.version))
      const {productId,base}=line
      const delta=stockCount(actual.amount,actual.unit,base)
      check(delta!==null && delta<=line.ordered-line.received)
      const current=await events.findOne({productId},{sort:{version:-1}})
      if (!current || current.archived || current.version!==actual.version) return null
      check(quantity(current.stock+delta))
      line.received+=delta
      state.set(productId,{...current,stage:'raw',base})
      changes.push({productId,expectedVersion:actual.version,delta,base})
    }
    const effects=plan({kind:'delivery',requestId:body.requestId,lines:changes},state).map((effect,i)=>({
      ...effect,timestamp,reason:'Received '+reference,receiptId:body.requestId,
      amount:body.lines[i].amount,unit:body.lines[i].unit
    }))
    const status=lines.every(line=>line.received===line.ordered)?'received':'partial'
    const receiptKey=old.supplierId+':'+reference.toUpperCase().replace(/\s+/gu,' ')
    return {type:'receipt',name:old.supplier+' · '+reference,receiptKey,reference,effects,record:{...old,lines,status}}
  })
}
