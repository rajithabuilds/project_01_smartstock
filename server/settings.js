import {requireRight} from './auth.js'
import {check, command, quantity, replay} from './products.js'

export function settings(api,{events}) {
  const path = '/api/settings/inventory'
  const productId = '_settings'
  const latest = async () => await events.findOne({productId},{sort:{version:-1}}) ?? {threshold:10,version:0}
  const view = ({threshold,version}) => ({threshold,version})
  api.get(path, async (req,res) => res.json(view(await latest())))
  api.put(path, requireRight('threshold'), async (req,res) => {
    const signature = command(req,['threshold'])
    const {threshold,requestId,expectedVersion} = req.body
    const send = row => res.json(view(row))
    const retry = status => replay(events,requestId,signature,res,send,status,req.employee.username)
    if (await retry()) return
    check(quantity(threshold))
    if ((await latest()).version !== expectedVersion) return retry(409)
    const row = {actor:req.employee.username,productId,threshold,requestId,signature,version:expectedVersion+1,type:'settings',timestamp:new Date()}
    try { await events.insertOne(row) }
    catch (error) {
      if (error.code !== 11000) throw error
      return retry(409)
    }
    send(row)
  })
}
