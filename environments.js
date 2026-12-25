export const targets = {
  dev: {port:3000, ui:5173},
  qa: {port:3001, ui:5174}
}

export function databaseMode(name) {
  if (name === 'smartstock_dev') return 'dev'
  if (typeof name === 'string' && /^smartstock_test_[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(name)) return 'qa'
  throw Error('Unknown database')
}
