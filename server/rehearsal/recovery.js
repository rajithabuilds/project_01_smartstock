// Offline, trusted, small synthetic fixtures only. Never expose this through HTTP.
import {BSON} from 'mongodb'
import {createHash} from 'node:crypto'
import {guard} from './isolated.js'
import {stockEvents} from '../stockEvents.js'
import {durable,reconcile} from '../audit.js'

const names=['employees','restaurant','planning','approvals','activity','inventoryEvents']
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
function requireValid(ok) {
  if(!ok) throw Error('Invalid recovery snapshot')
}

function validate(data) {
  requireValid(data.format===1 && Object.keys(data).length===names.length+1 &&
    names.every(name=>Array.isArray(data[name])))
  requireValid(data.employees.some(e=>e.active && e.role==='manager'))
  const chains=new Map()
  function add(key,event) {
    if(!chains.has(key)) chains.set(key,[])
    chains.get(key).push(event)
  }
  for(const row of data.inventoryEvents) {
    requireValid(typeof row.requestId==='string' && row.timestamp instanceof Date)
    if(row.effects) add('document:'+row.productId,row)
    const effects=row.effects??[row]
    requireValid(Array.isArray(effects))
    const claims=effects.map(e=>e.productId+':'+e.version)
    requireValid(new Set(claims).size===claims.length && claims.length===(row.claims?.length??0) &&
      claims.every((claim,i)=>row.claims[i]===claim))
    for(const effect of effects) add('balance:'+effect.productId,effect)
  }
  for(const [key,chain] of chains) {
    let stock=0,archived=false
    for(const [index,e] of chain.sort((a,b)=>a.version-b.version).entries()) {
      requireValid(e.version===index+1 && e.timestamp instanceof Date)
      if(key.startsWith('document:') || e.type==='settings') continue
      requireValid(!archived && e.before===stock && Number.isSafeInteger(e.stock) && e.stock>=0 &&
        e.after===e.stock && e.delta===e.stock-stock && (index===0)===(e.type==='opening'))
      stock=e.stock
      archived=e.archived
    }
  }
}

async function capture(db) {
  guard(db)
  // Never export bearer credentials or silently omit unpublished session events.
  requireValid(!await db.collection('sessions').findOne({'pendingAudit.0':{$exists:true}},{projection:{_id:1}}))
  const collections=await db.listCollections().toArray()
  requireValid(collections.every(c=>names.includes(c.name)||c.name==='sessions'))
  const data={format:1}
  for(const name of names) data[name]=await db.collection(name).find().sort({_id:1}).toArray()
  validate(data)
  return BSON.serialize(data)
}

export async function snapshot(db) {
  const bytes=await capture(db)
  const checksum=digest(bytes)
  requireValid(checksum===digest(await capture(db)))
  return {bytes,checksum}
}

// The caller supplies a verified empty, exclusive disposable target. Return
// a usable store only after exact readback, index creation and audit recovery.
const restoring=new WeakSet()
export async function recover(db,backup) {
  guard(db)
  requireValid(!restoring.has(db))
  restoring.add(db)
  try { return await restoreEmpty(db,backup) }
  finally { restoring.delete(db) }
}

async function restoreEmpty(db,{bytes,checksum}) {
  requireValid(digest(bytes)===checksum)
  const data=BSON.deserialize(bytes)
  validate(data)
  requireValid(!(await db.listCollections().toArray()).length)
  try {
    const events=await stockEvents(db)
    for(const name of names) {
      if(data[name].length) await db.collection(name).insertMany(data[name],{...durable,ordered:true})
    }
    requireValid(digest(await capture(db))===checksum)
    requireValid(!(await reconcile(db)).length)
    return {db,events}
  } catch(error) {
    // Only the previously empty disposable target is eligible for cleanup.
    for(const name of names) await db.collection(name).drop()
    throw error
  }
}
