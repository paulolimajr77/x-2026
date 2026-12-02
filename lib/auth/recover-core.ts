// Núcleo do "esqueci minha senha", sem 'use server' para ser testável. A resposta à pessoa é
// decidida SÓ pelo formato do e-mail e sai ANTES de qualquer trabalho que dependa de a conta
// existir (limite, geração do link, envio): o tempo de resposta é o mesmo nos dois casos.
export type RecoverState = { status: 'idle' | 'sent' | 'invalid' }

const EMAIL = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+$/

export function handleRecoveryRequest(
  raw: unknown,
  schedule: (task: () => Promise<void>) => void,
  work: (email: string) => Promise<void>,
): RecoverState {
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (!email || email.length > 320 || !EMAIL.test(email)) return { status: 'invalid' }
  schedule(async () => {
    try {
      await work(email)
    } catch (err) {
      // Nada disto pode mudar a resposta nem vazar a existência da conta.
      console.error(
        err instanceof Error ? err.message.slice(0, 200) : 'falha na redefinição de senha',
      )
    }
  })
  return { status: 'sent' }
}
