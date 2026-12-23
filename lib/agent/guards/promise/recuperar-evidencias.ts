// Porte de `guardrails/promise/recuperar-evidencias.ts` do Deskcomm: busca por TEXTO, no material da
// clínica, a política citada na candidata, antes da revisão. A busca vem de fora (RPC do worker).
const PALAVRAS_VAZIAS = new Set([
  'para',
  'pela',
  'pelo',
  'como',
  'com',
  'uma',
  'umas',
  'uns',
  'isso',
  'essa',
  'esse',
  'esta',
  'este',
  'voce',
  'voces',
  'sua',
  'seu',
  'suas',
  'seus',
  'temos',
  'ter',
  'pode',
  'poder',
  'quer',
  'quero',
  'ola',
  'bom',
  'dia',
  'boa',
  'oi',
  'nao',
  'sim',
  'mais',
])

export function consultaDaCandidata(candidata: string): string {
  const palavras =
    candidata
      .toLowerCase()
      // O mesmo stemmer português trata consulta e conteúdo. Tirar acento só
      // daqui muda os radicais e deixa de encontrar matrícula/demonstração.
      .normalize('NFC')
      .match(/\p{L}+/gu) ?? []
  return [
    ...new Set(
      palavras.filter(
        (p) =>
          p.length >= 3 && !PALAVRAS_VAZIAS.has(p.normalize('NFD').replace(/[\u0300-\u036f]/g, '')),
      ),
    ),
  ]
    .slice(0, 48)
    .join(' OR ')
}

export function criarRecuperadorDeEvidencias<T>(args: {
  buscar: (consulta: string) => Promise<T>
  registrar: (achados: T) => void
  warn: (message: string) => void
}): (candidata: string) => Promise<void> {
  const consultas = new Map<string, Promise<void>>()
  return async (candidata) => {
    const consulta = consultaDaCandidata(candidata)
    if (!consulta) return
    const existente = consultas.get(consulta)
    if (existente) return existente
    // As reformulações não podem gerar consultas ilimitadas no mesmo turno.
    if (consultas.size >= 4) return
    const pedida = (async () => {
      try {
        args.registrar(await args.buscar(consulta))
      } catch {
        // Falhar a consulta não inventa autorização nem mata o turno; o erro SQL não vai a log.
        args.warn('consulta complementar de evidências indisponível')
      }
    })()
    consultas.set(consulta, pedida)
    return pedida
  }
}
