// Leituras da IA sob consulta (2.11b-A, PR A): `list_services` e `service_prices`. A clínica vem do job;
// o preço só sai do cadastro, em valor gravado (nada calculado); lista vazia manda dizer que a equipe confirma.
import { describe, expect, it } from 'vitest'
import type { AgentService } from '@/lib/agent/turn/contract'
import { evaluateBeforeSend } from '@/lib/agent/guards/before-send'
import { buildGateContext } from '@/lib/agent/guards/gate-context'
import { agent, GATE_RAW, JOB_ID, NOW, setup, refused, type Script } from './helpers/agent-turn'

const FISIO: AgentService = {
  id: 'f1',
  name: 'Fisioterapia',
  description: 'Reabilitação.',
  durationMinutes: 50,
  isGroupClass: false,
  sellsSingle: true,
  singlePriceCents: 6000,
  packs: [
    { sessions: 5, totalCents: 27000 },
    { sessions: 10, totalCents: 50000 },
  ],
  plans: [{ months: 3, monthlyPriceCents: 48000 }],
  professionals: [
    { id: 'p-ana', name: 'Ana Dias', singlePriceCents: null, packs: [] },
    {
      id: 'p-rui',
      name: 'Rui Costa',
      singlePriceCents: 5500,
      packs: [{ sessions: 5, totalCents: 25000 }],
    },
  ],
}
const PILATES: AgentService = {
  id: 'f2',
  name: 'Pilates em grupo',
  description: null,
  durationMinutes: 60,
  isGroupClass: true,
  sellsSingle: false,
  singlePriceCents: null,
  packs: [{ sessions: 8, totalCents: 28000 }],
  plans: [],
  professionals: [],
}

const CONTIDA = ['send_message', 'handoff_to_human', 'clinic_info', 'list_services']
const INTERMEDIARIA = [...CONTIDA, 'service_prices']
const withTools = (
  tool_ids: string[],
  services: AgentService[] | Error = [FISIO, PILATES],
  scripts?: Script[],
) => setup({ context: { agents: [agent('ag-1', { config: { tool_ids } })] }, services, scripts })

let last: ReturnType<typeof setup>

/** Roda um turno em que o modelo chama a ferramenta e devolve o que ela respondeu. */
async function call(
  tool_ids: string[],
  name: string,
  args: Record<string, unknown> = {},
  services: AgentService[] | Error = [FISIO, PILATES],
) {
  let out: unknown
  const turn = withTools(tool_ids, services, [
    async (use) => {
      out = await use(name, args)
    },
  ])
  last = turn
  await turn.run()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- o formato é o da ferramenta, lido por chave
  return out as Record<string, any>
}

describe('catálogo: quem vê as ferramentas', () => {
  it('só entram no turno as ligadas no agente, e a descrição manda consultar antes', async () => {
    const turn = withTools(INTERMEDIARIA)
    await turn.run()
    const tools = turn.request().tools ?? {}
    expect(Object.keys(tools)).toEqual(expect.arrayContaining(['list_services', 'service_prices']))
    const list = String((tools.list_services as { description?: string }).description)
    expect(list).toMatch(/CHAME ANTES/)
    expect(list).toMatch(/NUNCA invente/)
    expect(list).toMatch(/equipe confirma/)
    const prices = String((tools.service_prices as { description?: string }).description)
    expect(prices).toMatch(/NUNCA calcule/)
    expect(prices).toMatch(/equipe confirma/)

    const off = withTools(['send_message', 'handoff_to_human'])
    await off.run()
    expect(Object.keys(off.request().tools ?? {}).sort()).toEqual([
      'handoff_to_human',
      'send_message',
    ])
  })
})

