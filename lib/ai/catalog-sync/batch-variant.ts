// A variante ':batch' da OpenRouter só serve para lote: no endpoint de conversa devolve 404. Porte
// de variante-em-lote.ts do DeskcommCRM.
export function isBatchVariant(modelId: string | null | undefined): boolean {
  return typeof modelId === 'string' && modelId.trim().toLowerCase().endsWith(':batch')
}
