import {useState,useEffect} from 'react'
import {can} from '../access.js'
import {units,compatible,amount,scale} from '../planning.js'

const titles={menu:'Menu items',recipe:'Recipes',ingredient:'Ingredients'}
const blank={ingredient:{productId:'',state:'raw',unit:'each'},recipe:{yield:1,lines:[]},menu:{recipeId:'',portions:1}}

function Preview({recipe,ingredients,portions}) {
  const [target,setTarget]=useState('')
  const count=portions??(target===''?recipe.yield:Number(target))
  return <>
    {!portions&&<label>Scale to servings (base {recipe.yield})
      <input type="number" min=".001" step=".001" max="1000000" placeholder={recipe.yield}
        value={target} onChange={e=>setTarget(e.target.value)}/></label>}
    {amount(count)?<ul>{recipe.lines.map(line=>{
      const ingredient=ingredients.find(i=>i.id===line.ingredientId)
      return <li key={line.ingredientId}>{ingredient.name} ({ingredient.state}) &middot; {Number(scale(line,recipe.yield,count).toPrecision(9))} {line.unit}</li>
    })}</ul>:<small>Enter a positive serving count with up to three decimal places.</small>}
  </>
}

export default function Planner({api,user,panel}){
  const [kind,setKind]=useState(panel==='Menu Planner'?'menu':'recipe')
  const [data,setData]=useState(null)
  const [products,setProducts]=useState([])
  const [draft,setDraft]=useState(null)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const edit=can(user,'plan')
  useEffect(()=>{
    let live=true
    Promise.all([api('planning'),api('products')]).then(([catalog,stock])=>{
      if(live){setProducts(stock);setData(catalog)}
    }).catch(error=>{if(live)setMessage(error.message)})
    return ()=>{live=false}
  },[api])
  if(!data)return <div role="status">{message||'Loading planner...'}</div>
  const list=type=>data.rows.filter(r=>r.kind===type&&!r.archived)
  const ingredients=list('ingredient'), recipes=list('recipe')
  const update=patch=>setDraft({...draft,...patch})
  async function save(id,record){
    setBusy(true)
    try{
      setData(await api('planning','PUT',{version:data.version,id,record}))
      setDraft(null)
      setMessage(record?'Saved.':'Archived.')
    }catch(error){
      setMessage(error.status===409?'Record in use or planner changed. Check links and reopen.':
        error.status===400?'Check names, active links, units and quantities. Use each ingredient once.':
        error.message+' Reopen and verify before retrying.')
    }finally{setBusy(false)}
  }
  function submit(e){
    e.preventDefault()
    const {id, ...record}=draft
    delete record.archived
    save(id??null,record)
  }
  function number(title,value,change){
    return <label>{title}<input required type="number" min=".001" max="1000000" step=".001"
      value={value} onChange={e=>change(e.target.value===''?'':Number(e.target.value))}/></label>
  }
  function select(title,value,choices,change){
    return <label>{title}<select required value={value} onChange={e=>change(e.target.value)}>
      <option value="">Choose...</option>
      {choices.map(c=>typeof c==='string'?<option key={c}>{c}</option>:
        <option key={c.id} value={c.id}>{c.name} ({c.state||c.id})</option>)}
    </select></label>
  }
  const prerequisite=kind==='menu'&&!recipes.length?'Create a recipe first.':
    kind==='recipe'&&!ingredients.length?'Create an ingredient first.':
    kind==='ingredient'&&!products.length?'Add an inventory product first.':''
  return <fieldset disabled={busy} className="planner">
    <small>Planning only. Stock stays unchanged. {!edit&&'View only.'}</small>
    <div role="status">{message}</div>
    {draft?<form onSubmit={submit}>
      <h3>{draft.id?'Edit':'New'} {kind==='menu'?'menu item':kind}</h3>
      <label>Name<input required maxLength={120} value={draft.name} onChange={e=>update({name:e.target.value})}/></label>
      {kind==='ingredient'&&<>
        {select('Inventory product',draft.productId,products,productId=>update({productId}))}
        {select('Preparation',draft.state,['raw','cooked'],state=>update({state}))}
        {select('Base unit',draft.unit,units,unit=>update({unit}))}
      </>}
      {kind==='menu'&&<>
        {select('Recipe',draft.recipeId,recipes,recipeId=>update({recipeId}))}
        {number('Planned servings',draft.portions,portions=>update({portions}))}
      </>}
      {kind==='recipe'&&<>
        {number('Yield in servings',draft.yield,value=>update({yield:value}))}
        {draft.lines.map((line,i)=>{
          const change=patch=>update({lines:draft.lines.map((l,j)=>i===j?{...l,...patch}:l)})
          const base=ingredients.find(r=>r.id===line.ingredientId)?.unit
          return <fieldset className="line" key={i}><legend>Ingredient {i+1}</legend>
            {select('Ingredient',line.ingredientId,ingredients,ingredientId=>change({ingredientId,unit:ingredients.find(r=>r.id===ingredientId)?.unit??''}))}
            {number('Quantity',line.quantity,quantity=>change({quantity}))}
            {select('Unit',line.unit,units.filter(u=>compatible(base,u)),unit=>change({unit}))}
            <button type="button" onClick={()=>update({lines:draft.lines.filter((_,j)=>i!==j)})}>Remove line</button>
          </fieldset>
        })}
        <button type="button" disabled={draft.lines.length>=Math.min(40,ingredients.length)}
          onClick={()=>update({lines:[...draft.lines,{ingredientId:'',quantity:1,unit:''}]})}>Add ingredient</button>
      </>}
      <button className="primary" disabled={kind==='recipe'&&!draft.lines.length}>Save</button>
      <button type="button" onClick={()=>{setDraft(null);setMessage('')}}>Cancel</button>
    </form>:<>
      <div className="tabs">{Object.entries(titles).map(([key,title])=>
        <button key={key} aria-current={kind===key?'page':undefined} onClick={()=>{setKind(key);setMessage('')}}>{title}</button>)}</div>
      {edit&&(prerequisite?<p>{prerequisite}</p>:<button className="primary"
        onClick={()=>{setDraft({kind,name:'',...blank[kind]});setMessage('')}}>New {kind==='menu'?'menu item':kind}</button>)}
      {!list(kind).length&&<p>No active {titles[kind].toLowerCase()}.</p>}
      {list(kind).map(row=>{
        const recipe=kind==='recipe'?row:recipes.find(r=>r.id===row.recipeId)
        return <div className="line" key={row.id}><strong>{row.name}</strong>
          {kind==='ingredient'&&<span>{row.state} &middot; {row.unit} &middot; {products.find(p=>p.id===row.productId)?.name} ({row.productId})</span>}
          {kind==='menu'&&<span>{recipe.name} &middot; {row.portions} servings</span>}
          {recipe&&<Preview {...{recipe,ingredients,portions:row.portions}}/>}
          {edit&&<div><button onClick={()=>{setDraft(row);setMessage('')}}>Edit</button>
            <button className="danger" onClick={()=>{if(window.confirm('Archive '+row.name+'?'))save(row.id,null)}}>Archive</button></div>}
        </div>
      })}
    </>}
  </fieldset>
}
