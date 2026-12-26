import {stockEvents} from '../stockEvents.js'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import process from 'node:process'
import {MongoClient} from 'mongodb'

const host = '127.0.0.1'
const owned = new WeakSet()
export function guard(db) {
  if (!owned.has(db)) throw Error('Disposable database required')
}

export async function sandbox(mode) {
  if ((!process.env.NODE_TEST_CONTEXT && mode!=='interactive-qa') || process.env.MONGODB_URI || process.env.PORT)
    throw Error('Run node --test without database or port overrides')
  const dir = await mkdtemp(join(tmpdir(),'pis51-'))
  let instance
  async function close() {
    try { await instance?.stop() }
    finally { await rm(dir,{recursive:true,maxRetries:5}) }
  }
  try { instance = await launch(dir) }
  catch (error) { await close(); throw error }
  async function restart(db) {
    guard(db)
    if (db.client !== instance.client) throw Error('Foreign database')
    await instance.stop()
    instance = await launch(dir)
    const recovered = instance.client.db(db.databaseName)
    owned.add(recovered)
    return recovered
  }
  return {fresh:()=>instance.fresh(),close,restart}
}

async function launch(dir) {
  const socket = createServer().listen(0,host)
  await once(socket,'listening')
  const {port} = socket.address()
  await new Promise(done=>socket.close(done))
  if (port <= 1024 || port === 27017) throw Error('Expected ephemeral Windows port')
  const child = spawn('C:/Program Files/MongoDB/Server/8.2/bin/mongod.exe',
    ['--bind_ip',host,'--port',String(port),'--dbpath',dir,'--wiredTigerCacheSizeGB','0.25'],
    {windowsHide:true,stdio:['ignore','pipe','pipe']})
  const started=Date.now()
  let stopping=false, stderr='', startup=''
  child.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-2048)})
  const describe=()=>`pid=${child.pid} port=${port} elapsed=${Date.now()-started}ms exit=${child.exitCode} signal=${child.signalCode}`
  child.once('close',()=>{
    if(!stopping) console.error('Unexpected disposable MongoDB exit',describe(),stderr)
  })
  const exited = new Promise(done=>{
    child.once('error',done)
    child.once('close',done)
  })
  const client = new MongoClient('mongodb://'+host+':'+port,{
    directConnection:true,serverSelectionTimeoutMS:5000,writeConcern:{w:1,j:true}})
  async function stop() {
    stopping=true
    try { await client.close() }
    finally {
      if (child.pid && child.exitCode === null) child.kill()
      await exited
    }
  }
  try {
    await new Promise((ready,fail)=>{
      const timer = setTimeout(()=>fail(Error('Startup timeout')),15000)
      // Keep only a bounded startup tail for synthetic test failures.
      child.stdout.on('data',chunk=>{
        startup = (startup + chunk).slice(-65536)
        if (startup.includes('Waiting for connections')) {
          clearTimeout(timer)
          child.stdout.removeAllListeners('data')
          child.stdout.resume()
          ready()
        }
      })
      exited.then(result=>{ clearTimeout(timer); fail(result instanceof Error?result:Error('Standalone exited')) })
    })
    const admin = client.db('admin')
    const hello = await admin.command({hello:1})
    const {pid} = await admin.command({serverStatus:1})
    const {parsed} = await admin.command({getCmdLineOpts:1})
    if (pid !== child.pid || resolve(parsed.storage.dbPath) !== resolve(dir) ||
        hello.setName || hello.msg || !hello.isWritablePrimary) throw Error('Unsafe standalone')
    console.log('Verified disposable mongod',pid,host,port)
    async function fresh() {
      const db = client.db('smartstock_test_'+randomUUID())
      if (child.exitCode !== null || (await db.listCollections().toArray()).length) throw Error('Expected fresh database')
      owned.add(db)
      return db
    }
    return {fresh,stop,client}
  } catch (error) {
    console.error('Disposable startup failed',describe(),startup.slice(-2048),stderr)
    await stop()
    throw error
  }
}

export async function isolatedStore(mode) {
  const box = await sandbox(mode)
  try {
    const db = await box.fresh()
    const events = await stockEvents(db)
    return {db,events,close:box.close}
  } catch (error) { await box.close(); throw error }
}
