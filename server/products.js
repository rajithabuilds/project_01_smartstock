import {authorizeArchive} from './administration.js'
import {requireRight} from './auth.js'
import {randomUUID} from 'node:crypto'

export class Invalid extends Error {}
export const quantity = n => Number.isSafeInteger(n) && n >= 0
export function check(condition) { if (!condition) throw new Invalid() }
export function label(value) {
  check(typeof value === 'string' && value.isWellFormed() && value.trim() && value.length <= 120 && !/\p{Cc}/u.test(value))
  return value.trim()
}
function optionalReason(value = '') {
  check(typeof value === 'string' && value.length <= 120)
  return value.trim() ? label(value) : ''
}
export function command(req, fields) {
  const body = req.body
  check(body && !Array.isArray(body) && Object.keys(body).every(k => fields.includes(k) || k === 'requestId' || k === 'expectedVersion'))
  check(typeof body.requestId === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(body.requestId))
  const expected = body.expectedVersion
  check(quantity(expected) && expected < Number.MAX_SAFE_INTEGER)
  return JSON.stringify([req.method, req.path, Object.entries(body).sort(([a],[b]) => a.localeCompare(b))])
}

// Recheck the request after a race, even if the product has since been archived.
export async function replay(collection, requestId, signature, res, send, fallback, actor) {
  const prior = await collection.findOne({requestId})
  if (prior) {
    if (prior.signature === signature && (!prior.actor || prior.actor===actor)) send(prior)
    else res.sendStatus(409)
    return true
  }
  if (fallback) res.sendStatus(fallback)
  return false
}
const product = ({productId:id,name,stock,version,archived}) => ({id,name,stock,version,archived})
export function products(api,{events}) {
  const base = '/api/products'
  const path = base + '/:id'
  const latest = productId => events.findOne({productId},{sort:{version:-1}})
  api.get(base, async (req,res) => {
    const rows = await events.aggregate([
      {$sort:{productId:1,version:-1}},
      {$group:{_id:'$productId', current:{$first:'$$ROOT'}}},
      {$match:{'current.archived':false}}, {$sort:{_id:1}}
    ]).toArray()
    res.json(rows.map(row => product(row.current)))
  })
  api.get(path, async (req,res) => {
    const item = await latest(req.params.id)
    if (!item || item.archived) return res.sendStatus(404)
    res.json(product(item))
  })
  function write(type,fields) {
    return async (req,res) => {
      const signature = command(req,fields)
      const {requestId,expectedVersion} = req.body
      const opening = type === 'opening'
      const send = event => res.status(opening ? 201 : 200).json(product(event))
      const retry = status => replay(events,requestId,signature,res,send,status,req.employee.username)
      if (await retry()) return
      const productId = req.params.id ?? randomUUID()
      if (type==='archive' && !await authorizeArchive(req,productId)) return res.sendStatus(403)
      const current = opening ? null : await latest(productId)
      if (!opening && (!current || current.archived)) return retry(404)
      if ((current?.version ?? 0) !== expectedVersion) return retry(409)
      const before = current?.stock ?? 0
      const name = label(Object.hasOwn(req.body,'name') ? req.body.name : current?.name)
      let stock = Object.hasOwn(req.body,'stock') ? req.body.stock : current?.stock
      if (type === 'movement') {
        const {delta} = req.body
        check(Number.isSafeInteger(delta) && delta !== 0)
        stock = before + delta
      }
      check(quantity(stock))
      const archived = type === 'archive'
      if (archived && await api.locals.linked(productId)) return res.sendStatus(409)
      const supplied = optionalReason(req.body.reason)
      if (type === 'edit') check(name !== current.name || stock !== before)
      const reason = opening ? 'Opening balance' : archived ? 'Archived' :
        stock === before ? 'Renamed' :
        supplied || (type === 'edit' ? 'Manual stock adjustment' : stock < before ? 'Use' : 'Restock')
      const event = {actor:req.employee.username,approvedBy:req.approvedBy ?? null,productId,version:expectedVersion+1,requestId,signature,name,stock,archived,
        type,before,after:stock,delta:stock-before,reason,timestamp:new Date()}
      try { await events.insertOne(event) }
      catch (error) {
        if (error.code !== 11000) throw error
        return retry(409)
      }
      send(event)
    }
  }
  const history = path + '/movements'
  api.post(history,requireRight('move'),write('movement',['delta','reason']))
  api.get(history, async (req,res) => {
    const {limit='20',beforeVersion} = req.query
    const positive = value => typeof value === 'string' && /^[1-9]\d*$/.test(value) && quantity(Number(value))
    check(Object.keys(req.query).every(k => ['limit','beforeVersion'].includes(k)))
    check(positive(limit) && Number(limit) <= 100)
    const filter = {productId:req.params.id}
    if (beforeVersion !== undefined) {
      check(positive(beforeVersion))
      filter.version = {$lt:Number(beforeVersion)}
    }
    if (!await latest(req.params.id)) return res.sendStatus(404)
    const projection = {_id:0,signature:0,requestId:0,actor:0,approvedBy:0}
    const size = Number(limit)+1
    const items = events.history ? await events.history(filter,projection,size) :
      await events.find(filter,{projection}).sort({version:-1}).limit(size).toArray()
    const more = items.length > Number(limit)
    if (more) items.pop()
    res.json({items,nextBeforeVersion:more ? items.at(-1).version : null})
  })
  api.post(base, requireRight('create'), write('opening',['name','stock']))
  api.patch(path, requireRight('edit'), write('edit',['name','stock','reason']))
  api.delete(path, requireRight('archive'), api.locals.serial(write('archive',[])))
}
