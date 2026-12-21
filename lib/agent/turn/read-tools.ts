// Leituras da IA sob consulta (2.11b-A): `list_services` e `service_prices`. Só leem; a clínica vem
// da linha do job (deps), nunca de argumento. Preço é o valor GRAVADO no cadastro, formatado na moeda
// da clínica: nada calculado (preço por sessão, desconto), porque a trava de preço só conhece o gravado.
import { tool, type ToolSet } from '@/lib/ai/turn-tool'
import { z } from 'zod'
import { levelOfTools } from '@/lib/ai/agents/tools'
import { formatMoney, type Currency } from '@/lib/money'
import type { AgentCandidate, AgentService, TurnDeps } from './contract'
import { clip } from './knowledge'
import type { Run } from './tools'

const DESCRIPTION_CHARS = 200
/** O banco devolve no máximo 60 serviços: com 60, pode haver mais. */
const SERVICES_CAP = 60

const LIST_DESCRIPTION =
  'Lista o que a clínica atende: nome, descrição, duração, quem faz e, quando permitido, os preços ' +
  '(avulso, packs e plano mensal). CHAME ANTES de falar de serviço, de preço ou de horário: o ' +
  '`serviceId` e os nomes só valem se vieram daqui. NUNCA invente serviço, nome nem valor: o paciente ' +
  'diz "botox" e o serviço pode ter outro nome, é você quem faz a ponte olhando esta lista. Lista vazia ' +
  'ou cortada não é "não temos": não invente, diga que a equipe confirma.'
const PRICES_DESCRIPTION =
  'Os valores gravados de um serviço (ou de todos): avulso, packs com o total, plano mensal e o preço ' +
  'próprio de cada profissional que o tenha. Copie os valores como vêm: NUNCA calcule (preço por ' +
  'sessão, desconto, soma) nem arredonde. O valor de um profissional vale só para ele. Sem valor ' +
  'gravado, não invente: diga que a equipe confirma.'
const CONFIRMS = 'Não invente: diga ao paciente que a equipe confirma.'

export function readTools(input: {
  deps: TurnDeps
  jobId: number
  agent: AgentCandidate
  locale: string
  run: Run
}): ToolSet {
  const { deps, jobId, agent, run } = input
  const ids = agent.config.tool_ids
  // A mesma regra de `clinicFacts`: o Contido só mostra valor se `service_prices` estiver ligada.
  const withPrices = ids.includes('service_prices') || levelOfTools(ids) !== 'contained'

  async function money() {
    const { currency } = await deps.clinicInfo(jobId)
    return (cents: number) =>
      formatMoney(cents, currency as Currency, input.locale === 'pt-PT' ? 'pt-PT' : 'pt-BR')
  }
  const priceBlock = (s: AgentService, fmt: (c: number) => string) => ({
    ...(s.sellsSingle && s.singlePriceCents !== null ? { price: fmt(s.singlePriceCents) } : {}),
    packs: s.packs.map((p) => ({ sessions: p.sessions, total: fmt(p.totalCents) })),
    plans: s.plans.map((p) => ({ months: p.months, perMonth: fmt(p.monthlyPriceCents) })),
  })

  const tools: ToolSet = {}
  if (ids.includes('list_services')) {
    tools.list_services = tool({
      description: LIST_DESCRIPTION,
      inputSchema: z.object({}),
      execute: () =>
        run('list_services', async () => {
          const services = await deps.services(jobId)
          const fmt = withPrices && services.length ? await money() : null
          return {
            ok: true,
            services: services.map((s) => ({
              serviceId: s.id,
              name: s.name,
              ...(s.description ? { description: clip(s.description, DESCRIPTION_CHARS) } : {}),
              durationMinutes: s.durationMinutes,
              isGroupClass: s.isGroupClass,
              professionals: s.professionals.map((p) => p.name),
              ...(fmt ? priceBlock(s, fmt) : {}),
            })),
            ...(services.length === 0
              ? { note: `Nenhum serviço cadastrado. ${CONFIRMS}` }
              : services.length >= SERVICES_CAP
                ? { note: `A lista pode estar cortada: pode haver mais serviços. ${CONFIRMS}` }
                : {}),
          }
        }),
    })
  }
  if (ids.includes('service_prices')) {
    tools.service_prices = tool({
      description: PRICES_DESCRIPTION,
      inputSchema: z.object({ serviceId: z.string().optional() }),
      execute: ({ serviceId }) =>
        run('service_prices', async () => {
          const all = await deps.services(jobId)
          const picked = serviceId ? all.filter((s) => s.id === serviceId) : all
          if (serviceId && picked.length === 0)
            return { ok: false, error: { code: 'service_not_found' } }
          const fmt = picked.length ? await money() : null
          return {
            ok: true,
            services: fmt
              ? picked.map((s) => ({
                  serviceId: s.id,
                  name: s.name,
                  ...priceBlock(s, fmt),
                  // Só quem tem valor próprio; o resto segue o do serviço.
                  professionals: s.professionals
                    .filter((p) => p.singlePriceCents !== null || p.packs.length > 0)
                    .map((p) => ({
                      name: p.name,
                      ...(p.singlePriceCents !== null ? { price: fmt(p.singlePriceCents) } : {}),
                      ...(p.packs.length
                        ? {
                            packs: p.packs.map((k) => ({
                              sessions: k.sessions,
                              total: fmt(k.totalCents),
                            })),
                          }
                        : {}),
                    })),
                }))
              : [],
            ...(picked.length === 0 ? { note: `Nenhum serviço cadastrado. ${CONFIRMS}` } : {}),
          }
        }),
    })
  }
  return tools
}
