import {products, Invalid} from './products.js'
import {settings} from './settings.js'
import express from 'express'

export function app(store) {
  const api = express()
  api.disable('x-powered-by')
  api.use((req,res,next) => {
    const origin = req.get('origin')
    if (req.get('host') !== '127.0.0.1:' + req.socket.localPort ||
        (origin && origin !== 'http://127.0.0.1:5173')) return res.sendStatus(403)
    res.set('Cache-Control','no-store')
    if (origin) res.set('Access-Control-Allow-Origin',origin)
    if (req.method === 'OPTIONS') return res.set({
      'Access-Control-Allow-Methods':'GET,POST,PUT,PATCH,DELETE',
      'Access-Control-Allow-Headers':'Content-Type'
    }).sendStatus(204)
    if (!['GET','HEAD'].includes(req.method) && !req.is('application/json')) return res.sendStatus(415)
    next()
  })
  api.use(express.json({limit:'8kb', inflate:false}))
  api.get('/api/health', async (req,res) => {
    await store.db.command({ping:1})
    res.json({ok:true})
  })
  api.param('id',(req,res,next,id) => id === '_settings' ? res.sendStatus(404) : next())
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
