import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'

export const durable = {writeConcern:{w:1,j:true}}

export function entry(actor,action,target='') {
  return {_id:randomUUID(),actorType:actor===null?'system':'employee',actor,action,target,timestamp:new Date()}
}

// The business document owns an event until the activity copy is acknowledged.
// Pull only that UUID so a concurrent edit cannot lose its own queued record.
export async function publish(db,collection,id,event,res) {
  try {
    const activity = db.collection('activity')
    try { await activity.insertOne(event,durable) }
    catch (error) {
      if (error.code!==11000 || !isDeepStrictEqual(await activity.findOne({_id:event._id}),event))
        throw error
    }
    await collection.updateOne({_id:id},{$pull:{pendingAudit:{_id:event._id}}},durable)
    return true
  } catch {
    res?.set('X-SmartStock-Audit','pending')
    return false
  }
}

export async function reconcile(db) {
  const pending = []
  for (const name of ['employees','restaurant','approvals','planning','sessions']) {
    const collection = db.collection(name)
    const docs = collection.find({'pendingAudit.0':{$exists:true}},{projection:{pendingAudit:1}})
    for await (const doc of docs) {
      for (const event of doc.pendingAudit) {
        if (!await publish(db,collection,doc._id,event)) pending.push(event)
      }
    }
  }
  return pending
}

export async function activityFor(db,employee,team) {
  const pending = await reconcile(db)
  const filter = team ? {} : {
    actor:employee,action:{$ne:'Login failed'},
    actorType:employee==='anonymous'?'employee':{$in:['employee',null]}
  }
  const rows = await db.collection('activity').find(filter).sort({timestamp:-1}).limit(100).toArray()
  const merged = new Map()
  for (const row of rows) {
    if (!row.actorType && (row.actor==='anonymous' || row.action==='Login failed')) {
      row.actorType='system'
      row.actor=null
    }
    merged.set(String(row._id),row)
  }
  for (const row of pending) {
    if (team || (row.actorType==='employee' && row.actor===employee)) merged.set(row._id,row)
  }
  return [...merged.values()]
}
