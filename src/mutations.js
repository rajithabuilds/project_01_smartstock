// One unresolved command per browser origin and verified database.
// The lock also protects against another window replacing a pending command.
export function mutations(client,storage,locks) {
  const key = client.scope()+':mutation'
  function pending() {
    const raw = storage.getItem(key)
    if (raw === null) return null
    const {scope,request} = JSON.parse(raw)
    if (scope !== key || !Array.isArray(request) || request.length !== 3 ||
        !/^(reconcile|safety|suppliers|orders|order-status|receipts|sales|batches|products(\/[a-z0-9-]+(\/movements)?)?|settings\/inventory)$/.test(request[0]) ||
        !['POST','PUT','PATCH','DELETE'].includes(request[1]) ||
        typeof request[2]?.requestId !== 'string') throw Error('Invalid saved command')
    return request
  }

  async function save(request) {
    return locks.request(key,{ifAvailable:true},async lock=>{
      if (!lock) throw Error('Another save is running')
      const previous = pending()
      if (previous && JSON.stringify(previous) !== JSON.stringify(request))
        return {pending:previous}
      if (!previous) {
        const raw = JSON.stringify({scope:key,request})
        storage.setItem(key,raw)
        if (storage.getItem(key) !== raw) throw Error('Cannot persist command')
      }
      try {
        await client.api(...request)
      } catch (error) {
        if (![400,403,404,409,413,415,422].includes(error.status)) return {pending:request}
        storage.removeItem(key)
        return {rejected:error.message}
      }
      // A refresh failure cannot turn an acknowledged mutation into a new intent.
      storage.removeItem(key)
      try { return {confirmed:true,data:await client.load()} }
      catch { return {confirmed:true,data:null} }
    })
  }
  return {pending,save}
}
