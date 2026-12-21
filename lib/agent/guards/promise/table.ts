/**
 * Tabela de preços/promessas versionada com carga por ponteiro (F4-01; blueprint
 * 6.4/6.5, anti-"vendo por R$1"; CLAUDE.md regra dura nº 10). ESPELHA o padrão de
 * `agent/playbook.ts`: conteúdo em `promise_table_versions` (imutável — trigger no
 * banco veta UPDATE; mudança = versão nova); ponteiro ativo em
 * `promise_table_pointers`; trocar versão/rollback = mover o ponteiro, sem restart.
 *
 * A tabela é por ORG e carregada de fonte confiável (organization_id do contexto do
 * turno, nunca do body — regra dura nº 1). Sem ponteiro = org não fiscaliza
 * promessa (gate no-op) — opt-in por publicar uma tabela.
 */

/**
 * Valores estruturados PERMITIDOS. Cada campo é uma dimensão de risco comercial;
 * campo ausente = dimensão não fiscalizada (o operador liga o que importa à org).
 * knobs versionados, não constantes: moram no DB, trocam com o ponteiro.
 */
export interface PromiseTable {
  /** Piso de preço em centavos: preço candidato ABAIXO disso → veto (anti-"R$1"). */
  minPriceCents?: number
  /** Teto de desconto %: desconto candidato ACIMA disso → veto. */
  maxDiscountPercent?: number
  /** Teto de parcelas: parcelamento candidato ACIMA disso → veto. */
  maxInstallments?: number
}

/** Valida o shape do jsonb antes de publicar: só números finitos ≥ 0 nos campos conhecidos. */
export function validatePromiseTable(values: unknown): PromiseTable {
  if (typeof values !== 'object' || values === null || Array.isArray(values)) {
    throw new Error('tabela de promessa inválida: esperado objeto de valores permitidos')
  }
  const o = values as Record<string, unknown>
  const table: PromiseTable = {}
  for (const key of ['minPriceCents', 'maxDiscountPercent', 'maxInstallments'] as const) {
    const v = o[key]
    if (v === undefined) continue
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      throw new Error(`tabela de promessa inválida: '${key}' deve ser número finito ≥ 0`)
    }
    table[key] = v
  }
  return table
}
