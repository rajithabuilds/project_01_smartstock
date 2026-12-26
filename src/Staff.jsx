import {hoursError} from '../hours.js'
import {useEffect,useState} from 'react'
import {can,days,permissions} from '../access.js'

function useResource(api,path) {
  const [state,set] = useState({})
  const [revision,refresh] = useState(0)
  useEffect(()=>{
    let live=true
    api(path).then(data=>{if(live) set({path,data})})
      .catch(()=>{if(live) set({path,error:'Unable to load. Reopen this panel.'})})
    return ()=>{live=false}
  },[api,path,revision])
  return {...(state.path===path?state:{}),reload:()=>refresh(n=>n+1)}
}
function failure(e) {
  return e.status===400 ? 'Check the employee details and password length.' :
    e.status===409 ? 'Already used or changed. Refresh and review.' :
    e.status===403 ? 'Permission denied.' : 'Save unconfirmed. Refresh before trying again.'
}

export function Restaurant({api,user}) {
  const {data,error,reload} = useResource(api,'restaurant')
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const hours = days.map(day=>form.has(day)?null:[form.get(day+'Start'),form.get(day+'End')])
    const issue = hoursError(hours)
    if (issue) {
      const day = days.find(name=>issue.startsWith(name+':'))
      const input = event.currentTarget.elements.namedItem(day+'End')
      input?.setCustomValidity(issue)
      input?.reportValidity()
      input?.setCustomValidity('')
      return setMessage(issue)
    }
    const body = {hours,version:data.version}
    for (const key of ['name','address','phone','timezone']) body[key]=form.get(key)
    for (const key of ['name','address','phone']) {
      if (!body[key].trim()) return setMessage('Enter the restaurant '+key+'.')
    }
    setBusy(true)
    try {
      await api('restaurant','PUT',body)
      setMessage('Restaurant settings saved.')
      reload()
    } catch (e) { setMessage(e.status===400?'Check restaurant details and time zone.':failure(e)) }
    finally {setBusy(false)}
  }
  if (!data) return <p>{error || 'Loading restaurant...'}</p>
  return <form key={data.version} onSubmit={submit}>
    <h3>Restaurant details</h3>
    {message && <p aria-live="polite">{message}</p>}
    <fieldset disabled={busy || !can(user,'restaurant')}>
      {['name','address','phone'].map(key=><label key={key}>{key[0].toUpperCase()+key.slice(1)}
        <input name={key} defaultValue={data[key]} maxLength={120} required/></label>)}
      <label>Time zone<select name="timezone" defaultValue={data.timezone}>
        {Intl.supportedValuesOf('timeZone').map(zone=><option key={zone}>{zone}</option>)}
      </select></label>
      <h3>Opening hours</h3>
      {days.map((day,i)=><div key={day} className="hours">
        <strong>{day}</strong>
        <label className="tick"><input type="checkbox" name={day} defaultChecked={!data.hours[i]}/> Closed</label>
        <label>Open<input type="time" name={day+'Start'} defaultValue={data.hours[i]?.[0] ?? '09:00'}/></label>
        <label>Close<input type="time" name={day+'End'} defaultValue={data.hours[i]?.[1] ?? '17:00'}/></label>
      </div>)}
      <button className="primary">Save restaurant</button>
    </fieldset>
  </form>
}

function Employee({item,user,commit,cancel}) {
  const [role,setRole] = useState(item.role ?? 'staff')
  function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const body = {name:form.get('name'),role,permissions:form.getAll('permissions'),active:form.has('active')}
    if (form.get('password')) body.password=form.get('password')
    if (!item.username && form.get('username').toLowerCase()==='anonymous') {
      const input = event.currentTarget.elements.username
      input.setCustomValidity('This username is reserved. Choose another.')
      input.reportValidity()
      return
    }
    if (item.username) commit('staff/'+item.username,'PUT',{...body,version:item.version})
    else commit('staff','POST',{...body,username:form.get('username')})
  }
  return <form onSubmit={submit}>
    <h3>{item.username || 'New employee'}</h3>
    {!item.username && <label>Username (3-40 letters, digits, dot, dash or underscore)
      <input name="username" onInput={e=>e.target.setCustomValidity('')} pattern="[A-Za-z0-9._\-]{3,40}" required/></label>}
    <label>Display name<input name="name" defaultValue={item.name} required maxLength={120}/></label>
    <label>{item.username?'Reset password (optional)':'Password'} · 12-128 characters
      <input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required={!item.username}/></label>
    <label>Role<select value={role} onChange={e=>setRole(e.target.value)}>
      <option value="staff">Staff</option>
      {user.username==='manager' && <option value="manager">Manager</option>}
    </select></label>
    <label className="tick"><input name="active" type="checkbox" defaultChecked={item.active ?? true}/>Active</label>
    {role==='staff' ? <><h3>Permissions</h3><small>Inventory viewing is included.</small>
      {Object.entries(permissions).map(([key,title])=><label className="tick" key={key}>
        <input type="checkbox" name="permissions" value={key} defaultChecked={(item.permissions ?? ['move']).includes(key)}/>{title}
      </label>)}</>:<p>Full inventory access, staff administration and approvals.</p>}
    <button type="button" onClick={cancel}>Cancel</button>
    <button className="primary">Save employee</button>
  </form>
}

