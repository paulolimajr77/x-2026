// @vitest-environment jsdom
// Controle do editor cuja coluna nenhuma tarefa publicada lê aparece desabilitado, com o valor
// guardado, a etiqueta "Em breve" e o "?" (2.0r, P4; ORDENS 5). Quem tem efeito continua ligável.
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { AfterBookingSection } from '@/components/agents/full/AfterBookingSection'
import { HandoffSection } from '@/components/agents/full/HandoffSection'
import { SafetySection } from '@/components/agents/full/SafetySection'
import { MaterialsSection, StyleSection } from '@/components/agents/full/StyleSection'
import { SimpleEditor } from '@/components/agents/SimpleEditor'
import { TooltipProvider } from '@/components/ui/tooltip'
import { editorValues, type EditorValues } from '@/lib/ai/agents/form'
import type { AgentDetail } from '@/lib/ai/agents/read'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('next-intl', () => ({
  useLocale: () => 'pt-BR',
  useTranslations: () => Object.assign((key: string) => key, { has: () => true }),
}))
vi.mock('@/components/tenancy/ClinicScope', () => ({ useRenderedClinic: () => 'org' }))
vi.mock('@/lib/ai/agents/actions', () => ({ setAgentClinicKey: vi.fn() }))
vi.mock('@/components/agents/use-save-draft', () => ({
  useSaveDraft: () => ({ save: vi.fn(), pending: false, error: null }),
}))

afterEach(cleanup)
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

const values: EditorValues = {
  ...editorValues(null),
  s: { ...editorValues(null).s, send_payment_details: true },
  useKnowledge: true,
  knowledgeChoice: 'selected',
  knowledgeSourceIds: ['src-1'],
}
const setS = vi.fn()
const set = vi.fn()
const base = { values, set, setS, locked: false }
const agent = {
  id: 'agent-1',
  base: null,
  knowledgeReady: 1,
  channels: [],
} as unknown as AgentDetail

const mount = (ui: ReactElement) => render(<TooltipProvider>{ui}</TooltipProvider>).container
const el = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`#agent-field-${id}`)

/** Os controles que a tela desenha para cada coluna: [id do elemento, tipo]. */
const CONTROLES: Record<string, [string, 'campo' | 'grupo']> = {
  reply_cap_pause_minutes: ['reply_cap_pause_minutes', 'campo'],
  image_vision_enabled: ['image_vision_enabled', 'campo'],
  audio_transcription_enabled: ['audio_transcription_enabled', 'campo'],
  handoff_keywords: ['handoff_keywords', 'campo'],
  handoff_legal_enabled: ['handoff_legal_enabled', 'campo'],
  handoff_sentiment_enabled: ['handoff_sentiment_enabled', 'campo'],
  handoff_notice: ['handoff_notice', 'campo'],
  team_pause_minutes: ['team_pause_minutes', 'campo'],
  phone_commands_enabled: ['phone_commands_enabled', 'campo'],
  auto_return_enabled: ['auto_return_enabled', 'campo'],
  resume_after_return: ['resume_after_return', 'campo'],
  ignored_phone_phrases: ['ignored_phone_phrases', 'campo'],
  send_intake_form: ['send_intake_form', 'campo'],
  send_intake_form_when: ['send_intake_form_when', 'grupo'],
  send_payment_details: ['send_payment_details', 'campo'],
  send_payment_details_when: ['send_payment_details_when', 'grupo'],
  charge_on_booking: ['key-charge_on_booking', 'campo'],
  register_dependent: ['key-register_dependent', 'campo'],
}

function tela() {
  const root = document.createElement('div')
  document.body.append(root)
  const all = [
    <HandoffSection key="h" {...base} />,
    <StyleSection key="s" {...base} />,
    <MaterialsSection key="m" {...base} sources={[{ id: 'src-1', name: 'Preços' }]} ready={1} />,
    <SafetySection key="f" {...base} />,
    <AfterBookingSection
      key="a"
      {...base}
      agent={agent}
      canKeys
      dirty={false}
      timezone="America/Sao_Paulo"
    />,
  ]
  return mount(<>{all}</>)
}

