import {useState,useEffect} from 'react'
import {inventoryView,parseQuantity} from './inventory'
import DashboardCard from './components/DashboardCard'
import {client} from './client.js'
import {mutations} from './mutations.js'
import './App.css'

const environment = import.meta.env.APP_TARGET

const connection = client(environment,location.origin)
const {api,load} = connection
const journal = () => mutations(connection,localStorage,navigator.locks)
const uncertain = 'Unconfirmed save. Retry the original request before making changes.'

export default function App() {
  const [data,setData] = useState(null)
  const [sales,setSales] = useState(50)
  const [search,setSearch] = useState('')
  const [filter,setFilter] = useState('all')
  const [draft,setDraft] = useState(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [pending,setPending] = useState(null)
  const [history,setHistory] = useState(null)
  const [threshold,setThreshold] = useState(null)

  useEffect(()=>{
    let active = true
    load().then(value=>{
      if (!active) return
      const saved = journal().pending()
      if (saved) {
        setPending(saved)
        setError(uncertain)
      }
      setData(value)
    }).catch(()=>{if(active) setError('Cannot verify inventory. Check API, database and browser storage.')})
    return ()=>{active=false}
  },[])

  async function save(request) {
    setBusy(true)
    setError('')
    try {
      const result = await journal().save(request)
      if (result.pending) {
        setPending(result.pending)
        setError(uncertain)
        return
      }
      setPending(null)
      if (result.rejected) {
        setError(result.rejected)
        return
      }
      setDraft(null)
      setHistory(null)
      if (request[0] === 'settings/inventory') setThreshold(null)
      setData(result.data)
      if (!result.data) setError('Saved, but refresh failed. Reload to see current inventory.')
    } catch {
      setData(null)
      setError('Cannot verify saved requests. Check browser storage and other windows, then reload.')
    } finally { setBusy(false) }
  }
  function move(item,delta) {
    save(['products/'+item.id+'/movements','POST',{
      expectedVersion:item.version,requestId:crypto.randomUUID(),delta
    }])
  }
  function submit(event) {
    event.preventDefault()
    const {id,version=0,method,originalStock,name,stock,reason} = draft
    const path = id ? 'products/'+id : 'products'
    const body = {expectedVersion:version,requestId:crypto.randomUUID()}
    if (method !== 'DELETE') {
      if (parseQuantity(stock) === null || !name.trim()) return setError('Enter a name and safe whole quantity.')
      Object.assign(body,{name:name.trim(),stock:Number(stock)})
      if (method === 'PATCH' && body.stock !== originalStock && reason.trim()) body.reason = reason
    }
    save([path,method,body])
  }
  async function showHistory(item,cursor) {
    setBusy(true)
    setError('')
    try {
      const page = await api('products/'+item.id+'/movements'+(cursor?'?beforeVersion='+cursor:''))
      setHistory({item,...page})
    } catch { setError('History unavailable.') }
    finally { setBusy(false) }
  }
  const notice = error && <div role="alert">{error}
    {pending && <p>{pending[1]} {pending[0]} | {pending[2].name ?? pending[2].reason ?? pending[2].delta ?? pending[2].threshold} | {pending[2].requestId}</p>}
    {pending && <button type="button" disabled={busy} onClick={()=>save(pending)}>Retry save</button>}
    <button type="button" disabled={busy} onClick={()=>location.reload()}>Reload</button>
  </div>
  if (!data) return <main className="container">{notice || 'Loading inventory...'}</main>
  const [items,settings] = data
  const text = threshold?.text ?? String(settings.threshold)
  const value = parseQuantity(text)
  const {totalStock,lowStockItems,visibleProducts} = inventoryView(items,settings.threshold,search,filter)
  const locked = busy || !!pending
  const archive = draft?.method === 'DELETE'
  function open(item,method) {
    setError('')
    setDraft({...item,method,originalStock:item.stock,reason:'',stock:String(item.stock ?? '')})
  }
  return <main className="container">
    <header className="header"><h1>SmartStock {environment === 'qa' && '(QA)'}</h1><p>Restaurant Inventory Management</p></header>
    <section className="dashboard">
      <DashboardCard title="Total Stock" value={totalStock} description="Units available"/>
      <DashboardCard title="Total Products" value={items.length} description="Active products"/>
      <DashboardCard title="Total Sales" value={sales} description="Units sold today"/>
      <DashboardCard title="Low Stock Items" value={lowStockItems} description="Products need attention"/>
    </section>
    <button onClick={()=>setSales(s=>s+1)}>Record 1 Sale</button>
    {!draft && notice}
    <fieldset disabled={locked || !!draft}>
      <button className="add-product-btn" onClick={()=>open({name:''},'POST')}>+ Add New Product</button>
      <div className="threshold-setting">
        <label>Low Stock Threshold (saved {settings.threshold}) <input inputMode="numeric" value={text}
          onChange={e=>setThreshold({text:e.target.value,version:settings.version})}/></label>
        <button disabled={value===null || value===settings.threshold} onClick={()=>save(['settings/inventory','PUT',
          {threshold:value,expectedVersion:threshold?.version ?? settings.version,requestId:crypto.randomUUID()}])}>Save threshold</button>
        {value===null && <span role="alert">Enter a safe whole number from zero.</span>}
      </div>
      <input aria-label="Search products" placeholder="Search products..." value={search} onChange={e=>setSearch(e.target.value)}/>
      <select aria-label="Stock filter" value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="all">All Products</option><option value="low">Low Stock</option><option value="in-stock">In Stock</option>
      </select>
      {history && <section className="inventory-section"><h2>{history.item.name} history</h2>
        <button onClick={()=>setHistory(null)}>Close history</button>
        {history.items.map(row=><p key={row.version}>v{row.version} {new Date(row.timestamp).toLocaleString()} |
          {row.type} | {row.name} | {row.before} to {row.after} ({row.delta}) | {row.reason}</p>)}
        {history.nextBeforeVersion && <button onClick={()=>showHistory(history.item,history.nextBeforeVersion)}>Older</button>}
      </section>}
      <section className="inventory-section"><h2>Product Inventory</h2>
        {visibleProducts.map(item=><div className="inventory-row" key={item.id}>
          <span className="product-name">{item.name}</span><span>{item.stock} units</span>
          <span className={item.low?'stock-low':'stock-good'}>{item.low?'Low Stock':'In Stock'}</span>
          <div className="action-buttons">
            <button disabled={!item.stock} onClick={()=>move(item,-1)}>Use 1</button>
            <button disabled={item.stock===Number.MAX_SAFE_INTEGER} onClick={()=>move(item,1)}>Restock +1</button>
            <button onClick={()=>open(item,'PATCH')}>Edit</button>
            <button onClick={()=>showHistory(item)}>History</button>
            <button onClick={()=>open(item,'DELETE')}>Archive</button>
          </div></div>)}
      </section>
    </fieldset>
    {draft && <div className="modal-overlay"><form className="modal-content" onSubmit={submit}>
      <h2>{archive?'Archive '+draft.name+'?':draft.id?'Edit Product':'Add Product'}</h2>
      {notice}
      <fieldset disabled={locked}>
        {!archive && <>
          <label>Product name<input required maxLength={120} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
          <label>Stock<input required inputMode="numeric" value={draft.stock} onChange={e=>setDraft({...draft,stock:e.target.value})}/></label>
        </>}
        {draft.method === 'PATCH' && parseQuantity(draft.stock) !== draft.originalStock &&
          <label>Reason (optional)<input maxLength={120}
          value={draft.reason} onChange={e=>setDraft({...draft,reason:e.target.value})}/></label>}
        <button type="submit">{archive?'Confirm archive':'Save'}</button>
        <button type="button" onClick={()=>{setDraft(null);setError('')}}>Cancel</button>
      </fieldset></form></div>}
  </main>
}
