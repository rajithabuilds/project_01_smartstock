import {amount,compatible} from './planning.js'
import {baseUnit,factor,milli} from './preparation.js'

export const maxItems=20
export const validCount=n=>Number.isSafeInteger(n) && n>=1 && n<=1000000

// Sum exact fractions per product, including shared ingredients across menu items.
// Stock is always withdrawn in whole base units, never rounded per recipe line.
export function salePlan(rows,items) {
  if (!Array.isArray(items) || !items.length || items.length>maxItems)
    throw Error('Choose between 1 and 20 menu items.')
  const active=new Map(rows.filter(row=>!row.archived).map(row=>[row.id,row]))
  const ingredients=[...active.values()].filter(row=>row.kind==='ingredient')
  const products=new Map(), seen=new Set()
  const sold=items.map(({menuId,count})=>{
    const menu=active.get(menuId)
    const recipe=active.get(menu?.recipeId)
    if (!validCount(count) || seen.has(menuId)) throw Error('Use each menu item once and enter a positive whole quantity.')
    if (menu?.kind!=='menu' || recipe?.kind!=='recipe' || !amount(menu.portions) || !amount(recipe.yield) || !recipe.lines.length)
      throw Error('Select an active menu item with a recipe.')
    seen.add(menuId)
    for (const line of recipe.lines) {
      const ingredient=active.get(line.ingredientId)
      if (ingredient?.kind!=='ingredient' || !compatible(ingredient.unit,line.unit) || !amount(line.quantity))
        throw Error('Check ingredient links and units.')
      const {productId,state,unit}=ingredient
      if (ingredients.some(i=>i.productId===productId && (i.state!==state || !compatible(unit,i.unit))))
        throw Error('Resolve conflicting stock units or preparation stages first.')
      const sum=products.get(productId) ?? {productId,stage:state,base:baseUnit(unit),num:0n,den:1n}
      const num=milli(line.quantity)*factor(line.unit)*milli(menu.portions)*BigInt(count)
      const den=1000n*milli(recipe.yield)
      sum.num=sum.num*den+num*sum.den
      sum.den*=den
      products.set(productId,sum)
    }
    return {menuId,count,name:menu.name,portions:menu.portions,recipeId:recipe.id,recipe:recipe.name,yield:recipe.yield}
  })
  if (products.size>32) throw Error('A sale can affect at most 32 products.')
  const needs=[...products.values()].map(({num,den,...product})=>{
    const delta=-Number(num/den)
    if (num%den || !Number.isSafeInteger(delta) || delta>=0)
      throw Error('Choose quantities that total whole grams, millilitres or pieces.')
    return {...product,delta}
  })
  return {sold,needs,units:sold.reduce((total,item)=>total+item.count,0)}
}
