import {movementRequest} from './requests.js'

// Keep the original version chain. A concurrent edit must never be absorbed
// into the next tap just because it appeared in a refresh.
export function steps(save, report, finish) {
  let batch
  async function drain() {
    let result
    let confirmed = 0
    while (batch.queue.length) {
      const request = batch.queue.shift()
      try {
        result = await save(request)
      } catch {
        result = {failed:true}
      }
      if (!result.confirmed) break
      confirmed++
      const current = result.data?.[0].find(row=>row.id===batch.id)
      if (!current || current.version !== request[2].expectedVersion+1) {
        if (result.data) result = {...result,rejected:'Inventory changed. Reload and review.'}
        break
      }
      if (batch.queue.length) report({...batch.projected,remaining:batch.queue.length})
    }
    const skipped = batch.queue.length
    batch = null
    finish(result, confirmed, skipped)
  }
  return (item,delta)=>{
    if (batch && batch.id !== item.id) return false
    const base = batch?.projected ?? item
    const stock = base.stock + delta
    if (![1,-1].includes(delta) || stock<0 || !Number.isSafeInteger(stock)) return false
    const first = !batch
    batch ??= {id:item.id,queue:[]}
    batch.queue.push(movementRequest(base,delta))
    batch.projected = {...base,stock,version:base.version+1}
    report({...batch.projected,remaining:batch.queue.length+(first?0:1)})
    if (first) void drain()
    return true
  }
}