export function Staff({api,user,save,clear}) {
  const manager = user.role==='manager'
  const [tab,setTab] = useState(manager?'staff':'approvals')
  const [edit,setEdit] = useState(null)
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  const {data,error,reload} = useResource(api,tab)
  async function commit(path,method,body) {
    setBusy(true)
    try {
      await api(path,method,body)
      if (path==='password') return clear()
      setEdit(null)
      setMessage('Saved.')
      reload()
    } catch (e) {setMessage(failure(e))}
    finally {setBusy(false)}
  }
  return <fieldset disabled={busy}>
    <small>{user.name} · {user.role}</small>
    <div className="tabs">
      {Object.entries({...(manager?{staff:'Employees'}:{}),approvals:'Approvals',activity:'Activity',me:'Account'}).map(([key,title])=>
        <button key={key} aria-current={tab===key?'page':undefined}
          onClick={()=>{setEdit(null);setTab(key);setMessage('');reload()}}>{title}</button>)}
    </div>
    {(message || error) && <p aria-live="polite">{error || message}</p>}
    {tab==='staff' && (edit ? <Employee item={edit} {...{user,commit}} cancel={()=>setEdit(null)}/> :
      <><button className="primary" onClick={()=>setEdit({})}>Add employee</button>
        {data?.map(person=><p key={person.username}><strong>{person.name} · {person.username}</strong>
          {person.role} · {person.active?'Active':'Disabled'}
          {person.username!==user.username && person.username!=='manager' &&
            (person.role==='staff' || user.username==='manager') &&
            <button onClick={()=>setEdit(person)}>Manage</button>}</p>)}</>)}
    {tab==='approvals' && <>
      <small>Archive requests expire after 15 minutes. Select Approvals again to refresh.</small>
      {data?.length===0 && <p>No recent requests.</p>}
      {data?.map(row=><p key={row._id}>
        <strong>Archive {row.name} · {row.stock} units</strong>
        {row.productId} · v{row.version}<br/>{row.actor} · {row.status} · expires {new Date(row.expires).toLocaleTimeString()}
        {manager && row.actor!==user.username && row.status==='pending' &&
          ['approved','denied'].map(decision=><button key={decision}
            onClick={()=>commit('approvals/'+row._id,'POST',{decision})}>{decision==='approved'?'Approve':'Deny'}</button>)}
        {row.actor===user.username && row.status==='approved' &&
          <button className="danger" onClick={()=>save(['products/'+row.productId,'DELETE',
            {requestId:row._id,expectedVersion:row.version}])}>Complete archive</button>}
      </p>)}
    </>}
    {tab==='activity' && <><small>{can(user,'audit')?'Team':'My'} activity · latest 100</small>
      {data?.map(row=><p key={row._id}><strong>{row.actorType==='system'?'System':row.actor} · {row.action ?? row.type}</strong>
        {row.target ?? row.name ?? row.threshold}
        {row.type==='batch' && ' · '+row.portions+' planned, '+row.actual+' '+row.outputUnit+' produced'} {row.delta!==undefined && ' · change '+row.delta}
        {row.approvedBy && ' · approved by '+row.approvedBy}<br/>{new Date(row.timestamp).toLocaleString()}</p>)}</>}
    {tab==='me' && <form onSubmit={event=>{
      event.preventDefault()
      commit('password','POST',Object.fromEntries(new FormData(event.currentTarget)))
    }}>
      <label>Current password<input required name="current" autoComplete="current-password" type="password"/></label>
      <label>New password (12-128 characters)<input required minLength={12} maxLength={128} name="password" autoComplete="new-password" type="password"/></label>
      <button className="primary">Change password and sign out</button>
    </form>}
  </fieldset>
}
