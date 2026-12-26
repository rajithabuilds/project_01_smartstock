import {useEffect,useState} from 'react'
import {can} from '../access.js'
import {parseQuantity} from './inventory.js'
import './Reports.css'

const flows={opening:'Opening',deliveries:'Deliveries',rawUsed:'Raw used in preparation',
  produced:'Cooked output',sales:'Sales consumption',waste:'Wastage',adjustments:'Other adjustments',
  variance:'Count variance',remaining:'Remaining'}

function Entry({row,report,save}) {
  const [type,setType]=useState('count')
  const [text,setText]=useState('')
  const [reason,setReason]=useState('')
  const amount=parseQuantity(text)
  const waste=type==='waste'
  const valid=amount!==null && (!waste || (amount>0 && amount<=row.remaining))
  const delta=waste?-amount:amount-row.remaining
  const ready=valid && (!delta || !!reason.trim())
  function submit(event) {
    event.preventDefault()
    if(!ready) return
    const {day,timezone,catalogVersion}=report
    save(['reconcile','POST',{day,timezone,catalogVersion,requestId:crypto.randomUUID(),productId:row.id,
      expectedVersion:row.version,type,amount,reason:reason.trim()}])
  }
  return <form onSubmit={submit}>
    <label>Record<select value={type} onChange={e=>{setType(e.target.value);setText('');setReason('')}}>
      <option value="count">Physical count</option><option value="waste">Wastage</option>
    </select></label>
    <label>{waste?'Discarded':'Counted'} ({row.base})
      <input required inputMode="numeric" value={text} onChange={e=>setText(e.target.value)}/>
    </label>
    {text && !valid && <small role="alert">Enter a whole quantity{waste?' from 1 to '+row.remaining:' of zero or more'}.</small>}
    {valid && <strong aria-live="polite">{waste?'Change':'Variance'} {delta>0?'+':''}{delta} · New stock {row.remaining+delta} {row.base}</strong>}
    <label>Reason {valid && !delta?'(optional)':'for change'}
      <input required={!!delta} maxLength={120} value={reason} onChange={e=>setReason(e.target.value)}/>
    </label>
    <button className="primary" disabled={!ready}>{waste?'Record waste':'Apply count'} and update stock</button>
  </form>
}

function ReportDay({api,save,user,day,choose}) {
  const [report,load]=useState()
  const [search,filter]=useState('')
  useEffect(()=>{
    let live=true
    api('reports'+(day?'?day='+day:'')).then(data=>{if(live)load(data)})
      .catch(()=>{if(live)load(null)})
    return ()=>{live=false}
  },[api,day])
  if(report===null) return <p role="alert">Report unavailable. Reopen Reports to retry.</p>
  if(!report) return <p>Loading daily stock…</p>
  const editable=can(user,'reconcile') && report.day===report.today
  const rows=report.items.filter(row=>row.name.toLowerCase().includes(search.trim().toLowerCase()))
  return <>
    <label>Stock day · {report.timezone}<input type="date" max={report.today} value={report.day}
      onChange={e=>{if(e.target.validity.valid && e.target.value)choose(e.target.value)}}/></label>
    {report.day!==report.today && <button onClick={()=>choose('')}>Today</button>}
    <label>Find a product<input type="search" value={search} onChange={e=>filter(e.target.value)}/></label>
    <small>Outflows are negative. Other adjustments include manual use and restocking.</small>
    {editable && <p>Open a product to record waste or apply a count. Record known waste before counting.</p>}
    {!rows.length && <p>No matching stock for this day.</p>}
    {rows.map(row=><details key={row.id}>
      <summary>{row.name} · {row.remaining} {row.base} {row.archived?'(archived)':row.stage}
        <small>{row.entries.some(e=>e.type==='count')?'Count recorded':'No count'} · Variance {row.variance}</small>
      </summary>
      <small>Product {row.id} · {row.base}</small>
      <dl>{Object.entries(flows).map(([key,title])=><div key={key}><dt>{title}</dt><dd>{row[key]}</dd></div>)}</dl>
      {row.entries.map((entry,i)=><p key={i}>
        <strong>{entry.type==='count'?'Count':'Waste'} · {entry.before} → {entry.after} {row.base}</strong>
        {entry.reason}
        <small>{new Date(entry.timestamp).toLocaleTimeString('en-NZ',{timeZone:report.timezone})} {entry.actor}</small>
      </p>)}
      {editable && !row.archived && <Entry {...{row,report,save}}/>}
    </details>)}
  </>
}

export default function Reports(props) {
  const [day,choose]=useState('')
  return <div className="reports"><ReportDay key={day} {...props} day={day} choose={choose}/></div>
}
