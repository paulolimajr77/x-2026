// O que o aviso do navegador mostra fora do app (tela bloqueada): nada, só o nome, ou nome e texto.
// Padrão: nada ("Nova mensagem"), porque a conversa pode ter dado de saúde. Porte de
// tela-bloqueada.ts do Deskcomm; a opção vem da clínica (Definições › Notificações › Da clínica).
export const LOCK_SCREEN_MODES = ['hidden', 'name', 'name_and_text'] as const
export type LockScreenMode = (typeof LOCK_SCREEN_MODES)[number]

export function parseLockScreen(value: unknown): LockScreenMode {
  return LOCK_SCREEN_MODES.find((m) => m === value) ?? 'hidden'
}

export type OutsideNotice = { title: string; body: string }

/**
 * Montado campo a campo, nunca por spread: um campo novo do produtor não chega à tela sem alguém
 * decidir. Modo desconhecido cai no oculto.
 */
export function redactForLockScreen(
  notice: { title: string; body: string },
  mode: LockScreenMode,
  neutral: OutsideNotice,
  /**
   * "Aguarda uma pessoa" e "Conversa atribuída a você": o título diz o que aconteceu e o corpo já é
   * o nome do paciente, então no modo "só o nome" os dois ficam (a decisão da coordenadora, 22/12).
   */
  nameInBody = false,
): OutsideNotice {
  if (mode === 'name_and_text') return { title: notice.title, body: notice.body }
  if (mode === 'name') return { title: notice.title, body: nameInBody ? notice.body : neutral.body }
  return { title: neutral.title, body: neutral.body }
}
