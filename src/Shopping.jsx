import {useEffect,useState} from 'react'
import {can} from '../access.js'
import {units,compatible} from '../planning.js'
import {baseUnit} from '../preparation.js'
import {maxLines,openOrder,rawLinks,stockCount} from '../shopping.js'
import './Shopping.css'

function Supplier({row,submit}) {
  return <form onSubmit={event=>{
    event.preventDefault()
    const data=new FormData(event.currentTarget)
    submit('suppliers',row,{name:data.get('name'),contact:data.get('contact'),active:data.get('active')==='on'})
  }}>
    <label>Supplier name<input name="name" required maxLength={120} defaultValue={row?.name}/></label>
    <label>Contact (optional)<input name="contact" maxLength={120} defaultValue={row?.contact}/></label>
    <label className="tick"><input type="checkbox" name="active" defaultChecked={row?.active??true} required={!row}/>Active for new orders</label>
    <button className="primary">Save supplier</button>
  </form>
}

function Lines({row,raw,products,suppliers,catalogVersion,submit,receiving=false}) {
  const [supplierId,choose]=useState(row?.supplierId??'')
  const supplier=suppliers.find(s=>s.id===supplierId && s.active)
  const [values,set]=useState(()=>Object.fromEntries((row?.lines??[]).map(l=>[l.ingredientId,
    {amount:receiving?'':l.amount,unit:l.unit}])))
  const items=receiving ? row.lines.filter(l=>l.received<l.ordered).map(l=>({...l,id:l.ingredientId})) : raw
  const lines=[]
  const fields=items.map(item=>{
    const {id,productId,name}=item
    const product=products.find(p=>p.id===productId)
    const {amount='',unit=item.unit}=values[id]??{}
    const base=baseUnit(item.unit)
    const count=stockCount(amount,unit,base)
    const remaining=item.ordered-item.received
    const issue=amount!=='' && (!count || !product || !compatible(unit,item.unit) ||
      (receiving && (count>remaining || !Number.isSafeInteger(product.stock+count))))
    if(amount && !issue) lines.push(receiving?{productId,amount,unit,version:product.version}:{ingredientId:id,amount,unit})
    const edit=patch=>set({...values,[id]:{amount,unit,...patch}})
    return <fieldset key={id}>
      <legend>{name}</legend>
      <small>{product?.name} · {product?.stock} {base} in stock
        {receiving && ' · '+remaining+' '+base+' outstanding'}</small>
      <div className="amounts">
        <label>{receiving?'Delivered':'Order amount'}<input inputMode="decimal" value={amount}
          onChange={e=>edit({amount:e.target.value})}/></label>
        <label>Unit<select value={unit} onChange={e=>edit({unit:e.target.value})}>
          {units.filter(u=>compatible(u,item.unit)).map(u=><option key={u}>{u}</option>)}
        </select></label>
      </div>
      {issue ? <small role="alert">Enter an exact positive quantity within the available limit.</small> :
        count && <strong>{receiving?product.stock+' → '+(product.stock+count):count} {base}</strong>}
    </fieldset>
  })
  const invalid=items.filter(item=>values[item.id]?.amount).length!==lines.length
  const repeated=new Set(lines.map(l=>l.productId??raw.find(i=>i.id===l.ingredientId).productId)).size!==lines.length
  const removed=!receiving && row?.lines.some(l=>!raw.some(i=>i.id===l.ingredientId && i.productId===l.productId && baseUnit(i.unit)===l.base))
  if(removed) return <p>Ingredient links changed. Cancel this draft and create a new one.</p>
  return <form onSubmit={event=>{
    event.preventDefault()
    const info=receiving?{reference:new FormData(event.currentTarget).get('reference')}:
      {supplierId,supplierVersion:supplier.version}
    submit(receiving?'receipts':'orders',row,{...info,catalogVersion,lines})
  }}>
    {receiving ? <label>Supplier delivery reference<input required name="reference" maxLength={80}/></label> :
      <label>Supplier<select required value={supplier?supplierId:''} onChange={e=>choose(e.target.value)}>
        <option value="">Choose an active supplier</option>
        {suppliers.filter(s=>s.active).map(s=><option key={s.id} value={s.id}>{s.name} · {s.id.slice(0,8)}</option>)}
      </select></label>}
    <small>Leave unused quantities blank. Enter up to three decimal places, equivalent to whole g, mL or pieces.</small>
    {fields.length?fields:<p>Link a raw ingredient in Recipe Management first.</p>}
    {repeated && <p role="alert">Use one ingredient per stock product.</p>}
    {lines.length>maxLines && <p>Choose at most {maxLines} products.</p>}
    <button className="primary" disabled={invalid || repeated || !lines.length || lines.length>maxLines || (!receiving&&!supplier)}>
      {receiving?'Record delivery and increase stock':'Save draft'}
    </button>
  </form>
}