describe('list_services', () => {
  it('lista o cadastro da clínica do job, sem id de pessoa e com o serviceId para a 2.11b', async () => {
    const out = await call(INTERMEDIARIA, 'list_services')
    expect(last.deps.services).toHaveBeenCalledWith(JOB_ID)
    expect(out.ok).toBe(true)
    expect(out.services.map((s: { name: string }) => s.name)).toEqual([
      'Fisioterapia',
      'Pilates em grupo',
    ])
    expect(out.services[0]).toMatchObject({ serviceId: 'f1', durationMinutes: 50 })
    expect(out.services[1].isGroupClass).toBe(true)
    // Quem faz entra pelo nome; o id da pessoa não sobe ao modelo.
    expect(out.services[0].professionals).toEqual(['Ana Dias', 'Rui Costa'])
    expect(JSON.stringify(out)).not.toMatch(/p-ana|p-rui/)
  })

  it('Intermediária: o preço vem formatado na moeda da clínica (avulso, packs e plano)', async () => {
    const out = await call(INTERMEDIARIA, 'list_services', {})
    const fisio = out.services[0]
    expect(fisio.price).toMatch(/60,00/)
    expect(fisio.packs).toHaveLength(2)
    expect(fisio.packs[0]).toMatchObject({ sessions: 5 })
    expect(fisio.packs[0].total).toMatch(/270,00/)
    expect(fisio.plans[0]).toMatchObject({ months: 3 })
    expect(fisio.plans[0].perMonth).toMatch(/480,00/)
    // Serviço que não vende avulso não mostra avulso.
    expect(out.services[1].price).toBeUndefined()
  })

  it('Contida sem service_prices: nenhuma linha de valor na resposta', async () => {
    const out = await call(CONTIDA, 'list_services', {})
    const text = JSON.stringify(out)
    expect(text).not.toMatch(/60,00|270,00|480,00|price|packs|plans|total|perMonth/)
    expect(out.services[0].name).toBe('Fisioterapia')
  })

  it('Contida com service_prices ligada à parte vê preço (mesma regra do clinic_info)', async () => {
    const out = await call([...CONTIDA, 'service_prices'], 'list_services', {})
    expect(out.services[0].price).toMatch(/60,00/)
  })

  it('nenhum serviço: manda dizer que a equipe confirma, sem inventar', async () => {
    const out = await call(INTERMEDIARIA, 'list_services', {}, [])
    expect(out.ok).toBe(true)
    expect(out.services).toEqual([])
    expect(out.note).toMatch(/equipe confirma/)
  })

  it('60 serviços: avisa que pode haver mais', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ ...PILATES, id: `s${i}`, name: `S${i}` }))
    const out = await call(INTERMEDIARIA, 'list_services', {}, many)
    expect(out.services).toHaveLength(60)
    expect(out.note).toMatch(/pode haver mais/)
  })

  it('descrição longa é cortada por caractere (emoji inteiro), nome inteiro', async () => {
    const long = { ...PILATES, name: '😀'.repeat(40), description: '😀'.repeat(500) }
    const out = await call(INTERMEDIARIA, 'list_services', {}, [long])
    expect(out.services[0].name).toBe('😀'.repeat(40))
    expect(Array.from(out.services[0].description as string).length).toBeLessThanOrEqual(240)
    expect((out.services[0].description as string).isWellFormed()).toBe(true)
  })

  it('o banco falha: recusa ao modelo, nunca derruba o turno nem inventa lista', async () => {
    const out = await call(INTERMEDIARIA, 'list_services', {}, new Error('boom'))
    expect(refused(out)).toBe(true)
    expect(out.error.code).toBe('tool_failed')
    expect(last.finished()?.status).not.toBe('failed')
  })

  it('chamada repetida devolve o mesmo resultado (é leitura)', async () => {
    const a = await call(INTERMEDIARIA, 'list_services', {})
    const b = await call(INTERMEDIARIA, 'list_services', {})
    expect(b).toEqual(a)
  })
})

