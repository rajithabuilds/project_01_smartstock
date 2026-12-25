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
      const message = path==='batches' && response.status===422 ? 'Insufficient raw stock or cooked quantity exceeds the limit.' :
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
    return Promise.all([api('products'),api('settings/inventory')])
  }
  return {api,load,verify,scope:()=> {
    if (!database) throw Error('Unverified database')
    return 'smartstock:'+environment+':'+database+(session ? ':'+session.username : '')
  }}
}
