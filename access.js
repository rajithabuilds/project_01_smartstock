export const permissions = {
  reports:'View daily reports', reconcile:'Reconcile stock and record waste',
  safety:'Record food safety checks',
  suppliers:'Manage suppliers', shop:'Manage shopping orders', receive:'Receive raw stock',
  sell:'Record sales', prepare:'Prepare batches', plan:'Manage menus and recipes', move:'Use and restock', create:'Add products', edit:'Edit products and counts',
  archive:'Request archiving', threshold:'Change low stock threshold',
  restaurant:'Edit restaurant settings', audit:'View team activity'
}
export const days = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']
export const can = (user,right)=>user.role === 'manager' || user.permissions.includes(right)
