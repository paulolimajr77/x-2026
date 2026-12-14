// De quem se fala no turno (plano da Onda 2, §5.7). Os candidatos vêm de app.contact_candidates.
export type PatientCandidate = {
  patientId: string
  relation: 'self' | 'dependent' | 'linked'
  firstName: string
}

export function identifyForTurn(
  candidates: PatientCandidate[],
  subjectPatientId: string | null,
):
  | { kind: 'single'; patientId: string }
  | { kind: 'ask_whom'; options: PatientCandidate[] }
  | { kind: 'unknown' } {
  const [first, ...others] = candidates
  if (!first) return { kind: 'unknown' }
  if (others.length === 0) return { kind: 'single', patientId: first.patientId }
  // Assunto que já não é candidato (telefone mudou, paciente arquivado) não vale.
  if (subjectPatientId && candidates.some((c) => c.patientId === subjectPatientId)) {
    return { kind: 'single', patientId: subjectPatientId }
  }
  return { kind: 'ask_whom', options: candidates }
}
