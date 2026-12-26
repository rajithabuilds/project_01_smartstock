import {createHash,randomUUID} from 'node:crypto'
import {BSON} from 'mongodb'
import {check,quantity,label,command} from '../products.js'
import {guard} from './isolated.js'
import {plan,unknown} from './domain.js'

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const collection = db => {
  guard(db)
  return db.collection('journal')
}
function validate(state,e) {
  const prev = state.get(e.productId)
  check(typeof e.productId === 'string' && e.productId && !prev?.archived &&
    quantity(e.version) && e.version === (prev?.version ?? 0)+1 &&
    e.timestamp instanceof Date && Number.isFinite(e.timestamp.getTime()))
  if (e.productId === '_settings') check(e.type === 'settings' && quantity(e.threshold))
  else {
    check(label(e.name) === e.name && quantity(e.stock) && e.before === (prev?.stock ?? 0) &&
      e.after === e.stock && e.delta === e.stock-e.before && e.archived === (e.type === 'archive') &&
      (e.type === 'opening') === !prev && typeof e.reason === 'string')
    if (e.archived) check(e.delta === 0)
  }
  state.set(e.productId,e)
}
// BSON encodes strings as UTF-8. Check decoded values before any lossy conversion.
function unicode(value) {
  if (typeof value === 'string') check(value.isWellFormed())
  else if (value && typeof value === 'object')
    for (const [key,item] of Object.entries(value)) {
      check(key.isWellFormed())
      unicode(item)
    }
}

