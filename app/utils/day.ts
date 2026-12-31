/**
 * The operator's own calendar day as `YYYY-MM-DD`, `offset` days from today.
 * Local, not UTC: an evening in New York is already tomorrow in UTC. Steps
 * by calendar day, because a day is 23 or 25 hours long when the clocks change.
 */
export function dayKey(offset = 0): string {
  const d = new Date()
  // noon exists on every date, whatever the clocks do around midnight
  d.setHours(12, 0, 0, 0)
  d.setDate(d.getDate() + offset)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-')
}
