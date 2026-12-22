// O corpo do aviso: o texto cortado em 140, ou o rótulo do tipo ("Foto", "Áudio"). Porte do
// corpoDoAvisoDeMensagem do Deskcomm, só o corpo da mensagem.
export const NOTICE_BODY_MAX = 140

/** Espaços juntos, corte por CARACTERE (emoji não se parte ao meio) e reticências. */
export function truncateNoticeBody(text: string): string {
  const flat = text.trim().replace(/\s+/g, ' ')
  const chars = Array.from(flat)
  return chars.length <= NOTICE_BODY_MAX ? flat : `${chars.slice(0, NOTICE_BODY_MAX - 1).join('')}…`
}

/** Texto, ou o rótulo do tipo quando não há texto (foto sem legenda). `label` já vem traduzido. */
export function noticeBody(text: string | null, label: string | null): string {
  const flat = truncateNoticeBody(text ?? '')
  return flat !== '' ? flat : (label ?? '')
}