describe('service_prices', () => {
  it('um serviço: avulso, packs, plano e o preço próprio de cada profissional, como gravado', async () => {
    const out = await call(INTERMEDIARIA, 'service_prices', { serviceId: 'f1' })
    expect(out.ok).toBe(true)
    expect(out.services).toHaveLength(1)
    const s = out.services[0]
    expect(s.price).toMatch(/60,00/)
    expect(s.packs.map((p: { sessions: number }) => p.sessions)).toEqual([5, 10])
    expect(s.plans[0].perMonth).toMatch(/480,00/)
    expect(s.professionals).toEqual([
      { name: 'Rui Costa', price: expect.stringMatching(/55,00/), packs: [expect.anything()] },
    ])
    expect(s.professionals[0].packs[0].total).toMatch(/250,00/)
  })

  it('nenhum valor calculado: nem preço por sessão do pack, nem desconto', async () => {
    const out = await call(INTERMEDIARIA, 'service_prices', {})
    const text = JSON.stringify(out)
    // 270,00 ÷ 5 = 54,00 · 500,00 ÷ 10 = 50,00 · 28000 ÷ 8 = 35,00: nenhum aparece.
    expect(text).not.toMatch(/54,00|(?<![0-9])50,00|35,00|desconto|discount|perSession/i)
  })

  it('sem serviceId: todos; serviceId que não existe: recusa', async () => {
    const all = await call(INTERMEDIARIA, 'service_prices', {})
    expect(all.services).toHaveLength(2)
    const bad = await call(INTERMEDIARIA, 'service_prices', { serviceId: 'outra-clinica' })
    expect(refused(bad)).toBe(true)
    expect(bad.error.code).toBe('service_not_found')
  })

  it('sem nada cadastrado: manda dizer que a equipe confirma', async () => {
    const out = await call(INTERMEDIARIA, 'service_prices', {}, [])
    expect(out.services).toEqual([])
    expect(out.note).toMatch(/equipe confirma/)
  })

  it('erro do banco: recusa', async () => {
    const out = await call(INTERMEDIARIA, 'service_prices', {}, new Error('boom'))
    expect(refused(out)).toBe(true)
  })
})

describe('a trava de preço × o que a ferramenta leu (catalogCents por profissional)', () => {
  // Como o banco devolve para o cadastro acima: avulso 60, 55, packs 270, 500, 250, 280 e plano 480.
  const catalogCents = [5500, 6000, 25000, 27000, 28000, 48000, 50000]
  const gate = (body: string, over: { catalogCents?: number[] } = {}) => {
    const r = evaluateBeforeSend(
      buildGateContext(
        { ...GATE_RAW, promise: { maxDiscountPercent: 0 }, catalogCents, ...over },
        {
          now: NOW,
          body,
          config: { replyCapCount: 30, replyCapMinutes: 10 },
          turn: { toolCalls: [], citedTexts: [], commercialRestricted: false },
        },
      ),
    )
    return r.status === 'vetoed' ? `${r.gate}:${r.code}` : 'ok'
  }

  it('o preço do pack do profissional que a ferramenta devolveu passa', () => {
    expect(gate('O pack de 5 sessões com o Rui custa 250,00 euros.')).toBe('ok')
    expect(gate('A sessão avulsa com o Rui custa 55,00 euros.')).toBe('ok')
  })

  it('sem o preço por profissional no catálogo, o mesmo texto seria vetado', () => {
    expect(
      gate('O pack de 5 sessões com o Rui custa 250,00 euros.', { catalogCents: [6000] }),
    ).toBe('concessao_sem_lastro:preco_sem_lastro')
  })

  it('valor calculado (total ÷ sessões) é vetado: a ferramenta não o dá e a trava não o conhece', () => {
    expect(gate('Sai a 54,00 euros por sessão no pack de 5.')).toBe(
      'concessao_sem_lastro:preco_sem_lastro',
    )
  })

  it('Contida sem service_prices: valor continua indo à equipe', () => {
    const r = evaluateBeforeSend(
      buildGateContext(
        { ...GATE_RAW, catalogCents },
        {
          now: NOW,
          body: 'A sessão custa 60,00 euros.',
          config: { replyCapCount: 30, replyCapMinutes: 10 },
          turn: { toolCalls: [], citedTexts: [], commercialRestricted: true },
        },
      ),
    )
    expect(r.status === 'vetoed' && r.code).toBe('commercial_requires_human')
  })
})
