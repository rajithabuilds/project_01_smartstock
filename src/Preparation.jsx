import './Preparation.css'
import {useState,useEffect} from 'react'
import {can} from '../access.js'
import {requirements,presets} from '../preparation.js'
import {amount} from '../planning.js'

function preview(catalog,products,params) {
  try {
    const changes=requirements(catalog.rows,...params).map(line=>{
      const item=products.find(p=>p.id===line.productId)
      if (!item) throw Error('Inventory changed. Reopen Preparation.')
      const after=item.stock+line.delta
      return {...line,item,after}
    })
    const invalid=changes.find(c=>c.after<0 || !Number.isSafeInteger(c.after))
    return {changes,issue:invalid && (invalid.after<0?'Insufficient stock for ':'Quantity too large for ')+invalid.name}
  } catch (e) { return {issue:e.message} }
}

export default function Preparation({api,user,save}) {
  const [data,setData]=useState(null)
  const [recipeId,selectRecipe]=useState('')
  const [outputId,selectOutput]=useState('')
  const [multiple,setMultiple]=useState(1)
  const [custom,setCustom]=useState('')
  const [actual,setActual]=useState('')
  const [error,setError]=useState('')
  const [cursor,setCursor]=useState('')
  useEffect(()=>{
    let live=true
    Promise.all([api('planning'),api('products'),api('batches'+(cursor?'?before='+cursor:''))])
      .then(result=>{if(live)setData(result)})
      .catch(()=>{if(live)setError('Cannot load preparation. Reopen to retry.')})
    return ()=>{live=false}
  },[api,cursor])
  if (!data || error) return <p>{error || 'Loading preparation...'}</p>
  const [catalog,products,history]=data
  const active=catalog.rows.filter(row=>!row.archived)
  const recipes=active.filter(row=>row.kind==='recipe' &&
    row.lines.every(line=>active.some(i=>i.id===line.ingredientId && i.state==='raw')))
  const outputs=active.filter(row=>row.kind==='ingredient' && row.state==='cooked')
  const recipe=recipes.find(r=>r.id===recipeId)
  const output=outputs.find(r=>r.id===outputId)
  const portions=multiple ? Number(((recipe?.yield ?? 0)*multiple).toFixed(3)) : Number(custom)
  const ready=recipe && output && actual!==''
  const {changes,issue}=ready ? preview(catalog,products,[recipeId,outputId,portions,Number(actual)]) : {}
  function submit(event) {
    event.preventDefault()
    if (!changes || issue) return
    save(['batches','POST',{requestId:crypto.randomUUID(),expectedVersion:catalog.version,
      recipeId,outputId,portions,actual:Number(actual),versions:changes.map(c=>c.item.version)}])
  }
  return <div className="prep">
    {!can(user,'prepare') ? <p>View only. Ask a manager for Prepare batches access.</p> :
      !outputs.length || !recipes.length ? <p>In Recipe Management, create a recipe with only raw ingredients and a cooked ingredient linked to a separate product.</p> :
      <form onSubmit={submit}>
        <label>Raw ingredient recipe<select required value={recipeId} onChange={e=>{
          selectRecipe(e.target.value);setActual('');setMultiple(1);setCustom('')
        }}>
          <option value="">Choose recipe</option>
          {recipes.map(r=><option key={r.id} value={r.id}>{r.name} · {r.yield} servings</option>)}
        </select></label>
        {recipe && <>
          <strong>Planned servings</strong>
          <div className="tabs">{[...presets,0].map(n=><button key={n} type="button"
            aria-pressed={multiple===n} className={multiple===n?'primary':''}
            disabled={!!n && !amount(Number((recipe.yield*n).toFixed(3)))}
            onClick={()=>setMultiple(n)}>{n?n+'×':'Custom'}</button>)}</div>
          {multiple ? <small>{portions} servings planned</small> :
            <label>Custom servings<input required type="number" min=".001" max="1000000" step=".001"
              value={custom} onChange={e=>setCustom(e.target.value)}/></label>}
          <label>Cooked output<select required value={outputId} onChange={e=>{selectOutput(e.target.value);setActual('')}}>
            <option value="">Choose product</option>
            {outputs.map(row=><option key={row.id} value={row.id}>{row.name} ({row.unit}) · {products.find(p=>p.id===row.productId)?.name}</option>)}
          </select></label>
          {output && <label>Actual yield ({output.unit})<input required type="number" step=".001" min=".001"
            max="1000000" value={actual} onChange={e=>setActual(e.target.value)}/></label>}
          {changes?.map(c=><div className="balance" key={c.productId}>
            <span>{c.item.name} · {c.stage}</span><b>{c.item.stock} → {c.after} {c.base}</b>
          </div>)}
          {issue && <p role="alert">{issue}</p>}
          <button disabled={!changes || !!issue} className="primary">Record batch</button>
        </>}
      </form>}
    <h3>Batch history</h3>
    {!history.items.length && <small>No batches recorded.</small>}
    {history.items.map(row=><details key={row.id}>
      <summary>{row.name} · {row.actual} {row.outputUnit} produced</summary>
      <small>{new Date(row.timestamp).toLocaleString()} · {row.portions} planned servings {row.actor}</small>
      {row.effects.map(line=><div className="balance" key={line.productId}>
        <span>{line.name} · {line.stage}</span><b>{line.before} → {line.after} {line.base}</b>
      </div>)}
    </details>)}
    {cursor && <button onClick={()=>setCursor('')}>Latest</button>}
    {history.before && <button onClick={()=>setCursor(history.before)}>Older</button>}
  </div>
}
