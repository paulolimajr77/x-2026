// SÓ SERVIDOR. Nome de colega para listas e cabeçalhos quando o banco o devolve nulo.
// Sem "Ver equipe", org_directory e member_names não mandam parte do e-mail de quem não tem nome
// (1.32-J2): a tela mostra um texto de reserva, nunca o e-mail.
import 'server-only'
import { getTranslations } from 'next-intl/server'

/** O texto de reserva ("Colega sem nome"), no idioma da clínica. */
export async function unnamedMemberLabel(): Promise<string> {
  const t = await getTranslations('team')
  return t('unnamedMember')
}

/**
 * Troca o nome nulo pelo texto de reserva. Só busca a tradução quando há nome nulo.
 * Serve às linhas de org_directory (`display_name`).
 */
export async function withMemberNames<T extends { display_name: string | null }>(
  rows: readonly T[],
): Promise<(Omit<T, 'display_name'> & { display_name: string })[]> {
  if (rows.every((r) => r.display_name !== null)) {
    return rows as unknown as (Omit<T, 'display_name'> & { display_name: string })[]
  }
  const fallback = await unnamedMemberLabel()
  return rows.map((r) => ({ ...r, display_name: r.display_name ?? fallback }))
}
