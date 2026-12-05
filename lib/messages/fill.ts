// Troca variáveis de texto do catálogo de mensagens pelos valores do atendimento. Módulo puro:
// uma passada só, sem interpretar o valor trocado.
const VARIABLE_PATTERN = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g

/** Troca {nome} pelo valor de vars.nome; variável desconhecida fica como está. */
export function fillTemplate(tpl: string, vars: Record<string, string>): string {
  const pattern = new RegExp(VARIABLE_PATTERN.source, VARIABLE_PATTERN.flags)
  return tpl.replace(pattern, (match, name: string) =>
    Object.hasOwn(vars, name) ? vars[name] : match,
  )
}
