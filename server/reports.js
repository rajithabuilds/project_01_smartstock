import {can} from '../access.js'
import {baseUnit} from '../preparation.js'
import {check,command,label,quantity} from './products.js'
import {requireRight} from './auth.js'
import {exact} from './rehearsal/domain.js'

export const calendar=timeZone=>new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'})
const totals=['opening','deliveries','rawUsed','produced','sales','waste','adjustments','variance']
function bucket({type,delta}) {
  if(type==='opening') return 'opening'
  if(type==='delivery') return 'deliveries'
  if(type==='preparation' || type==='transfer') return delta<0?'rawUsed':'produced'
  if(type==='sale') return 'sales'
  if(type==='waste') return 'waste'
  if(type==='count') return 'variance'
  return 'adjustments'
}

// Fold expanded stock effects once, in product version order. Signed flows
// sum to remaining stock without mixing products or rounding large totals.
export function daily(events,day,clock,catalog,team=false,username) {
  const products=new Map()
  for(const e of events) {
    const date=clock.format(e.timestamp)
    if(date>day) continue
    const id=e.productId
    const row=products.get(id)??{id,entries:[],...Object.fromEntries(totals.map(k=>[k,0n]))}
    products.set(id,row)
    Object.assign(row,{name:e.name,remaining:e.stock,version:e.version,archived:e.archived})
    if(e.base) Object.assign(row,{base:e.base,stage:e.stage})
    if(date<day) {
      row.opening=BigInt(e.stock)
      if(e.archived) products.delete(id)
      continue
    }
    row[bucket(e)]+=BigInt(e.delta)
    if(e.type==='count'||e.type==='waste') {
      const {type,before,after,delta,timestamp,reason,actor}=e
      row.entries.push({type,before,after,delta,timestamp,reason,...(team||actor===username?{actor}:{})})
    }
  }
  return Array.from(products.values(),row=>{
    for(const key of totals) row[key]=String(row[key])
    const links=catalog.filter(i=>i.kind==='ingredient'&&!i.archived&&i.productId===row.id)
    const first=links[0]
    if(!row.base && first && links.every(i=>i.state===first.state && baseUnit(i.unit)===baseUnit(first.unit)))
      Object.assign(row,{base:baseUnit(first.unit),stage:first.state})
    row.base??='stock units'
    return row
  })
}

export function reports(api,{db,events}) {
  async function context() {
    const timezone=(await db.collection('restaurant').findOne({_id:'site'}))?.timezone??'Pacific/Auckland'
    const catalog=await db.collection('planning').findOne({_id:'catalog'})??{version:0,rows:[]}
    const clock=calendar(timezone)
    return {timezone,catalog,clock}
  }
  api.get('/api/reports',async(req,res)=>{
    if(!can(req.employee,'reports')&&!can(req.employee,'reconcile')) return res.sendStatus(403)
    const {timezone,catalog,clock}=await context()
    const today=clock.format(new Date())
    const {day=today}=req.query
    check(Object.keys(req.query).every(k=>k==='day') && typeof day==='string' &&
      /^\d{4}-\d\d-\d\d$/.test(day) && day<=today && Number.isFinite(Date.parse(day)) &&
      new Date(day).toISOString().slice(0,10)===day)
    const stream=await events.aggregate([{$match:{stock:{$exists:true},delta:{$exists:true}}},
      {$sort:{productId:1,version:1}},{$unset:['signature','claims']}]).toArray()
    const items=daily(stream,day,clock,catalog.rows,can(req.employee,'audit'),req.employee.username)
    res.json({day,today,timezone,catalogVersion:catalog.version,items})
  })

  api.post('/api/reconcile',requireRight('reconcile'),api.locals.serial(async(req,res)=>{
    const fields=['productId','day','timezone','catalogVersion','type','amount','reason']
    exact(req.body,['requestId','expectedVersion',...fields])
    const signature=command(req,fields)
    const {requestId,expectedVersion,productId,day,type,amount,reason}=req.body
    const actor=req.employee.username
    const rows=db.collection('inventoryEvents')
    function reply(row) {
      if(!row || row.signature!==signature || row.actor!==actor) return res.sendStatus(409)
      const {version,before,after,delta}=row.effects[0]
      res.status(201).json({requestId,productId,type,version,before,after,delta})
    }
    const retry=async()=>reply(await rows.findOne({requestId}))
    const prior=await rows.findOne({requestId})
    if(prior) return reply(prior)
    check(typeof productId==='string' && !!productId && expectedVersion>0 && quantity(amount) &&
      ['count','waste'].includes(type) && typeof reason==='string')
    const {timezone,catalog,clock}=await context()
    const current=await events.findOne({productId},{sort:{version:-1}})
    const timestamp=new Date()
    if(!current || current.archived || current.version!==expectedVersion || !quantity(current.stock) ||
        day!==clock.format(timestamp) || timezone!==req.body.timezone || catalog.version!==req.body.catalogVersion) return retry()
    const before=current.stock
    const stock=type==='count'?amount:before-amount
    check(quantity(stock) && (type!=='waste'||amount>0))
    const delta=stock-before
    const note=delta===0 && reason===''?'Count verified':label(reason)
    const [item]=daily([current],day,clock,catalog.rows)
    if(!item) return retry()
    const effect={productId,version:expectedVersion+1,name:current.name,archived:false,type,actor,
      timestamp,stock,before,after:stock,delta,reason:note,...(item.stage?{stage:item.stage,base:item.base}:{})}
    const row={productId:'_reconcile:'+requestId,version:1,requestId,signature,type,actor,timestamp,
      name:current.name,delta,day,timezone,effects:[effect]}
    try { await events.insertOne(row) }
    catch(error) {
      if(error.code!==11000) throw error
      return retry()
    }
    reply(row)
  }))
}
