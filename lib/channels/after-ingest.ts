// Passos depois de gravar uma mensagem recebida, sempre nesta ordem. O que cada passo faz entra
// nas tarefas seguintes (2.4 em diante); aqui só a ordem e o isolamento de falhas.
export const AFTER_INGEST_ORDER = [
  'internal_contact',
  'opt_out',
  'survey_reply',
  'only_human',
  'followup_reply',
  'dispatch',
] as const

export type AfterIngestStep = (typeof AFTER_INGEST_ORDER)[number]

export type AfterIngestContext = {
  channelId: string
  organizationId: string
  conversationId: string
  contactId: string
  messageId: string
}

export type AfterIngestHandlers = Partial<
  Record<AfterIngestStep, (ctx: AfterIngestContext) => Promise<void>>
>

/** Cada passo que falha é anotado e os próximos rodam; nunca lança. */
export async function runAfterIngest(
  ctx: AfterIngestContext,
  handlers: AfterIngestHandlers,
  onError?: (step: AfterIngestStep, error: unknown) => void,
): Promise<{ ran: AfterIngestStep[]; failed: AfterIngestStep[] }> {
  const ran: AfterIngestStep[] = []
  const failed: AfterIngestStep[] = []
  for (const step of AFTER_INGEST_ORDER) {
    const handler = handlers[step]
    if (!handler) continue
    try {
      await handler(ctx)
      ran.push(step)
    } catch (error) {
      failed.push(step)
      onError?.(step, error)
    }
  }
  return { ran, failed }
}
