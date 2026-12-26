import {products, Invalid} from './products.js'
import {settings} from './settings.js'
import {databaseMode,targets} from '../environments.js'
import {authentication} from './auth.js'
import {administration,reserveApprovalIds} from './administration.js'
import {reports} from './reports.js'
import {safety} from './safety.js'
import {shopping} from './shopping.js'
import {sales} from './sales.js'
import {preparation} from './preparation.js'
import {planning} from './planning.js'
import express from 'express'

export function app(store) {
  const database = store.db.databaseName
  const environment = databaseMode(database)
  const allowed = 'http://127.0.0.1:' + targets[environment].ui
  const api = express()
  api.disable('x-powered-by')
  api.use((req,res,next) => {
    const origin = req.get('origin')
    if (req.get('host') !== '127.0.0.1:' + req.socket.localPort ||
        (origin && origin !== allowed)) return res.sendStatus(403)
    res.set('Cache-Control','no-store')
    if (origin) res.set('Access-Control-Allow-Origin',origin)
    if (req.method === 'OPTIONS') return res.set({
      'Access-Control-Allow-Methods':'GET,POST,PUT,PATCH,DELETE',
      'Access-Control-Allow-Headers':'Content-Type, Authorization, X-SmartStock-Database'
    }).sendStatus(204)
    if (req.path !== '/api/health' || !['GET','HEAD'].includes(req.method)) {
      if (req.get('X-SmartStock-Database') !== database || store.db.databaseName !== database ||
          store.events.dbName !== database) return res.sendStatus(412)
    }
    if (!['GET','HEAD'].includes(req.method) && !req.is('application/json')) return res.sendStatus(415)
    res.set('X-SmartStock-Database',database)
    res.set('Access-Control-Expose-Headers','X-SmartStock-Database, X-SmartStock-Audit')
    next()
  })
  api.use(express.json({limit:'8kb', inflate:false}))
  api.get('/api/health', async (req,res) => {
    await store.db.command({ping:1})
    res.json({ok:true,environment,database})
  })
  api.locals.db = store.db
  authentication(api,store)
  administration(api,store)
  api.param('id',(req,res,next,id) => id === '_settings' ? res.sendStatus(404) : next())
  api.use(reserveApprovalIds)
  planning(api,store)
  if (store.events.history) {
    preparation(api,store)
    sales(api,store)
    shopping(api,store)
    safety(api,store)
    reports(api,store)
  }
  products(api,store)
  settings(api,store)
  api.use((req,res) => res.sendStatus(404))
  api.use((error,req,res,next) => {
    if (error instanceof Invalid) return res.sendStatus(400)
    if (res.headersSent) return next(error)
    res.sendStatus([400,413,415].includes(error.status) ? error.status : 503)
  })
  return api
}
