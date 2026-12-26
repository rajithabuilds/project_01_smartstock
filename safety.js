export const checks=['Cold storage','Freezer','Cooking','Cooling','Reheating','Hot holding','Delivery','Cleaning','Hygiene','Other']
export const temperature=kind=>checks.slice(0,7).includes(kind)
export function validReading(value) {
  return typeof value==='string' && /^-?(0|[1-9]\d{0,2})(\.\d{1,2})?$/.test(value) &&
    Number(value)>=-273.15
}
