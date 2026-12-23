// Porte de `guardrails/camadas-da-org.ts` e `ajustes-de-estilo-da-org.ts` do Deskcomm: o que a
// clínica ligou ou desligou. Sem linha gravada (ou falha na leitura) vale o padrão do código.
export const PADRAO_DAS_CAMADAS = {
  jailbreak: true,
  promessa_semantica: false,
  'estilo:sem_travessao_longo': false,
} as const

export type Camada = keyof typeof PADRAO_DAS_CAMADAS
export type CamadasDaOrg = Readonly<Record<string, boolean>>

export const camadaLigada = (camadas: CamadasDaOrg, camada: Camada): boolean =>
  camadas[camada] ?? PADRAO_DAS_CAMADAS[camada]

/**
 * Troca travessão longo por vírgula. Nas bordas da linha e depois de `,` `:` `;` ele só some, e a
 * quebra de linha nunca vira vírgula (as quatro bordas medidas no Deskcomm).
 */
export function removerTravessaoLongo(texto: string): string {
  return texto
    .replace(/(^|\r?\n)[ \t]*(?:—[ \t]*)+/g, '$1')
    .replace(/[ \t]*(?:—[ \t]*)+(?=\r?\n|$)/g, '')
    .replace(/([,:;])[ \t]*(?:—[ \t]*)+/g, '$1 ')
    .replace(/[ \t]*(?:—[ \t]*)+/g, ', ')
}

export const aplicarAjustesDeEstilo = (texto: string, camadas: CamadasDaOrg): string =>
  camadaLigada(camadas, 'estilo:sem_travessao_longo') ? removerTravessaoLongo(texto) : texto
