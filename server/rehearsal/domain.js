import {check,label,quantity} from '../products.js'

const units = new Map([['pieces',['pieces',1]],['g',['g',1]],['kg',['g',1000]],
  ['mL',['mL',1]],['L',['mL',1000]]])

// Decimal strings avoid binary rounding. No implicit density or piece conversions.
export function convert(value,unit,base) {
  const [target,factor] = units.get(unit) ?? []
  check(target && target === base && typeof value === 'string' &&
    /^(0|[1-9]\d{0,15})(\.\d{1,3})?$/.test(value))
  const [whole,decimal=''] = value.split('.')
  const scaled = BigInt(whole+decimal.padEnd(3,'0')) * BigInt(factor)
  check(scaled % 1000n === 0n && quantity(Number(scaled/1000n)))
  return Number(scaled/1000n)
}

export function exact(obj,keys) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every(k=>Object.hasOwn(obj,k)))
}
export function identity({stage,base}) {
  check(['raw','cooked'].includes(stage) && ['pieces','g','mL'].includes(base))
  return {stage,base}
}
export const unknown = {stage:'unknown',base:'unknown'}
export function requireVersion(current,expected) {
  check(quantity(expected) && expected < Number.MAX_SAFE_INTEGER)
  if (!current || current.archived || current.version !== expected || current.productId === '_settings')
    throw Object.assign(Error('Conflict'),{code:11000})
}
export function plan(input,state,id) {
  const {kind,expectedVersion} = input
  if (kind === 'register') {
    exact(input,['kind','requestId','name','stage','base','stock','expectedVersion'])
    check(expectedVersion === 0 && quantity(input.stock) && !state.has(id))
    return [{productId:id,version:1,name:label(input.name),stock:input.stock,archived:false,
      type:'opening',before:0,after:input.stock,delta:input.stock,reason:'Opening balance',...identity(input)}]
  }
  if (kind === 'classify') {
    exact(input,['kind','requestId','productId','stage','base','expectedVersion'])
    const current = state.get(input.productId)
    requireVersion(current,expectedVersion)
    check(current.stage === 'unknown')
    const {name,stock,productId} = current
    return [{productId,name,stock,version:expectedVersion+1,archived:false,type:kind,
      before:stock,after:stock,delta:0,reason:'Classification',...identity(input)}]
  }
  exact(input,['requestId','kind','lines'])
  check(['transfer','delivery','sale','waste','adjustment'].includes(kind) &&
    Array.isArray(input.lines) && input.lines.length >= 1 && input.lines.length <= 32)
  const seen = new Set()
  const effects = input.lines.map(line=>{
    exact(line,['productId','expectedVersion','delta','base'])
    const {productId,expectedVersion,delta,base} = line
    check(typeof productId === 'string' && !seen.has(productId) && Number.isSafeInteger(delta) && delta !== 0)
    seen.add(productId)
    const current = state.get(productId)
    requireVersion(current,expectedVersion)
    const {name,stock:before,stage} = current
    check(stage !== 'unknown' && base === current.base && quantity(before+delta))
    if (kind === 'transfer') check(stage === (delta < 0 ? 'raw' : 'cooked'))
    if (kind === 'delivery') check(delta > 0)
    if (kind === 'sale' || kind === 'waste') check(delta < 0)
    return {productId,name,stock:before+delta,version:expectedVersion+1,archived:false,
      type:kind,before,after:before+delta,delta,reason:kind,stage,base}
  })
  if (kind === 'transfer') check(effects.some(e=>e.delta<0) && effects.some(e=>e.delta>0))
  return effects
}
