export const units = ['each','g','kg','ml','L']
export const compatible = (a,b)=>units.some(u=>u===a) &&
  [[units[0]],['g','kg'],['ml','L']].some(group=>group.includes(a)&&group.includes(b))
export const amount = n=>Number.isFinite(n)&&n>=0.001&&n<=1000000&&Number(n.toFixed(3))===n
export const scale = (line,base,target)=>line.quantity*target/base
