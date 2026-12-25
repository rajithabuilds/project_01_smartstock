import {targets,databaseMode} from '../environments.js'

export function client(environment,origin,send=fetch) {
  const target = targets[environment]
  const base = 'http://127.0.0.1:'+target.port+'/api/'
  let database

  async function api(path,method='GET',body) {
    if (origin !== 'http://127.0.0.1:'+target.ui || (!database && path !== 'health'))
      throw Error('Unverified inventory environment.')
    const headers = path === 'health' ? {} : {'X-SmartStock-Database':database}
    if (body) headers['Content-Type'] = 'application/json'
    const response = await send(base+path,{
      method,headers,signal:AbortSignal.timeout(10000),redirect:'error',cache:'no-store',
      body:JSON.stringify(body)
    })
    if (!response.ok) {
      const message = response.status === 409 || response.status === 404 ?
        'Inventory changed. Reload and review before saving.' :
        response.status === 400 ? 'Check name, quantity and reason.' : 'Inventory unavailable.'
      throw Object.assign(new Error(message),{status:response.status})
    }
    return response.json()
  }

  async function load() {
    const health = await api('health')
    if (health.ok !== true || health.environment !== environment ||
        databaseMode(health.database) !== environment || (database && database !== health.database))
      throw Error('Inventory identity changed.')
    database = health.database
    return Promise.all([api('products'),api('settings/inventory')])
  }
  return {api,load,scope:()=> {
    if (!database) throw Error('Unverified database')
    return 'smartstock:'+environment+':'+database
  }}
}
