// Porte de `guardrails/promise/evidencias-comerciais.ts` do Deskcomm: o que o servidor já consultou
// NESTE turno, para o revisor de promessa. Sai: memória, documento inteiro e servidor MCP (o
// Clinic-AI não tem); entra: o resultado das ferramentas de leitura daqui.
export interface EvidenciaComercial {
  origem: OrigemDaEvidencia
  referencia: string
  titulo: string
  conteudo: string
}

/** `servidor_externo`: agenda e dados do paciente. Sustenta RELATAR o registro, nunca oferta. */
export type OrigemDaEvidencia = 'catalogo' | 'conhecimento' | 'servidor_externo'

const ORIGENS: readonly OrigemDaEvidencia[] = ['conhecimento', 'catalogo', 'servidor_externo']

const ORIGEM_DA_FERRAMENTA: Readonly<Record<string, OrigemDaEvidencia>> = {
  list_services: 'catalogo',
  service_prices: 'catalogo',
  clinic_info: 'catalogo',
  find_free_slots: 'servidor_externo',
  my_appointments: 'servidor_externo',
  package_balance: 'servidor_externo',
  open_balance: 'servidor_externo',
}

const MAX_EVIDENCIAS = 20
const MAX_CARACTERES = 16_000
const MAX_POR_EVIDENCIA = 4_000
// O orçamento enviado ao revisor é menor que o acervo do turno. Um catálogo
// amplo não deve eliminar a política antes de sabermos o que será afirmado.
const MAX_ACERVO_POR_ORIGEM = 100
const MAX_CARACTERES_POR_ORIGEM = 100_000

function termos(value: string): Set<string> {
  return new Set(
    (
      value
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .match(/[a-z0-9]+(?:[.,][0-9]+)?/g) ?? []
    )
      .filter((t) => t.length >= 2)
      .map((t) => t.replace(',', '.')),
  )
}

function objeto(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function texto(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

export function criarEvidenciasComerciaisDoTurno() {
  const evidencias = new Map<string, EvidenciaComercial>()
  let consultas = 0

  /** `false` quando a evidência passa do teto e fica de fora. */
  function guardar(evidencia: EvidenciaComercial): boolean {
    const chave = `${evidencia.origem}:${evidencia.referencia}`
    evidencias.delete(chave)
    // Nunca cortar uma frase: a ressalva no fim pode mudar toda a autorização.
    if (JSON.stringify(evidencia).length > MAX_POR_EVIDENCIA) return false
    evidencias.set(chave, evidencia)
    const daOrigem = () =>
      [...evidencias.entries()].filter(([, e]) => e.origem === evidencia.origem)
    while (
      daOrigem().length > MAX_ACERVO_POR_ORIGEM ||
      JSON.stringify(daOrigem().map(([, e]) => e)).length > MAX_CARACTERES_POR_ORIGEM
    ) {
      const primeira = daOrigem()[0]?.[0]
      if (primeira === undefined) break
      evidencias.delete(primeira)
    }
    return true
  }

  function registrarConhecimento(trechos: readonly { material: string; text: string }[]) {
    for (const t of trechos) {
      const conteudo = texto(t.text)
      // A referência é o próprio texto: o mesmo trecho citado duas vezes é uma evidência só.
      if (conteudo)
        guardar({ origem: 'conhecimento', referencia: conteudo, titulo: t.material, conteudo })
    }
  }

  /** Um item por serviço, preço ou horário: a lista inteira num item só bateria no teto. */
  function registrarConsulta(nome: string, resultado: unknown) {
    const origem = ORIGEM_DA_FERRAMENTA[nome]
    const r = objeto(resultado)
    if (!origem || !r || r.error || r.ok === false) return
    consultas += 1
    const listas = Object.values(r).filter(Array.isArray).flat()
    const resto = Object.fromEntries(
      Object.entries(r).filter(([k, v]) => k !== 'ok' && !Array.isArray(v)),
    )
    const partes = Object.keys(resto).length > 0 ? [resto, ...listas] : listas
    partes.forEach((parte, i) =>
      guardar({
        origem,
        referencia: `${nome}:${consultas}.${i + 1}`,
        titulo: `Consulta: ${nome}`,
        conteudo: JSON.stringify(parte),
      }),
    )
  }

  return {
    registrarConhecimento,
    registrarConsulta,
    // Relevância escolhe o CONTEXTO, nunca concede autorização. O classificador
    // recebe os trechos completos, inclusive condições/negações, e decide.
    ler: (candidata = ''): EvidenciaComercial[] => {
      const consulta = termos(candidata)
      const acervo = [...evidencias.values()].map((e, ordem) => ({
        e,
        ordem,
        palavras: termos(`${e.titulo} ${e.conteudo}`),
      }))
      const frequencias = new Map<string, number>()
      for (const { palavras } of acervo)
        for (const palavra of palavras)
          frequencias.set(palavra, (frequencias.get(palavra) ?? 0) + 1)
      const ordenadas = acervo
        .map((item) => ({
          ...item,
          pontos: [...consulta].reduce(
            (n, t) => n + (item.palavras.has(t) ? 1 / (frequencias.get(t) ?? 1) : 0),
            0,
          ),
        }))
        .sort((a, b) => b.pontos - a.pontos || b.ordem - a.ordem)
      const escolhidas: EvidenciaComercial[] = []
      const usadas = new Set<EvidenciaComercial>()
      function adicionar(e: EvidenciaComercial) {
        if (usadas.has(e) || escolhidas.length >= MAX_EVIDENCIAS) return
        if (JSON.stringify([...escolhidas, e]).length > MAX_CARACTERES) return
        escolhidas.push(e)
        usadas.add(e)
      }
      // Reserva mínima para cada origem: política e produto complementam-se.
      // O restante segue a relevância global, sem duplicar ou truncar itens.
      for (let i = 0; i < 3; i++)
        for (const origem of ORIGENS) {
          const item = ordenadas.filter(({ e }) => e.origem === origem)[i]
          if (item) adicionar(item.e)
        }
      for (const { e } of ordenadas) adicionar(e)
      return escolhidas.map((e) => ({ ...e }))
    },
    // O que a ORGANIZAÇÃO escreveu ou cadastrou, para o lastro de concessão. O
    // registro do servidor externo fica fora: ele relata, não autoriza.
    materialDaOrganizacao: (): string =>
      JSON.stringify([...evidencias.values()].filter((e) => e.origem !== 'servidor_externo')),
  }
}
