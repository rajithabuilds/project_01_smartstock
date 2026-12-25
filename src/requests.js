// Build new intents only. Stored retries must retain their original payloads.
export function movementRequest({id,version},delta) {
  return ['products/'+id+'/movements','POST',{
    expectedVersion:version,requestId:crypto.randomUUID(),delta,
    reason:delta < 0 ? 'Use' : 'Restock'
  }]
}

export function productRequest({id,version=0,method,originalStock,name,stock,reason=''}) {
  const body = {expectedVersion:version,requestId:crypto.randomUUID()}
  if (method !== 'DELETE') {
    Object.assign(body,{name:name.trim(),stock:Number(stock)})
    if (method === 'PATCH' && body.stock !== originalStock)
      body.reason = reason.trim() ? reason : 'Manual stock adjustment'
  }
  return [id ? 'products/'+id : 'products',method,body]
}
