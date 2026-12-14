// "No ar" = publicado, não pausado e não arquivado. Porte de no-ar.ts do DeskcommCRM, sem o
// legado `rag_bot` e sem a telefonia.
export interface FatosDoAgente {
  // Obrigatório de propósito: a consulta que esquecer a coluna não compila, e um agente pausado
  // não volta a contar como no ar.
  paused_at: string | null
  published_version_id?: string | null
  archived_at?: string | null
}

export type EstadoDoAgente = 'arquivado' | 'no_ar' | 'parado'

export function estadoDoAgente(a: FatosDoAgente): EstadoDoAgente {
  if (a.archived_at != null) return 'arquivado'
  if (a.paused_at != null) return 'parado'
  return a.published_version_id != null ? 'no_ar' : 'parado'
}
