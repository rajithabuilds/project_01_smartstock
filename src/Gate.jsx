import {useState,useEffect,useCallback} from 'react'
import {client} from './client.js'
import Inventory from './App.jsx'
import './Staff.css'

const environment = import.meta.env.APP_TARGET
const sessionKey = 'smartstock-session-'+environment

export default function Gate() {
  const [account,setAccount] = useState(null)
  const [ready,setReady] = useState(false)
  const [warning,setWarning] = useState('')
  const [busy,setBusy] = useState(false)
  function clear() {
    setAccount(null)
    sessionStorage.removeItem(sessionKey)
  }
  const enter = useCallback(async saved=>{
    const session = {token:saved.token,username:saved.user.username,expired:clear}
    const connection = client(environment,location.origin,fetch,session)
    if (await connection.verify()!==saved.database) throw Error('Wrong database')
    const user = await connection.api('me')
    if (user.username!==session.username) throw Error('Wrong employee')
    sessionStorage.setItem(sessionKey,JSON.stringify(saved))
    setWarning('')
    setAccount({connection,user,expires:saved.expires})
  },[])
  useEffect(()=>{
    async function restore() {
      const saved = JSON.parse(sessionStorage.getItem(sessionKey))
      if (saved) await enter(saved)
    }
    restore().catch(clear).finally(()=>setReady(true))
  },[enter])
  useEffect(()=>{
    if (!account) return
    const timer = setTimeout(clear,Math.max(0,Date.parse(account.expires)-Date.now()))
    return ()=>clearTimeout(timer)
  },[account])
  async function logout() {
    try { await account.connection.api('logout','POST',{}) }
    catch { setWarning('Signed out locally. Server revocation could not be confirmed.') }
    finally { clear() }
  }
  async function login(event) {
    event.preventDefault()
    const body = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    try {
      const connection = client(environment,location.origin)
      const database = await connection.verify()
      const result = await connection.api('login','POST',body)
      await enter({...result,database})
    } catch (e) {
      setWarning(e.status===429 ? e.message : 'Sign-in failed. Check your credentials and the local API.')
    } finally {setBusy(false)}
  }
  if (!ready) return null
  if (account) return <Inventory {...account} logout={logout} clear={clear}/>
  return <main className="signin"><section>
    <strong>SmartStock {environment==='qa' && '(QA)'}</strong>
    <h1>Staff sign in</h1>
    {warning && <p role="alert">{warning}</p>}
    <form onSubmit={login}>
      <label>Username<input name="username" autoComplete="username" required/></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required/></label>
      <button className="primary" disabled={busy}>Sign in</button>
    </form>
  </section></main>
}
