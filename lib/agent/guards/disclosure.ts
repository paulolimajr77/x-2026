/**
 * Disclosure "assistente virtual" (F4-05; blueprint 5.7). PARTE PURA (sem banco).
 *
 * Porte do Deskcomm (`lib/agent-engine/guardrails/disclosure/template.ts`): só o que decide
 * sobre um corpo já carregado. O template é por organização e vem de fonte confiável (o
 * ponteiro no banco); a carga, a publicação e a contagem de envios ficam com o runner (PR B).
 * Sem template, o gate não se aplica.
 */

/** Modo do gate quando a 1ª mensagem sai sem disclosure (knob, DISCLOSURE_MODE). */
export type DisclosureMode = 'inject' | 'veto'

/**
 * O corpo candidato JÁ contém o disclosure? Match por substring normalizada (minúsculas e
 * espaços colapsados): no modo veto o modelo cola o template ensinado (casa); no modo inject
 * evita duplicar quando o modelo já se apresentou.
 * ponytail: substring do template inteiro, suficiente no MVP; upgrade path é matching
 * semântico se o modelo parafrasear o disclosure.
 */
export function bodyContainsDisclosure(body: string, template: string): boolean {
  return normalize(body).includes(normalize(template))
}

/** Prepend do disclosure ao corpo (modo inject): o disclosure abre a 1ª mensagem. */
export function prependDisclosure(body: string, template: string): string {
  return `${template.trim()}\n\n${body}`
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim()
}
