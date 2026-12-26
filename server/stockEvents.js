import {durable} from './audit.js'

// A single multikey unique index reserves every affected product/version.
// Ordinary inventory writes compete for those same keys.
export async function stockEvents(db) {
  const rows=db.collection('inventoryEvents')
  await rows.createIndex({productId:1,version:-1},{unique:true})
  await rows.createIndex({requestId:1},{unique:true})
  await rows.createIndex({claims:1},{unique:true,sparse:true})
  await rows.createIndex({receiptKey:1},{unique:true,sparse:true})
  const expand=[
    {$project:{lines:{$ifNull:['$effects',['$$ROOT']]}}},
    {$unwind:'$lines'},{$replaceWith:'$lines'},{$unset:'claims'}
  ]
  const forProduct=id=>[{$match:{$or:[{productId:id},{'effects.productId':id}]}},...expand]
  return {
    dbName:db.databaseName,
    countDocuments:filter=>rows.countDocuments(filter),
    aggregate:pipeline=>rows.aggregate([...expand,...pipeline]),
    async findOne(filter,options) {
      if (!filter.productId || filter.version) return rows.findOne(filter,options)
      return rows.aggregate([...forProduct(filter.productId),{$match:filter},
        {$sort:{version:-1}},{$limit:1}]).next()
    },
    history(filter,projection,limit) {
      return rows.aggregate([...forProduct(filter.productId),{$match:filter},
        {$sort:{version:-1}},{$limit:limit},{$project:projection}]).toArray()
    },
    async insertOne(row) {
      const claims=(row.effects ?? [row]).map(e=>e.productId+':'+e.version)
      if (!claims.length || new Set(claims).size!==claims.length) throw Error('Invalid effects')
      const result=await rows.insertOne({...row,claims},durable)
      if (!result.acknowledged) throw Error('Unconfirmed stock write')
      return result
    }
  }
}
