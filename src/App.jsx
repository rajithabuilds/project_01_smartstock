import {productRequest} from './requests.js'
import {steps} from './steps.js'
import {useState,useEffect,useLayoutEffect,useRef} from 'react'
import {inventoryView,parseQuantity} from './inventory'
import DashboardCard,{Navigation,Icon,Modal,InventoryRow} from './components/DashboardCard'
import {can} from '../access.js'
import Reports from './Reports.jsx'
import Safety from './Safety.jsx'
import Shopping from './Shopping.jsx'
import Sales from './Sales.jsx'
import Preparation from './Preparation.jsx'
import Planner from './Planner.jsx'
import {Staff,Restaurant} from './Staff.jsx'
import {mutations} from './mutations.js'
import './App.css'

const environment = import.meta.env.APP_TARGET

const uncertain = 'Unconfirmed save. Retry the original request before making changes.'

export default function App({connection,user,logout,clear}) {
  const {api,load} = connection
  const journal = () => mutations(connection,localStorage,navigator.locks)
  const [data,setData] = useState(null)
  const [search,setSearch] = useState('')
  const [filter,setFilter] = useState('all')
  const [draft,setDraft] = useState(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [pending,setPending] = useState(null)
  const [history,setHistory] = useState(null)
  const [threshold,setThreshold] = useState(null)
  const [panel,setPanel] = useState('')
  const opener = useRef(null)
  const addButton = useRef(null)
  const retryButton = useRef(null)

  // Capture before Modal's passive showModal effect. Keep the original
  // page button across drawer ? settings and actions ? history/archive.
  useLayoutEffect(()=>{
    if (panel) {
      opener.current ??= document.activeElement
    } else if (opener.current) {
      const trigger = opener.current
      opener.current = null
      trigger.focus()
      if (document.activeElement !== trigger || trigger === document.body)
        (retryButton.current ?? addButton.current)?.focus()
    }
  },[panel])

  const [progress,setProgress] = useState(null)
  const [message,setMessage] = useState('')
  useEffect(()=>{
    let active = true
    load().then(value=>{
      if (!active) return
      const saved = mutations(connection,localStorage,navigator.locks).pending()
      if (saved) {
        setPending(saved)
        setError(uncertain)
      }
      setData(value)
    }).catch(()=>{if(active) setError('Cannot verify inventory. Check API, database and browser storage.')})
    return ()=>{active=false}
  },[connection,load])

  useEffect(()=>{
    if (!progress && !busy) return
    function warn(e) { e.preventDefault(); e.returnValue=true }
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[progress,busy])

  useEffect(()=>{
    if (!message) return
    const timer = setTimeout(()=>setMessage(''),3000)
    return ()=>clearTimeout(timer)
  },[message])

  function finish(result,summary='') {
    setPending(result.pending ?? null)
    if (result.failed) {
      setData(null)
      setError(summary+' Cannot verify saved requests. Check storage and other windows, then reload.')
    } else if (result.pending || result.rejected) {
      if (result.data) setData(result.data)
      setError(summary+' '+(result.rejected || uncertain))
    } else {
      setPanel('')
      setData(result.data)
      if (!result.data) setError(summary+' Saved, but refresh failed. Reload to see current inventory.')
      else setMessage(summary || 'Changes saved.')
    }
  }

  const [move] = useState(()=>steps(request=>journal().save(request),next=>{
    setProgress(next)
    setError('')
    setMessage('')
  },(result,count,skipped)=>{
    setProgress(null)
    finish(result,count+' stock changes saved.'+(skipped?' '+skipped+' later taps cancelled.':''))
  }))

  async function save(request) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result=await journal().save(request)
      const messages={reconcile:'Stock reconciliation recorded.',safety:'Food safety check recorded.',suppliers:'Supplier saved.',orders:'Draft saved.', 'order-status':'Order updated locally.',
        receipts:'Delivery recorded and stock updated.',batches:'Batch recorded.',sales:'Sale recorded.'}
      finish(result,result.confirmed ? messages[request[0]] ?? '' : '')
    }
    catch { finish({failed:true}) }
    finally { setBusy(false) }
  }

  async function submit(event) {
    event.preventDefault()
    if (draft.method !== 'DELETE' && (parseQuantity(draft.stock) === null || !draft.name.trim()))
      return setError('Enter a name and safe whole quantity.')
    if (draft.method==='DELETE' && user.role!=='manager') {
      setBusy(true)
      try {
        await api('approvals','POST',{productId:draft.id,version:draft.version})
        setPanel('')
        setMessage('Archive requested. Check Staff Management for the decision.')
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
      return
    }
    save(productRequest(draft))
  }
  async function showHistory(item,cursor) {
    setBusy(true)
    setError('')
    try {
      const page = await api('products/'+item.id+'/movements'+(cursor?'?beforeVersion='+cursor:''))
      setHistory({item,...page})
      setPanel('Movement history')
    } catch { setError('History unavailable.') }
    finally { setBusy(false) }
  }
  const notice = error && <div role="alert">{error}
    {pending && <p>{pending[1]} {pending[0]} | {pending[2].productId ?? pending[2].subject ?? pending[2].reference ?? pending[2].action ?? pending[2].supplierId ?? pending[2].name ?? pending[2].reason ?? pending[2].delta ?? pending[2].threshold ?? pending[2].actual ?? pending[2].items?.map(i=>i.count+" x "+i.menuId).join(", ")} | {pending[2].requestId}</p>}
    {pending && <button ref={retryButton} type="button" disabled={busy} onClick={()=>save(pending)}>Retry save</button>}
    <button type="button" disabled={busy} onClick={()=>location.reload()}>Reload</button>
  </div>
  if (!data) return <main><button onClick={logout}>Sign out</button>{notice || 'Loading inventory…'}</main>
  const [items,settings,sales] = data
  const value = parseQuantity(threshold?.text ?? '')
  const {totalStock,lowStockItems,visibleProducts} = inventoryView(items,settings.threshold,search,filter)
  const locked = busy || !!pending
  const blocked = locked || !!progress
  const archive = draft?.method === 'DELETE'
  function open(item,method) {
    setError('')
    setDraft({...item,method,originalStock:item.stock,reason:'',stock:String(item.stock ?? '')})
    setPanel(method==='DELETE'?'Archive product':method==='PATCH'?'Edit product':'Add product')
  }
  function close() {
    if (busy) return
    setPanel('')
    if (!pending) setError('')
  }
  function reset(next='all') { setSearch(''); setFilter(next) }
  function showSettings() {
    setThreshold({text:String(settings.threshold),version:settings.version})
    setPanel('Settings')
  }
  const navigation = <Navigation plan={setPanel} close={()=>{reset();close()}} settings={showSettings} user={user} logout={logout} staff={()=>setPanel('Staff Management')}/>
  const query = <label className="search"><Icon name="search"/><input type="search" aria-label="Search products"
    placeholder="Search products" value={search} onChange={e=>setSearch(e.target.value)}/></label>
  return <>
    <aside><strong><Icon name="box"/>SmartStock</strong><fieldset disabled={blocked}>{navigation}</fieldset></aside>
    <main>
      <header>
        <button className="mobile" aria-label="Navigation" disabled={blocked} onClick={()=>setPanel('SmartStock')}><Icon name="menu"/></button>
        <div><h1>Inventory Management {environment==='qa' && '(QA)'}</h1>
          <small>{new Date().toLocaleDateString('en-NZ',{dateStyle:'full'})}</small></div>
        <fieldset disabled={blocked}>{query}</fieldset>
        <button title="Show low stock" aria-label="Show low stock" disabled={blocked} onClick={()=>reset('low')}><Icon name="bell"/></button>
      </header>
      <div className="cards">
        <DashboardCard icon="box" title="Total Stock" value={totalStock}>Units available</DashboardCard>
        <DashboardCard icon="grid" title="Total Products" value={items.length}>Active products</DashboardCard>
        <DashboardCard icon="low" title="Low Stock Items" value={lowStockItems}>At or below {settings.threshold} units</DashboardCard>
        <DashboardCard icon="out" title="Out of Stock Items" value={items.filter(i=>!i.stock).length}>Products at zero</DashboardCard>
        <DashboardCard icon="sale" title="Total Sales" value={sales.units}>Menu units sold · all time</DashboardCard>
      </div>
      {!panel && notice}
      <section>
        <div className="bar"><h2>Inventory Overview</h2>
          <fieldset disabled={blocked} className="tools">{query}
            <select aria-label="Stock filter" value={filter} onChange={e=>setFilter(e.target.value)}>
              <option value="all">All Products</option><option value="low">Low Stock</option>
              <option value="in-stock">In Stock</option><option value="out">Out of Stock</option>
            </select>
            <button disabled={!can(user,'create')} ref={addButton} className="primary" onClick={()=>open({name:''},'POST')}>＋ Add Product</button>
          </fieldset>
        </div>
        <table aria-label="Inventory"><thead><tr><th>Item Name</th><th>Quantity</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{visibleProducts.map(item=><InventoryRow canEdit={can(user,'edit')} canMove={can(user,'move')} key={item.id} {...{item,progress,locked,move,open}}
            more={row=>{setDraft(row);setPanel('Product actions')}}/>)}</tbody>
        </table>
        {!visibleProducts.length && <p>{items.length ? <>No matching products. <button onClick={()=>reset()}>Clear filters</button></>:'No products yet.'}</p>}
        <footer><span>{visibleProducts.length} of {items.length} products</span>
          <button disabled={blocked} onClick={()=>setPanel('Sales Management')}>{can(user,'sell')?'Record sale':'Sales history'}</button>
          <button disabled={busy || !!progress} onClick={logout}>Sign out - {user.username}</button>
          <button disabled={blocked} onClick={showSettings}>Settings</button>
        </footer>
      </section>
      <div role="status">{progress ? 'Saving '+progress.name+' · '+progress.remaining+' pending' : message}</div>
      {panel && <Modal key={panel} title={panel} close={close}>
        {notice}
        <fieldset disabled={locked}>
          {panel==='SmartStock' ? navigation :
           panel==='Reports & Analysis' ? <Reports {...{api,user,save}}/> :
           panel==='Food Safety' ? <Safety {...{api,user,save}}/> :
           panel==='Shopping' ? <Shopping {...{api,user,save}}/> :
           panel==='Sales Management' ? <Sales {...{api,user,save}}/> :
           panel==='Preparation' ? <Preparation {...{api,user,save}}/> :
           ['Menu Planner','Recipe Management'].includes(panel) ? <Planner {...{api,user,panel}}/> :
           panel==='Staff Management' ? <Staff {...{api,user,save,clear}}/> :
           panel==='Settings' ? <>
            <fieldset disabled={!can(user,'threshold')}>
            <label>Low Stock Threshold (saved {settings.threshold})
              <input inputMode="numeric" value={threshold.text} onChange={e=>setThreshold({...threshold,text:e.target.value})}/></label>
            {value===null && <p role="alert">Enter a safe whole number from zero.</p>}
            <button className="primary" disabled={value===null || value===settings.threshold}
              onClick={()=>save(['settings/inventory','PUT',{threshold:value,expectedVersion:threshold.version,requestId:crypto.randomUUID()}])}>Save threshold</button>
            </fieldset>
            <Restaurant {...{api,user}}/>
          </> : panel==='Product actions' ? <>
            <h3>{draft.name}</h3>
            <button onClick={()=>showHistory(draft)}>Movement history</button>
            <button disabled={!can(user,'archive')} className="danger" onClick={()=>open(draft,'DELETE')}>Archive</button>
          </> : panel==='Movement history' ? <>
            <h3>{history.item.name}</h3>
            {history.items.map(row=><p key={row.version}><strong>v{row.version} · {row.type} · {row.name}</strong>
              {new Date(row.timestamp).toLocaleString()}<br/>{row.before} → {row.after} ({row.delta}) · {row.reason}</p>)}
            {history.nextBeforeVersion && <button onClick={()=>showHistory(history.item,history.nextBeforeVersion)}>Older</button>}
          </> : <form onSubmit={submit}>
            {archive ? <p>Archive {draft.name}? {user.role==='manager'?'This removes it from active inventory and totals.':'A manager must approve before you can complete this archive.'}</p> : <>
              <label>Product name<input required maxLength={120} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
              <label>Stock<input required inputMode="numeric" value={draft.stock} onChange={e=>setDraft({...draft,stock:e.target.value})}/></label>
            </>}
            {draft.method==='PATCH' && parseQuantity(draft.stock)!==draft.originalStock &&
              <label>Reason (optional)<input maxLength={120} value={draft.reason} onChange={e=>setDraft({...draft,reason:e.target.value})}/></label>}
            <button type="button" onClick={close}>Cancel</button>
            <button className={archive?'danger':'primary'} type="submit">{archive?(user.role==='manager'?'Confirm archive':'Request approval'):'Save'}</button>
          </form>}
        </fieldset>
      </Modal>}
    </main>
  </>
}
