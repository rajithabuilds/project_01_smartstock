import {units,compatible} from './planning.js'
import {baseUnit} from './preparation.js'

export const maxLines=20
export const shoppingAccess=['shop','receive','suppliers','audit']
export const openOrder=status=>['ordered','partial'].includes(status)
export function rawLinks(rows) {
  const ingredients=rows.filter(i=>i.kind==='ingredient' && !i.archived)
  return ingredients.filter(i=>i.state==='raw' && ingredients.every(other=>
    other.productId!==i.productId || (other.state==='raw' && compatible(other.unit,i.unit))))
}

// Inputs remain decimal strings through validation. Only exact whole base units reach stock.
export function stockCount(text,unit,base) {
  if (!units.includes(unit) || baseUnit(unit)!==base || typeof text!=='string' ||
      !/^(0|[1-9]\d{0,15})(\.\d{1,3})?$/.test(text)) return null
  const [whole,decimal='']=text.split('.')
  const thousandths=BigInt(whole+decimal.padEnd(3,'0'))*(['kg','L'].includes(unit)?1000n:1n)
  const count=Number(thousandths/1000n)
  return thousandths%1000n===0n && Number.isSafeInteger(count) && count>0 ? count : null
}
