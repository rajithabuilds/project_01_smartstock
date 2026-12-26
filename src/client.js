import {targets,databaseMode} from '../environments.js'

export function client(environment,origin,send=fetch,session=null) {
  const target = targets[environment]
  const base = 'http://127.0.0.1:'+target.port+'/api/'
  let database

  async function api(path,method='GET',body) {
    if (origin !== 'http://127.0.0.1:'+target.ui || (!database && path !== 'health'))
      throw Error('Unverified inventory environment.')
    const headers = path === 'health' ? {} : {'X-SmartStock-Database':database}
    if (session && path!=='health') headers.Authorization='Bearer '+session.token
    if (body) headers['Content-Type'] = 'application/json'
    const response = await send(base+path,{
      method,headers,signal:AbortSignal.timeout(10000),redirect:'error',cache:'no-store',
      body:JSON.stringify(body)
    })
    if (body && response.headers.get('X-SmartStock-Database') !== database)
      throw Error('Unverified save response')
    if (!response.ok) {
      if (response.status===401 && session) session.expired()
      const shopping=['suppliers','orders','order-status','receipts'].includes(path)
      const message = path==='reconcile' && response.status===409 ? 'Stock, date or settings changed. Reopen Reports and recount.' :
        path==='reconcile' && response.status===400 ? 'Check the whole quantity and reason for the change.' :
        path==='safety' && response.status===400 ? 'Check the reading, subject and corrective action.' :
        path==='safety' && response.status===409 ? 'Reopen Food Safety to check the latest result.' :
        shopping && response.status===409 ? 'Check for a duplicate delivery reference or changed records. Reopen Shopping to refresh.' :
        shopping && response.status===400 ? 'Check the supplier, raw ingredients, units and remaining quantities.' :
        path==='sales' && response.status===422 ? 'Insufficient stock. Reopen Sales Management to check quantities.' :
        path==='sales' && response.status===400 ? 'Check the menu items, recipe links and quantities.' :
        path==='batches' && response.status===422 ? 'Insufficient raw stock or cooked quantity exceeds the limit.' :
        path==='batches' && response.status===400 ? 'Check the batch quantities, units and ingredient links.' :
        response.status===401 ? 'Sign in again or check your credentials.' :
        response.status===403 ? 'You do not have permission for this action.' :
        response.status===429 ? 'Too many attempts. Try again in a minute.' :
        response.status===409 && method==='DELETE' ? 'Check active ingredient links and reload the current product before archiving.' :
        response.status === 409 || response.status === 404 ?
        'Inventory changed. Reload and review before saving.' :
        response.status === 400 ? 'Check name, quantity and reason.' : 'Inventory unavailable.'
      throw Object.assign(new Error(message),{status:response.status})
    }
    const result = await response.json()
    if (body && path==='reconcile' && (result?.requestId!==body.requestId ||
        result.productId!==body.productId || result.version!==body.expectedVersion+1 ||
        result.type!==body.type || result.after!==result.before+result.delta ||
        (body.type==='count'?result.after!==body.amount:result.delta!==-body.amount)))
      throw Error('Unexpected reconciliation response')
    if (body && path==='safety' && (result?.requestId!==body.requestId ||
        result.id!==(body.id??body.requestId) || result.version!==body.expectedVersion+1 ||
        result.kind!==body.kind || result.subject!==body.subject.trim() || result.reading!==body.reading.trim() ||
        result.outcome!==body.outcome || result.action!==body.action.trim()))
      throw Error('Unexpected food safety response')
    if (body && ['suppliers','orders','order-status','receipts'].includes(path) &&
        (result?.requestId!==body.requestId || result.version!==body.expectedVersion+1 ||
         result.id!==(body.id??body.requestId) || (path==='receipts' &&
         (result.reference!==body.reference.trim().normalize('NFKC').trim() || result.effects?.length!==body.lines.length))))
      throw Error('Unexpected shopping response')
    if (path==='sales' && body && (result?.id!==body.requestId || result.catalogVersion!==body.expectedVersion ||
        !Array.isArray(result.sold) || result.sold.length!==body.items.length ||
        body.items.some((item,i)=>result.sold[i]?.menuId!==item.menuId || result.sold[i]?.count!==item.count)))
      throw Error('Unexpected sales receipt')
    if (body && path==='batches' && (result?.id!==body.requestId || result.recipeId!==body.recipeId ||
        result.outputId!==body.outputId || result.actual!==body.actual || result.portions!==body.portions))
      throw Error('Unexpected preparation receipt')
    if (body && (path.startsWith('products') || path==='settings/inventory') && (result?.version !== body.expectedVersion+1 ||
        (path === 'settings/inventory' ? result.threshold !== body.threshold : typeof result.id !== 'string')))
      throw Error('Unexpected save receipt')
    return result
  }

  async function verify() {
    const health = await api('health')
    if (health.ok !== true || health.environment !== environment ||
        databaseMode(health.database) !== environment || (database && database !== health.database))
      throw Error('Inventory identity changed.')
    database = health.database
    return database
  }
  async function load() {
    await verify()
    return Promise.all([api('products'),api('settings/inventory'),api('sales/summary')])
  }
  return {api,load,verify,scope:()=> {
    if (!database) throw Error('Unverified database')
    return 'smartstock:'+environment+':'+database+(session ? ':'+session.username : '')
  }}
}
