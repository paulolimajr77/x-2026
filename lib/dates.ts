// Datas civis ('AAAA-MM-DD'). "Hoje" é sempre o da clínica, no fuso dela.

/** O dia de hoje no fuso informado (ex.: organizations.timezone). */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}
