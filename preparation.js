import {amount,compatible} from './planning.js'

export const baseUnit=unit=>unit==='each'?'pieces':compatible(unit,'g')?'g':'mL'
export const factor=unit=>['kg','L'].includes(unit)?1000n:1n
export const milli=n=>BigInt(Math.round(n*1000))
export const presets=[1,2,4]

// Divide only after scaling. A preview must never round a stock withdrawal.
export function requirements(rows,recipeId,outputId,portions,actual) {
  const active=rows.filter(r=>!r.archived)
  const recipe=active.find(r=>r.kind==='recipe' && r.id===recipeId)
  const ingredients=active.filter(r=>r.kind==='ingredient')
  if (!recipe || !amount(portions) || !amount(actual)) throw Error('Choose a recipe and positive amounts.')
  const used=new Set()
  function line(id,stage,numerator,denominator) {
    const ingredient=ingredients.find(i=>i.id===id)
    if (!ingredient || ingredient.state!==stage) throw Error('Use a raw-only recipe and a cooked output.')
    const {productId,name,unit}=ingredient
    if (used.has(productId) || ingredients.some(i=>i.productId===productId &&
        (i.state!==stage || !compatible(i.unit,unit)))) throw Error('Use distinct products with consistent stages and units.')
    used.add(productId)
    const count=Number(numerator/denominator)
    if (numerator%denominator || !Number.isSafeInteger(count) || count<1)
      throw Error('Choose quantities that give whole grams, millilitres or pieces.')
    return {productId,ingredientId:id,name,stage,base:baseUnit(unit),delta:stage==='raw'?-count:count}
  }
  if (recipe.lines.length>31) throw Error('A batch supports up to 31 raw products.')
  const inputs=recipe.lines.map(l=>line(l.ingredientId,'raw',
    milli(l.quantity)*factor(l.unit)*milli(portions),1000n*milli(recipe.yield)))
  const output=ingredients.find(i=>i.id===outputId)
  return [...inputs,line(outputId,'cooked',milli(actual)*factor(output?.unit),1000n)]
}
