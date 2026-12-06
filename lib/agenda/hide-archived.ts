/**
 * Paciente excluído (arquivado) não aparece mais na agenda: os atendimentos em aberto dele são
 * desmarcados e este filtro os esconde. Realizados e faltas continuam (são histórico); no banco
 * nada é apagado.
 */
export function hideCancelledOfArchived<T extends { patient_id: string; status: string }>(
  rows: T[],
  archivedPatientIds: ReadonlySet<string>,
): T[] {
  if (archivedPatientIds.size === 0) return rows
  return rows.filter((r) => !(r.status === 'cancelled' && archivedPatientIds.has(r.patient_id)))
}
