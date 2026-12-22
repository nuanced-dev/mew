export type Schedule = {kind: 'interval', everyMinutes: number} | {kind: 'daily', time: string, days: number[]}
const minute = 60000
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function normalizeAutomationSchedule(input: unknown): Schedule | string {
  if (!input || typeof input !== 'object' || !('kind' in input)) return 'Choose a valid local time.'
  if (input?.kind === 'interval') {
    const everyMinutes = 'everyMinutes' in input && input.everyMinutes
    if (typeof everyMinutes === 'number' && Number.isInteger(everyMinutes) && everyMinutes >= 15 && everyMinutes <= 10080)
      return { kind: 'interval', everyMinutes }
    return 'Choose a whole number of minutes from 15 through 10080.'
  }
  if (input?.kind !== 'daily' || !('time' in input) || typeof input.time !== 'string' ||
      !/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(input.time.trim())) return 'Choose a valid local time.'
  if (!('days' in input) || !Array.isArray(input.days) || !input.days.length ||
      input.days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) return 'Select valid weekdays.'
  return { kind: 'daily', time: input.time.trim().padStart(5, '0'), days: Array.from(new Set(input.days)).sort() }
}

function nextAutomationOccurrence(rule: Schedule, now: number, due = now) {
  if (rule.kind === 'interval') {
    const period = minute * rule.everyMinutes
    return due > now ? due : now + period - ((now - due) % period)
  }
  const [hours, minutes] = rule.time.split(':').map(Number)
  const today = new Date(now)
  const next = rule.days.map(day => {
    const date = new Date(today)
    date.setDate(today.getDate() + (7 + day - today.getDay()) % 7)
    date.setHours(hours, minutes, 0, 0)
    if (+date <= now) {
      date.setDate(date.getDate() + 7)
      date.setHours(hours, minutes, 0, 0)
    }
    return date.getTime()
  })
  return Math.min(...next)
}

function describeAutomationSchedule(rule: Schedule | null | undefined) {
  if (!rule) return 'Manual only'
  if (rule.kind === 'interval') {
    for (const [size, unit] of [[1440, 'day'], [60, 'hour'], [1, 'minute']] as const) {
      const n = rule.everyMinutes / size
      if (Number.isInteger(n)) return n === 1 ? 'Every ' + unit : 'Every ' + n + ' ' + unit + 's'
    }
    throw Error('Invalid interval')
  }
  const label = rule.days.length === 7 ? 'Daily' : rule.days.join() === '1,2,3,4,5' ?
    'Weekdays' : rule.days.map(index => weekdays[index]).join(', ')
  return label + ' at ' + rule.time
}

module.exports = {
  normalizeAutomationSchedule, nextAutomationOccurrence, describeAutomationSchedule,
  AUTOMATION_MISSED_RUN_GRACE_MS: 720 * minute, AUTOMATION_RUN_HISTORY_LIMIT: 50
}
export type Scheduler = {
  normalizeAutomationSchedule: typeof normalizeAutomationSchedule
  nextAutomationOccurrence: typeof nextAutomationOccurrence
  describeAutomationSchedule: typeof describeAutomationSchedule
  AUTOMATION_MISSED_RUN_GRACE_MS: number
  AUTOMATION_RUN_HISTORY_LIMIT: number
}
