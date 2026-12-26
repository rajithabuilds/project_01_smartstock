import {entry,publish,durable} from './audit.js'
import {Buffer} from 'node:buffer'
import {createHash,randomBytes,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {check,label} from './products.js'
import {permissions,can} from '../access.js'

const derive = promisify(scrypt)
const digest = token=>createHash('sha256').update(token).digest('hex')
const lifetime = 8*60*60*1000
async function hash(password,salt) {
  return derive(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024})
}
export async function matches(user,password) {
  check(typeof password==='string' && password.isWellFormed() && password.length<=128)
  const result = await hash(password,user?.salt ?? '00000000000000000000000000000000')
  return user?.active && timingSafeEqual(result,Buffer.from(user.hash,'hex'))
}
export async function credentials(password) {
  check(typeof password==='string' && password.isWellFormed() && password.trim().length>=12 && password.length<=128)
  const salt = randomBytes(16).toString('hex')
  return {salt,hash:(await hash(password,salt)).toString('hex')}
}
export function username(value) {
  check(typeof value==='string' && /^[a-zA-Z0-9._-]{3,40}$/.test(value))
  return value.toLowerCase()
}
export function fields(body,allowed) {
  check(body && typeof body==='object' && !Array.isArray(body) &&
    Object.keys(body).every(k=>allowed.includes(k)))
}
export function profile(body) {
  const {role,active,permissions:rights} = body
  check(['manager','staff'].includes(role) && typeof active==='boolean' &&
    Array.isArray(rights) && rights.length<=Object.keys(permissions).length &&
    rights.every(k=>typeof k==='string' && Object.hasOwn(permissions,k)))
  return {name:label(body.name),role,active,permissions:role==='manager'?[]:[...new Set(rights)]}
}
export function view({_id:username,name,role,permissions,active,version}) {
  return {username,name,role,permissions,active,version}
}
export function audit(db,actor,action,target='') {
  return db.collection('activity').insertOne(entry(actor,action,target),durable)
}

// Local startup only. A fixed primary key prevents competing first managers.
export async function bootstrap(db,password) {
  const users = db.collection('employees')
  if (await users.findOne({})) throw Error('Already configured')
  const event = entry('manager','Initial setup')
  await users.insertOne({pendingAudit:[event],_id:'manager',name:'First manager',role:'manager',permissions:[],
    active:true,version:1,...await credentials(password)},durable)
  await publish(db,users,'manager',event)
}

export function authentication(api,{db}) {
  const users = db.collection('employees'), sessions = db.collection('sessions')
  let attempts = [], running = 0
  api.post('/api/login',async(req,res)=>{
    fields(req.body,['username','password'])
    const id = username(req.body.username)
    const password = req.body.password
    check(typeof password==='string' && password.isWellFormed() && password.length<=128)
    attempts = attempts.filter(time=>time>Date.now()-60000)
    if (attempts.length>=20 || running>=3) return res.sendStatus(429)
    attempts.push(Date.now())
    running++
    try {
      const user = await users.findOne({_id:id})
      if (!await matches(user,password)) {
        await audit(db,null,'Login failed',id)
        return res.sendStatus(401)
      }
      const token = randomBytes(32).toString('hex')
      const expires = new Date(Date.now()+lifetime)
      await sessions.deleteMany({expires:{$lte:new Date()},'pendingAudit.0':{$exists:false}})
      const event=entry(id,'Login')
      const key=digest(token)
      await sessions.insertOne({_id:key,employee:id,version:user.version,expires,pendingAudit:[event]},durable)
      await publish(db,sessions,key,event,res)
      res.json({token,user:view(user),expires})
    } finally { running-- }
  })
  api.use(async(req,res,next)=>{
    const auth = req.get('Authorization')
    if (!/^Bearer [a-f0-9]{64}$/.test(auth)) return res.sendStatus(401)
    const key = digest(auth.slice(7))
    const session = await sessions.findOne({_id:key,expires:{$gt:new Date()}})
    const user = session && await users.findOne({_id:session.employee,active:true,version:session.version})
    if (!user) return res.sendStatus(401)
    req.employee = view(user)
    req.sessionKey = key
    next()
  })
  api.get('/api/me',(req,res)=>res.json(req.employee))
  api.post('/api/logout',async(req,res)=>{
    const event=entry(req.employee.username,'Logout')
    const result=await sessions.updateOne({_id:req.sessionKey,expires:{$gt:new Date()}},
      {$set:{expires:new Date(0)},$push:{pendingAudit:event}},durable)
    if(result.modifiedCount) await publish(db,sessions,req.sessionKey,event,res)
    res.json({ok:true})
  })
}

export function requireRight(right) {
  return async(req,res,next)=>{
    if (right==='manageStaff' ? req.employee.role==='manager' : can(req.employee,right)) return next()
    const db=req.app.locals.db
    const sessions=db.collection('sessions')
    const event=entry(req.employee.username,'Denied',right)
    const result=await sessions.updateOne({_id:req.sessionKey},{$push:{pendingAudit:event}},durable)
    if(result.modifiedCount) await publish(db,sessions,req.sessionKey,event,res)
    else await db.collection('activity').insertOne(event,durable)
    res.sendStatus(403)
  }
}
