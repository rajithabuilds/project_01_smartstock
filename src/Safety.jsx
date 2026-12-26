import {useEffect,useState} from 'react'
import {can} from '../access.js'
import {checks,temperature,validReading} from '../safety.js'
import './Safety.css'

function Entry({save,previous}) {
  const [kind,choose]=useState(previous?.kind??checks[0])
  const [reading,setReading]=useState('')
  const [outcome,assess]=useState('')
  const numeric=temperature(kind)
  const invalid=numeric?!validReading(reading):!reading.trim()
  function submit(event) {
    event.preventDefault()
    const values=new FormData(event.currentTarget)
    if(invalid || !outcome) return
    save(['safety','POST',{requestId:crypto.randomUUID(),id:previous?.id??null,
      expectedVersion:previous?.version??0,kind,subject:previous?.subject??values.get('subject').trim(),
      reading:reading.trim(),outcome,action:values.get('action').trim()}])
  }
  return <form onSubmit={submit}>
    {!previous && <>
      <label>Check type<select value={kind} onChange={e=>{
        choose(e.target.value)
        setReading('')
        assess('')
      }}>{checks.map(c=><option key={c}>{c}</option>)}</select></label>
      <label>Equipment, food or area<input required name="subject" maxLength={120} placeholder="e.g. Kitchen fridge"/></label>
    </>}
    <label>{numeric?'Temperature (°C)':'Observation'}
      <input required value={reading} onChange={e=>setReading(e.target.value)} maxLength={120}
        placeholder={numeric?'e.g. -18.5':'Describe what you observed'}/>
    </label>
    {invalid && reading && <small role="alert">{numeric?'Enter a Celsius reading with up to two decimal places.':'Enter an observation.'}</small>}
    <small>Assess the result against your site’s food safety plan. Limits are not applied automatically.</small>
    <label>Result<select required value={outcome} onChange={e=>assess(e.target.value)}>
      <option value="">Choose a result</option><option value="pass">Pass</option><option value="fail">Fail</option>
    </select></label>
    <label>{outcome==='fail'?'Corrective action taken':'Action or notes (optional)'}
      <input key={kind} name="action" maxLength={120} required={outcome==='fail'}/>
    </label>
    {outcome==='fail' && <small>This check stays open until a passing recheck.</small>}
    <button className="primary" disabled={invalid || !outcome}>{previous?'Record recheck':'Record check'}</button>
  </form>
}

function Result({row}) {
  return <>
    <strong>{row.kind} · {row.subject}</strong>
    <b className={row.outcome}>{row.outcome==='pass'?'Pass':'Fail'}</b> {row.reading}{temperature(row.kind)?' °C':''}
    {row.action && <div>{row.outcome==='fail'?'Corrective action':'Notes'} · {row.action}</div>}
    <small>{new Date(row.timestamp).toLocaleString()} {row.actor && ' · '+row.actor}</small>
    <small>Check {row.id.slice(0,8)} · {row.version===1?'Initial reading':'Recheck '+(row.version-1)}</small>
  </>
}

export default function Safety({api,user,save}) {
  const [page,setPage]=useState()
  const [cursor,setCursor]=useState('')
  const write=can(user,'safety')
  useEffect(()=>{
    let live=true
    api('safety'+(cursor?'?before='+cursor:'')).then(result=>{if(live)setPage(result)})
      .catch(()=>{if(live)setPage(null)})
    return ()=>{live=false}
  },[api,cursor])
  if(!page) return <p>{page===null?'Reopen Food Safety to retry.':'Loading food safety checks…'}</p>
  return <div className="safety">
    {write && <details><summary>+ New safety check</summary><Entry save={save}/></details>}
    <h3>Awaiting recheck ({page.open.length})</h3>
    {!page.open.length && <small>No outstanding checks.</small>}
    {page.open.map(row=><div className="outstanding" key={row.requestId}>
      <Result row={row}/>
      {write && <details><summary>Recheck {row.subject}</summary><Entry previous={row} save={save}/></details>}
    </div>)}
    <h3>Check history</h3>
    {!page.items.length && <small>No checks recorded.</small>}
    {page.items.map(row=><div className="reading" key={row.requestId}><Result row={row}/></div>)}
    {cursor && <button onClick={()=>setCursor('')}>Latest</button>}
    {page.before && <button onClick={()=>setCursor(page.before)}>Older checks</button>}
  </div>
}