// Match static route segments case-insensitively. Decode only the captured ID,
// exactly once, and retain the original path in the signed request.
function verifyPath(path,pattern,id) {
  check(typeof path === 'string' && !/[?#\r\n]/.test(path))
  const match = pattern.exec(path)
  check(match)
  if (match[1] !== undefined) {
    let decoded
    try { decoded = decodeURIComponent(match[1]) }
    catch { check(false) }
    check(decoded === id)
  }
}

function verifyApi(e,prev,source) {
  if (!e.signature) {
    check(source === 'legacy' && e.requestId === e.productId &&
      /^seed-\d+$/.test(e.requestId) && e.version === 1 && e.type === 'opening' && e.reason === 'Opening balance')
    return
  }
  const [method,path,entries] = JSON.parse(e.signature)
  const body = Object.fromEntries(entries)
  unicode([path,body])
  const routes = new Map([
    ['opening',['POST',/^\/api\/products\/?$/i,['name','stock']]],
    ['movement',['POST',/^\/api\/products\/([^/]+)\/movements\/?$/i,['delta','reason']]],
    ['edit',['PATCH',/^\/api\/products\/([^/]+)\/?$/i,['name','stock','reason']]],
    ['archive',['DELETE',/^\/api\/products\/([^/]+)\/?$/i,[]]],
    ['settings',['PUT',/^\/api\/settings\/inventory\/?$/i,['threshold']]]
  ])
  const [verb,pattern,fields] = routes.get(e.type) ?? []
  check(verb && method === verb)
  verifyPath(path,pattern,e.productId)
  check(command({method,path,body},fields) === e.signature &&
    body.requestId === e.requestId && body.expectedVersion === e.version-1)
  if (e.type === 'settings') return check(e.productId === '_settings' && body.threshold === e.threshold)
  check(e.name === (Object.hasOwn(body,'name') ? label(body.name) : prev?.name))
  if (e.type === 'movement') check(body.delta === e.delta && e.delta !== 0)
  else check(e.stock === (Object.hasOwn(body,'stock') ? body.stock : prev?.stock))
  const {reason=''} = body
  check(typeof reason === 'string' && reason.length <= 120)
  const supplied = reason.trim() ? label(reason) : ''
  if (e.type === 'edit') check(prev && (e.name !== prev.name || e.stock !== prev.stock))
  const expected = e.type === 'opening' ? 'Opening balance' : e.type === 'archive' ? 'Archived' :
    e.stock === e.before ? 'Renamed' :
    supplied || (e.type === 'edit' ? 'Manual stock adjustment' : e.delta < 0 ? 'Use' : 'Restock')
  check(e.reason === expected)
  if (source === 'api') check(e.stage === (prev ?? unknown).stage && e.base === (prev ?? unknown).base)
}

function rebuild(rows) {
  const state = new Map(), requests = new Map(), history = []
  for (const [i,row] of rows.entries()) {
    const {_id,requestId,signature,effects} = row
    check(_id === i+1 && !requests.has(requestId) && effects.length > 0)
    if (row.source === 'domain') {
      const input = JSON.parse(signature.slice(3))
      check(signature.startsWith('v1:') && input.requestId === requestId && uuid.test(requestId))
      unicode(input)
      const expected = plan(input,state,effects[0].productId)
      check(JSON.stringify(expected) === JSON.stringify(effects.map(e=>{
        const copy = {...e}
        delete copy.timestamp
        return copy
      })))
    } else {
      check(['legacy','api'].includes(row.source) && effects.length === 1)
      const e = effects[0]
      check(e.requestId === requestId && e.signature === signature)
      verifyApi(e,state.get(e.productId),row.source)
    }
    for (const effect of effects) {
      const e = {...effect,requestId,signature}
      if (row.source === 'legacy' && e.productId !== '_settings') Object.assign(e,unknown)
      validate(state,e)
      history.push(e)
    }
    requests.set(requestId,row)
  }
  return {state,requests,history,next:rows.length+1}
}

const importing = new WeakSet()
async function initialize(db,rows) {
  guard(db)
  check(!importing.has(db))
  importing.add(db)
  try { return await publish(db,rows) }
  finally { importing.delete(db) }
}

async function publish(db,rows) {
  const log = collection(db)
  check(!(await db.listCollections().toArray()).length)
  rebuild(rows)
  try {
    await log.createIndex({requestId:1},{unique:true})
    if (rows.length) await log.insertMany(rows,{ordered:true})
    const stored = await log.find().sort({_id:1}).toArray()
    check(digest(BSON.serialize({rows})) === digest(BSON.serialize({rows:stored})))
    await db.createCollection('ready')
    return await open(db)
  } catch (error) {
    // Only the exclusive, verified empty disposable target can reach this block.
    await db.collection('ready').drop()
    await log.drop()
    throw error
  }
}

// Source is a frozen synthetic Phase 4 fixture. No in-place writes or cutover.
export async function migrate(source,target) {
  guard(source)
  guard(target)
  const events = await source.collection('inventoryEvents').find().sort({productId:1,version:1}).toArray()
  check(events.length > 0)
  return initialize(target,events.map((e,i)=>({_id:i+1,source:'legacy',requestId:e.requestId,
    ...(e.signature ? {signature:e.signature} : {}),effects:[e]})))
}
export async function backup(db) {
  await open(db)
  const rows = await collection(db).find().sort({_id:1}).toArray()
  rebuild(rows)
  const bytes = BSON.serialize({rows})
  return {bytes,checksum:digest(bytes)}
}
export function restore(db,bytes,checksum) {
  check(digest(bytes) === checksum)
  return initialize(db,BSON.deserialize(bytes).rows)
}

export async function open(db) {
  const log = collection(db)
  check(await db.listCollections({name:'ready'}).hasNext())
  check((await log.indexes()).some(i=>i.unique && JSON.stringify(i.key)==='{"requestId":1}'))
  const read = async ()=>rebuild(await log.find().sort({_id:1}).toArray())
  await read()
  // The next sequence is a compare-and-swap against the entire verified prefix.
  async function append(source,requestId,signature,build) {
    for (;;) {
      const {state,requests,next} = await read()
      const prior = requests.get(requestId)
      if (prior) {
        if (prior.signature !== signature || source !== 'domain') throw Object.assign(Error('Conflict'),{code:11000})
        await db.admin().command({fsync:1})
        return prior.effects
      }
      const effects = build(state)
      if (source === 'api') verifyApi(effects[0],state.get(effects[0].productId),source)
      for (const e of effects) validate(state,e)
      try {
        const result = await log.insertOne({_id:next,source,requestId,signature,effects},{writeConcern:{w:1,j:true}})
        if (!result.acknowledged) throw Error('Unconfirmed write')
        return effects
      } catch (error) {
        if (error.code !== 11000) throw error
      }
    }
  }
  async function execute(input) {
    const signature = 'v1:'+JSON.stringify(input,(_,value)=>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])) : value)
    check(typeof input?.requestId === 'string' && uuid.test(input.requestId) && signature.length <= 8192)
    const copy = JSON.parse(signature.slice(3))
    unicode(copy)
    check(copy.requestId === input.requestId)
    const id = randomUUID(), timestamp = new Date()
    return append('domain',copy.requestId,signature,state=>
      plan(copy,state,id).map(e=>({...e,timestamp})))
  }
  // Phase 4 routes retain their response shape. All writes compete for the same sequence.
  const events = {
    dbName:db.databaseName,
    async findOne({requestId,productId}) {
      const {state,requests} = await read()
      if (!requestId) return state.get(productId)
      const row = requests.get(requestId)
      if (!row) return null
      await db.admin().command({fsync:1})
      return {...row.effects[0],signature:row.signature}
    },
    async insertOne(e) {
      return append('api',e.requestId,e.signature,state=>{
        const prev = state.get(e.productId)
        if (prev?.archived || (prev?.version ?? 0) !== e.version-1)
          throw Object.assign(Error('Conflict'),{code:11000})
        if (e.productId === '_settings') return [e]
        const {stage,base} = prev ?? unknown
        return [{...e,stage,base}]
      })
    },
    aggregate() {
      return {toArray:async()=>[...(await read()).state.values()].filter(e=>e.archived===false)
        .sort((a,b)=>a.productId < b.productId ? -1 : 1).map(current=>({current}))}
    },
    find(filter) {
      return {sort:()=>({limit:n=>({toArray:async()=>(await read()).history
        .filter(e=>e.productId===filter.productId && (!filter.version || e.version<filter.version.$lt))
        .reverse().slice(0,n).map(e=>{
          const item = {...e}
          for (const key of ['_id','signature','requestId','stage','base','actor','approvedBy']) delete item[key]
          return item
        })})})}
    }
  }
  return {db,events,execute,read}
}
