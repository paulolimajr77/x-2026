// @vitest-environment jsdom
import { NextIntlClientProvider } from 'next-intl'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { expect, it } from 'vitest'
import { ToolsSection } from '@/components/agents/full/ToolsSection'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AGENT_TOOL_IDS } from '@/lib/ai/agents/tools'
import { EXECUTED_TOOL_IDS, TURN_FLAG_TOOL_IDS } from '@/lib/agent/turn/executed-tools'
import messages from '@/messages/pt-BR.json'
import type { EditorValues } from '@/lib/ai/agents/form'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('ferramenta sem execução no turno aparece desabilitada com "Em breve"; a executada, ligável', () => {
  const el = document.createElement('div')
  document.body.append(el)
  act(() =>
    createRoot(el).render(
      <NextIntlClientProvider locale="pt-BR" messages={messages}>
        <TooltipProvider>
          <ToolsSection
            values={{ toolIds: [...AGENT_TOOL_IDS] } as unknown as EditorValues}
            set={() => {}}
            setS={() => {}}
            locked={false}
          />
        </TooltipProvider>
      </NextIntlClientProvider>,
    ),
  )
  const switches = [...el.querySelectorAll('button[role="switch"]')] as HTMLButtonElement[]
  expect(switches.length).toBeGreaterThan(10)
  // Só os interruptores de ferramenta executada ficam ligáveis (a linha "book" cobre 2 ids).
  const enabled = switches
    .filter((b) => !b.disabled)
    .map((b) => b.id.replace('agent-field-tool-', ''))
  expect(enabled.sort()).toEqual(
    [...EXECUTED_TOOL_IDS, ...TURN_FLAG_TOOL_IDS]
      .filter((id) => id !== 'send_message' && id !== 'handoff_to_human')
      .sort(),
  )
  expect(el.textContent).toContain('Em breve')
})