it('cada controle sem leitor publicado aparece desabilitado, com "Em breve" e o "?"', () => {
  const root = tela()
  for (const [coluna, [id, tipo]] of Object.entries(CONTROLES)) {
    const alvo = el(root, id)
    expect(alvo, coluna).not.toBeNull()
    if (tipo === 'grupo') {
      const botoes = alvo?.parentElement?.parentElement?.querySelectorAll('button[aria-pressed]')
      expect(botoes?.length, coluna).toBeGreaterThan(0)
      for (const botao of botoes ?? []) expect(botao.hasAttribute('disabled'), coluna).toBe(true)
      expect(alvo?.parentElement?.textContent, coluna).toContain('soon')
      expect(alvo?.parentElement?.querySelector('button[aria-label]'), coluna).not.toBeNull()
    } else {
      expect(
        alvo?.hasAttribute('disabled') || alvo?.getAttribute('data-disabled') !== null,
        coluna,
      ).toBe(true)
      const linha = alvo?.closest('[data-slot="field"]') ?? alvo?.parentElement?.parentElement
      expect(linha?.textContent, coluna).toContain('soon')
      expect(linha?.querySelector('button[aria-label]'), `${coluna}: sem "?"`).not.toBeNull()
    }
  }
})

it('o conhecimento tem leitor no turno (2.12e): liga, escolhe a fonte e sem "Em breve"', () => {
  const root = tela()
  for (const id of ['useKnowledge', 'knowledgeChoice']) {
    const alvo = el(root, id)
    expect(alvo, id).not.toBeNull()
    expect(alvo?.hasAttribute('disabled'), id).toBe(false)
    expect(alvo?.getAttribute('data-disabled'), id).toBeNull()
  }
  const caixa = root.querySelector<HTMLElement>('input[type="checkbox"], button[role="checkbox"]')
  expect(caixa, 'fonte').not.toBeNull()
  expect(caixa?.hasAttribute('disabled')).toBe(false)
  expect(caixa?.getAttribute('data-disabled')).toBeNull()
})

it('quem tem efeito continua ligável e com "?"', () => {
  const root = tela()
  for (const id of [
    'typing_indicator',
    'split_messages',
    'max_steps',
    'max_actions',
    'reply_cap_count',
  ]) {
    const alvo = el(root, id)
    expect(alvo, id).not.toBeNull()
    expect(alvo?.hasAttribute('disabled'), id).toBe(false)
    expect(alvo?.getAttribute('data-disabled'), id).toBeNull()
    const linha = alvo?.closest('[data-slot="field"]') ?? alvo?.parentElement?.parentElement
    expect(linha?.textContent, id).not.toContain('soon')
    expect(linha?.querySelector('button[aria-label]'), `${id}: sem "?"`).not.toBeNull()
  }
})

it('mexer num controle em breve não grava nada e o rascunho guarda o valor que já estava', () => {
  setS.mockClear()
  const root = tela()
  for (const id of ['handoff_legal_enabled', 'phone_commands_enabled', 'send_payment_details']) {
    const alvo = el(root, id)
    if (alvo) fireEvent.click(alvo)
  }
  // Texto desabilitado: o navegador não deixa digitar (o teste de cima confere o `disabled`).
  expect(setS).not.toHaveBeenCalled()
})

it('Simples: a base de conhecimento já liga, com "?" e sem etiqueta', () => {
  const root = mount(
    <SimpleEditor
      agent={agent}
      values={values}
      onChange={vi.fn()}
      canEdit
      savedAt={null}
      onSaved={vi.fn()}
      onField={vi.fn()}
    />,
  )
  const alvo = root.querySelector<HTMLElement>('#agent-simple-knowledge')
  expect(alvo?.hasAttribute('disabled')).toBe(false)
  expect(alvo?.getAttribute('data-disabled')).toBeNull()
  expect(alvo?.parentElement?.parentElement?.textContent).not.toContain('soon')
  expect(root.querySelector('button[aria-label]')).not.toBeNull()
})
