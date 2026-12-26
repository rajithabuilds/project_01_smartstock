import {can} from '../../access.js'
import {shoppingAccess} from '../../shopping.js'
import {useEffect,useRef} from 'react'

const paths = {
  box:'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M8 5l9 5',
  grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  low:'M12 3L2 21h20z M12 10v4 M12 17v.5',
  out:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M5 5l14 14',
  sale:'M4 21V12h3v9z M11 21V8h3v13z M18 21V3h3v18z',
  edit:'M4 16L17 3l4 4-13 13-5 1z M14 6l4 4',
  more:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M7 12h.5 M12 12h.5 M17 12h.5',
  menu:'M3 6h18 M3 12h18 M3 18h18',
  settings:'M3 7h8 M15 7h6 M3 17h3 M10 17h11 M15 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M10 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  bell:'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4z M10 20q2 3 4 0',
  people:'M15 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M3 21v-2a8 6 0 0 1 16 0v2',
  bag:'M4 7h16l1 14H3z M8 10V6a4 4 0 0 1 8 0v4',
  check:'M3 4h18v16H3z M7 12l3 3 7-7'
}
export function Icon({name}) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>
}

export default function DashboardCard({title,value,icon,children}) {
  return <article className={icon}>
    <strong><Icon name={icon}/>{title}</strong>
    <small>{children}</small><b>{value}</b>
  </article>
}

export function Navigation({settings,close,plan,staff,logout,user}) {
  return <nav>
    <span><Icon name="grid"/>Dashboard <small>Planned</small></span>
    <button aria-current="page" onClick={close}><Icon name="box"/>Inventory</button>
    <button onClick={staff}><Icon name="people"/>Staff Management</button>
    <button onClick={()=>plan('Menu Planner')}><Icon name="menu"/>Menu Planner</button>
    <button onClick={()=>plan('Sales Management')}><Icon name="sale"/>Sales Management</button>
    <button onClick={()=>plan('Preparation')}><Icon name="check"/>Preparation</button>
    <button onClick={()=>plan('Recipe Management')}><Icon name="edit"/>Recipe Management</button>
    {shoppingAccess.some(right=>can(user,right)) && <button onClick={()=>plan('Shopping')}><Icon name="bag"/>Shopping</button>}
    {(can(user,'safety') || can(user,'audit')) &&
      <button onClick={()=>plan('Food Safety')}><Icon name="check"/>Food Safety</button>}
    {(can(user,'reports') || can(user,'reconcile')) &&
      <button onClick={()=>plan('Reports & Analysis')}><Icon name="sale"/>Reports &amp; Analysis</button>}
    <button onClick={settings}><Icon name="settings"/>Settings</button>
    <button onClick={logout}>Sign out - {user.username}</button>
  </nav>
}

export function Modal({title,close,children}) {
  const ref = useRef(null)
  useEffect(()=>{
    const dialog = ref.current
    dialog.showModal()
    dialog.querySelector('input')?.focus()
    return ()=>dialog.close()
  },[])
  return <dialog ref={ref} aria-labelledby="title" onCancel={event=>{event.preventDefault();close()}}>
    <div className="bar"><h2 id="title">{title}</h2><button aria-label="Close" onClick={close}>×</button></div>
    {children}
  </dialog>
}

export function InventoryRow({item,progress,locked,move,open,more,canMove,canEdit}) {
  const {name,stock,low} = item
  const selected = progress?.id===item.id
  const quantity = selected ? progress.stock : stock
  const disabled = locked || (!!progress && !selected)
  return <tr>
    <td>{name}</td>
    <td><div className="qty"><span>{quantity}</span><div>
      <button disabled={disabled || !canMove || quantity===Number.MAX_SAFE_INTEGER} aria-label={'Restock +1 '+name}
        title="Restock +1" onClick={()=>move(item,1)}>▲</button>
      <button disabled={disabled || !canMove || !quantity} aria-label={'Use 1 '+name}
        title="Use 1" onClick={()=>move(item,-1)}>▼</button>
    </div></div></td>
    <td><mark className={!stock?'empty':low?'low':''}>{!stock?'Out of Stock':low?'Low Stock':'In Stock'}</mark></td>
    <td>
      <button disabled={disabled || selected || !canEdit} aria-label={'Edit '+name} title="Edit" onClick={()=>open(item,'PATCH')}><Icon name="edit"/></button>
      <button disabled={disabled || selected} aria-label={'More actions for '+name} title="History and archive" onClick={()=>more(item)}><Icon name="more"/></button>
    </td>
  </tr>
}
