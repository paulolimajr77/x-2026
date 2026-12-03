// Cores do profissional na agenda, na ordem do desenho. Violeta fica reservado à IA.
// A mesma lista, na mesma ordem, está no banco (app.agenda_color_keys); o teste compara.
// Módulo puro (sem servidor). A cor vale por clínica (memberships.agenda_color).

export const AGENDA_COLORS = [
  { key: 'petrol', hex: '#0A6E78' },
  { key: 'blue', hex: '#2563C9' },
  { key: 'terracotta', hex: '#B4532A' },
  { key: 'wine', hex: '#9A2F63' },
  { key: 'green', hex: '#2C6E3F' },
  { key: 'mustard', hex: '#8A6A00' },
  { key: 'red', hex: '#B3261E' },
  { key: 'indigo', hex: '#4B5BB5' },
  { key: 'cyan', hex: '#00838F' },
  { key: 'brown', hex: '#6D4C41' },
  { key: 'slate', hex: '#546E7A' },
  { key: 'pink', hex: '#C2185B' },
] as const

export type AgendaColorKey = (typeof AGENDA_COLORS)[number]['key']

export const AGENDA_COLOR_KEYS = AGENDA_COLORS.map((c) => c.key) as [
  AgendaColorKey,
  ...AgendaColorKey[],
]

export const agendaColorHex = (key: string): string =>
  AGENDA_COLORS.find((c) => c.key === key)?.hex ?? AGENDA_COLORS[0].hex

/**
 * A cor menos usada entre as informadas (ativos e convidados da clínica); empate segue a ordem
 * da lista. Mesma regra de app.next_agenda_color: aqui só serve para mostrar no convite.
 */
export function nextAgendaColor(used: readonly string[]): AgendaColorKey {
  const count = (key: string) => used.filter((u) => u === key).length
  return AGENDA_COLOR_KEYS.reduce((best, key) => (count(key) < count(best) ? key : best))
}
