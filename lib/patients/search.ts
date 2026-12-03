// O que a busca da lista procura: telefone (só números), e-mail (tem @) ou nome. Módulo puro.

export type PatientSearchFilter = {
  column: 'full_name' | 'email' | 'phone_e164'
  pattern: string
}

/** O que a pessoa digita é texto, não curinga. */
const literal = (text: string) => text.replace(/[\\%_*]/g, '\\$&')

export function patientSearchFilter(query: string): PatientSearchFilter | null {
  const q = query.trim()
  if (q === '') return null
  if (/^[\d\s()+.-]+$/.test(q)) {
    const digits = q.replace(/\D/g, '')
    if (digits) return { column: 'phone_e164', pattern: `%${digits}%` }
  }
  return { column: q.includes('@') ? 'email' : 'full_name', pattern: `%${literal(q)}%` }
}
