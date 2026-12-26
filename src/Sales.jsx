import {useEffect,useState} from 'react'
import {can} from '../access.js'
import {salePlan,maxItems} from '../sales.js'
import './Sales.css'

function preview(catalog,products,items) {
  try {
    const {needs,units}=salePlan(catalog.rows,items)
    const changes=needs.map(line=>{
      const product=products.find(p=>p.id===line.productId)
      if (!product) throw Error('Stock changed. Reopen Sales Management.')
      return {...line,product,after:product.stock+line.delta}
    })
    const short=changes.find(c=>c.after<0)
    return {changes,units,issue:short && 'Insufficient stock for '+short.product.name+'.'}
  } catch (e) { return {issue:e.message} }
}

function History({api}) {
  const [page,setPage]=useState(null)
  const [cursor,setCursor]=useState('')
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    let live=true
    api('sales'+(cursor?'?before='+cursor:'')).then(value=>{if(live)setPage(value)})
      .catch(()=>{if(live)setFailed(true)})
    return ()=>{live=false}
  },[api,cursor])
  if (failed) return <p role="alert">Sales history unavailable. Reopen to retry.</p>
  if (!page) return <p>Loading sales...</p>
  return <>
    <h3>Sales history</h3>
    {!page.items.length && <small>No sales recorded.</small>}
    {page.items.map(sale=><details key={sale.id}>
      <summary>{sale.units} sold · {new Date(sale.timestamp).toLocaleString()}</summary>
      {sale.sold.map(item=><div key={item.menuId}>{item.count} × {item.name} · {item.recipe}</div>)}
      <small>{sale.actor && sale.actor+' · '}{sale.id}</small>
      {sale.effects.map(line=><div className="sale-line" key={line.productId}>
        <span>{line.name} · {line.stage}</span><b>{line.before} → {line.after} {line.base}</b>
      </div>)}
    </details>)}
    {cursor && <button onClick={()=>setCursor('')}>Latest</button>}
    {page.before && <button onClick={()=>setCursor(page.before)}>Older</button>}
  </>
}

const empty=()=>({menuId:'',count:'1',key:crypto.randomUUID()})
export default function Sales({api,user,save}) {
  const [data,setData]=useState(null)
  const [rows,setRows]=useState(()=>[empty()])
  const [error,setError]=useState('')
  const allowed=can(user,'sell')
  useEffect(()=>{
    if (!allowed) return
    let live=true
    Promise.all([api('planning'),api('products')]).then(value=>{if(live)setData(value)})
      .catch(()=>{if(live)setError('Cannot load the menu. Reopen to retry.')})
    return ()=>{live=false}
  },[api,allowed])
  const [catalog,products]=data ?? []
  const menus=catalog?.rows.filter(row=>row.kind==='menu' && !row.archived)
  const items=rows.map(({menuId,count})=>({menuId,count:Number(count)}))
  const {issue,changes,units}=data && items.every(i=>i.menuId) ? preview(catalog,products,items) : {}
  function edit(key,patch) { setRows(rows.map(r=>r.key===key?{...r,...patch}:r)) }
  function submit(event) {
    event.preventDefault()
    if (!allowed || !changes || issue) return
    save(['sales','POST',{requestId:crypto.randomUUID(),expectedVersion:catalog.version,
      items,versions:changes.map(c=>c.product.version)}])
  }
  return <div className="sales">
    {!allowed ? <small>History only. Ask a manager for Record sales access.</small> :
      !data ? <p>{error || 'Loading menu...'}</p> :
      !menus.length ? <p>Create a recipe and link it to an item in Menu Planner first.</p> :
      <form onSubmit={submit}>
        {rows.map((row,index)=><fieldset key={row.key} className="sale-item">
          <legend>Item {index+1}</legend>
          <label>Menu item<select required value={row.menuId} onChange={e=>edit(row.key,{menuId:e.target.value})}>
            <option value="">Choose item</option>
            {menus.map(m=><option key={m.id} value={m.id} disabled={rows.some(r=>r!==row && r.menuId===m.id)}>
              {m.name} · {m.portions} servings · {catalog.rows.find(r=>r.id===m.recipeId)?.name}
            </option>)}
          </select></label>
          <label>Quantity<input required type="number" min="1" max="1000000" step="1" inputMode="numeric"
            value={row.count} onChange={e=>edit(row.key,{count:e.target.value})}/></label>
          {rows.length>1 && <button type="button" onClick={()=>setRows(rows.filter(r=>r!==row))}>Remove item {index+1}</button>}
        </fieldset>)}
        {rows.length<Math.min(maxItems,menus.length) && <button type="button" onClick={()=>setRows([...rows,empty()])}>+ Add item</button>}
        {changes && <h3>Stock after sale</h3>}
        {changes?.map(c=><div className="sale-line" key={c.productId}>
          <span>{c.product.name} · {c.stage}</span><b>{c.product.stock} → {c.after} {c.base}</b>
        </div>)}
        {issue && <p role="alert">{issue}</p>}
        <button className="primary" disabled={!changes || !!issue}>Record sale{units?' · '+units+' sold':''}</button>
      </form>}
    <History api={api}/>
  </div>
}