function History({api}) {
  const [page,setPage]=useState()
  const [cursor,next]=useState('')
  useEffect(()=>{
    let live=true
    api('receipts'+(cursor?'?before='+cursor:'')).then(p=>{if(live)setPage(p)})
      .catch(()=>{if(live)setPage(null)})
    return ()=>{live=false}
  },[api,cursor])
  if(!page) return <p>{page===null?'Reopen Shopping to retry.':'Loading receipts…'}</p>
  return <>
    <h3>Receipt history</h3>
    {!page.items.length && <small>No deliveries recorded.</small>}
    {page.items.map(r=><details key={r.requestId}>
      <summary>{r.supplier} · {r.reference}</summary>
      <small>{new Date(r.timestamp).toLocaleString()} · Order {r.id.slice(0,8)} {r.actor}</small>
      {r.effects.map(e=><p key={e.productId}>{e.name} · {e.amount} {e.unit}
        <strong>{e.before} → {e.after} {e.base}</strong></p>)}
    </details>)}
    {cursor && <button onClick={()=>next('')}>Latest</button>}
    {page.before && <button onClick={()=>next(page.before)}>Older receipts</button>}
  </>
}

export default function Shopping({api,user,save}) {
  const manage=can(user,'suppliers'),buy=can(user,'shop'),receive=can(user,'receive')
  const tabs=[(buy||receive||can(user,'audit'))&&'Orders',manage&&'Suppliers',(receive||buy||can(user,'audit'))&&'Receiving'].filter(Boolean)
  const [tab,select]=useState(tabs[0])
  const [data,load]=useState()
  useEffect(()=>{
    let live=true
    Promise.all([api('shopping'),api('planning'),api('products')]).then(result=>{if(live)load(result)})
      .catch(()=>{if(live)load(null)})
    return ()=>{live=false}
  },[api])
  if(!data) return <p>{data===null?'Shopping unavailable. Reopen to retry.':'Loading shopping…'}</p>
  const [{suppliers,orders},catalog,products]=data
  function submit(path,row,fields) {
    save([path,'POST',{requestId:crypto.randomUUID(),id:row?.id??null,expectedVersion:row?.version??0,...fields}])
  }
  const props={suppliers,products,raw:rawLinks(catalog.rows),catalogVersion:catalog.version,submit}
  function change(row,action) {
    if(action==='order'||window.confirm(action==='close'?'Close the remaining balance?':'Cancel this order?'))
      submit('order-status',row,{action,catalogVersion:catalog.version})
  }
  const receiving=tab==='Receiving'
  const visible=receiving?orders.filter(o=>openOrder(o.status)):orders
  return <div className="shopping">
    <div className="choices">{tabs.map(t=><button key={t} aria-pressed={tab===t} onClick={()=>select(t)}>{t}</button>)}</div>
    <small>Local records only. No order is sent to a supplier.</small>
    {tab==='Suppliers'?<>
      <details><summary>+ Add supplier</summary><Supplier submit={submit}/></details>
      {suppliers.map(s=><details key={s.id}><summary>{s.name} · {s.active?'Active':'Inactive'} · {s.id.slice(0,8)}</summary>
        <Supplier row={s} submit={submit}/></details>)}
    </>:<>
      {!receiving && buy && <details><summary>+ New shopping list</summary><Lines {...props}/></details>}
      <h3>{receiving?'Awaiting delivery':'Order history'}</h3>
      {!visible.length && <small>No matching orders.</small>}
      {visible.map(row=><details key={row.id}>
        <summary>{row.supplier} · {row.status} · {row.id.slice(0,8)}</summary>
        <small>{new Date(row.timestamp).toLocaleString()} {row.actor}</small>
        {row.lines.map(l=><p key={l.productId}>{l.name} · ordered {l.amount} {l.unit}
          <strong>Received {l.received} / {l.ordered} {l.base}</strong></p>)}
        {receiving && receive && <Lines {...props} row={row} receiving/>}
        {!receiving && buy && <>
          {row.status==='draft' && <>
            <details><summary>Edit draft</summary><Lines {...props} row={row}/></details>
            <button onClick={()=>change(row,'order')}>Mark ordered</button>
          </>}
          {['ordered','draft'].includes(row.status) && <button onClick={()=>change(row,'cancel')}>Cancel order</button>}
          {row.status==='partial' && <button onClick={()=>change(row,'close')}>Close remainder</button>}
        </>}
      </details>)}
      {receiving && <History api={api}/>}
    </>}
  </div>
}
