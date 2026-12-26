import {days} from './access.js'

export function hoursError(hours) {
  if (!Array.isArray(hours) || hours.length!==days.length) return 'Set opening hours for all seven days.'
  const time = value=>typeof value==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
  for (const [i,interval] of hours.entries()) {
    if (interval===null) continue
    if (!Array.isArray(interval) || interval.length!==2 || !interval.every(time))
      return days[i]+': enter both opening and closing times or mark the day closed.'
    if (interval[0]>=interval[1]) return days[i]+': closing time must be later than opening time on the same day.'
  }
  return ''
}
